/**
 * M1 服务端权威链路 E2E 探针（常驻回归，不是临时脚本）。
 * 覆盖：注册→登录→worldFull→点击→outcome→差量与 hud 频率→存档落盘→
 *       断线后只凭 welcome 给的 token 走 hello 自动回村。
 *
 * 用法：
 *   docker run -d --name eco-m1-pg -e POSTGRES_PASSWORD=devpw -e POSTGRES_DB=ecovillage -p 55432:5432 postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:devpw@127.0.0.1:55432/ecovillage PORT=6010 npx tsx src/server/net/index.ts
 *   npx tsx scripts/net-e2e.ts                        # 默认打 6010
 * 环境变量：ECO_WS_URL 覆盖地址，ECO_KEEP_DB=1 保留数据库容器不清理。
 */
import WebSocket from 'ws';

const URL = process.env.ECO_WS_URL ?? 'ws://127.0.0.1:6010/ws';
const USER = `probe_${(Date.now() % 100000).toString(36)}`;
const PASS = 'probe-password-1';
const TILE = 32;

type Row = { kind: string; bytes: number; note: string };
const rows: Row[] = [];
const hudTimes: number[] = [];
let token = '';
let firstSeed = 0;
let firstDay = 0;

let gotOutcome = false;
let gotAuto = false;
let savedHudLastAt = 0;

function bytes(msg: unknown): number {
  return Buffer.byteLength(JSON.stringify(msg), 'utf8');
}

function log(kind: string, msg: Record<string, unknown>): void {
  const b = bytes(msg);
  rows.push({ kind, bytes: b, note: summarize(msg) });
  console.log(`<< ${kind} ${b}B ${summarize(msg)}`);
}

function summarize(msg: Record<string, unknown>): string {
  switch (msg.t) {
    case 'welcome':
      return JSON.stringify(msg.session);
    case 'worldFull': {
      const snap = msg.snapshot as { clock?: { day?: number }; resources?: unknown[]; tiles?: unknown[] };
      return `seq=${msg.seq} seed=${msg.seed} tiles=${snap.tiles?.length ?? '-'} resources=${snap.resources?.length ?? '-'} day=${snap.clock?.day ?? '-'}`;
    }
    case 'hud': {
      const hud = msg.hud as { clock?: { day: number; hour: number; minute: number }; gold?: number; lastSavedAt?: number };
      savedHudLastAt = hud.lastSavedAt ?? 0;
      return `day=${hud.clock?.day} ${hud.clock?.hour}:${hud.clock?.minute} gold=${hud.gold} lastSavedAt=${hud.lastSavedAt}`;
    }
    case 'clock':
      return `day=${msg.day} ${msg.hour}:${msg.minute} season=${msg.season} weather=${msg.weather} temp=${msg.temperature}`;
    case 'outcome':
      return `op=${msg.op} ok=${msg.ok} toast=${JSON.stringify(msg.toast ?? null)} popup=${JSON.stringify(msg.popup ?? null)} sfx=${msg.sfx ?? '-'}`;
    case 'stateDiff': {
      const p = msg.patch as Record<string, unknown>;
      return `player=(${(p.player as { px: number; py: number }).px},${(p.player as { px: number; py: number }).py}) plants=${p.plants ? (p.plants as unknown[]).length : '-'} buildings=${p.buildings ? (p.buildings as unknown[]).length : '-'} resources=${p.resources ? (p.resources as unknown[]).length : '-'} animals=${p.animals ? (p.animals as unknown[]).length : '-'} npcs=${p.npcs ? (p.npcs as unknown[]).length : '-'}`;
    }
    case 'worldDiff':
      return `tiles=${(msg.tiles as unknown[]).length} first=${JSON.stringify((msg.tiles as unknown[])[0] ?? null)}`;
    case 'event':
      return `name=${msg.name} payload=${JSON.stringify(msg.payload ?? null)}`;
    case 'authError':
      return `code=${msg.code} message=${msg.message}`;
    case 'bye':
      return `reason=${msg.reason}`;
    case 'pong':
      return `at=${msg.at}`;
    default:
      return JSON.stringify(msg).slice(0, 120);
  }
}

function send(ws: WebSocket, msg: Record<string, unknown>): void {
  const b = bytes(msg);
  console.log(`>> ${JSON.stringify(msg).slice(0, 90)}  (${b}B)`);
  ws.send(JSON.stringify(msg));
}

function nearestResource(snapshot: Record<string, unknown>, px: number, py: number): { tx: number; ty: number } | null {
  const list = (snapshot.resources ?? []) as { tx: number; ty: number }[];
  let best: { tx: number; ty: number } | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const r of list) {
    const d = Math.hypot(r.tx * TILE - px, r.ty * TILE - py);
    if (d < bestD) {
      bestD = d;
      best = { tx: r.tx, ty: r.ty };
    }
  }
  return best;
}

async function connect(options: { deflate?: boolean } = {}): Promise<WebSocket> {
  const ws = new WebSocket(URL, { perMessageDeflate: options.deflate !== false });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

function waitFor(ws: WebSocket, predicate: (m: Record<string, unknown>) => boolean, timeoutMs: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待超时：${predicate.toString().slice(0, 40)}`)), timeoutMs);
    const onMessage = (raw: Buffer | string) => {
      const msg = JSON.parse(String(raw)) as Record<string, unknown>;
      if (msg.t === 'hud') hudTimes.push(Date.now());
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(msg);
      }
    };
    ws.on('message', onMessage);
  });
}

async function main(): Promise<void> {
  // ---- 1. 注册进世界
  const ws = await connect();
  console.log('open');
  const messagePump = (raw: Buffer | string) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    if (msg.t === 'hud') hudTimes.push(Date.now());
    if (msg.t !== 'welcome' && msg.t !== 'worldFull') log(String(msg.t), msg);
    if (msg.t === 'outcome' && msg.op === 'auto') gotAuto = true;
    if (msg.t === 'outcome' && msg.op !== 'saveNow') gotOutcome = true;
    if (msg.t === 'welcome') token = '';
  };
  ws.on('message', messagePump);

  send(ws, { t: 'register', user: USER, pass: PASS });
  const welcome = await waitFor(ws, (m) => m.t === 'welcome', 20_000);
  log('welcome', welcome);
  const full = await waitFor(ws, (m) => m.t === 'worldFull', 30_000);
  console.log("worldFull bytes", bytes(full));
  log('worldFull', full);
  firstSeed = Number(full.seed);
  const snap = full.snapshot as { clock: { day: number }; player: { px: number; py: number } };
  firstDay = snap.clock.day;

  // ---- 2. 畸形消息 / 越界 / 未知 id：都不能让服务端崩
  console.log('--- 恶意与畸形输入 ---');
  ws.send('not json at all');
  ws.send(JSON.stringify({ t: 'op', op: 'flyToMoon', args: [] }));
  ws.send(JSON.stringify({ t: 'op', op: 'sellItem', args: ['no_such_item', 5] }));
  ws.send(JSON.stringify({ t: 'eat', itemId: 'no_such_item' })); // 核心里这条会 throw，必须被白名单挡住
  ws.send(JSON.stringify({ t: 'action', tx: 99999, ty: -3 }));
  ws.send(JSON.stringify({ t: 'move', dx: Number.NaN, dy: 0, running: 'yes' }));
  ws.send(JSON.stringify({ t: 'fastForward', days: 9999 })); // 应被夹到 3

  // ---- 3. tap 最近的一棵树：够远应先走近，再自动补做（outcome op=auto）
  const target = nearestResource(snap, snap.player.px, snap.player.py);
  console.log(`--- tap 最近资源 ${JSON.stringify(target)}（玩家 tile ${Math.floor(snap.player.px / TILE)},${Math.floor(snap.player.py / TILE)}）---`);
  if (target) send(ws, { t: 'tap', tx: target.tx, ty: target.ty });

  // ---- 4. 观察 8 秒：hud 频率、clock、差量
  const observed: Record<string, number> = {};
  const counter = (raw: Buffer | string) => {
    const msg = JSON.parse(String(raw)) as { t: string };
    observed[msg.t] = (observed[msg.t] ?? 0) + 1;
  };
  ws.on('message', counter);
  send(ws, { t: 'ping', at: Date.now() });
  await new Promise((r) => setTimeout(r, 8_000));
  console.log('--- 8 秒观察 ---', JSON.stringify(observed), 'hud 条数=', hudTimes.length);
  if (target) send(ws, { t: 'tap', tx: target.tx, ty: target.ty });
  await new Promise((r) => setTimeout(r, 6_000));
  console.log('--- 再 6 秒 ---', JSON.stringify(observed), 'hud 条数=', hudTimes.length);

  // ---- 5. 手动存档 + 等 30 秒周期的自动落盘
  send(ws, { t: 'saveNow' });
  await new Promise((r) => setTimeout(r, 1_500));
  const worldId = (welcome.session as { worldId: string }).worldId;
  console.log(`worldId=${worldId} seed=${firstSeed} day0=${firstDay} gotOutcome=${gotOutcome} gotAuto=${gotAuto}`);
  await new Promise((r) => setTimeout(r, 32_000));
  console.log('hud.lastSavedAt=', savedHudLastAt, '（非 0 说明服务端已经落过盘）');

  // ---- 6. 断线重连：只凭 token 回来，世界必须还在、seed 必须一致
  console.log('--- 关闭第一条连接，用 token 重连 ---');
  ws.close();
  await new Promise((r) => setTimeout(r, 1_500));

  const ws2 = await connect();
  ws2.on('message', (raw: Buffer | string) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    log(`re:${msg.t}`, msg);
  });
  send(ws2, { t: 'login', user: USER, pass: PASS });
  const welcome2 = await waitFor(ws2, (m) => m.t === 'welcome', 20_000);
  const full2 = await waitFor(ws2, (m) => m.t === 'worldFull', 30_000);
  const snap2 = full2.snapshot as { clock: { day: number } };
  console.log(`重连(login)：seed 一致=${Number(full2.seed) === firstSeed} day ${firstDay} -> ${snap2.clock.day} worldFull ${bytes(full2)}B welcome=${JSON.stringify(welcome2.session)}`);
  ws2.close();

  // 断言 welcome 真的把令牌发下来了：这是"刷新页面自动回村"唯一的前提
  token = (welcome2.session as { token?: string }).token ?? '';
  console.log(`welcome 带回 token：${token.length > 20 ? '是（' + token.length + ' 字符）' : '否 —— 会话无法续期'}`);
  // 库内校验需要能直连数据库：dev 模式给 DATABASE_URL 就行；部署模式的 db 不对外开端口
  // （compose 里刻意不发布），那时改用 `docker exec ecovillage-db psql -U ecovillage -d ecovillage -c
  //  "SELECT octet_length(save_payload) FROM worlds"`。连不上就明确说跳过，别让它把整条探针打死。
  try {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 4_000 });
    const r = await pool.query<{ seed: string; bytes: number }>('SELECT seed, octet_length(save_payload) AS bytes FROM worlds');
    await pool.end();
    console.log('库里世界记录：', JSON.stringify(r.rows));
  } catch (error) {
    console.log('库里世界记录：跳过（DATABASE_URL 连不上：' + (error instanceof Error ? error.message : String(error)) + '）');
  }

  const ws3 = await connect();
  send(ws3, { t: 'hello', token });
  const welcome3 = await waitFor(ws3, (m) => m.t === 'welcome', 20_000);
  const full3 = await waitFor(ws3, (m) => m.t === 'worldFull', 30_000);
  console.log(`hello 重连成功：${JSON.stringify(welcome3.session)} seed 一致=${Number(full3.seed) === firstSeed} worldFull ${bytes(full3)}B`);
  ws3.close();

  // ---- 链路真实字节
  // ws 在派发 message 事件之前就把压缩帧解压了，所以"到底走了多少网线"只能读 socket 计数。
  // 这个数字决定 worldFull（裸 1.7 MB）该怎么瘦：压缩已经够省就先不动协议，
  // 不省才值得做"客户端按 seed 自生成 + 服务端只发差量"那套改造。
  const socketRead = (w: WebSocket): number =>
    (w as unknown as { _socket?: { bytesRead?: number } })._socket?.bytesRead ?? 0;
  const wireOf = async (deflate: boolean): Promise<{ wire: number; plain: number; head: number }> => {
    const w = await connect({ deflate });
    const before = socketRead(w);
    send(w, { t: 'login', user: USER, pass: PASS });
    const full = await waitFor(w, (m) => m.t === 'worldFull', 30_000);
    const after = socketRead(w);
    w.close();
    return { wire: Math.max(0, after - before), plain: bytes(full), head: String(full.t).length };
  };
  const onWire = await wireOf(true);
  const offWire = await wireOf(false);
  if (onWire.wire === 0 || offWire.wire === 0) {
    console.log('链路字节量不到（socket 计数为 0）——这条测量本身失败，别当成"压缩够用"');
  } else {
    console.log(
      `worldFull 链路实测：开压缩 ${onWire.wire} B、关压缩 ${offWire.wire} B、解出来的裸 JSON ${onWire.plain} B ` +
        `→ 压缩省了 ${(100 - (100 * onWire.wire) / offWire.wire).toFixed(1)}%`
    );
  }

  console.log('=== 消息尺寸汇总（去重取每种第一条）===');
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.kind)) continue;
    seen.add(row.kind);
    console.log(`${row.kind.padEnd(12)} ${String(row.bytes).padStart(7)}B  ${row.note.slice(0, 150)}`);
  }
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('探针失败：', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
