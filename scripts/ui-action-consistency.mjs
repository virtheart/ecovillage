/**
 * 主动作键一致性检查：按钮文案必须等于按下后真正执行的动作。
 *
 * 这个回归很典型：文案曾由 UI 按"当前工具"推导，而动作由核心按"目标+工具"推导，
 * 两者分叉时玩家看到"翻土"、按下去却在砍树，表现就是"点了没反应"。
 * 现在文案由 HUDStateSnapshot.action 单点提供，本测试锁住它。
 *
 * 用法： node scripts/ui-action-consistency.mjs [url]   （默认 http://127.0.0.1:6001/）
 * 需要本机有 Chromium 系浏览器；可用 ECO_BROWSER 指定可执行文件路径。
 */
import { spawn } from 'node:child_process';

// 浏览器可执行文件：优先环境变量，其次 Playwright 缓存里的 headless shell
const CHROME =
  process.env.ECO_BROWSER ??
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const URL = process.argv[2] ?? 'http://127.0.0.1:6001/';
const port = 9401;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--no-first-run',
  '--enable-unsafe-swiftshader', '--mute-audio',
  `--user-data-dir=/tmp/eco-cons-${Date.now()}`, 'about:blank'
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
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error('no CDP');
}

const send = await connect();
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL });
await sleep(7000);

const evaluate = async (scenario) => {
  const r = await send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const sc = window.__ecovillage.game.scene.getScene('MainScene');
      const core = sc.core, st = core.state, world = core.view.world;
      const TX = 40, TY = 40;
      for (const r of [...st.resources.values()]) if (r.tx === TX && r.ty === TY) st.removeResource(r.id);
      for (const p of [...st.plants.values()]) if (p.tx === TX && p.ty === TY) st.removePlant(p.id);
      for (const b of [...st.buildings.values()]) if (b.tx === TX && b.ty === TY) st.removeBuilding(b.id);
      world.setOccupancy(TX, TY, null);
      const tile = world.getTile(TX, TY);
      tile.terrainType = ${JSON.stringify(scenario.terrain)};
      tile.hasWater = ${JSON.stringify(scenario.terrain)} === 'river';
      st.player.px = TX * 32 + 16;
      st.player.py = (TY - 1) * 32 + 12;
      st.player.facing = 'down';
      st.player.stamina = 100;
      if (${JSON.stringify(scenario.node || null)}) {
        core.state.addResource({ id: 't_res', defId: ${JSON.stringify(scenario.node)}, tx: TX, ty: TY, hp: 7, ageDays: 200, health: 1, stage: 'mature' });
        world.setOccupancy(TX, TY, { kind: 'resource', refId: 't_res' });
      }
      if (${JSON.stringify(scenario.crop || null)}) {
        core.state.addPlant({ id: 't_plant', cropId: ${JSON.stringify(scenario.crop)}, tx: TX, ty: TY, growth: 99, stage: 'harvestable', stress: 0, watered: true, fertilized: false, plantedDay: 1, harvestsLeft: 0 });
        world.setOccupancy(TX, TY, { kind: 'plant', refId: 't_plant' });
      }
      if (${JSON.stringify(scenario.building || null)}) {
        core.state.addBuilding({ id: 't_bld', defId: ${JSON.stringify(scenario.building)}, tx: TX, ty: TY, level: 1, progress: 0, animals: [], inventory: [{ itemId: 'egg', count: 3 }], residents: [], powered: true, poweredBy: [], builtDay: 1 });
        world.setOccupancy(TX, TY, { kind: 'building', refId: 't_bld' });
      }
      // 只瞄准、不动手：tapAt 现在会把活直接干了，按钮文案就成了"下一步"，
      // 而本测试要验的是"对着这一块地，按钮说的和核心做的是否同一件事"。
      core.selector.setTapTile(TX, TY);
      if (${JSON.stringify(scenario.giveItem || null)}) {
        const it = ${JSON.stringify(scenario.giveItem)};
        const s0 = st.player.inventory.find((x) => x.itemId === it);
        if (s0) s0.count = Math.max(s0.count, 1); else st.player.inventory.push({ itemId: it, count: 1 });
      }
      core.selectTool(${JSON.stringify(scenario.tool)});
      const snap = core.snapshot();
      // HUD 是 120ms 节流渲染，测试里强制渲染一次，避免读到上一帧的旧文案
      window.__ecovillage.hud.render(snap);
      const label = (document.querySelector('#action-pad .act-row') || {}).textContent || '';
      return JSON.stringify({
        label: label.trim(),
        hint: snap.contextHint,
        actionVerb: snap.action ? snap.action.verb : null,
        enabled: snap.action ? snap.action.enabled : null
      });
    })()`
  });
  if (r.exceptionDetails) return { err: r.exceptionDetails.exception?.description?.split('\n')[0] };
  return JSON.parse(r.result.value);
};

const scenarios = [
  { name: '草地+锄头', tool: 'hoe', terrain: 'grass', expect: '翻土' },
  { name: '树+锄头(关键)', tool: 'hoe', terrain: 'grass', node: 'tree_oak', expect: '砍伐' },
  { name: '树+斧头', tool: 'axe', terrain: 'grass', node: 'tree_oak', expect: '砍伐' },
  { name: '河+鱼竿(需先有竿)', tool: 'fishingRod', terrain: 'river', giveItem: 'fishing_rod', expect: '钓鱼' },
  { name: '成熟作物+镰刀', tool: 'sickle', terrain: 'farmland', crop: 'wheat', expect: '收获' },
  { name: '鸡舍+双手', tool: 'hands', terrain: 'grass', building: 'chicken_coop', expect: '收取产出' }
];

let failures = 0;
for (const s of scenarios) {
  await evaluate(s);
  if (s.giveItem) await sleep(900);
  const r = await evaluate(s);
  if (r.err) {
    failures++;
    console.log(`ERROR ${s.name}: ${r.err}`);
    continue;
  }
  // 判定标准：核心给出的动作 = 期望；且按钮文案与核心动作一致（不能各说各话）
  const coreOk = r.actionVerb === s.expect;
  const labelOk = r.label === s.expect;
  const ok = coreOk && labelOk;
  if (!ok) failures++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${s.name.padEnd(14)} 期望="${s.expect}" 按钮="${r.label}" 核心动作="${r.actionVerb ?? '(快照无 action 字段)'}" hint="${r.hint}"`
  );
}

console.log(failures > 0 ? `\n${failures}/${scenarios.length} 场景不一致` : `\n${scenarios.length}/${scenarios.length} 一致`);
chrome.kill();
process.exit(failures > 0 ? 1 : 0);
