/**
 * 客户端 ↔ 服务端的唯一消息契约（M1：服务端权威 + 账号云存档）。
 *
 * 两个方向分开定义，服务端只信 `ClientMsg`，客户端只信 `ServerMsg`。
 * 任何一端想加新消息，必须先改这个文件：协议漂了比功能少更难受。
 *
 * 设计约束（docs/multiplayer.md §1）：
 *  - 新开局的存档 payload 就有 855 KB，所以**不能**按帧广播全量状态。
 *    世界静态部分（tile）只在真的变了才发差量；HUD 要的那份投影本来就不含 tile，
 *    所以走 `hud` 通道按固定频率下发，这一条是量出来才这么设计的。
 *  - 服务端是唯一时钟与唯一裁决者；客户端只发意图，不发结论。
 */
import type { HUDStateSnapshot } from '../ui/contract';
import type { SaveSnapshot } from '../game/types';

// ---------------------------------------------------------------------------
// 标识
// ---------------------------------------------------------------------------

/** 账号 id（服务端生成） */
export type UserId = string;
/** 世界 id；M1 每个账号一个世界，M2 才支持多世界与成员 */
export type WorldId = string;

// ---------------------------------------------------------------------------
// 客户端 → 服务端
// ---------------------------------------------------------------------------

/** 客户端可请求的服务端操作。名字与 HUDHost 的方法一一对应，参数个数与类型服务端白名单校验。 */
export type OpName =
  | 'selectTool'
  | 'cycleTool'
  | 'setBuildMode'
  | 'confirmBuildAtCursor'
  | 'cancelBuild'
  | 'sellItem'
  | 'sellAll'
  | 'craft'
  | 'acceptOrder'
  | 'deliverOrder'
  | 'research'
  | 'buyAnimal'
  | 'sellAnimal'
  | 'cleanCoop'
  | 'feedCoop'
  | 'upgradeBuilding'
  | 'removeBuilding'
  | 'buyItem'
  | 'fishAt'
  | 'collectOutput'
  | 'storeItem'
  | 'setPaused'
  | 'newGame';

export type ClientMsg =
  /**
   * 首条消息：带 token 表示断线重连，不带则停在登录界面。
   *
   * `resume` 是客户端手里那份世界的"版本号"：同一个 worldId + 已经应用到的 seq +
   * 服务端的 epoch（每次装载世界重新生成）。三个都对得上才敢只补差量。
   * 服务端若还持有同一个实例、且这个 seq 落在它的重放窗口内，就只补发缺的那几包差量，
   * 不再重发 worldFull（实测一次全量走网线 636 KB：手机上 wifi 抖一下就付一次，太贵）。
   * 对不上就照旧走全量——宁可多发，也不能让客户端拿旧副本接新实例。
   */
  | { t: 'hello'; token: string | null; resume?: { worldId: WorldId; seq: number; epoch: number } | null }
  | { t: 'register'; user: string; pass: string }
  | { t: 'login'; user: string; pass: string }
  /** 移动意图（按住摇杆时每帧发，服务端自己节流） */
  | { t: 'move'; dx: number; dy: number; running: boolean }
  /** 主动作：对某块地做一次动作（砍/挖/种/浇/收/吃/喝…由服务端按当前状态裁决） */
  | { t: 'action'; tx: number; ty: number }
  /** 点击某块地（够近当场执行，够远走近后自动补做——与本地版同一语义） */
  | { t: 'tap'; tx: number; ty: number }
  /** 背包吃东西；itemId 省略则服务端挑最顶饿的 */
  | { t: 'eat'; itemId?: string }
  /** HUD 上其余按钮的通用入口，参数按 OpName 白名单校验 */
  | { t: 'op'; op: OpName; args: unknown[] }
  /** "等待生长"：请求服务端推进 N 个游戏日，不是客户端自己推时间 */
  | { t: 'fastForward'; days: number }
  | { t: 'saveNow' }
  | { t: 'ping'; at: number };

// ---------------------------------------------------------------------------
// 服务端 → 客户端
// ---------------------------------------------------------------------------

export type ServerMsg =
  /**
   * session.token 必须回给客户端：它只在这条 WS 消息里第一次拿到服务端签发的会话令牌，
   * 拿不到就存不进 TokenStore，"刷新页面自动回到村庄"根本不成立（hello 重连无从发起）。
   */
  | { t: 'welcome'; session: { userId: UserId; user: string; worldId: WorldId; token: string }; epoch: number }
  | { t: 'authError'; code: AuthCode; message: string }
  /**
   * 世界全量：只在连接/重连时发一次。复用 SaveSnapshot —— 客户端早有完整的读档应用路径
   * （applySnapshot），不必再造一套渲染模型。代价是这一份有 855 KB，所以稳态一律走差量。
   */
  | { t: 'worldFull'; seq: number; seed: number; snapshot: SaveSnapshot }
  /**
   * "你那份还作数"：紧随其后的若干包是客户端缺的差量，不会再有 worldFull。
   * from/to 是重放窗口的 seq 边界，客户端据此判断自己有没有漏掉中间段。
   * 收到它就该把加载界面关掉、把 worldReady 保持住；没收到就是走了全量。
   */
  | { t: 'resumed'; from: number; to: number }
  /** 静态世界差量：只有真的变过的 tile */
  | { t: 'worldDiff'; seq: number; tiles: TilePatch[] }
  /** 动态状态差量（实体、玩家、需求、电网、水、生态） */
  | { t: 'stateDiff'; seq: number; patch: StatePatch }
  /** HUD 投影，按固定频率下发；界面只读它，不再本地算 */
  | { t: 'hud'; seq: number; hud: HUDStateSnapshot }
  /** 一次操作的结果（音效/飘字/提示），语义与 WorkOutcome 相同 */
  | { t: 'outcome'; op: string; ok: boolean; toast?: OutcomeToast; popup?: OutcomePopup; sfx?: string; animate?: boolean }
  | { t: 'event'; name: string; payload?: unknown }
  | { t: 'pong'; at: number }
  /** 服务端权威时间，客户端据此校准本地显示（不做平滑，显示以服务端为准） */
  | { t: 'clock'; day: number; hour: number; minute: number; season: string; weather: string; temperature: number }
  | { t: 'bye'; reason: string };

export type AuthCode = 'bad_input' | 'taken' | 'nope' | 'closed' | 'server';

export interface OutcomeToast {
  message: string;
  kind: 'info' | 'good' | 'warn' | 'bad';
}

export interface OutcomePopup {
  text: string;
  tx: number;
  ty: number;
}

// ---------------------------------------------------------------------------
// 世界数据形状
// ---------------------------------------------------------------------------

/** 单格差量：只带真正变了的字段，null 表示"这里没有实体占位" */
export interface TilePatch {
  tx: number;
  ty: number;
  terrain?: string;
  occupancy?: 'plant' | 'building' | 'resource' | null;
  moisture?: number;
  fertility?: number;
}

/** 动态状态差量：玩家、作物、动物、建筑、NPC 与村庄聚合值 */
export interface StatePatch {
  /** 服务器单调递增序号，客户端据此丢弃乱序包 */
  seq: number;
  player: {
    px: number;
    py: number;
    facing: string;
    stamina: number;
    hunger: number;
    thirst: number;
    health: number;
  };
  plants?: { id: string; tx: number; ty: number; cropId: string; growth: number; stage: string; watered: boolean }[];
  buildings?: { id: string; defId: string; tx: number; ty: number; level: number; powered: boolean; progress: number }[];
  animals?: { id: string; defId: string; px: number; py: number; alive: boolean }[];
  npcs?: { id: string; name: string; job: string; px: number; py: number; happiness: number }[];
  resources?: { id: string; defId: string; tx: number; ty: number; hp: number; stage: string }[];
  ground?: { id: string; itemId: string; count: number; tx: number; ty: number }[];
}

export type ClientPayload = ClientMsg;
export type ServerPayload = ServerMsg;
