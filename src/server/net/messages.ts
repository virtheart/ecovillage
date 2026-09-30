/**
 * 入站消息的校验与派发（服务端是唯一裁决者：客户端只发意图，结论在这里产生）。
 *
 * 为什么这么啰嗦：核心里有**会抛异常**的入口——`PlayerSystem.eat()` 拿到未知的
 * itemId 直接 `throw new Error('missing def: …')`。一条畸形的 `eat` 如果不先校验
 * 就撞上它，抛出的异常会打断这一拍的 tick；更糟的是玩家状态可能只改了一半。
 * 所以规矩是：先按协议白名单把类型/范围/存在性查干净，再碰模拟；
 * 派发处再套一层 try/catch 兜底，任何漏网的畸形消息最多让这一条命令失败，
 * 不能让进程崩、也不能让这个世界留下"半次操作"。
 */

import { WORLD_TILE_H, WORLD_TILE_W } from '../../game/constants';
import { ToolType } from '../../game/types';
import type { WorkOutcome, GameCoreAPI, CoreDefs } from '../../game/GameCoreAPI';
import type { ClientMsg, OpName, ServerMsg } from '../../shared/protocol';

// --- 可调项 -----------------------------------------------------------------
/** 单条消息上限：协议里没有哪种消息需要更大（存档不下行走消息） */
export const MAX_MESSAGE_BYTES = 8 * 1024;
/** 字符串型 id 的长度上限（真实 id 都在 30 字符内，留足余量只为挡住乱码） */
const MAX_ID_LENGTH = 64;
/** 数量类参数上限：一次卖 9999 已经远超任何合理批量 */
const MAX_COUNT = 9_999;
/** 移动方向：只接受单位向量分量，服务端不猜"你到底想往哪走" */
const MAX_DIR_MAGNITUDE = 1;
/**
 * 等待生长的夹取范围：**0.5 到 3 个游戏日**。
 * 核心自己的 clamp 是 0.5..12（createCore.fastForward），但那是单人版键盘的余量；
 * 服务端权威之后一次申请最多 3 天——再大就是"按一次按钮跳过半季"，
 * 动物饲料、水、玩家体力都是按天扣的，跳过头的世界回来必然是死的。
 */
const FAST_FORWARD_MIN_DAYS = 0.5;
const FAST_FORWARD_MAX_DAYS = 3;
/** ping.at 只用来算 RTT，允许的时间戳跨度 */
const PING_TIMESTAMP_MAX = 1e14;

// --- 每类消息的限流预算 -----------------------------------------------------
/** 摇杆每帧一条 move：60Hz 是客户端的上限，服务端给 2 倍余量后丢弃更多 */
export const MOVE_LIMIT = { capacity: 120, windowMs: 1_000 };
/** 主动作/点击/其它 op：人手不可能超过 10/s，20 已经宽松 */
export const ACTION_LIMIT = { capacity: 20, windowMs: 1_000 };
/** 兜底：所有消息合计，挡住"用 op 洪水淹没服务器" */
export const OVERALL_LIMIT = { capacity: 300, windowMs: 1_000 };

// ---------------------------------------------------------------------------
// 参数白名单
// ---------------------------------------------------------------------------

type ArgKind =
  | 'itemId'
  | 'buildingId'
  | 'buildingIdOrNull'
  | 'animalId'
  | 'recipeId'
  | 'techId'
  | 'orderId'
  | 'tool'
  | 'dir'
  | 'count'
  | 'bool'
  | 'tileX'
  | 'tileY';

interface ArgSpec {
  readonly kind: ArgKind;
  /** true 表示这一位允许 undefined（对应协议里的可选参数，例如 eat 的 itemId） */
  readonly optional?: boolean;
}

/**
 * 每个 op 的**位置参数**签名。加新 op 必须在这里加一行，否则消息会被拒收——
 * 这是故意的：白名单漏一条的后果是"命令静默不生效"，比报错更难查。
 */
const OP_ARGS: Record<OpName, readonly ArgSpec[]> = {
  selectTool: [{ kind: 'tool' }],
  cycleTool: [{ kind: 'dir' }],
  setBuildMode: [{ kind: 'buildingIdOrNull', optional: true }],
  confirmBuildAtCursor: [],
  cancelBuild: [],
  sellItem: [{ kind: 'itemId' }, { kind: 'count' }],
  sellAll: [],
  craft: [{ kind: 'recipeId' }],
  acceptOrder: [{ kind: 'orderId' }],
  deliverOrder: [{ kind: 'orderId' }],
  research: [{ kind: 'techId' }],
  buyAnimal: [{ kind: 'animalId' }, { kind: 'buildingIdOrNull', optional: true }],
  sellAnimal: [{ kind: 'animalId' }],
  cleanCoop: [{ kind: 'buildingId' }],
  feedCoop: [{ kind: 'buildingId' }, { kind: 'itemId' }, { kind: 'count' }],
  upgradeBuilding: [{ kind: 'buildingId' }],
  removeBuilding: [{ kind: 'buildingId' }],
  buyItem: [{ kind: 'itemId' }, { kind: 'count' }],
  fishAt: [{ kind: 'tileX' }, { kind: 'tileY' }],
  collectOutput: [{ kind: 'buildingId' }],
  storeItem: [{ kind: 'buildingId' }, { kind: 'itemId' }, { kind: 'count' }],
  setPaused: [{ kind: 'bool' }],
  newGame: []
};

const OP_NAMES = new Set<string>(Object.keys(OP_ARGS));
const TOOL_VALUES = new Set<string>(Object.values(ToolType));
const MSG_TYPES = new Set<string>([
  'hello',
  'register',
  'login',
  'move',
  'action',
  'tap',
  'eat',
  'op',
  'fastForward',
  'saveNow',
  'ping'
]);

/**
 * `resume` 只在这里做形状校验；"这份副本还作数吗"由服务端按 worldId + epoch + 重放窗口判定。
 * 形状不对就当作没带 —— 重连退化成全量是可接受的代价，
 * 反过来（拿一份过期副本去接一个新的世界实例）才是不能接受的那种错。
 */
function readResume(value: unknown): { worldId: string; seq: number; epoch: number } | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (!isIdString(record.worldId)) return null;
  if (!Number.isInteger(record.seq) || (record.seq as number) < 0) return null;
  if (!Number.isInteger(record.epoch) || (record.epoch as number) < 0) return null;
  return { worldId: record.worldId, seq: record.seq as number, epoch: record.epoch as number };
}

export type Validated =
  | { readonly ok: true; readonly msg: ClientMsg }
  | { readonly ok: false; readonly reason: string };

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= min && value <= max;
}

function isIdString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;
}

function inBounds(tx: number, ty: number): boolean {
  return Number.isInteger(tx) && Number.isInteger(ty) && tx >= 0 && ty >= 0 && tx < WORLD_TILE_W && ty < WORLD_TILE_H;
}

// ---------------------------------------------------------------------------
// 入站解析
// ---------------------------------------------------------------------------

/** 只做结构与范围检查，不查 id 是否真的存在（那需要 defs，留给派发前的一步） */
export function parseClientMessage(raw: string): Validated {
  if (raw.length > MAX_MESSAGE_BYTES) return reject('消息过大');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return reject('消息不是合法 JSON');
  }
  return validateMessage(value);
}

export function validateMessage(value: unknown): Validated {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return reject('消息必须是 JSON 对象');
  }
  const record = value as Record<string, unknown>;
  const t = record.t;
  if (typeof t !== 'string' || !MSG_TYPES.has(t)) return reject('未知消息类型');

  switch (t) {
    case 'hello': {
      const token = record.token;
      if (token !== null && !isIdString(token)) return reject('token 形状不对');
      const resume = readResume(record.resume);
      return accept(resume ? { t: 'hello', token: token ?? null, resume } : { t: 'hello', token: token ?? null });
    }
    case 'register':
    case 'login': {
      const user = record.user;
      const pass = record.pass;
      if (typeof user !== 'string' || typeof pass !== 'string') return reject('用户名/密码必须是字符串');
      // 这里只挡尺寸离谱的输入（DoS / 日志污染）；格式与强度规则由 auth.ts 判定，
      // 免得同一套规则在两处各写一遍然后开始漂移
      if (user.length === 0 || user.length > MAX_ID_LENGTH * 2) return reject('用户名长度不合法');
      if (pass.length === 0 || pass.length > 1_024) return reject('密码长度不合法');
      return accept({ t, user, pass });
    }
    case 'move': {
      const { dx, dy, running } = record;
      if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return reject('移动方向必须是有限数');
      if (Math.abs(dx) > MAX_DIR_MAGNITUDE || Math.abs(dy) > MAX_DIR_MAGNITUDE) return reject('移动方向超出单位范围');
      if (typeof running !== 'boolean') return reject('running 必须是布尔');
      return accept({ t: 'move', dx, dy, running });
    }
    case 'action':
    case 'tap': {
      const { tx, ty } = record;
      if (!isFiniteNumber(tx) || !isFiniteNumber(ty) || !inBounds(tx, ty)) return reject('地块坐标越界');
      return accept({ t, tx, ty });
    }
    case 'eat': {
      const itemId = record.itemId;
      if (itemId !== undefined && !isIdString(itemId)) return reject('itemId 形状不对');
      return accept(itemId === undefined ? { t: 'eat' } : { t: 'eat', itemId });
    }
    case 'op': {
      const op = record.op;
      const args = record.args;
      if (typeof op !== 'string' || !OP_NAMES.has(op)) return reject('未知操作名');
      if (!Array.isArray(args)) return reject('args 必须是数组');
      return accept({ t: 'op', op: op as OpName, args });
    }
    case 'fastForward': {
      const days = record.days;
      if (!isFiniteNumber(days)) return reject('days 必须是有限数');
      const clamped = Math.min(FAST_FORWARD_MAX_DAYS, Math.max(FAST_FORWARD_MIN_DAYS, days));
      return accept({ t: 'fastForward', days: clamped });
    }
    case 'saveNow':
      return accept({ t: 'saveNow' });
    case 'ping': {
      const at = record.at;
      if (!isFiniteNumber(at) || Math.abs(at) > PING_TIMESTAMP_MAX) return reject('ping.at 不合法');
      return accept({ t: 'ping', at });
    }
    default:
      return reject('未知消息类型');
  }
}

function accept(msg: ClientMsg): Validated {
  return { ok: true, msg };
}

function reject(reason: string): Validated {
  return { ok: false, reason };
}

// ---------------------------------------------------------------------------
// op 参数校验（需要 defs 的那一层）
// ---------------------------------------------------------------------------

export type ArgValue = string | number | boolean | null | undefined;

export type OpCheck = { readonly ok: true; readonly args: readonly ArgValue[] } | { readonly ok: false; readonly reason: string };

/**
 * 按 OP_ARGS 逐位校验，并顺带查 id 是否真的存在（用核心的 defs 表——
 * 它就是模拟正在用的那张表，服务端不必也没有第二份真相）。
 * 未知 id 一律拒收：`eat` 拿到缺定义的物品会抛异常，见文件头。
 */
export function checkOpArgs(op: OpName, args: readonly unknown[], defs: CoreDefs): OpCheck {
  const specs = OP_ARGS[op];
  if (args.length > specs.length) return { ok: false, reason: `${op} 参数过多` };
  const out: ArgValue[] = [];
  for (let index = 0; index < specs.length; index++) {
    const spec = specs[index];
    if (!spec) return { ok: false, reason: `${op} 签名表不完整` };
    const value = args[index];
    if (value === undefined) {
      if (!spec.optional) return { ok: false, reason: `${op} 缺第 ${index + 1} 个参数` };
      out.push(undefined);
      continue;
    }
    const checked = checkArg(spec.kind, value, defs);
    if (checked === null) return { ok: false, reason: `${op} 第 ${index + 1} 个参数不合法` };
    out.push(checked);
  }
  return { ok: true, args: out };
}

/** 返回 null 表示不合法 */
function checkArg(kind: ArgKind, value: unknown, defs: CoreDefs): ArgValue | null {
  switch (kind) {
    case 'itemId':
      return isIdString(value) && defs.items[value] ? value : null;
    case 'buildingId':
      return isIdString(value) && defs.buildings[value] ? value : null;
    case 'buildingIdOrNull':
      return value === null || (isIdString(value) && defs.buildings[value]) ? value : null;
    case 'animalId':
      return isIdString(value) && defs.animals[value] ? value : null;
    case 'recipeId':
      return isIdString(value) && defs.recipes[value] ? value : null;
    case 'techId':
      return isIdString(value) && defs.technologies[value] ? value : null;
    // 订单表不在 CoreDefs 里（协议缺口，见交付说明），只能交给核心自己判：
    // acceptOrder/deliverOrder 对未知 id 都回 ok:false，不会抛也不会改状态
    case 'orderId':
      return isIdString(value) ? value : null;
    case 'tool':
      return typeof value === 'string' && TOOL_VALUES.has(value) ? value : null;
    case 'dir':
      return value === 1 || value === -1 ? value : null;
    case 'count':
      return isIntInRange(value, 0, MAX_COUNT) ? value : null;
    case 'bool':
      return typeof value === 'boolean' ? value : null;
    case 'tileX':
      return isIntInRange(value, 0, WORLD_TILE_W - 1) ? value : null;
    case 'tileY':
      return isIntInRange(value, 0, WORLD_TILE_H - 1) ? value : null;
  }
}

// ---------------------------------------------------------------------------
// 派发
// ---------------------------------------------------------------------------

export type Dispatch =
  | { readonly kind: 'outcome'; readonly op: string; readonly outcome: WorkOutcome }
  /** newGame 不是 core 能自己完成的事：它要换 seed、清 payload、重建世界，交给 WorldHost */
  | { readonly kind: 'restart'; readonly op: string };

/** 调用前必须先过 checkOpArgs；这里仍做二次读取，保证越界访问只会走到 unreachable 分支 */
export function dispatchOp(core: GameCoreAPI, op: OpName, args: readonly ArgValue[]): Dispatch {
  const str = (i: number): string => {
    const v = args[i];
    if (typeof v !== 'string') throw new Error(`${op} 参数 ${i} 不是字符串`);
    return v;
  };
  const num = (i: number): number => {
    const v = args[i];
    if (typeof v !== 'number') throw new Error(`${op} 参数 ${i} 不是数字`);
    return v;
  };
  const bool = (i: number): boolean => {
    const v = args[i];
    if (typeof v !== 'boolean') throw new Error(`${op} 参数 ${i} 不是布尔`);
    return v;
  };
  const idOrNull = (i: number): string | null => {
    const v = args[i];
    if (v === null || v === undefined) return v ?? null;
    if (typeof v !== 'string') throw new Error(`${op} 参数 ${i} 不是字符串或 null`);
    return v;
  };

  switch (op) {
    case 'newGame':
      return { kind: 'restart', op };
    case 'selectTool': {
      // selectTool 对未解锁的工具只发一条全局 toast（服务端收不到），
      // 所以这里自己按同一份数据判定，保证客户端拿得到 ok:false
      const tool = str(0) as ToolType;
      if (!core.view.state.player.tools.includes(tool)) {
        return {
          kind: 'outcome',
          op,
          outcome: { ok: false, toast: { message: '这个工具还没解锁', kind: 'warn' } }
        };
      }
      core.selectTool(tool);
      return { kind: 'outcome', op, outcome: { ok: true } };
    }
    case 'cycleTool':
      core.cycleTool(num(0) as 1 | -1);
      return { kind: 'outcome', op, outcome: { ok: true } };
    case 'setBuildMode':
      return { kind: 'outcome', op, outcome: core.setBuildMode(idOrNull(0)) };
    case 'confirmBuildAtCursor': {
      // 与 MainScene 的 HUD 绑定同一条：确认键打在"当前目标格"上
      const target = core.view.target;
      return { kind: 'outcome', op, outcome: core.tryBuildAt(target.tx, target.ty) };
    }
    case 'cancelBuild':
      return { kind: 'outcome', op, outcome: core.setBuildMode(null) };
    case 'sellItem':
      return { kind: 'outcome', op, outcome: core.sell(str(0), num(1)) };
    case 'sellAll':
      return { kind: 'outcome', op, outcome: core.sellAll() };
    case 'craft':
      return { kind: 'outcome', op, outcome: core.craft(str(0)) };
    case 'acceptOrder':
      return { kind: 'outcome', op, outcome: core.acceptOrder(str(0)) };
    case 'deliverOrder':
      return { kind: 'outcome', op, outcome: core.deliverOrder(str(0)) };
    case 'research':
      return { kind: 'outcome', op, outcome: core.research(str(0)) };
    case 'buyAnimal':
      return { kind: 'outcome', op, outcome: core.buyAnimal(str(0), idOrNull(1)) };
    case 'sellAnimal':
      return { kind: 'outcome', op, outcome: core.sellAnimal(str(0)) };
    case 'cleanCoop':
      return { kind: 'outcome', op, outcome: core.cleanCoop(str(0)) };
    case 'feedCoop':
      return { kind: 'outcome', op, outcome: core.feedCoop(str(0), str(1), num(2)) };
    case 'upgradeBuilding':
      return { kind: 'outcome', op, outcome: core.upgradeBuilding(str(0)) };
    case 'removeBuilding':
      return { kind: 'outcome', op, outcome: core.removeBuilding(str(0)) };
    case 'buyItem':
      return { kind: 'outcome', op, outcome: core.buyItem(str(0), num(1)) };
    case 'fishAt':
      return { kind: 'outcome', op, outcome: core.fishAt(num(0), num(1)) };
    case 'collectOutput':
      return { kind: 'outcome', op, outcome: core.collectOutput(str(0)) };
    case 'storeItem':
      return { kind: 'outcome', op, outcome: core.storeItem(str(0), str(1), num(2)) };
    case 'setPaused':
      core.setPaused(bool(0));
      return { kind: 'outcome', op, outcome: { ok: true } };
  }
}

/** 把 WorkOutcome 折算成协议消息；核心不给 toast 时不硬造一条 */
export function outcomeMessage(op: string, outcome: WorkOutcome): ServerMsg {
  return {
    t: 'outcome',
    op,
    ok: outcome.ok,
    ...(outcome.toast ? { toast: outcome.toast } : {}),
    ...(outcome.popup ? { popup: outcome.popup } : {}),
    ...(outcome.sfx ? { sfx: outcome.sfx } : {}),
    ...(outcome.animate !== undefined ? { animate: outcome.animate } : {})
  };
}

// ---------------------------------------------------------------------------
// 限流
// ---------------------------------------------------------------------------

/**
 * 定窗计数：窗口内超过容量就丢。
 * 丢消息而不是排队——洪水来的时候排队等于把别人的延迟一起搭上，
 * 而对游戏来说"你刚才那 200 条点击里我只处理前 20 条"才是正确行为。
 */
export class RateWindow {
  private windowStart = 0;
  private count = 0;

  constructor(
    private readonly capacity: number,
    private readonly windowMs: number
  ) {}

  take(nowMs: number): boolean {
    if (nowMs - this.windowStart >= this.windowMs) {
      this.windowStart = nowMs;
      this.count = 0;
    }
    this.count += 1;
    return this.count <= this.capacity;
  }
}

export interface ConnectionLimiter {
  readonly move: RateWindow;
  readonly action: RateWindow;
  readonly overall: RateWindow;
}

export function createLimiter(): ConnectionLimiter {
  return {
    move: new RateWindow(MOVE_LIMIT.capacity, MOVE_LIMIT.windowMs),
    action: new RateWindow(ACTION_LIMIT.capacity, ACTION_LIMIT.windowMs),
    overall: new RateWindow(OVERALL_LIMIT.capacity, OVERALL_LIMIT.windowMs)
  };
}

/** 返回 null 表示这条消息该被丢掉 */
export function limitCheck(limiter: ConnectionLimiter, msg: ClientMsg, nowMs: number): boolean {
  if (!limiter.overall.take(nowMs)) return false;
  if (msg.t === 'move') return limiter.move.take(nowMs);
  if (msg.t === 'action' || msg.t === 'tap' || msg.t === 'op') return limiter.action.take(nowMs);
  return true;
}
