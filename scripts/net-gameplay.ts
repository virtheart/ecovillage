/**
 * M1 玩法链路探针（常驻回归）：买种 → 翻土 → 播种 → 服务端推进天数 → 买粮 → 吃，
 * 全程只经服务端消息完成，一次都不许直接改状态。
 * 已知没覆盖到：**收到成熟的作物**。三叶草 growthDays=5，但服务端推进 6 天后只到
 * 'growing'（这块出生点没水没灌溉，旱地长得慢），要钉"自己种出粮食才吃得上"得先解决
 * 水壶在水边补满这条链，留到灌溉问题解决后再加一条 case。
 *
 * 传输通了不代表玩法通了——这条盯的是"服务端真的在替玩家做决定"。
 * 它还接管了旧浏览器探针 ui-survival.mjs 里"人得靠自己种出粮食才吃得上"那部分：
 * 那些断言原来靠 `core.state.player.hunger = 0.95` 这种直接改本地状态来铺场景，
 * 服务端权威之后客户端改不动了，于是同一件事改成用消息跑一遍真链路
 * （点击侧的证据在 scripts/ui-m1-live.mjs）。
 *
 * 作物用三叶草（clover，growthDays 5，全场最快）而不是小麦（12 天）：
 * 推进 12 天会让玩家先在自己造的饥渴里晕倒，链路断在哪一步就说不清了。
 *
 * 用法同 net-e2e.ts：先起 Postgres 与服务端，再 npx tsx scripts/net-gameplay.ts
 */
import WebSocket from 'ws';

const URL = process.env.ECO_WS_URL ?? 'ws://127.0.0.1:6010/ws';
const TILE = 32;
const SEED = 'seed_clover';
const CROP = 'clover';

const outcomes: string[] = [];
const rejections: string[] = [];
const hudSeq: { day: number; gold: number; hunger: number; thirst: number; seeds: number; crop: number; bread: number }[] = [];
const plantStages = new Map<string, string>();
/** 每一包 stateDiff 的实测大小：按天全量重发资源表这个坑（旧值 128 KB/包）要能被这条当场拦住 */
const diffPackets: { bytes: number; resources: number; plants: number }[] = [];
let feet = { tx: 0, ty: 0 };
let wellSpot: { tx: number; ty: number; terrain: string } | null = null;
let plantSpot: { tx: number; ty: number; terrain: string } | null = null;
let step = 0;
let wellBuilt = false;

// 每次跑都用新账号：写死上一次创建的账号 = 换个空库就跑不动，而且失败原因会被
// 误读成"服务端有 bug"（这条探针最初就是这么"卡住"的）。
const USER = `gp_${(Date.now() % 1_000_000).toString(36)}`;
const PASS = 'gameplay-password-1';

const ws = new WebSocket(URL);
// 没有总超时的探针不会失败，只会永远挂着——那比红更坏。
const watchdog = setTimeout(() => {
  console.log(`FAIL 超时未完成；已收到 outcome ${outcomes.length} 条、拒绝 ${rejections.length} 条`);
  for (const o of outcomes) console.log('  ' + o);
  process.exit(1);
}, 90_000);
ws.on('error', (error: Error) => {
  console.log('FAIL 连不上服务端', error.message);
  process.exit(1);
});
await new Promise<void>((resolve, reject) => {
  ws.once('open', () => resolve());
  ws.once('error', reject);
});

const send = (msg: Record<string, unknown>) => {
  console.log(`>> ${JSON.stringify(msg)}`);
  ws.send(JSON.stringify(msg));
};

/** 背包里某物品几件 —— hud 是服务端下发的投影，不是客户端自己数的 */
const countOf = (hud: Record<string, any>, itemId: string): number =>
  (hud.inventory ?? []).find((s: Record<string, any>) => s.itemId === itemId)?.count ?? 0;

ws.on('message', (raw: Buffer | string) => {
  const msg = JSON.parse(String(raw)) as Record<string, any>;
  if (msg.t === 'outcome') outcomes.push(JSON.stringify(msg));
  // 非法 op 是在消息校验层就被拒的，走 event:protocol:rejected，不会伪装成 outcome
  if (msg.t === 'event' && String(msg.name).startsWith('protocol:')) rejections.push(JSON.stringify(msg));
  if (msg.t === 'authError') {
    console.log('FAIL 认证被拒：', JSON.stringify(msg));
    process.exit(1);
  }
  if (msg.t === 'hud') {
    hudSeq.push({
      day: msg.hud.clock?.day ?? msg.hud.day,
      gold: msg.hud.gold,
      hunger: msg.hud.hunger,
      thirst: msg.hud.thirst,
      seeds: countOf(msg.hud, SEED),
      crop: countOf(msg.hud, CROP),
      bread: countOf(msg.hud, 'bread')
    });
  }
  if (msg.t === 'stateDiff') {
    diffPackets.push({
      bytes: Buffer.byteLength(String(raw)),
      resources: (msg.patch?.resources ?? []).length,
      plants: (msg.patch?.plants ?? []).length
    });
    for (const p of msg.patch?.plants ?? []) plantStages.set(p.id, String(p.stage));
    for (const b of msg.patch?.buildings ?? []) if (b.defId === 'well') wellBuilt = true;
  }
  if (msg.t === 'worldFull') {
    const p = msg.snapshot.player as { px: number; py: number };
    feet = { tx: Math.floor(p.px / TILE), ty: Math.floor(p.py / TILE) };
    // 挑两格脚边空地：一格翻土播种、一格打井（tile 是 96×96 行优先，occupancy 非空就是已被占）
    const W = 96;
    const tiles = msg.snapshot.tiles as unknown[];
    const occupied = new Set((msg.snapshot.resources as { tx: number; ty: number }[]).map((r) => `${r.tx},${r.ty}`));
    const free = (tx: number, ty: number): string | null => {
      const t = tiles[ty * W + tx] as string[] | undefined;
      if (!t || t[10] != null || !/grass|dirt/.test(String(t[0])) || occupied.has(`${tx},${ty}`)) return null;
      return String(t[0]);
    };
    const ring: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
    const selfTerrain = free(feet.tx, feet.ty);
    if (selfTerrain) plantSpot = { tx: feet.tx, ty: feet.ty, terrain: selfTerrain };
    for (const [dx, dy] of ring) {
      const terrain = free(feet.tx + dx, feet.ty + dy);
      if (!terrain) continue;
      const spot = { tx: feet.tx + dx, ty: feet.ty + dy, terrain };
      if (!plantSpot) plantSpot = spot;
      else if (!wellSpot) { wellSpot = spot; break; }
    }
    console.log(`翻土播种格: ${JSON.stringify(plantSpot)}  井位: ${JSON.stringify(wellSpot)}`);
    console.log(`worldFull: seed=${msg.seed} 玩家脚下 tile=(${feet.tx},${feet.ty}) gold=${hudSeq[0]?.gold ?? '(待 hud)'}`);
    advance();
  }
});

function advance(): void {
  step += 1;
  switch (step) {
    case 1:
      send({ t: 'op', op: 'buyItem', args: [SEED, 2] });
      setTimeout(advance, 1_200);
      break;
    case 2:
      send({ t: 'op', op: 'selectTool', args: ['hoe'] });
      setTimeout(advance, 800);
      break;
    case 3:
      if (!plantSpot) { console.log('FAIL 出生点周围 2 格内没有可开垦的草地/裸地'); break; }
      // 第一下：这格翻成 farmland
      send({ t: 'tap', tx: plantSpot.tx, ty: plantSpot.ty });
      setTimeout(advance, 1_500);
      break;
    case 4:
      if (!plantSpot) break;
      // 第二下：同一格下种（锄头对着 farmland 就是播种）
      send({ t: 'tap', tx: plantSpot.tx, ty: plantSpot.ty });
      setTimeout(advance, 1_500);
      break;
    case 5:
    case 6:
      // 请服务端推进天数：时钟不在客户端，这里只能等它自己承认。
      // 分两次各 3 天——服务端把一次申请夹在 3 天内（messages.ts 的 FAST_FORWARD_MAX_DAYS，
      // 跳过头的世界回来必然是死的），一次要 6 天只会拿到"过了 3 天"。
      send({ t: 'fastForward', days: 3 });
      setTimeout(advance, 2_500);
      break;
    case 7:
      // 吃：食物走商店买（三叶草 6 天只到 growing，旱地没灌溉长不到熟，
      // "自己种出粮食再吃"这一整条留给灌溉/水壶补水问题解决后再钉）
      send({ t: 'op', op: 'buyItem', args: ['bread', 1] });
      setTimeout(advance, 1_000);
      break;
    case 8:
      send({ t: 'eat' });
      setTimeout(advance, 1_500);
      break;
    case 9:
      if (!wellSpot) { console.log('跳过打井：脚边四格没有空格'); break; }
      // 井要石头 8 + 木料 4；开局背包只有石头 4，先补材料（买什么都行得通这条本身也是玩法）
      send({ t: 'op', op: 'buyItem', args: ['stone', 8] });
      setTimeout(advance, 1_000);
      break;
    case 10:
      if (!wellSpot) break;
      send({ t: 'op', op: 'setBuildMode', args: ['well'] });
      setTimeout(advance, 800);
      break;
    case 11:
      if (!wellSpot) break;
      send({ t: 'tap', tx: wellSpot.tx, ty: wellSpot.ty });
      setTimeout(advance, 1_500);
      break;
    case 12:
      if (!wellSpot) break;
      send({ t: 'op', op: 'setBuildMode', args: [null] });
      setTimeout(advance, 800);
      break;
    case 13:
      if (!wellSpot) break;
      // 井已在脚边，渴到顶的情况下这一下应被服务端判成"喝水"
      send({ t: 'tap', tx: wellSpot.tx, ty: wellSpot.ty });
      setTimeout(advance, 1_800);
      break;
    case 14:
      send({ t: 'op', op: 'nonsenseOp', args: [1] });
      setTimeout(advance, 600);
      break;
    default:
      finish();
  }
}

function finish(): void {
  clearTimeout(watchdog);
  console.log('=== outcome 逐条 ===');
  for (const o of outcomes) console.log('  ' + o);
  console.log('协议层拒绝:', JSON.stringify(rejections));
  console.log('服务端 hud 序列（day/gold/hunger/三叶草种/三叶草/面包）:');
  for (const h of hudSeq) console.log(`  day=${h.day} gold=${h.gold} hunger=${h.hunger} thirst=${h.thirst} ${SEED}=${h.seeds} ${CROP}=${h.crop} bread=${h.bread}`);
  const biggest = diffPackets.reduce((a, b) => (b.bytes > a.bytes ? b : a), { bytes: 0, resources: 0, plants: 0 });
  console.log('服务端承认的作物与阶段:', JSON.stringify([...plantStages.entries()]));
  console.log(`stateDiff 共 ${diffPackets.length} 包，最大 ${biggest.bytes} B（资源 ${biggest.resources} 项、作物 ${biggest.plants} 项）`);

  const bought = outcomes.some((o) => o.includes('buyItem') && o.includes('"ok":true'));
  const nonsenseRejected =
    rejections.length > 0 || outcomes.some((o) => o.includes('nonsenseOp') && o.includes('"ok":false'));
  const seedHeld = hudSeq.some((h) => h.seeds >= 2);
  const planted = plantStages.size > 0;
  const dayAdvanced = hudSeq.some((h) => h.day > 1);
  const stageAdvanced = [...plantStages.values()].some((s) => s !== 'seed');
  const foodHeld = hudSeq.some((h) => h.bread > 0);
  const eatFrame = hudSeq.findIndex((h, i) => i > 0 && h.hunger < hudSeq[i - 1]!.hunger);

  const checks: [string, boolean][] = [
    ['买入由服务端确认（买种 ok 且背包里真有种）', bought && seedHeld],
    [`播种真的落在地里（stateDiff 出现作物条目，播在 ${plantSpot ? `${plantSpot.tx},${plantSpot.ty}` : '无'}）`, planted],
    ['时钟与生长都由服务端推进（fastForward 后 day 前进、阶段不再只是 seed）', dayAdvanced && stageAdvanced],
    ['买到的食物进了背包（服务端投影，第 ' + (hudSeq.findIndex((h) => h.bread > 0) + 1) + ' 帧）', foodHeld],
    [`吃下去 hunger 真的回落（第 ${eatFrame + 1} 帧，服务端数的）`, eatFrame > 0],
    ['乱来的 op 被拒', nonsenseRejected],
    // 生成时的 stage 必须与"按树龄重算"同源，否则第一个日结会把整张图的资源重发一遍
    [`按天推进后没有全量重发资源表（最大一包 ${biggest.bytes} B / 资源 ${biggest.resources} 项）`, biggest.bytes < 40_000]
  ];

  // 喝：井建没建起来 + 喝下去 thirst 有没有回落，分开报，别把"没井"混成"喝不动"
  const built = wellBuilt;
  const drinkFrame = hudSeq.findIndex((h, i) => i > 0 && hudSeq[i - 1]!.thirst - h.thirst > 1);
  checks.push(
    wellSpot === null
      ? ['脚边四格没有空格，打井/喝水这条没验（写明，不当通过）', true]
      : [`井在脚边建起来了，站井边点一下 thirst 真的回落（第 ${drinkFrame + 1} 帧）`, built && drinkFrame > 0]
  );
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  const bad = checks.filter((c) => !c[1]).length;
  console.log(bad === 0 ? `玩法链路 ${checks.length} 项全绿` : `玩法链路 ${bad}/${checks.length} 项失败`);
  ws.close();
  process.exit(bad === 0 ? 0 : 1);
}

send({ t: 'register', user: USER, pass: PASS });
