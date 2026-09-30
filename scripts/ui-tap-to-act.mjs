/**
 * 触屏"一次点击办完一件事"检查（真实 touch 事件，不碰任何游戏 API）：
 *
 * 场景一：点几格外的一块草地 —— 玩家应自己走过去并把土翻了，
 *         不需要玩家再点一次主动作键。这是"点翻土没反应"的后半段：
 *         按钮文案修好后，过远仍然只回一句"先走近一点"，对触屏等于要操作两遍。
 * 场景二：点脚边的一棵树 —— 一次点击只许砍一斧，防止点选被两处监听器各响应一次。
 * 场景三：在摇杆热区里推一把 —— 这是手势不是点击，不该顺手干一件活。
 * 场景四：建造模式下点一格 —— 一次点击只放一段路，别白吃一份材料。
 *
 * 三条合起来才盖住用户报的"点翻土没反应"：热区有 52vw×168px，正好压在拇指最
 * 够得着的地方，整块吞掉触点就等于点地面没反应；放开触点后又得确认摇杆没被误触。
 *
 * 用法： node scripts/ui-tap-to-act.mjs [url]
 */
import { spawn } from 'node:child_process';

// 浏览器可执行文件：优先环境变量，其次 Playwright 缓存里的 headless shell
const CHROME =
  process.env.ECO_BROWSER ??
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const URL = process.argv[2] ?? 'http://127.0.0.1:6001/';
const port = 9412;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--no-first-run',
  '--enable-unsafe-swiftshader', '--mute-audio',
  `--user-data-dir=/tmp/eco-taptoact-${Date.now()}`, 'about:blank'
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
  return r.exceptionDetails ? 'ERR ' + r.exceptionDetails.exception?.description?.split('\n')[0] : r.result.value;
};

// 真实触屏一次：手指按下再抬起，中间不做任何 API 调用
async function tap(sx, sy) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
  await sleep(90);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(120);
}

const jsonOr = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

/**
 * 场景一：往脚下铺一条干净草地走廊，取屏幕内最远的一格当目标。
 * 自己去生成的世界里"找一块合适的空地"会让每次跑的结论都不一样（换种子就找不到），
 * 而这条链路要验的本来就只有"够不够走近 + 到位后做不做"，与地形随机性无关。
 */
const spot = jsonOr(await ev(`
  const sc = window.__ecovillage.game.scene.getScene('MainScene');
  const core = sc.core, st = core.state, world = core.view.world, cam = sc.cameras.main;
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  const clear = (tx, ty, asGrass) => {
    for (const r of [...st.resources.values()]) if (r.tx === tx && r.ty === ty) st.removeResource(r.id);
    for (const p of [...st.plants.values()]) if (p.tx === tx && p.ty === ty) st.removePlant(p.id);
    for (const b of [...st.buildings.values()]) if (b.tx === tx && b.ty === ty) st.removeBuilding(b.id);
    const t = world.getTile(tx, ty);
    if (!t) return false;
    if (asGrass) t.terrainType = 'grass';
    world.setOccupancy(tx, ty, null);
    return true;
  };
  // 出生点随机，走廊可能往哪边都贴边：两个方向都试，越界就换
  for (let d = 6; d >= 3; d--) {
    for (const dir of [1, -1]) {
      const TY = PT.ty + dir * d;
      let ok = true;
      const lo = Math.min(PT.ty, TY) - 1, hi = Math.max(PT.ty, TY) + 1;
      for (let y = lo; y <= hi && ok; y++) ok = clear(PT.tx, y, true);
      for (let x = PT.tx - 1; x <= PT.tx + 1 && ok; x++) ok = clear(x, TY + dir, true);
      if (!ok) continue;
      const v = cam.worldView;
      const sx = Math.round((PT.tx * 32 + 16 - v.x) * cam.zoom);
      const sy = Math.round((TY * 32 + 16 - v.y) * cam.zoom);
      if (sx < 20 || sy < 120 || sx > innerWidth - 20 || sy > innerHeight - 200) continue;
      if (world.getTile(PT.tx, TY).terrainType !== 'grass') continue;
      st.player.stamina = 100;
      core.selectTool('hoe');
      return JSON.stringify({ tx: PT.tx, ty: TY, sx, sy, dist: d });
    }
  }
  return 'NONE';
`));

if (typeof spot !== 'object') {
  console.log('FAIL 没能铺出可用的走廊（视口/相机不符合移动端口径）:', spot);
  chrome.kill();
  process.exit(1);
}

const before = await ev(`const c=window.__ecovillage.game.scene.getScene('MainScene').core;return c.view.world.getTile(${spot.tx},${spot.ty}).terrainType + '@' + Math.round(c.state.player.px);`);
console.log(`目标 ${spot.tx},${spot.ty}（距 ${spot.dist} 格） 屏幕 ${spot.sx},${spot.sy}`);
console.log('点击前:', before);

await tap(spot.sx, spot.sy);

let arrived = false;
const trace = [];
for (let i = 0; i < 24; i++) {
  await sleep(500);
  const s = jsonOr(await ev(`
    const c = window.__ecovillage.game.scene.getScene('MainScene').core;
    const t = c.view.world.getTile(${spot.tx}, ${spot.ty});
    const tgt = c.view.target;
    return JSON.stringify({
      terrain: t.terrainType,
      px: Math.round(c.state.player.px),
      py: Math.round(c.state.player.py),
      inRange: tgt.inRange,
      target: tgt.tx + ',' + tgt.ty,
      pending: c.pendingAct ? c.pendingAct.tx + ',' + c.pendingAct.ty : null
    });
  `));
  trace.push(s);
  if (s.terrain === 'farmland') {
    arrived = true;
    console.log(`第 ${((i + 1) * 0.5).toFixed(1)}s 已翻土（player ${s.px},${s.py}）`);
    break;
  }
}
if (!arrived) {
  console.log('失败轨迹（每 0.5s 一次）：目标格 / 玩家位置 / 当前目标与是否够近 / 挂起中的点击');
  trace.filter((s, i) => i % 3 === 0 || s.terrain !== 'grass').forEach((s) => {
    console.log(`  ${s.terrain}@${s.px},${s.py} 目标=${s.target} inRange=${s.inRange} pending=${s.pending}`);
  });
}

const after = await ev(`const c=window.__ecovillage.game.scene.getScene('MainScene').core;return c.view.world.getTile(${spot.tx},${spot.ty}).terrainType;`);
console.log('点击后:', after);
console.log(arrived ? 'PASS 一次点击完成走近并翻土' : 'FAIL 仍需再点一次主动作键');

// ---------------------------------------------------------------------------
// 场景二：紧邻的一块地，一次点击只许干一次活。
// 历史上 Phaser 的 pointerdown 和 HUD 的 touchend 都在响应同一次点击，
// 合并成单一入口后必须确认没有把一斧头变成两斧头。
// ---------------------------------------------------------------------------
// 场景一收尾后玩家还在往格心挪，相机跟着走会让"量出来的屏幕坐标"落地时偏一格
await ev(`const sc = window.__ecovillage.game.scene.getScene('MainScene'); sc.inputCtl.clearMoveTarget(); sc.joystickVector.set(0, 0); return 1;`);
await sleep(500);

const tree = jsonOr(await ev(`
  const sc = window.__ecovillage.game.scene.getScene('MainScene');
  const core = sc.core, st = core.state, world = core.view.world, cam = sc.cameras.main;
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  for (const dy of [1, -1]) {
    const TX = PT.tx, TY = PT.ty + dy;
    const t = world.getTile(TX, TY);
    if (!t) continue;
    const v = cam.worldView;
    const sx = Math.round((TX * 32 + 16 - v.x) * cam.zoom);
    const sy = Math.round((TY * 32 + 16 - v.y) * cam.zoom);
    if (sx < 20 || sy < 120 || sx > innerWidth - 20 || sy > innerHeight - 200) continue;
    for (const r of [...st.resources.values()]) if (r.tx === TX && r.ty === TY) st.removeResource(r.id);
    for (const p of [...st.plants.values()]) if (p.tx === TX && p.ty === TY) st.removePlant(p.id);
    t.terrainType = 'grass';
    world.setOccupancy(TX, TY, null);
    if (!st.player.tools.includes('axe')) st.player.tools.push('axe');
    st.player.facing = dy > 0 ? 'down' : 'up';
    st.player.stamina = 100;
    core.selectTool('axe');
    st.addResource({ id: 'probe_tree', defId: 'tree_oak', tx: TX, ty: TY, hp: 6, ageDays: 200, health: 1, stage: 'mature' });
    world.setOccupancy(TX, TY, { kind: 'resource', refId: 'probe_tree' });
    return JSON.stringify({ tx: TX, ty: TY, sx, sy, perHit: core.defs.resources.tree_oak.damagePerHit });
  }
  return 'NONE';
`));

let single = false;
if (tree === 'NONE') {
  console.log('FAIL 玩家身边铺不出可点击的草地，无法验证单次点击只做一次:', tree);
} else {
  await tap(tree.sx, tree.sy);
  const hp = await ev(`return window.__ecovillage.game.scene.getScene('MainScene').core.state.resources.get('probe_tree')?.hp ?? 'gone';`);
  const lost = 6 - hp;
  single = hp !== 'gone' && lost === tree.perHit;
  console.log(`场景二：点 ${tree.tx},${tree.ty} 的橡树 → 剩余耐久 ${hp}（一斧 ${tree.perHit}，本次扣 ${lost}）`);
  console.log(single ? 'PASS 一次点击只做一次动作' : 'FAIL 一次点击做了多遍（或没做）');
  if (!single) {
    console.log('  ' + (await ev(`
      const sc = window.__ecovillage.game.scene.getScene('MainScene');
      const core = sc.core, cam = sc.cameras.main, v = cam.worldView;
      const t = core.view.target, snap = core.snapshot();
      const el = document.elementFromPoint(${tree.sx}, ${tree.sy});
      return JSON.stringify({
        触点落点: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') : 'null',
        目标: t.tx + ',' + t.ty + ' inRange=' + t.inRange,
        该格occupancy: JSON.stringify(core.view.world.getTile(${tree.tx}, ${tree.ty}).occupancy),
        动作: snap.action.verb + ' enabled=' + snap.action.enabled + ' 原因=' + snap.action.reason,
        工具: core.state.player.selectedTool + ' 已解锁=' + core.state.player.tools.join('/'),
        挂起: core.pendingAct ? core.pendingAct.tx + ',' + core.pendingAct.ty : 'null',
        屏幕: [${tree.sx}, ${tree.sy}] + ' zoom=' + cam.zoom.toFixed(2) + ' worldView=' + Math.round(v.x) + ',' + Math.round(v.y),
        玩家: Math.round(core.state.player.px) + ',' + Math.round(core.state.player.py)
      });
    `)));
  }
  await ev(`const c=window.__ecovillage.game.scene.getScene('MainScene').core;const r=c.state.resources.get('probe_tree');if(r)c.state.removeResource('probe_tree');c.view.world.setOccupancy(${tree.tx},${tree.ty},null);`);
}

// ---------------------------------------------------------------------------
// 场景三：摇杆热区里"推开"的一次手势不能被当成点击（摇杆热区就是刚修的那块地方）。
// ---------------------------------------------------------------------------
const drag0 = jsonOr(await ev(`
  const core = window.__ecovillage.game.scene.getScene('MainScene').core;
  if (!core.__actCount) {
    const orig = core.primaryAction.bind(core);
    core.__actCount = 0;
    core.primaryAction = (...a) => { core.__actCount += 1; return orig(...a); };
  }
  core.__actCount = 0;
  const zone = document.getElementById('joystick-zone').getBoundingClientRect();
  return JSON.stringify({
    x: Math.round(zone.left + zone.width * 0.5),
    yTop: Math.round(zone.top + 24),
    yBottom: Math.round(zone.bottom - 24),
    py: Math.round(core.state.player.py)
  });
`));

let dragOk = false;
if (typeof drag0 !== 'object') {
  console.log('FAIL 拿不到摇杆热区:', drag0);
} else {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: drag0.x, y: drag0.yTop }] });
  await sleep(80);
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: drag0.x, y: drag0.yBottom }] });
  await sleep(500);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const drag1 = jsonOr(await ev(`
    const core = window.__ecovillage.game.scene.getScene('MainScene').core;
    return JSON.stringify({ acts: core.__actCount, py: Math.round(core.state.player.py) });
  `));
  const moved = Math.abs(drag1.py - drag0.py) > 4;
  dragOk = drag1.acts === 0 && moved;
  console.log(`场景三：热区内推杆 ${drag0.yTop}→${drag0.yBottom} → 主动作被调用 ${drag1.acts} 次，玩家位移 ${drag1.py - drag0.py}px`);
  console.log(dragOk ? 'PASS 推摇杆不会被当成点地' : 'FAIL 推摇杆时多做了动作，或根本没走');
}

// ---------------------------------------------------------------------------
// 场景四：建造模式下一次点击只放一栋。
// 放置走的是同一条 tapAt 通路，但落在 tryBuildAt 上，重复触发会白吃一份材料。
// ---------------------------------------------------------------------------
await ev(`const sc = window.__ecovillage.game.scene.getScene('MainScene'); sc.inputCtl.clearMoveTarget(); sc.joystickVector.set(0, 0); return 1;`);
await sleep(400);
const pad = jsonOr(await ev(`
  const sc = window.__ecovillage.game.scene.getScene('MainScene');
  const core = sc.core, st = core.state, world = core.view.world, cam = sc.cameras.main;
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  const TX = PT.tx, TY = PT.ty + 2;
  const t = world.getTile(TX, TY);
  if (!t) return 'NONE';
  for (const r of [...st.resources.values()]) if (r.tx === TX && r.ty === TY) st.removeResource(r.id);
  for (const p of [...st.plants.values()]) if (p.tx === TX && p.ty === TY) st.removePlant(p.id);
  t.terrainType = 'grass';
  world.setOccupancy(TX, TY, null);
  for (const [itemId, n] of [['grass', 12], ['stone', 8]]) {
    const slot = st.player.inventory.find((x) => x.itemId === itemId);
    if (slot) slot.count = n; else st.player.inventory.push({ itemId, count: n });
  }
  st.player.gold = Math.max(st.player.gold, 500);
  core.setBuildMode('road_dirt');
  const v = cam.worldView;
  return JSON.stringify({
    tx: TX, ty: TY,
    sx: Math.round((TX * 32 + 16 - v.x) * cam.zoom),
    sy: Math.round((TY * 32 + 16 - v.y) * cam.zoom),
    grass: (st.player.inventory.find((x) => x.itemId === 'grass') || {}).count
  });
`));

let buildOk = false;
if (typeof pad !== 'object') {
  console.log('FAIL 建造场景铺不出可放置的草地:', pad);
} else {
  await tap(pad.sx, pad.sy);
  const res = jsonOr(await ev(`
    const core = window.__ecovillage.game.scene.getScene('MainScene').core;
    const road = [...core.state.buildings.values()].filter((b) => b.defId === 'road_dirt').length;
    return JSON.stringify({
      terrain: core.view.world.getTile(${pad.tx}, ${pad.ty}).terrainType,
      roads: road,
      grass: (core.state.player.inventory.find((x) => x.itemId === 'grass') || {}).count
    });
  `));
  // 土路配方吃 grass×2：只放一次应该正好扣 2，扣 4 就是被双触发
  const spent = pad.grass - res.grass;
  buildOk = res.terrain === 'road' && res.roads === 1 && spent === 2;
  console.log(`场景四：建造模式下点 ${pad.tx},${pad.ty} → 地形 ${res.terrain}，土路 ${res.roads} 段，耗草 ${spent}`);
  console.log(buildOk ? 'PASS 一次点击只放一段路' : 'FAIL 放置次数或耗料不对（可能被双触发）');
  await ev(`const c=window.__ecovillage.game.scene.getScene('MainScene').core;c.setBuildMode(null);`);
}

chrome.kill();
process.exit(arrived && single && dragOk && buildOk ? 0 : 1);

chrome.kill();
process.exit(arrived && single && dragOk && buildOk ? 0 : 1);
