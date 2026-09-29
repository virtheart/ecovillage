import type {
  ActiveOrder,
  ClockState,
  EcoReport,
  ItemStack,
  SkillType,
  ToolType
} from '../game/types';

/**
 * HUD 与游戏核心之间的唯一接口。UI agent 只依赖本文件，不得 import 任何 System 类；
 * 游戏核心只通过本契约驱动界面。这样 DOM 层与 Phaser 层可独立演进。
 */

export interface EnergyView {
  produced: number;
  consumed: number;
  stored: number;
}

export interface WaterView {
  clean: number;
  waste: number;
  reservoir: number;
  /** 玩家水壶余量 0..1 */
  can: number;
}

export interface BuildOption {
  buildingId: string;
  name: string;
  description: string;
  affordable: boolean;
  cost: { label: string; have: number; need: number }[];
  lockedReason?: string;
}

export interface CraftOption {
  recipeId: string;
  name: string;
  affordable: boolean;
  inputs: { itemId: string; label: string; have: number; need: number }[];
}

export interface TechOption {
  techId: string;
  name: string;
  branch: string;
  tier: number;
  cost: number;
  affordable: boolean;
  researched: boolean;
  requires: string[];
  description: string;
}

export interface HUDStateSnapshot {
  clock: ClockState;
  gold: number;
  energy: EnergyView;
  water: WaterView;
  eco: EcoReport;
  population: number;
  /** 0..100 综合幸福度 */
  happiness: number;
  stamina: number;
  maxStamina: number;
  hunger: number;
  thirst: number;
  selectedTool: ToolType;
  tools: ToolType[];
  inventory: ItemStack[];
  skills: Record<SkillType, number>;
  techPoints: number;
  unlockedTech: string[];
  orders: ActiveOrder[];
  /** 玩家当前所站 tile 的上下文提示，例如 "橡树 · 需要斧头" */
  contextHint: string | null;
  buildMode: string | null;
  paused: boolean;
  /** 自动存档时间戳，0 表示从未 */
  lastSavedAt: number;
}

/** 主场景暴露给 UI 的操作面 */
export interface HUDHost {
  selectTool(tool: ToolType): void;
  cycleTool(dir: 1 | -1): void;
  setBuildMode(buildingId: string | null): void;
  confirmBuildAtCursor(): void;
  cancelBuild(): void;
  sellItem(itemId: string, count: number): void;
  sellAll(): void;
  craft(recipeId: string): void;
  acceptOrder(orderId: string): void;
  deliverOrder(orderId: string): void;
  research(techId: string): void;
  /** 等待生长：推进 N 个游戏日（移动端刚需，PC 上也可用） */
  fastForward?(days: number): void;
  save(): void;
  load(): void;
  newGame(): void;
  setPaused(value: boolean): void;
  toggleFullscreen(): void;
  listBuildOptions(): BuildOption[];
  listCraftOptions(): CraftOption[];
  listTechOptions(): TechOption[];
}

export type ToastKind = 'info' | 'good' | 'warn' | 'bad';

/**
 * 输入桥：HUD 的虚拟摇杆/动作键/点地通过它写回游戏，MainScene 每帧读取。
 * 方向是单向的 —— UI 只写，场景只读，避免两边互相持有状态。
 */
export interface ControlSink {
  /** 归一化方向，长度 0..1 */
  setMove(x: number, y: number): void;
  setRun(run: boolean): void;
  pressAction(): void;
  /** 玩家点到的屏幕坐标（clientX/clientY），世界坐标由场景侧换算 */
  tapAtScreen(clientX: number, clientY: number): void;
  reset(): void;
}

export interface HUD {
  /** 由 MainScene 在 create 后调用；HUD 在这里注册 DOM 事件并持有 host 与输入写入端 */
  mount(host: HUDHost, sink: ControlSink): void;
  /** 每帧或节流调用，把最新状态投影到 DOM */
  render(state: HUDStateSnapshot): void;
  toast(message: string, kind?: ToastKind): void;
  /** 打开某个面板（inventory/build/eco/village/tech/orders/help） */
  openPanel(name: string): void;
  closePanel(): void;
  isTouch(): boolean;
  /** 横竖屏切换时重排布局 */
  setOrientation(landscape: boolean): void;
  destroy(): void;
}
