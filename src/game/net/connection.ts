/**
 * 浏览器侧与游戏服务器之间的唯一一条连接（M1：服务端权威）。
 *
 * 三件别人不愿意背的事都收敛在这里：
 *  1. **地址从页面 origin 推导**。手机在局域网里打开 http://192.168.31.106:6001 时，
 *     写死 localhost 的地址永远连不上；https 页面又必须用 wss（浏览器拒绝混合内容），
 *     所以协议跟着 location.protocol 走。
 *  2. **会话令牌**：首条消息一律是 `hello`，带令牌表示"同一个玩家回来续档"。
 *  3. **诚实的连接状态**：connecting / online / reconnecting(n) / offline(reason) / signedOut。
 *     玩家必须能分清"这游戏卡"（在线但 RTT 高）与"我的网断了"（reconnecting/offline）
 *     与"服务器不认我"（signedOut）——这三种情况要做的动作完全不同。
 *
 * 这里只管"消息能不能到"，不懂玩法；玩法状态一律在 remoteCore.ts。
 */
import type { ClientMsg, ServerMsg } from '../../shared/protocol';

// ---------------------------------------------------------------------------
// 会话令牌
// ---------------------------------------------------------------------------

/** 令牌在浏览器里的唯一存放键（见下方注释：这是今天的权宜，不是终态） */
export const TOKEN_STORAGE_KEY = 'ecovillage.sessionToken';

/**
 * 令牌的读写口：默认 localStorage，测试可注入内存实现。
 */
export interface TokenStore {
  read(): string | null;
  write(token: string): void;
  clear(): void;
}

/**
 * ⚠️ 已知取舍（不是遗漏）：这个应用今天没有任何比 localStorage 更适合放会话令牌的容器
 * ——游戏是同源静态页 + WebSocket，没有 HTTP 登录响应可以挂 Set-Cookie。
 * 更好的做法是 **HttpOnly + Secure + SameSite=Lax 的 Cookie**：脚本读不到，XSS 就拿不走会话；
 * localStorage 做不到这一点。跟进项：服务端在 /ws 之前加一个发 cookie 的 HTTP 端点
 * （`POST /auth/login`），浏览器端就只留"我是否已登录"的判断，令牌不再经手 JS。
 * M1 的爆炸半径可控：一个世界只有一个玩家，令牌被偷走最多毁掉他自己的那份存档。
 */
function createLocalStorageTokenStore(): TokenStore {
  // Safari 隐私模式 / 存储配额耗尽时 localStorage 的每次读写都会抛，
  // 这里必须兜住：登录本身还能走，只是断线重连要重新输一次密码。
  const safeGet = (): Storage | null => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  };
  return {
    read(): string | null {
      try {
        return safeGet()?.getItem(TOKEN_STORAGE_KEY) ?? null;
      } catch {
        return null;
      }
    },
    write(token: string): void {
      try {
        safeGet()?.setItem(TOKEN_STORAGE_KEY, token);
      } catch {
        /* 存不下也要能继续玩，只是下次进来要重新登录 */
      }
    },
    clear(): void {
      try {
        safeGet()?.removeItem(TOKEN_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }
  };
}

// ---------------------------------------------------------------------------
// 连接状态
// ---------------------------------------------------------------------------

export type NetPhase = 'connecting' | 'online' | 'reconnecting' | 'offline' | 'signedOut';

export interface NetState {
  phase: NetPhase;
  /** reconnecting 的第几次尝试（其它阶段为 0） */
  attempt: number;
  /** reconnecting：距下次重试还有多少毫秒，界面拿来倒计时 */
  retryInMs: number;
  /** offline / signedOut 的原因短码：boot / connect_failed / retries_exhausted / bye:<服务端话> / token_rejected */
  reason: string;
  /** 最近一次测到的往返时延（ms）。0 = 还没测到，界面就别显示数字 */
  latencyMs: number;
  /** 正在讲的那台服务器的地址：把"连到哪儿"摊开，出问题才好判断 */
  url: string;
}

/**
 * WebSocket 帧类型在浏览器与 Node（验证脚本注入 ws）里是同一组常量，
 * 这里只声明用到的部分，避免 src/game/net 依赖 @types/ws。
 */
interface SocketLike {
  readonly readyState: number;
  readonly url: string;
  close(code?: number, reason?: string): void;
  send(data: string): void;
  onopen: (() => void) | null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}
type SocketFactory = (url: string) => SocketLike;

// ---------------------------------------------------------------------------
// 时间常数（§66：不散落魔法数字）
// ---------------------------------------------------------------------------

/** 探活间隔：在线时每 5 秒量一次 RTT，界面据此区分"慢"和"断" */
const PING_INTERVAL_MS = 5_000;
/** 发了 ping 却在这之内没等到 pong，就判定这条连接已经僵死（TCP 还开着但不再出货） */
const PING_TIMEOUT_MS = 8_000;
/** 指数退避：0.5s 起步，×1.8，最长 15s，±25% 抖动避免同一片网络下的人一起重连 */
const BACKOFF_BASE_MS = 500;
const BACKOFF_FACTOR = 1.8;
const BACKOFF_CAP_MS = 15_000;
const BACKOFF_JITTER = 0.25;
/** 自动重试到第 8 次就停手，交给玩家决定（无限重连只会让手机一直发热又连不上） */
const MAX_AUTO_ATTEMPTS = 8;
/** 服务端超时（浏览器给出的码），用于把"连不上"与"被踢"分开 */
const CLOSE_NORMAL = 1000;

// ---------------------------------------------------------------------------
// 地址推导
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    /** 部署时覆盖 WS 地址（例如 nginx 把 /ws 反代到另一个端口）；不做必填项 */
    __ecovillage_ws?: string;
  }
}

/**
 * 默认地址 = 页面 origin 的同源 /ws。
 * `?ws=...` 用于真机联调（手机指向开发机时不用改代码）。
 */
export function resolveServerUrl(explicit?: string): string {
  if (explicit && explicit.length > 0) return explicit;
  const fromQuery = new URLSearchParams(window.location.search).get('ws');
  if (fromQuery) return fromQuery;
  if (window.__ecovillage_ws) return window.__ecovillage_ws;
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  return `${scheme}//${host}/ws`;
}

// ---------------------------------------------------------------------------
// 连接
// ---------------------------------------------------------------------------

export interface ConnectionOptions {
  onMessage(msg: ServerMsg): void;
  onState(state: NetState): void;
  /**
   * 链路刚打开、`hello` 已发出的那一刻。
   * 登录界面用它在"连上了但还没登录"的窗口里把 pending 的 register/login 递交出去 ——
   * 那时不会有任何后续状态变化（服务端不会发 welcome），没有这个钩子就得靠轮询。
   */
  onLinkOpen?(): void;
  url?: string;
  tokenStore?: TokenStore;
  /** 注入 WebSocket 实现（验证脚本用 ws 包），浏览器里走原生 WebSocket */
  socketFactory?: SocketFactory;
}

export class Connection {
  private readonly url: string;
  private readonly token: TokenStore;
  private readonly factory: SocketFactory;
  private readonly handler: (msg: ServerMsg) => void;
  private readonly notify: (state: NetState) => void;
  private readonly openHook: (() => void) | null;

  private socket: SocketLike | null = null;
  private retryTimer = 0;
  private pingTimer = 0;
  /** 已发出但未配对 pong 的 ping 时刻（0 = 没有欠着的 ping） */
  private outstandingPingAt = 0;
  private attempt = 0;
  /** 服务端主动 bye：这是"它不想让我进"，不是网络问题，绝不自动重连 */
  private refusedByServer = false;
  private destroyed = false;
  /** 收到过 welcome 才允许发玩法消息 */
  private authenticated = false;

  /**
   * 断线重连时想续上的那份副本（worldId + epoch + 目前应用到第几号差量）。
   * 由 RemoteCore 在"世界真的落地了"之后才交出来：没落地就宣称能续，
   * 服务端会只补差量，而客户端连 tile 底图都还没有 —— 那比多下一次全量糟得多。
   */
  private resumeClaim: { worldId: string; epoch: number; seqOf: () => number } | null = null;
  /** EMA 后的 RTT，界面显示的就是这个数 */
  private latencyMs = 0;

  private state: NetState;

  constructor(options: ConnectionOptions) {
    this.url = resolveServerUrl(options.url);
    this.token = options.tokenStore ?? createLocalStorageTokenStore();
    this.handler = options.onMessage;
    this.notify = options.onState;
    this.factory =
      options.socketFactory ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
    this.openHook = options.onLinkOpen ?? null;
    this.state = {
      phase: 'connecting',
      attempt: 0,
      retryInMs: 0,
      reason: 'boot',
      latencyMs: 0,
      url: this.url
    };
  }

  get serverUrl(): string {
    return this.url;
  }

  get current(): NetState {
    return this.state;
  }

  get latency(): number {
    return this.latencyMs;
  }

  get tokenAvailable(): boolean {
    return this.token.read() !== null;
  }

  /** 链路是否已经打开（还没登录也算）：登录界面据此决定何时递交 register/login */
  get linkOpen(): boolean {
    return this.socket?.readyState === 1;
  }

  get isConnected(): boolean {
    return this.state.phase === 'online';
  }

  /** 开第一枪：立即尝试，失败后进入退避。 */
  start(): void {
    if (this.destroyed) return;
    this.attempt = 0;
    this.refusedByServer = false;
    this.open('boot');
  }

  /** 玩家在离线横幅上按"重试"：跳过退避直接连 */
  retryNow(): void {
    if (this.destroyed) return;
    this.windowClear(this.retryTimer);
    this.attempt = 0;
    this.refusedByServer = false;
    this.open('manual_retry');
  }

  login(user: string, pass: string): boolean {
    return this.write({ t: 'login', user, pass });
  }

  register(user: string, pass: string): boolean {
    return this.write({ t: 'register', user, pass });
  }

  /**
   * 唯一的写出口。
   * 规则：socket 没开 / 没拿到 welcome 的玩法消息一律**丢弃**（返回 false），
   * 不做离线队列——把 3 秒前的移动意图在重连后原样发给服务端，只会让玩家"倒退"，
   * 比丢掉更糟。auth 类消息不受 welcome 约束（登录本身就发生在 welcome 之前）。
   */
  send(msg: ClientMsg): boolean {
    return this.write(msg);
  }

  /** 服务端记下的会话令牌：登录成功时由 remoteCore 写入 */
  /** 副本已经完整落地，之后重连可以只补差量（省掉一次 636 KB 级别的 worldFull） */
  allowResume(worldId: string, epoch: number, seqOf: () => number): void {
    this.resumeClaim = { worldId, epoch, seqOf };
  }

  /** 副本不再作数（退出账号 / 被请出去 / 主动重开），收回续传声明 */
  revokeResume(): void {
    this.resumeClaim = null;
  }

  saveToken(token: string): void {
    this.token.write(token);
  }

  forgetToken(): void {
    this.token.clear();
  }

  /** 服务端说 bye：不再自动重连，状态由调用方给（原因要显示给玩家） */
  closedByServer(reason: string): void {
    this.refusedByServer = true;
    this.setPhase('offline', `bye:${reason}`, 0);
    this.teardownSocket();
  }

  /** 认证失败到需要重新输入账号的程度 */
  signedOut(reason: string): void {
    this.authenticated = false;
    this.setPhase('signedOut', reason, 0);
  }

  destroy(): void {
    this.destroyed = true;
    this.windowClear(this.retryTimer);
    this.stopPingLoop();
    this.teardownSocket();
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  private write(msg: ClientMsg): boolean {
    if (this.destroyed) return false;
    const socket = this.socket;
    if (!socket || socket.readyState !== 1 /* OPEN */) return false;
    const isAuthHandshake = msg.t === 'hello' || msg.t === 'login' || msg.t === 'register';
    if (!isAuthHandshake && !this.authenticated) return false;
    try {
      socket.send(JSON.stringify(msg));
      return true;
    } catch {
      // 写失败的 socket 已经不可信：关掉走重连，别继续往一个死管子里灌
      this.setPhase('connecting', 'write_failed', this.attempt);
      this.teardownSocket();
      this.scheduleReconnect();
      return false;
    }
  }

  private open(trigger: string): void {
    if (this.destroyed) return;
    this.teardownSocket();
    this.setPhase(this.attempt > 0 ? 'reconnecting' : 'connecting', trigger, this.attempt);
    let socket: SocketLike;
    try {
      socket = this.factory(this.url);
    } catch (error) {
      this.setPhase('offline', `connect_failed:${String(error)}`, this.attempt);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = (): void => {
      // TCP/WS 打开 ≠ 可玩：还服务端得认令牌、推世界。这一段时间保持 connecting。
      this.outstandingPingAt = 0;
      const claim = this.resumeClaim;
      const hello: ClientMsg = claim
        ? { t: 'hello', token: this.token.read(), resume: { worldId: claim.worldId, epoch: claim.epoch, seq: claim.seqOf() } }
        : { t: 'hello', token: this.token.read() };
      this.write(hello);
      this.openHook?.();
    };
    socket.onmessage = (event): void => this.receive(event.data);
    socket.onerror = (): void => {
      /* onerror 之后必进 onclose，交给 onClose 统一走退避，免得重试计数翻倍 */
    };
    socket.onclose = (closeEvent): void => this.onClose(closeEvent.code, closeEvent.reason);

    this.startPingLoop();
  }

  private receive(data: unknown): void {
    if (typeof data !== 'string') return; // 二进制帧不在协议里（M1 全 JSON）
    let msg: ServerMsg;
    try {
      msg = JSON.parse(data) as ServerMsg;
    } catch {
      console.warn('[net] 收到无法解析的帧，已忽略', data.slice(0, 80));
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;

    // 连接层的两件事自己消化，其余原样交给 remoteCore
    if (msg.t === 'pong') {
      this.observePong(msg.at);
    }
    if (msg.t === 'welcome') {
      this.authenticated = true;
      this.attempt = 0;
      this.setPhase('online', 'welcome', 0);
    }
    if (msg.t === 'authError') {
      // 带令牌进来却被拒 = 会话过期，需要重新输账号；清令牌免得每次重连都白跑一趟
      if (this.token.read() !== null) {
        this.forgetToken();
        this.signedOut('token_rejected');
      }
    }
    if (msg.t === 'bye') {
      this.authenticated = false;
      this.closedByServer(msg.reason);
    }
    this.handler(msg);
  }

  private observePong(at: number): void {
    const rtt = Math.max(0, Date.now() - at);
    // EMA：新样本占 1/3，既跟得上网络变化又不会被一个尖峰刷脸
    this.latencyMs = this.latencyMs === 0 ? rtt : Math.round(this.latencyMs * 0.67 + rtt * 0.33);
    this.outstandingPingAt = 0;
    this.publish();
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      const socket = this.socket;
      if (!socket || socket.readyState !== 1 || !this.authenticated) return;
      if (this.outstandingPingAt > 0 && Date.now() - this.outstandingPingAt > PING_TIMEOUT_MS) {
        // 哑连接：socket 还开着，但对端不再出货。主动关掉走重连，
        // 这比等浏览器自己发 close 快得多（移动网络下它可能永远不发）。
        this.outstandingPingAt = 0;
        this.setPhase('reconnecting', 'stalled', Math.max(1, this.attempt));
        this.teardownSocket();
        this.scheduleReconnect();
        return;
      }
      this.outstandingPingAt = Date.now();
      this.write({ t: 'ping', at: this.outstandingPingAt });
    }, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== 0) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
  }

  private onClose(code: number, reason: string): void {
    this.socket = null;
    this.authenticated = false;
    this.stopPingLoop();
    if (this.destroyed || this.refusedByServer) return;
    if (code === CLOSE_NORMAL && reason === 'shutdown') {
      this.setPhase('offline', 'server_shutdown', 0);
      return;
    }
    this.scheduleReconnect();
  }

  /**
   *  capped 指数退避 + 抖动。
   * 状态里同时带上第 N 次与"还有多少秒重试"，界面就能说"正在重连（第 3 次，5 秒后）"，
   * 而不是给玩家一个永远转圈的假 spinner。
   */
  private scheduleReconnect(): void {
    if (this.destroyed) return;
    this.attempt += 1;
    if (this.attempt > MAX_AUTO_ATTEMPTS) {
      this.setPhase('offline', 'retries_exhausted', MAX_AUTO_ATTEMPTS);
      return;
    }
    const raw = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * Math.pow(BACKOFF_FACTOR, this.attempt - 1));
    const jitter = 1 + (Math.random() * 2 - 1) * BACKOFF_JITTER;
    const delay = Math.max(120, Math.round(raw * jitter));
    this.setPhase('reconnecting', 'link_down', this.attempt, delay);
    this.windowClear(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.open('backoff'), delay);
  }

  private teardownSocket(): void {
    const socket = this.socket;
    if (!socket) return;
    this.socket = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      if (socket.readyState === 0 || socket.readyState === 1) socket.close(CLOSE_NORMAL, 'client');
    } catch {
      /* 已经死了，没什么可做的 */
    }
  }

  private windowClear(timer: number): void {
    if (timer !== 0) window.clearTimeout(timer);
  }

  private setPhase(phase: NetPhase, reason: string, attempt: number, retryInMs = 0): void {
    this.state = { ...this.state, phase, reason, attempt, retryInMs, latencyMs: this.latencyMs };
    this.publish();
  }

  private publish(): void {
    this.state = { ...this.state, latencyMs: this.latencyMs };
    this.notify(this.state);
  }
}
