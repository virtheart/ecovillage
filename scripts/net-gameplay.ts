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
let feet = { tx: 0, ty: 0 };
let step = 0;

const ws = new WebSocket(URL);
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
      console.log('=== outcome 逐条 ===');
      for (const o of outcomes) console.log('  ' + o);
      console.log('hud gold 序列:', JSON.stringify(golds));
      ws.close();
      process.exit(0);
  }
}

send({ t: 'login', user: 'probe_1iv1', pass: 'probe-password-1' });
