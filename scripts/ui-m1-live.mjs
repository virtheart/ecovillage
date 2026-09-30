/**
 * M1 浏览器实测（真账号 + 真触屏 + 真断网）：玩法必须只在"客户端点击 → 服务端裁定"这条路上成立。
 *
 * 为什么单独一条：net-e2e / net-gameplay 两个 Node 探针证明的是"服务端能跑"，
 * 而老板的验收口径是"手机上点得动"。这条盯的是浏览器这一侧的五段链路：
 *   1) 登录门：没进世界前必须挡在门口，且注册用的是真实按钮点击；
 *   2) welcome 令牌：服务端回的 session.token 必须落进 localStorage，否则刷新就掉线；
 *   3) 一次真实触屏翻土：客户端只发 tap，翻出来的 farmland 必须来自服务端差量；
 *   4) 够不着的格子：先走近再补发 tap（触屏不能要求玩家点两遍）；
 *   5) 断链自愈 + 云存档：掐掉 socket 后要自己回 online（不弹回登录门、不假死），
 *      刷新页面后要带着令牌自动进同一个世界，且第 3 步翻的那格还在；
*   6) 输入管线的两条老账：主动作按钮的文案必须等于按下真做的事，一次点击只许做一次
*      动作；摇杆热区里推一把是手势不是点击（原 ui-tap-to-act / ui-action-consistency
*      的断言已并到这里，那两条是本地核心时代的探针，服务端权威后铺不出场景）。
 *
 * 前提：Postgres + 服务端 + （带 /ws 代理的）web 端口都在跑。用法：
 *   npx tsx scripts/ui-m1-live.mjs [url]        # 默认 http://127.0.0.1:6002/
 * 端口 6001 上跑的是部署版旧包（本地核心），拿它跑这条只会得到假结论。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { rmSync } from 'node:fs';

const CHROME =
  process.env.ECO_BROWSER ??
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const BASE = process.argv[2] ?? 'http://127.0.0.1:6002/';
const PASS = 'browser-password-1';
// 账号名必须每次都是新的：Date.now() % 1e6 每 16.7 分钟就循环一次，撞上上一局的账号
// 就等于拿"已存在的世界"当"新荒地"测，登录门那条断言会静默失真。
const USER = `live_${Date.now().toString(36)}`;
// 端口每次现取一个空闲的：写死端口时，上一次崩溃留下的 headless Chrome 会占着这个 CDP 口，
// 下一次探针连上的是那个"已经登录好的旧页面"，于是登录门断言假绿、账号/worldId 全是上一局的。
const port = await new Promise((resolve, reject) => {
  const srv = createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = `/tmp/eco-m1live-${Date.now()}`;
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--no-first-run',
  '--enable-unsafe-swiftshader', '--mute-audio',
  `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });

// 探针中途抛错也必须把浏览器与临时 profile 收掉：漏一次，下一轮就会连上这个还占着
// CDP 口、已经登录好的旧页面，于是"登录门"断言假绿、账号与 worldId 全是上一局的。
const cleanup = () => {
  try { chrome.kill('SIGKILL'); } catch { /* 已经退了 */ }
  // Chrome 刚被杀时可能还在写缓存目录，删不干净不该把一次全绿的实测变成非零退出
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* 留着下次跑也不影响结论 */ }
};
process.on('exit', cleanup);
process.on('uncaughtException', (error) => {
  console.log('FAIL 探针自己抛了：' + (error instanceof Error ? error.message : String(error)));
  cleanup();
  process.exit(1);
});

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

const ev = async (body) => {
  const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {${body}})()` });
  if (r.exceptionDetails) return 'ERR ' + (r.exceptionDetails.exception?.description ?? '').split('\n')[0];
  return r.result.value;
};
const json = (s) => { try { return JSON.parse(s); } catch { return s; } };

// 真实触屏一次点击：按下再抬起，中间不调用任何游戏 API
async function tap(sx, sy) {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
  await sleep(90);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(120);
}

// 真实点击一个 DOM 按钮（触摸→click 由浏览器自己派发）；被 toast 盖住就等它消失再点
async function tapEl(selector) {
  for (let i = 0; i < 3; i++) {
    const box = json(await ev(`
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'NO_EL';
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
    `));
    if (typeof box !== 'object') return box;
    const top = await ev(`
      const hit = document.elementFromPoint(${box.x}, ${box.y});
      return hit && hit.closest(${JSON.stringify(selector)}) ? 'self' : (hit ? hit.tagName.toLowerCase() + '.' + (hit.className || '') : 'null');
    `);
    if (top === 'self') {
      await tap(box.x, box.y);
      return 'ok';
    }
    await sleep(1_700);
  }
  return 'COVERED';
}

let failed = 0;
const results = [];
function check(name, ok, detail) {
  results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' —— ' + detail : ''}`);
  if (!ok) failed += 1;
}

async function waitFor(expr, limitMs, everyMs = 400) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < limitMs) {
    last = await ev(expr);
    if (last === true) return true;
    await sleep(everyMs);
  }
  return false;
}

const url = `${BASE}${BASE.includes('?') ? '&' : '?'}ws=` + encodeURIComponent(process.env.ECO_WS_URL ?? '');
await send('Page.navigate', { url: process.env.ECO_WS_URL ? url : BASE });
await sleep(6000);

// ---------------------------------------------------------------------------
// 1) 登录门：世界没到之前必须挡着
// ---------------------------------------------------------------------------
const gate = json(await ev(`
  const sc = window.__ecovillage?.game?.scene?.getScene?.('MainScene');
  const c = sc?.core;
  return JSON.stringify({
    form: !!document.querySelector('input[name=user]'),
    submit: !!document.querySelector('form button[type=submit]'),
    worldReady: c?.worldReady ?? null,
    phase: c?.net?.phase ?? null,
    hasToken: c?.hasToken ?? null
  });
`));
check('未登录时停在登录门，世界没进场',
  gate.form === true && gate.worldReady === false,
  `表单=${gate.form} 提交键=${gate.submit} worldReady=${gate.worldReady} phase=${gate.phase}`);

// ---------------------------------------------------------------------------
// 2) 真实点击注册：切标签 → 填表 → 点 submit
// ---------------------------------------------------------------------------
await tapEl('.login-tabs button:nth-child(2)');
const filled = await ev(`
  const u = document.querySelector('input[name=user]'), p = document.querySelector('input[name=pass]');
  if (!u || !p) return 'NO_INPUT';
  u.value = ${JSON.stringify(USER)}; p.value = ${JSON.stringify(PASS)};
  u.dispatchEvent(new Event('input', { bubbles: true }));
  p.dispatchEvent(new Event('input', { bubbles: true }));
  return document.querySelector('form button[type=submit]')?.textContent ?? 'NO_SUBMIT';
`);
await tapEl('form button[type=submit]');

const welcomed = await waitFor(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return !!c.session?.user && c.hasToken;
`, 20000);
const session = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return JSON.stringify({
    user: c.session?.user ?? null,
    worldId: c.session?.worldId ?? null,
    // 令牌故意不从 JS 读（RemoteSession 里没有 token 字段），只看它有没有落到存储
    hasToken: c.hasToken,
    stored: (localStorage.getItem('ecovillage.sessionToken') ?? '').length
  });
`));
check('点注册后真的收到 welcome（服务端认了这个账号）',
  welcomed === true && session.hasToken === true,
  `账号提交为“${filled}” 注册者=${session.user} 有令牌=${session.hasToken}`);
check('令牌落盘（刷新页面不用重打账号）',
  typeof session.stored === 'number' && session.stored > 10,
  `localStorage 里 ${session.stored} 位`);

// ---------------------------------------------------------------------------
// 3) 世界进场 + HUD 上的数字确实是服务端给的
// ---------------------------------------------------------------------------
const entered = await waitFor(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return c.worldReady && c.net.phase === 'online';
`, 25000);
const world = json(await ev(`
  const sc = window.__ecovillage.game.scene.getScene('MainScene');
  const c = sc.core, s = c.snapshot(), st = c.view.state;
  const txt = (sel) => document.querySelector(sel)?.textContent?.trim() ?? null;
  return JSON.stringify({
    worldId: c.session?.worldId,
    gold: s.gold, liveGold: st.player.gold, tools: st.player.tools,
    hp: Math.round(st.player.health),
    domGold: txt('#cluster-time .gold') ?? txt('.hud-gold') ?? txt('.gold'),
    tile: [Math.floor(st.player.px / 32), Math.floor((st.player.py - 12.8) / 32)]
  });
`));
check('worldFull 已到且副本与权威数据一致',
  entered === true && typeof world.gold === 'number' && world.gold === world.liveGold,
  `金币 ${world.gold}（现场 ${world.liveGold}） 世界 ${String(world.worldId).slice(0, 8)} 脚下 ${world.tile}`);

// 手机没有悬停：体征数字必须写在看得见的标签上（原 ui-survival 的第 7 条，这里按服务端数值重验）
// 先等 HUD 真的渲染过一帧：worldReady 只代表数据到了，"健康 100"是下一次 render 才写上去的。
// 生产包里这几十毫秒的差会让早读的探针看到初始文案"健康"，误报成"数字没显示"。
await waitFor(`
  const el = [...document.querySelectorAll('#cluster-time .vital')].find((x) => /健康/.test(x.textContent ?? ''));
  return /健康\\s*\\d/.test((el?.textContent ?? '').replace(/\\s+/g, ' '));
`, 8000);
const vitals = json(await ev(`
  const list = [...document.querySelectorAll('#cluster-time .vital')];
  const txt = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const health = list.find((el) => /健康/.test((el.getAttribute('title') ?? '') + (el.textContent ?? '')));
  return JSON.stringify({ count: list.length, all: list.map(txt), health: txt(health) });
`));
// 手机没有悬停：健康这个数字必须就写在条子上（体力/饥饿/口渴是长条，看得出高低）
check('顶栏有「健康」条，且数字直接写在看得见的标签上',
  typeof vitals === 'object' && /健康\s*\d/.test(vitals.health ?? ''),
  `体征 ${vitals.count} 个：${JSON.stringify(vitals.all)} 健康条="${vitals.health}"`);

// ---------------------------------------------------------------------------
// 触点换算共用三段：按协议停下 → 等静止 → 落点往返校验并对账
//
// 自己套 (tile*32+16-view.x)*zoom 会在三种情况下骗人：
//  a. 玩家还在走 —— 服务端只认"最后收到的移动方向"，光清本地 inputCtl 没用
//     （RemoteCore 不靠它走路），必须按协议发一条零方向，否则相机一直漂，量完到落指之间偏一格；
//  b. canvas 不在视口原点（HUD 的 tapAtScreen 是减掉 rect.left/top 再换算的）；
//  c. 落点上盖着别的东西（toast / 面板），触点被 HUD 吃掉，看起来就是"点了没反应"。
// 所以落点先用 Phaser 自己的逆变换回读，再用"游戏选中的格子"对账，偏了就重来一次。
// ---------------------------------------------------------------------------
const SCENE = `window.__ecovillage.game.scene.getScene('MainScene')`;

async function stopWalk() {
  await ev(`
    const sc = ${SCENE};
    sc.inputCtl?.clearMoveTarget?.();
    sc.joystickVector?.set(0, 0);
    sc.core.movePlayer(0, 0, false, 16);
    return 1;
  `);
}

/** 等玩家与相机同时静止（连续两次采样一模一样）；返回最后一次的采样串 */
async function settle(limitMs = 5000) {
  await stopWalk();
  const t0 = Date.now();
  let prev = null;
  let same = 0;
  while (Date.now() - t0 < limitMs && same < 2) {
    const cur = await ev(`
      const sc = ${SCENE};
      const p = sc.core.view.state.player, v = sc.cameras.main.worldView;
      return [p.px.toFixed(1), p.py.toFixed(1), v.x.toFixed(1), v.y.toFixed(1), sc.cameras.main.zoom.toFixed(3)].join(',');
    `);
    same = cur === prev ? same + 1 : 0;
    prev = cur;
    await sleep(150);
  }
  return prev;
}

/**
 * 落点换算与"这格现在点得动吗"一次问清（挂在 window.__aim，找靶子和点击都用它，
 * 省掉两套会漂移的坐标公式）：
 *  a. 用 Phaser 自己的逆变换回读，换算回来的格子不是目标格就报 ROUND_TRIP（相机在动）；
 *  b. 出屏 = OFF_SCREEN；
 *  c. 落点上不是 canvas = COVERED —— 中屏右侧那块 12 格系统入口竖条（#cluster-panels，
 *     实测 168×202，x 212～380 / y 406～608）确实压在地图上，压在按钮下的格子
 *     玩家就是点不到，探针不能假装没看见还往那儿戳。
 */
async function installAim() {
  await ev(`
    window.__aim = (tx, ty) => {
      const sc = ${SCENE};
      const cam = sc.cameras.main, rect = sc.scale.canvas.getBoundingClientRect(), v = cam.worldView;
      const cx = Math.round((tx * 32 + 16 - v.x) * cam.zoom);
      const cy = Math.round((ty * 32 + 16 - v.y) * cam.zoom);
      let back;
      try { back = cam.getWorldPoint(cx, cy); } catch (e) { return { error: 'NO_GETWORLDPOINT', msg: e.message }; }
      const got = [Math.floor(back.x / 32), Math.floor(back.y / 32)];
      if (got[0] !== tx || got[1] !== ty) return { error: 'ROUND_TRIP', 目标: [tx, ty], 回读: got };
      const x = cx + Math.round(rect.left), y = cy + Math.round(rect.top);
      if (x < 4 || y < 4 || x > innerWidth - 4 || y > innerHeight - 4) return { error: 'OFF_SCREEN', at: [x, y] };
      const el = document.elementFromPoint(x, y);
      if (!el || !/canvas/i.test(el.tagName)) {
        return { error: 'COVERED', at: [x, y], by: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + (el.className || '') : 'null' };
      }
      return { x, y };
    };
    return 1;
  `);
}

const pointFor = async (tx, ty) => json(await ev(`return JSON.stringify(window.__aim(${tx}, ${ty}));`));

/** 这格现在点得到吗（找靶子时用；点不动的格子直接不进候选） */
const aimable = (tx, ty) => ev(`const r = window.__aim(${tx}, ${ty}); return r.x !== undefined;`);

/** 真点击一个格子，并用"游戏自己选中的格子"对账：漂了一格就重新量再点（最多 3 次） */
async function tapTile(tx, ty, tries = 3) {
  const trace = [];
  for (let i = 0; i < tries; i++) {
    await settle();
    const pt = await pointFor(tx, ty);
    if (typeof pt !== 'object') { trace.push('aim 不可用 ' + JSON.stringify(pt)); continue; }
    if (pt.x === undefined) {
      // toast 会自己消失，别的（按钮、面板）不会 —— 都记下来，等一次再判
      trace.push(`${pt.error} ${JSON.stringify(pt.at ?? '')} ${pt.by ?? ''}`.trim());
      await sleep(1_700);
      continue;
    }
    await tap(pt.x, pt.y);
    const got = await ev(`const t = ${SCENE}.core.view.target; return t.tx + ',' + t.ty;`);
    trace.push(`点 ${pt.x},${pt.y} → 选中 ${got}`);
    if (got === `${tx},${ty}`) return { ok: true, pt, trace };
    await sleep(250);
  }
  return { ok: false, trace };
}

await installAim();

// ---------------------------------------------------------------------------
// 4) 一次真实触屏翻土：只发 tap，翻出来的地必须来自服务端
// ---------------------------------------------------------------------------
await tapEl('button[data-tool=hoe]');
const cam0 = await settle();
const near = json(await ev(`
  const sc = ${SCENE};
  const c = sc.core, st = c.view.state, w = c.view.world;
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  const free = (tx, ty) => {
    const t = w.getTile(tx, ty);
    if (!t) return false;
    if (t.terrainType !== 'grass' && t.terrainType !== 'dirt') return false;
    if (t.occupancy) return false;
    for (const r of st.resources.values()) if (r.tx === tx && r.ty === ty) return false;
    for (const p of st.plants.values()) if (p.tx === tx && p.ty === ty) return false;
    return true;
  };
  const aimable = (tx, ty) => { const r = window.__aim(tx, ty); return !!r && r.x !== undefined; };
  for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const TX = PT.tx + d[0], TY = PT.ty + d[1];
    if (!free(TX, TY) || !aimable(TX, TY)) continue;
    c.selectTool('hoe');
    return JSON.stringify({ tx: TX, ty: TY, tool: st.player.selectedTool, terrain: w.getTile(TX, TY).terrainType });
  }
  return 'NONE';
`));
let tilled = false;
if (typeof near !== 'object') {
  check('脚下四格里找得到一块能翻的草地', false, String(near));
} else {
  const hit = await tapTile(near.tx, near.ty);
  tilled = hit.ok
    ? await waitFor(`
        const t = ${SCENE}.core.view.world.getTile(${near.tx},${near.ty});
        return t.terrainType === 'farmland';
      `, 12000)
    : false;
  const why = tilled ? '' : await ev(`
    const c = ${SCENE}.core, t = c.view.target;
    return JSON.stringify({ 回读目标: t.tx + ',' + t.ty + ' inRange=' + t.inRange,
      玩家: [Math.round(c.view.state.player.px), Math.round(c.view.state.player.py)], phase: c.net.phase });
  `);
  check('点一下邻格就翻出土（这一格是服务端翻的，不是本地改的）',
    tilled, `${near.tx},${near.ty}：${near.terrain} 落点对账=${JSON.stringify(hit.trace)} 静止采样=${cam0}${why}`);
}

// ---------------------------------------------------------------------------
// 4b) 主动作按钮：按钮文案必须就是"按下会真做的事"，且一次点击只做一次
//
// 这两条是旧 ui-tap-to-act / ui-action-consistency 里唯一还立得住的部分：
// 前者曾出现 Phaser pointerdown 与 HUD touchend 各响应一次（一斧变两斧），
// 后者曾出现"文案说翻土、按下去在砍树"。它们原来靠直接改本地 state 铺场景，
// 服务端权威之后改不动了，所以这里改用世界里天然长着的树/石头来验。
// ---------------------------------------------------------------------------
const act = json(await ev(`
  const sc = ${SCENE};
  const c = sc.core, st = c.view.state;
  c.connection.__sent = [];
  if (!c.connection.__wrapped) {
    const orig = Object.getPrototypeOf(c.connection).send;
    c.connection.send = function (msg) { c.connection.__sent.push(msg.t); return orig.call(this, msg); };
    c.connection.__wrapped = true;
  }
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  // 优先树/石头：草丛(get grass_tuft)该用镰刀割，拿它当靶子会把"工具不对"误读成"点击无效"
  const toolFor = (id, def) => def.tool ?? (/tree|wood|log|stump/.test(id) ? 'axe' : /rock|stone|iron|ore|coal/.test(id) ? 'pickaxe' : 'axe');
  const treeRock = (id) => (/tree|rock|stone|log|stump|ore/.test(id) ? 1 : 0);
  const cands = [...st.resources.values()]
    .map((r) => ({ r, d: Math.abs(r.tx - PT.tx) + Math.abs(r.ty - PT.ty), def: c.defs.resources[r.defId] }))
    .filter((x) => x.def && x.d >= 1 && x.d <= 4 && x.def.damagePerHit > 0 && x.r.hp > x.def.damagePerHit)
    .sort((a, b) => (treeRock(b.r.defId) - treeRock(a.r.defId)) || a.d - b.d);
  if (cands.length === 0) return 'NONE';
  const pick = cands[0];
  c.selectTool(toolFor(pick.r.defId, pick.def));
  c.model.tapTile(pick.r.tx, pick.r.ty);   // 只铺目标，不动手：动手的部分全部走真点击
  const s = c.snapshot();
  return JSON.stringify({
    id: pick.r.id, defId: pick.r.defId, tx: pick.r.tx, ty: pick.r.ty, hp: pick.r.hp, dist: pick.d,
    verb: s.action?.verb ?? null, enabled: s.action?.enabled ?? null,
    tool: s.selectedTool, perHit: pick.def.damagePerHit
  });
`));
if (typeof act !== 'object') {
  check('玩家身边 1～4 格内有棵树/草丛（单次动作与按钮文案要拿它当靶子）', false, String(act));
} else {
  const label = await ev(`return document.querySelector('.act-main .act-label')?.textContent?.trim() ?? 'NO_EL';`);
  check('HUD 主动作按钮上的文案就是核心给的 verb（不是 UI 自己按工具猜的）',
    label === act.verb, `按钮="${label}" 核心 verb="${act.verb}" 目标=${act.defId}@${act.tx},${act.ty} 工具=${act.tool}`);
  await settle();
  const acted = await tapEl('button.act-main');
  // 靶子可能在 2～4 格外：服务端会先走过去再砍，所以等"耐久真的变了"（最多 12 s），不死等 1.5 s
  await waitFor(`
    const r = ${SCENE}.core.view.state.resources.get(${JSON.stringify(act.id)});
    return !r || r.hp !== ${act.hp};
  `, 12000);
  const chop = json(await ev(`
    const c = ${SCENE}.core;
    const r = c.view.state.resources.get(${JSON.stringify(act.id)});
    return JSON.stringify({ sent: c.connection.__sent.slice(), hp: r ? r.hp : 'gone', verb: c.snapshot().action?.verb ?? null });
  `));
  const actions = (chop.sent ?? []).filter((t) => t === 'action' || t === 'tap').length;
  const lost = act.hp - (typeof chop.hp === 'number' ? chop.hp : act.hp);
  check('一次点击只做一次动作（没被两处监听器各响应一遍）',
    acted === 'ok' && actions === 1 && lost === act.perHit,
    `发出 ${JSON.stringify(chop.sent)} 耐久 ${act.hp}→${chop.hp}（一次=${act.perHit}）点击=${acted} 文案=${chop.verb}`);
}

// ---------------------------------------------------------------------------
// 5) 够不着的格子：一次点击自己走过去办完（触屏不该要求点两遍）
// ---------------------------------------------------------------------------
const pickFar = async () => json(await ev(`
  const sc = ${SCENE};
  const c = sc.core, st = c.view.state, w = c.view.world;
  const PT = { tx: Math.floor(st.player.px / 32), ty: Math.floor((st.player.py - 12.8) / 32) };
  const free = (tx, ty) => {
    const t = w.getTile(tx, ty);
    if (!t) return false;
    if (t.terrainType !== 'grass' && t.terrainType !== 'dirt') return false;
    if (t.occupancy) return false;
    for (const r of st.resources.values()) if (r.tx === tx && r.ty === ty) return false;
    for (const p of st.plants.values()) if (p.tx === tx && p.ty === ty) return false;
    return true;
  };
  for (let d = 4; d >= 3; d--) {
    for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let k = 1; k <= d; k++) if (!free(PT.tx + dir[0] * k, PT.ty + dir[1] * k)) ok = false;
      if (!ok) continue;
      // 目标格本身必须点得到（压在系统入口竖条下的格子，玩家也点不到）
      const aim = window.__aim(PT.tx + dir[0] * d, PT.ty + dir[1] * d);
      if (!aim || aim.x === undefined) continue;
      c.selectTool('hoe');
      return JSON.stringify({ tx: PT.tx + dir[0] * d, ty: PT.ty + dir[1] * d, dist: d, terrain: w.getTile(PT.tx + dir[0] * d, PT.ty + dir[1] * d).terrainType });
    }
  }
  return 'NONE';
`));
// 相机一挪，"点得到"就变成"压在系统入口竖条下"：每次重新量、重新挑（最多 3 次）
let far = null;
let hit = { ok: false, trace: [] };
let walkedOk = false;
for (let attempt = 0; attempt < 3 && !walkedOk; attempt++) {
  await settle();
  far = await pickFar();
  if (typeof far !== 'object') continue;
  hit = await tapTile(far.tx, far.ty, 2);
  walkedOk = hit.ok
    ? await waitFor(`
        const t = ${SCENE}.core.view.world.getTile(${far.tx},${far.ty});
        return t.terrainType === 'farmland';
      `, 30000)
    : false;
}
const why = walkedOk || typeof far !== 'object' ? '' : await ev(`
  const c = ${SCENE}.core, st = c.view.state, t = c.view.target;
  return JSON.stringify({
    地形: c.view.world.getTile(${far.tx},${far.ty}).terrainType,
    玩家: [Math.round(st.player.px), Math.round(st.player.py)],
    目标: t.tx + ',' + t.ty + ' inRange=' + t.inRange,
    phase: c.net.phase
  });
`);
check('点远处的格子：自己走过去翻完，只用一次点击', walkedOk && typeof far === 'object',
  `${far ? `${far.tx},${far.ty} 距 ${far.dist} 格 地形=${far.terrain}` : String(far)} 落点对账=${JSON.stringify(hit.trace)}${why}`);

// ---------------------------------------------------------------------------
// 6b) 摇杆热区里"推一把"是手势，不是点击：不许顺手干一件活
// ---------------------------------------------------------------------------
const drag = json(await ev(`
  const c = ${SCENE}.core;
  c.connection.__sent = [];
  const zone = document.getElementById('joystick-zone').getBoundingClientRect();
  const st = c.view.state.player;
  return JSON.stringify({
    y: Math.round(zone.top + zone.height * 0.5),
    xFrom: Math.round(zone.left + zone.width * 0.3),
    xTo: Math.round(zone.left + zone.width * 0.75),
    px: Math.round(st.px), py: Math.round(st.py)
  });
`));
if (typeof drag !== 'object') {
  check('拿得到摇杆热区的几何', false, String(drag));
} else {
  await settle();
  const clear = await ev(`
    const el = document.elementFromPoint(${drag.xFrom}, ${drag.y});
    return el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + (el.className || '') : 'null';
  `);
  if (!/canvas|joystick|js-knob/i.test(String(clear))) {
    check('摇杆热区没被东西盖住（手机上盖住就等于推不动）', false, `落点 ${drag.xFrom},${drag.y} 上是 ${clear}`);
  } else {
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: drag.xFrom, y: drag.y }] });
  await sleep(120);
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: drag.xTo, y: drag.y }] });
  await sleep(600);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const moved = json(await ev(`
    const c = ${SCENE}.core;
    const p = c.view.state.player;
    return JSON.stringify({ sent: c.connection.__sent.slice(), px: Math.round(p.px), py: Math.round(p.py) });
  `));
  const worked = moved.sent.filter((t) => t === 'tap' || t === 'action').length;
  const shift = Math.abs(moved.px - drag.px) + Math.abs(moved.py - drag.py);
  check('推摇杆不会被当成点地干活（位移照发，动作一次不发）',
    worked === 0 && moved.sent.includes('move') && shift > 4,
    `发出 ${JSON.stringify(moved.sent)} 玩家 (${drag.px},${drag.py})→(${moved.px},${moved.py}) 位移 ${shift}px`);
  }
}

// ---------------------------------------------------------------------------
// 7) 断链自愈：掐 socket → 必须自己回 online，不弹回登录门、不把世界抹掉
// ---------------------------------------------------------------------------
// 翻过的格子（用来证明重连与刷新后世界没被换掉）
const keepTerrain = () => ev(`
  const c = ${SCENE}.core;
  return [
    ${near ? `c.view.world.getTile(${near.tx},${near.ty})?.terrainType` : 'null'},
    ${far ? `c.view.world.getTile(${far.tx},${far.ty})?.terrainType` : 'null'}
  ].join('|');
`);
const beforeNet = await keepTerrain();
const severed = await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  // 1006（异常断开）是保留码，浏览器不许应用层拿来 close —— 用 4000 私有码模拟同样的掉线
  c.connection.socket.close(4000, 'probe');
  return 1;
`);
const sawReconnect = await waitFor(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return c.net.phase === 'reconnecting' || c.net.phase === 'connecting' || c.net.phase === 'offline';
`, 6000);
const back = await waitFor(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return c.net.phase === 'online' && c.worldReady;
`, 20000);
const afterNet = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return JSON.stringify({
    phase: c.net.phase, worldReady: c.worldReady, attempt: c.net.attempt,
    worldId: c.session?.worldId ?? null,
    formBack: !!document.querySelector('input[name=user]'),
    hp: Math.round(c.view.state.player.health),
    badge: document.querySelector('.net-badge__text')?.textContent ?? null
  });
`));
afterNet.keep = await keepTerrain();
check('断链时状态可见（重连提示），且没把玩家踢回登录门',
  sawReconnect === true && afterNet.formBack === false,
  `掐链=${severed} 看到过重连=${sawReconnect} 表单重现=${afterNet.formBack} 徽标="${afterNet.badge}"`);
check('自动重连回 online，世界还是那一片（没被换成新生成的荒地、没假死）',
  back === true && afterNet.worldReady === true && afterNet.worldId === world.worldId && afterNet.keep === beforeNet,
  `重连后 phase=${afterNet.phase}（第 ${afterNet.attempt} 次）世界 ${String(afterNet.worldId).slice(0, 8)} 土=${afterNet.keep}（断前 ${beforeNet}）健康 ${afterNet.hp}`);

// ---------------------------------------------------------------------------
// 8) 刷新 = 云存档：带着令牌自动进同一个世界，第 4 步翻的土还在
// ---------------------------------------------------------------------------
await send('Page.navigate', { url: process.env.ECO_WS_URL ? url : BASE });
await sleep(9000);
const resumed = await waitFor(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return c.worldReady && c.net.phase === 'online';
`, 30000);
const after = json(await ev(`
  const c = window.__ecovillage.game.scene.getScene('MainScene').core;
  return JSON.stringify({
    form: !!document.querySelector('input[name=user]'),
    user: c.session?.user ?? null,
    worldId: c.session?.worldId ?? null,
    near: ${near ? `c.view.world.getTile(${near.tx},${near.ty}).terrainType` : 'null'},
    far: ${far ? `c.view.world.getTile(${far.tx},${far.ty}).terrainType` : 'null'},
    gold: c.snapshot().gold
  });
`));
check('刷新后凭令牌自动进世界（不再要账号）',
  resumed === true && after.form === false && after.user === USER,
  `自动进场=${resumed} 表单=${after.form} 账号=${after.user}`);
check('同一个世界、同一片土（云存档真的落库了）',
  after.worldId === world.worldId && (after.near === 'farmland' || after.far === 'farmland'),
  `世界 ${String(after.worldId).slice(0, 8)} vs ${String(world.worldId).slice(0, 8)} 邻格=${after.near} 远格=${after.far} 金币=${after.gold}`);

for (const line of results) console.log(line);
console.log(failed === 0 ? `\nM1 浏览器实测 ${results.length} 项全绿` : `\nM1 浏览器实测 ${failed}/${results.length} 项失败`);
chrome.kill();
process.exit(failed === 0 ? 0 : 1);
