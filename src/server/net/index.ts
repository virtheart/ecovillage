/**
 * 服务端入口：一个 node:http 进程，`GET /healthz` + 同一端口上挂 `/ws`。
 *
 * 为什么用 plain http + ws 而不是 express/socket.io：这个进程只需要两件事——
 * 一个探针路径和一条 WebSocket，多引一层框架就多一层会漂移的依赖
 * （docs/multiplayer.md §5 里 nginx 只要把 /ws 反代过来，其它都不碰）。
 *
 * 启动：
 *   DATABASE_URL=postgres://… npx tsx src/server/net/index.ts
 * 可选：PORT（默认 6010）。缺 DATABASE_URL 直接退出，不做内存回落（见 config.ts）。
 */

import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import type { AuthCode, ClientMsg, ServerMsg } from '../../shared/protocol';
import { AuthSystem, SESSION_PRUNE_INTERVAL_MS, type SessionIdentity } from './auth';
import { HEALTH_PATH, WS_PATH, loadConfig, makeLogger } from './config';
import { Database, describeError } from './db';
import { SimulationLoop } from './loop';
import {
  MAX_MESSAGE_BYTES,
  createLimiter,
  limitCheck,
  parseClientMessage,
  type ConnectionLimiter
} from './messages';
import { BYE_SHUTDOWN, HostedWorld, WorldHost, type ClientLink } from './worldHost';

// --- 可调项 -----------------------------------------------------------------
/** 连接后多久之内必须完成握手（不带登录信息的连接不该占着资源） */
const HANDSHAKE_TIMEOUT_MS = 15_000;
/** 已登录连接多久没动静就发一次协议级 ping（保活用，不占协议消息名额） */
const KEEPALIVE_PING_MS = 15_000;
/** 多久彻底没回声就判定掉线（pong 由 ws 客户端自动回，不需要应用层配合） */
const IDLE_TIMEOUT_MS = 60_000;
/** 小于这个字节数的帧不压缩：deflate 有固定开销，小帧压了反而更大 */
const WDEFLATE_THRESHOLD_BYTES = 1024;
/** 扫描上面两条超时的周期 */
const SWEEP_INTERVAL_MS = 5_000;
/** 握手阶段允许的失败尝试次数，超过就关连接（挡在线爆破） */
const AUTH_ATTEMPTS_MAX = 8;
/** 连续多少条畸形消息后关连接（畸形本身不致命，见 messages.ts） */
const MALFORMED_LIMIT = 10;
/** ws 关闭帧的 reason 上限（协议限 123 字节，中文一个 3 字节，所以自己截） */
const CLOSE_REASON_BYTES = 100;
const CLOSE_NORMAL = 1000;
const CLOSE_POLICY = 1008;

interface ConnectionState {
  readonly id: string;
  readonly socket: WebSocket;
  readonly link: ClientLink;
  readonly limiter: ConnectionLimiter;
  host: HostedWorld | null;
  authed: boolean;
  lastSeenAt: number;
  authAttempts: number;
  malformed: number;
  dropped: number;
}

/** 已经发过关闭帧的 socket：用 WeakSet 记，省得在状态对象上挂一个只用来防重的布尔 */
const closingSockets = new WeakSet<WebSocket>();

async function main(): Promise<void> {
  const log = makeLogger('[ecovillage-server]');
  const config = loadConfig();
  const db = await Database.open(config.databaseUrl, log);
  const auth = new AuthSystem(db, log);
  const worlds = new WorldHost({ db, log });
  const loop = new SimulationLoop(worlds, log);

  const connections = new Set<ConnectionState>();
  const server = http.createServer((req, res) => void handleHttp(req, res, db, worlds, loop, log));
  // 浏览器原生支持 permessage-deflate：worldFull 是 9216 格重复度极高的 JSON，
  // 开压缩比 ourselves 先做 tile 编码收益来得快（threshold 以下的小包不压，避免负收益）。
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    // 先做成可关：浏览器与 ws 的 permessage-deflate 互操作（分片与上下文保留）在 Node↔Node
    // 对称实现下测不出来，排查浏览器收不到消息时必须能快速二分。
    perMessageDeflate:
      process.env.ECO_WS_DEFLATE === '0'
        ? false
        : { threshold: WDEFLATE_THRESHOLD_BYTES }
  });

  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0]?.split('#')[0] ?? '';
    if (path !== WS_PATH) {
      // 别的路径不该有 WebSocket：直接掐掉，不进入握手状态
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (socket: WebSocket) => {
    const state = createConnection(socket, log);
    connections.add(state);
    socket.on('message', (data: unknown, isBinary: boolean) => {
      void handleSocketMessage(state, data, isBinary, { auth, worlds, log, connections });
    });
    socket.on('error', (error: Error) => log(`连接 ${state.id} 出错：${error.message}`));
    // 保活回声也算"还活着"：客户端站着不动不发消息，不等于它掉线了
    socket.on('pong', () => {
      state.lastSeenAt = Date.now();
    });
    socket.on('close', () => {
      state.host?.detach(state.link);
      connections.delete(state);
      log(`连接 ${state.id} 已关闭（累计丢弃 ${state.dropped} 条超限消息）`);
    });
  });

  // 会话过期清理：id 是主键，所以删过期行不会影响正在用的 token
  const pruner = setInterval(() => void auth.pruneExpiredSessions(), SESSION_PRUNE_INTERVAL_MS);
  pruner.unref();

  const sweeper = setInterval(() => sweep(connections, log), SWEEP_INTERVAL_MS);
  sweeper.unref();

  loop.start();

  await new Promise<void>((resolve) => server.listen(config.port, '0.0.0.0', () => resolve()));
  log(`已监听 ${config.port}（健康检查 ${HEALTH_PATH}，WebSocket ${WS_PATH}）`);

  const shutdown = (signal: string) => {
    log(`收到 ${signal}，开始优雅退出`);
    loop.stop();
    clearInterval(pruner);
    clearInterval(sweeper);
    for (const state of connections) closeWith(state.socket, BYE_SHUTDOWN, CLOSE_NORMAL);
    void worlds
      .shutdownAll(BYE_SHUTDOWN)
      .catch((error: unknown) => log(`退出时存档失败：${describeError(error)}`))
      .finally(() => {
        wss.close();
        server.close(() => {
          void db.close().finally(() => process.exit(0));
        });
        // server.close() 只等在听的 socket；万一有连接赖着不走，5 秒后收尾
        setTimeout(() => process.exit(0), 5_000).unref();
      });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function handleHttp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  db: Database,
  worlds: WorldHost,
  loop: SimulationLoop,
  log: (message: string) => void
): Promise<void> {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (req.method !== 'GET' || path !== HEALTH_PATH) {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end('{"ok":false,"error":"not_found"}');
    return;
  }
  const healthy = await db.healthy();
  const stats = loop.stats();
  const body = {
    ok: healthy,
    worlds: worlds.size,
    ticks: stats.ticks,
    stepMs: stats.stepMs,
    lastTickAt: stats.lastTickAt,
    uptimeSec: Math.round(process.uptime())
  };
  if (!healthy) log('健康检查：数据库不可达');
  res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

function createConnection(socket: WebSocket, log: (message: string) => void): ConnectionState {
  const id = randomBytes(6).toString('hex');
  const link: ClientLink = {
    id,
    // 鉴权通过前没有令牌；enterWorld 里写入后，welcome 才带得出去
    sessionToken: '',
    get isOpen() {
      return socket.readyState === WebSocket.OPEN;
    },
    send(message: ServerMsg) {
      if (socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify(message));
      } catch (error) {
        log(`连接 ${id} 发送失败：${describeError(error)}`);
      }
    },
    close(reason: string) {
      closeWith(socket, reason, CLOSE_NORMAL);
    }
  };
  return {
    id,
    socket,
    link,
    limiter: createLimiter(),
    host: null,
    authed: false,
    lastSeenAt: Date.now(),
    authAttempts: 0,
    malformed: 0,
    dropped: 0
  };
}

function closeWith(socket: WebSocket, reason: string, code: number): void {
  if (closingSockets.has(socket)) return;
  closingSockets.add(socket);
  try {
    socket.close(code, truncateBytes(reason, CLOSE_REASON_BYTES));
  } catch {
    socket.terminate();
  }
}

/** 关闭帧的 reason 有字节上限，中文按 UTF-8 是 3 字节，所以按字符累加再截 */
function truncateBytes(text: string, limit: number): string {
  let bytes = 0;
  let out = '';
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > limit) break;
    bytes += size;
    out += char;
  }
  return out;
}

interface HandlerDeps {
  readonly auth: AuthSystem;
  readonly worlds: WorldHost;
  readonly log: (message: string) => void;
  readonly connections: Set<ConnectionState>;
}

async function handleSocketMessage(
  state: ConnectionState,
  data: unknown,
  isBinary: boolean,
  deps: HandlerDeps
): Promise<void> {
  state.lastSeenAt = Date.now();
  if (isBinary) {
    // 协议是 JSON 文本。二进制帧不做"尽力猜测"，直接拒收——猜错方向的代价是
    // 把一个畸形字节序列喂给模拟
    rejectMalformed(state, '只接受 UTF-8 JSON 文本帧', deps.log);
    return;
  }
  const text = decodeFrame(data);
  if (text === null) {
    rejectMalformed(state, '帧不是合法 UTF-8 文本', deps.log);
    return;
  }
  const parsed = parseClientMessage(text);
  if (!parsed.ok) {
    rejectMalformed(state, parsed.reason, deps.log);
    return;
  }
  const msg = parsed.msg;
  if (state.malformed > 0) state.malformed = 0;

  if (!limitCheck(state.limiter, msg, Date.now())) {
    state.dropped += 1;
    // 丢掉而不是排队：洪水期间"只处理前 20 次点击"才是对世界负责的行为
    if (state.dropped % 100 === 1) deps.log(`连接 ${state.id} 触发限流，已丢弃 ${state.dropped} 条超限消息`);
    return;
  }

  if (!state.authed) {
    if (msg.t !== 'hello' && msg.t !== 'register' && msg.t !== 'login') {
      sendAuthError(state, 'closed', '先登录或注册');
      return;
    }
    state.authAttempts += 1;
    if (state.authAttempts > AUTH_ATTEMPTS_MAX) {
      closeWith(state.socket, '登录尝试次数过多', CLOSE_POLICY);
      return;
    }
    await handleAuthMessage(state, msg, deps);
    return;
  }

  // 已登录：ping 由会话层直接回（它不进模拟，也就不会被限流误伤）
  if (msg.t === 'ping') {
    state.link.send({ t: 'pong', at: msg.at });
    return;
  }
  if (msg.t === 'hello' || msg.t === 'register' || msg.t === 'login') {
    // 已经在世界里了又发来登录消息：按幂等处理，重新拿一次 worldFull 比报错有用
    await handleAuthMessage(state, msg, deps);
    return;
  }
  if (!state.host) {
    sendAuthError(state, 'server', '世界尚未就绪，请重连');
    return;
  }
  state.host.handle(state.link, msg);
}

/**
 * 把一帧消息解成字符串。
 *
 * 这里必须显式解：`ws` 的默认 `binaryType` 是 'nodebuffer'，
 * **文本帧也是以 Buffer 交给回调的**（isBinary=false），
 * 所以"typeof data === 'string'"这种写法会把所有正常客户端拒之门外——
 * 这条是被探针抓出来的，不是推出来的。
 */
function decodeFrame(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return null;
}

function rejectMalformed(state: ConnectionState, reason: string, log: (message: string) => void): void {
  state.malformed += 1;
  // 用通用 event 通道如实回报，不假装这条消息被处理了
  state.link.send({ t: 'event', name: 'protocol:rejected', payload: { reason, count: state.malformed } });
  if (state.malformed >= MALFORMED_LIMIT) {
    log(`连接 ${state.id} 连续 ${state.malformed} 条畸形消息，关闭`);
    closeWith(state.socket, '消息格式连续不正确', CLOSE_POLICY);
  }
}

async function handleAuthMessage(state: ConnectionState, msg: ClientMsg, deps: HandlerDeps): Promise<void> {
  const { auth, worlds, log } = deps;
  if (msg.t === 'hello') {
    if (msg.token === null) {
      sendAuthError(state, 'closed', '没有可用会话，请注册或登录');
      return;
    }
    const identity = await auth.resolveSession(msg.token);
    if (!identity) {
      sendAuthError(state, 'nope', '会话无效或已过期');
      return;
    }
    await enterWorld(state, identity, worlds, log, msg.resume ?? null);
    return;
  }

  if (msg.t === 'register') {
    const registered = await auth.register(msg.user, msg.pass);
    if (!registered.ok) {
      sendAuthError(state, registered.code, registered.message);
      return;
    }
    const token = await auth.issueSession(registered.userId);
    if (!token) {
      sendAuthError(state, 'server', '服务器暂时不可用');
      return;
    }
    // 注册成功后直接进世界：协议里没有单独的"注册完成"消息，
    // 让 register 等价于"注册并登录"比让客户端再猜一轮要好
    await enterWorld(state, { userId: registered.userId, user: registered.user, token }, worlds, log);
    return;
  }

  if (msg.t === 'login') {
    const result = await auth.login(msg.user, msg.pass);
    if (!result.ok) {
      sendAuthError(state, result.code, result.message);
      return;
    }
    await enterWorld(state, { userId: result.userId, user: result.user, token: result.token }, worlds, log);
  }
}

/** 装载世界 + 挂连接 + 握手（welcome 之后要么 worldFull，要么 resumed + 补差量） */
async function enterWorld(
  state: ConnectionState,
  identity: SessionIdentity,
  worlds: WorldHost,
  log: (message: string) => void,
  resume: { worldId: string; seq: number; epoch: number } | null = null
): Promise<void> {
  let host: HostedWorld;
  try {
    host = await worlds.forUser(identity.userId, identity.user);
  } catch (error) {
    log(`装载世界失败（${identity.user}）：${describeError(error)}`);
    sendAuthError(state, 'server', '世界暂时装载不出来');
    return;
  }
  const attached = host.attach(state.link);
  if (!attached.ok) {
    sendAuthError(state, 'closed', attached.reason ?? '连接数已满');
    closeWith(state.socket, attached.reason ?? '连接数已满', CLOSE_POLICY);
    return;
  }
  state.host = host;
  state.authed = true;
  log(`连接 ${state.id} 进入世界 ${host.worldId}（账号 ${identity.user}）`);
  // 令牌先落到连接上，再由 greet 原样回进 welcome：客户端只有拿到它才存得下会话，
  // 下次刷新才能凭 hello 自动回到村庄。
  state.link.sessionToken = identity.token;
  const greeted = await host.greet(state.link, resume);
  if (!greeted) state.authed = false;
}

// ---------------------------------------------------------------------------
// 超时清扫（一个全局定时器，不给每条连接挂一个）
// ---------------------------------------------------------------------------

function sweep(connections: Set<ConnectionState>, log: (message: string) => void): void {
  const now = Date.now();
  for (const state of connections) {
    const quietMs = now - state.lastSeenAt;
    if (!state.authed && quietMs > HANDSHAKE_TIMEOUT_MS) {
      log(`连接 ${state.id} 握手超时`);
      closeWith(state.socket, '连接超时：没有收到登录信息', CLOSE_POLICY);
      connections.delete(state);
      continue;
    }
    if (state.authed && quietMs > IDLE_TIMEOUT_MS) {
      log(`连接 ${state.id} 长时间没有回声`);
      closeWith(state.socket, '连接长时间没有响应', CLOSE_NORMAL);
      connections.delete(state);
      continue;
    }
    // 先 ping 再判死：TCP 半开的连接只有发出去的东西能暴露它
    if (state.authed && quietMs > KEEPALIVE_PING_MS && state.socket.readyState === WebSocket.OPEN) {
      try {
        state.socket.ping();
      } catch {
        // ping 失败说明连接已经坏了，下一轮（或客户端断开时）自然会被清掉
      }
    }
  }
}

function sendAuthError(state: ConnectionState, code: AuthCode, message: string): void {
  state.link.send({ t: 'authError', code, message });
}

main().catch((error: unknown) => {
  // 启动失败要说清人话然后退非零码：静默活着是最难查的失败方式
  process.stderr.write(`[ecovillage-server] 启动失败：${describeError(error)}\n`);
  process.exit(1);
});
