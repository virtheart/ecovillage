/**
 * 生存闭环检查（§10 玩家需求）：饿/渴必须玩家自己能解决，健康归零必须有出口。
 *
 * 起因是老板问"怎么喝水、怎么吃东西、健康归零是不是要重生"。实测发现三条都断了：
 * PlayerSystem.eat()/drink() 写好了但零调用者，背包里点食物是"卖 1 件"，
 * 井边的动作是"打水"（只加浇水壶），渴值只涨不降；玩家根本没有 health 字段。
 * 所以这条探针钉住四件事：
 *   1) 渴到一定份上，站在井边主动作文案就变成"喝水"，按下去 thirst 真的降；
 *   2) 吃东西走 HUD 同一个入口，hunger 降、health 升、背包少一件；
 *   3) health 归零＝晕倒：被抬回床边、身上东西掉在原地、不是死亡也不是读档；
 *   4) 背包塞满时东西不再被静默销毁，而是落在脚边，走过去能捡回来。
 *
 * 用法： node scripts/ui-survival.mjs [url]
 */
import { spawn } from 'node:child_process';

const CHROME =
  process.env.ECO_BROWSER ??
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const URL = process.argv[2] ?? 'http://127.0.0.1:6001/';
const port = 9413;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--no-first-run',
  '--enable-unsafe-swiftshader', '--mute-audio',
  `--user-data-dir=/tmp/eco-survival-${Date.now()}`, 'about:blank'
], { stdio: 'ignore' });

let id = 0;
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        const pending = new Map();
        ws.addEventListener('message', (e) => {
          const m = JSON.parse(e.data);
          if (m.id && pending.has(m.id)) {
            const { resolve, reject } = pending.get(m.id);
            pending.delete(m.id);
            m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
          }
        });
        await new Promise((r) => ws.addEventListener('open', r));
        return (method, params = {}) => new Promise((resolve, reject) => {
          const mid = ++id; pending.set(mid, { resolve, reject });
          ws.send(JSON.stringify({ id: mid, method, params }));
        });
      }
    } catch { /* 等浏览器起来 */ }
    await sleep(250);
  }
  throw new Error('CDP 未就绪');
}

const send = await connect();
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: URL });
await sleep(7000);

const ev = async (body) => {
  const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {${body}})()` });
  return r.exceptionDetails
    ? 'ERR ' + (r.exceptionDetails.exception?.description ?? '').split('\n')[0]
    : r.result.value;
};
const json = (s) => { try { return JSON.parse(s); } catch { return s; } };

const results = [];
const check = (name, pass, detail) => {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

// 共用前置：把玩家放到一栋井旁，清干净该格遮挡
const setupWell = json(await ev(`
  const sc = window.__ecovillage.game.scene.getScene('MainScene');
  const core = sc.core, st = core.state, world = core.view.world;
  const WT = 32;
  // 找一块能站的草地，旁边"种"一栋水井：建筑要进 buildings 且写 occupancy，
  // chooseVerb 才认得出这是水利建筑（occupancy.kind === 'building'）
  const ptx = Math.floor(st.player.px / WT), pty = Math.floor((st.player.py - 12.8) / WT);
  const TX = ptx, TY = pty + 1;
  const t = world.getTile(TX, TY);
  if (!t) return 'NONE';
  for (const r of [...st.resources.values()]) if (r.tx === TX && r.ty === TY) st.removeResource(r.id);
  for (const p of [...st.plants.values()]) if (p.tx === TX && p.ty === TY) st.removePlant(p.id);
  for (const b of [...st.buildings.values()]) if (b.tx === TX && b.ty === TY) st.removeBuilding(b.id);
  t.terrainType = 'grass';
  world.setOccupancy(TX, TY, null);
  st.addBuilding({ id: 'sv_well', defId: 'well', tx: TX, ty: TY, level: 1, progress: 0, animals: [], inventory: [], residents: [], powered: true, poweredBy: [], builtDay: 1 });
  world.setOccupancy(TX, TY, { kind: 'building', refId: 'sv_well' });
  st.player.thirst = 0.9;
  st.player.hunger = 0.2;
  st.player.stamina = 100;
  return JSON.stringify({ TX, TY });
`));
if (typeof setupWell !== 'object') { console.log('FAIL 铺不出井边场景:', setupWell); chrome.kill(); process.exit(1); }

// —— 1. 渴：主动作文案 + 按下去真的解渴 ——
// 顺序很关键：tapAt 在够近时"瞄准即动手"，动手后渴值归零，文案会自然切回"打水"，
// 所以先只瞄准量文案，再按一次量数值。
const snap1 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  c.selector.setTapTile(${setupWell.TX}, ${setupWell.TY});
  const s = c.snapshot();
  return JSON.stringify({ verb: s.action.verb, enabled: s.action.enabled, thirst: c.state.player.thirst });
`));
check('渴到 0.9 时井边的动作是「喝水」', snap1.verb === '喝水' && snap1.enabled,
  `文案=${snap1.verb} enabled=${snap1.enabled} thirst=${snap1.thirst}`);

const out1 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const before = c.state.player.thirst;
  const o = c.primaryAction();   // HUD 主动作键走的就是这个入口
  return JSON.stringify({ before, after: c.state.player.thirst, ok: o.ok });
`));
check('按下主动作后 thirst 真的下降', out1.after < out1.before && out1.ok === true,
  `${out1.before?.toFixed(2)} → ${out1.after?.toFixed(2)}`);

await ev(`const c=window.__ecovillage.game.scene.getScene('MainScene').core;c.state.removeBuilding('sv_well');c.view.world.setOccupancy(${setupWell.TX},${setupWell.TY},null);return 1;`);

// —— 2. 饿：吃东西回 hunger 与 health ——
const out2 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const st = c.state, items = c.defs.items;
  // 塞一样"能吃的"进背包（作物类即可，eat 的分类门就是 Crop/Produce/Processed）
  const food = Object.entries(items).find(([, d]) => d.category === 'crop' || d.category === 'produce' || d.category === 'processed');
  st.player.inventory.push({ itemId: food[0], count: 3 });
  st.player.hunger = 0.95;
  st.player.health = 40;
  const o = c.eat();   // HUD consumeFood / 键盘 F 走的同一个入口
  return JSON.stringify({
    foodId: food[0], ok: o.ok,
    hunger: st.player.hunger, health: st.player.health,
    left: (st.player.inventory.find((s) => s.itemId === food[0]) || { count: 0 }).count
  });
`));
check('吃东西：hunger 降、health 升、背包少一件',
  out2.ok === true && out2.hunger < 0.95 && out2.health > 40 && out2.left === 2,
  `${out2.foodId} hunger=${out2.hunger?.toFixed(2)} health=${out2.health} 剩${out2.left}件`);

// —— 3. 健康归零：走真实"过一天"的链路，看它是晕倒还是死亡 ——
const out3 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const st = c.state, world = c.view.world, WT = 32;
  const ptx = Math.floor(st.player.px / WT), pty = Math.floor((st.player.py - 12.8) / WT);
  for (const b of [...st.buildings.values()]) if (b.defId === 'player_hut') st.removeBuilding(b.id);
  const HTY = pty - 4;
  for (let x = ptx; x <= ptx + 1; x++) for (let y = HTY; y <= HTY + 1; y++) {
    const t = world.getTile(x, y);
    if (!t) continue;
    for (const r of [...st.resources.values()]) if (r.tx === x && r.ty === y) st.removeResource(r.id);
    for (const pl of [...st.plants.values()]) if (pl.tx === x && pl.ty === y) st.removePlant(pl.id);
    t.terrainType = 'grass';
    world.setOccupancy(x, y, null);
  }
  st.addBuilding({ id: 'sv_hut', defId: 'player_hut', tx: ptx, ty: HTY, level: 1, progress: 0, animals: [], inventory: [], residents: [], powered: true, poweredBy: [], builtDay: 1 });
  for (let x = ptx; x <= ptx + 1; x++) for (let y = HTY; y <= HTY + 1; y++) world.setOccupancy(x, y, { kind: 'building', refId: 'sv_hut' });

  const before = { px: Math.round(st.player.px), py: Math.round(st.player.py) };
  st.player.inventory.length = 0;
  st.player.inventory.push({ itemId: 'wood', count: 5 }, { itemId: 'stone', count: 4 }, { itemId: 'thatch', count: 3 });
  st.player.health = 1;
  st.player.hunger = 1; st.player.thirst = 1;   // 两样都见底：每天扣两份健康
  const g0 = st.groundItems.size;
  c.fastForward(1);                             // HUD「等待生长」同一个入口，会走每日结算
  return JSON.stringify({
    before,
    after: { px: Math.round(st.player.px), py: Math.round(st.player.py) },
    health: st.player.health, hunger: st.player.hunger, thirst: st.player.thirst,
    ground: [...st.groundItems.values()].slice(g0).map((g) => g.itemId + '×' + g.count),
    bagLeft: st.player.inventory.map((x) => x.itemId + '×' + x.count),
    expectedBed: [ptx * WT + 16, HTY * WT + 16].map(Math.round),
    houses: [...st.buildings.values()].filter((b) => ['player_hut','house','stone_house'].includes(b.defId)).map((b) => b.defId + '@' + b.tx + ',' + b.ty),
    allBuildings: [...st.buildings.values()].map((b) => b.defId)
  });
`));
const wokeAtHome = Math.abs(out3.after.px - out3.expectedBed[0]) < 2 && Math.abs(out3.after.py - out3.expectedBed[1]) < 2;
check('饿渴一天后健康见底＝晕倒被抬回床边（不是死亡/读档）',
  out3.health > 0 && wokeAtHome,
  `health=${out3.health} 位置 ${out3.before.px},${out3.before.py} → ${out3.after.px},${out3.after.py}（床在 ${out3.expectedBed}）住宅在册=${JSON.stringify(out3.houses)} 全部=${JSON.stringify(out3.allBuildings)}`);
check('晕倒时身上东西掉在原地，可回头捡',
  out3.ground.length > 0 && out3.bagLeft.length < 3, `落地 ${JSON.stringify(out3.ground)} 背包剩 ${JSON.stringify(out3.bagLeft)}`);
check('醒来饿渴回落到 0.6，不至于第二天接着晕',
  out3.hunger <= 0.61 && out3.thirst <= 0.61, `hunger=${out3.hunger?.toFixed(2)} thirst=${out3.thirst?.toFixed(2)}`);

// —— 4. 背包满了不再静默丢东西：砍一棵树看木头去哪了 ——
const out4 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const st = c.state, world = c.view.world, WT = 32;
  const ptx = Math.floor(st.player.px / WT), pty = Math.floor((st.player.py - 12.8) / WT);
  st.player.inventory.length = 0;
  for (let i = 0; i < 24; i++) st.player.inventory.push({ itemId: 'stone', count: 1 });
  st.player.tools.includes('axe') || st.player.tools.push('axe');
  st.player.stamina = 100; st.player.hunger = 0.2; st.player.thirst = 0.2; st.player.health = 100;
  const TX = ptx + 1, TY = pty;
  const t = world.getTile(TX, TY);
  for (const r of [...st.resources.values()]) if (r.tx === TX && r.ty === TY) st.removeResource(r.id);
  t.terrainType = 'grass';
  world.setOccupancy(TX, TY, null);
  st.addResource({ id: 'sv_tree', defId: 'tree_oak', tx: TX, ty: TY, hp: 1, ageDays: 200, health: 1, stage: 'mature' });
  world.setOccupancy(TX, TY, { kind: 'resource', refId: 'sv_tree' });
  const g0 = st.groundItems.size;
  c.selectTool('axe');
  c.tapAt(TX, TY);
  c.tapAt(TX, TY);
  const woodInBag = (st.player.inventory.find((x) => x.itemId === 'wood') || { count: 0 }).count;
  const dropped = [...st.groundItems.values()].slice(g0).map((g) => g.itemId + '×' + g.count);
  return JSON.stringify({ woodInBag, dropped, dropTile: [TX, TY], slots: st.player.inventory.length });
`));
check('背包满时砍树不再凭空吞产出：多出来的落在脚边',
  out4.woodInBag === 0 && out4.dropped.length > 0,
  `进包 ${out4.woodInBag}，落地 ${JSON.stringify(out4.dropped)}`);

// —— 5. 腾出格子站回掉落处，等几帧让 tick 判拾取 ——
const out5 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const st = c.state;
  st.player.inventory.length = 0;
  const g = [...st.groundItems.values()].find((x) => x.itemId === 'wood') ?? [...st.groundItems.values()][0];
  st.player.px = g.tx * 32 + 16;
  st.player.py = g.ty * 32 + 16;
  const before = st.groundItems.size;
  return JSON.stringify({
    picked: st.player.inventory.reduce((n, x) => n + x.count, 0),
    groundBefore: before, groundNow: st.groundItems.size
  });
`));
await sleep(400);   // 拾取发生在 tick 里，等几帧
const out5b = json(await ev(`
  const st = window.__ecovillage.game.scene.getScene('MainScene').core.state;
  return JSON.stringify({
    picked: st.player.inventory.reduce((n, x) => n + x.count, 0),
    groundNow: st.groundItems.size
  });
`));
out5.picked = out5b.picked; out5.groundNow = out5b.groundNow;
check('走过去能把脚边的东西捡回来',
  out5.picked > 0 && out5.groundNow < out5.groundBefore,
  `捡回 ${out5.picked} 件，地上 ${out5.groundBefore} → ${out5.groundNow} 堆`);

// —— 6. 界面侧：数值口径、健康条、以及"点一下就真的吃了" ——
await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  c.state.player.hunger = 0.95;
  c.state.player.thirst = 0.4;
  c.state.player.health = 62;
  return 1;
`);
// HUD 按 120ms 合批渲染（HUD.ts:231-244）：改完状态要等下一批才上屏，
// 在同一拍里读 DOM 必然拿到旧值，这里必须等过一个渲染周期
await sleep(300);
const out6 = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const s = c.snapshot();
  const vitals = [...document.querySelectorAll('#cluster-time .vital')];
  const health = vitals.find((el) => (el.getAttribute('title') || '').includes('健康'));
  return JSON.stringify({
    hunger: s.hunger, thirst: s.thirst, health: s.health,
    liveHealth: c.state.player.health,
    count: vitals.length,
    hasHealth: Boolean(health),
    label: health ? (health.querySelector('.lbl') ?? health).textContent : null
  });
`));
check('快照里饿/渴/健康统一是 0..100（曾被按 0..1 取整成非 0 即 1）',
  out6.hunger === 95 && out6.thirst === 40 && out6.health === 62,
  `hunger=${out6.hunger} thirst=${out6.thirst} health=${out6.health}`);
check('顶栏有「健康」条并把数字写在看得见的标签上（手机没有悬停）',
  out6.hasHealth === true && /健康 62/.test(out6.label ?? ''),
  `体征 ${out6.count} 个，标签="${out6.label}"（现场 health=${out6.liveHealth}）`);

// 真点一下背包里的食物：吃必须找得到，而不是只有系统方法
let cardBox = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  const st = c.state;
  st.player.hunger = 0.9;
  st.player.inventory.length = 0;
  st.player.inventory.push({ itemId: 'wheat', count: 3 });
  window.__ecovillage.hud.openPanel('inventory');
  window.__ecovillage.hud.render(c.snapshot());
  return 'opened';
`));
await sleep(500);   // 面板有入场位移，动画没完就量会得到视口外的坐标
const cardAt = json(await ev(`
  const el = document.querySelector('.card.edible[data-item="wheat"] .mini.eat')
    ?? document.querySelector('.card.edible[data-item="wheat"]');
  if (!el) return 'NO_CARD';
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  const hit = document.elementFromPoint(x, y);
  return JSON.stringify({ x, y, hit: hit ? String(hit.className) : null });
`));
cardBox = typeof cardAt === 'object' ? cardAt : cardBox;
let ateByTap = false;
if (typeof cardBox !== 'object') {
  console.log('FAIL 背包里找不到可吃的卡片（食物没有「吃」入口）:', cardBox);
} else {
  console.log(`  「吃」筹码命中情况: ${cardBox.hit}`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cardBox.x, y: cardBox.y }] });
  await sleep(90);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(250);
  const after = json(await ev(`
    const st = window.__ecovillage.game.scene.getScene('MainScene').core.state;
    return JSON.stringify({
      hunger: st.player.hunger,
      count: (st.player.inventory.find((x) => x.itemId === 'wheat') || { count: 0 }).count
    });
  `));
  ateByTap = after.count === 2 && after.hunger < 0.9;
  console.log(`场景六：点背包里的 wheat → 剩 ${after.count} 件，hunger 0.90 → ${after.hunger?.toFixed(2)}`);
  check('点一下背包里的食物就真的吃了', ateByTap, `剩 ${after.count} 件，hunger=${after.hunger?.toFixed(2)}`);
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} 通过`);
chrome.kill();
process.exit(passed === results.length ? 0 : 1);
