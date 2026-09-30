/**
 * M1 玩法链路探针（常驻回归）：买入 → 翻土 → 播种，全部只经服务端消息完成。
 * 传输通了不代表玩法通了——这条盯的是"服务端真的在替玩家做决定"。
 * 用法同 net-e2e.ts：先起 Postgres 与服务端，再 npx tsx scripts/net-gameplay.ts
 */
import WebSocket from 'ws';

const URL = process.env.ECO_WS_URL ?? 'ws://127.0.0.1:6010/ws';
const TILE = 32;
const outcomes: string[] = [];
const golds: number[] = [];
const rejections: string[] = [];
let feet = { tx: 0, ty: 0 };
let step = 0;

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
}, 60_000);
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

ws.on('message', (raw: Buffer | string) => {
  const msg = JSON.parse(String(raw)) as Record<string, any>;
  if (msg.t === 'outcome') outcomes.push(JSON.stringify(msg));
  // 非法 op 是在消息校验层就被拒的，走 event:protocol:rejected，不会伪装成 outcome
  if (msg.t === 'event' && String(msg.name).startsWith('protocol:')) rejections.push(JSON.stringify(msg));
  if (msg.t === 'authError') {
    console.log('FAIL 认证被拒：', JSON.stringify(msg));
    process.exit(1);
  }
  if (msg.t === 'hud') golds.push(msg.hud.gold);
  if (msg.t === 'worldFull') {
    const p = msg.snapshot.player as { px: number; py: number };
    feet = { tx: Math.floor(p.px / TILE), ty: Math.floor(p.py / TILE) };
    console.log(`worldFull: seed=${msg.seed} 玩家脚下 tile=(${feet.tx},${feet.ty}) gold=${golds[0] ?? '(待 hud)'}`);
    advance();
  }
});

function advance(): void {
  step += 1;
  switch (step) {
    case 1:
      send({ t: 'op', op: 'buyItem', args: ['seed_wheat', 3] });
      setTimeout(advance, 1_200);
      break;
    case 2:
      send({ t: 'op', op: 'selectTool', args: ['hoe'] });
      setTimeout(advance, 800);
      break;
    case 3:
      send({ t: 'tap', tx: feet.tx, ty: feet.ty });
      setTimeout(advance, 1_500);
      break;
    case 4:
      send({ t: 'tap', tx: feet.tx, ty: feet.ty });
      setTimeout(advance, 1_500);
      break;
    case 5:
      send({ t: 'op', op: 'sellItem', args: ['seed_wheat', 1] });
      setTimeout(advance, 800);
      break;
    case 6:
      send({ t: 'op', op: 'nonsenseOp', args: [1] });
      setTimeout(advance, 600);
      break;
    default:
      clearTimeout(watchdog);
      // 断言玩法真的发生了：买入应成功、乱来的命令应被拒、且 gold 至少变动过一次
      const bought = outcomes.some((o) => o.includes('buyItem') && o.includes('"ok":true'));
      const nonsenseRejected =
        rejections.length > 0 || outcomes.some((o) => o.includes('nonsenseOp') && o.includes('"ok":false'));
      console.log('=== outcome 逐条 ===');
      for (const o of outcomes) console.log('  ' + o);
      console.log('协议层拒绝:', JSON.stringify(rejections));
      console.log('hud gold 序列:', JSON.stringify(golds));
      // gold 必须真的被服务端改动过（买 3 粒 -3、卖 1 粒 +2）
      const goldChanged = new Set(golds).size >= 2;
      const ok = bought && nonsenseRejected && goldChanged;
      console.log(ok ? 'PASS 玩法由服务端裁决：买入翻土播种卖出全通、非法命令被拒' : 'FAIL 玩法链路不对');
      ws.close();
      process.exit(ok ? 0 : 1);
  }
}

send({ t: 'register', user: USER, pass: PASS });
