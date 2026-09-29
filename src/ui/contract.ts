import type {
  ActiveOrder,
  ClockState,
  EcoReport,
  ItemStack,
  SkillType,
  ToolType
} from '../game/types';

// 面板层需要引用这些基础数据类型，这里转出，避免 UI 直接 import 游戏内部模块
export type { EcoReport, ItemStack, SkillType, ToolType } from '../game/types';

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

/** 畜舍里的一只动物（§14 状态必须可见，不能只是一个数字） */
export interface OwnedAnimalView {
  id: string;
  animalId: string;
  name: string;
  stage: string;
  health: number;
  hunger: number;
  mood: number;
  /** 距下次产出天数 */
  produceIn: number;
  alive: boolean;
}

/** 可购买的活体动物 + 它需要哪种畜舍（没有畜舍时明确给出原因） */
export interface AnimalOption {
  animalId: string;
  name: string;
  price: number;
  description: string;
  productLabel: string;
  affordable: boolean;
  /** 已建好且未满的畜舍；null 表示无处可放 */
  homeBuildingId: string | null;
  homeLabel: string | null;
  canBuy: boolean;
  reason?: string;
}

export interface BuildingInfoView {
  id: string;
  defId: string;
  name: string;
  description: string;
  level: number;
  powered: boolean;
  needsPower: boolean;
  energyUse: number;
  waterUse: number;
  workers: number;
  animals: OwnedAnimalView[];
  stock: { itemId: string; label: string; count: number }[];
  upgradeCost: { label: string; have: number; need: number }[];
  canUpgrade: boolean;
  refund: { label: string; count: number }[];
  capacityLabel: string | null;
  /** 畜舍清洁度 0..1，1 = 干净（§14 粪便堆积会掉健康） */
  cleanliness: number | null;
  /** 可以往这个建筑里补的饲料候选 */
  feedOptions: { itemId: string; label: string; owned: number }[];
}

/** 商店货架（§28）：种子、工具、材料、活畜补货 */
export interface ShopItemOption {
  itemId: string;
  name: string;
  category: string;
  price: number;
  affordable: boolean;
  owned: number;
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
  /** 玩家当前目标地块：UI 需要坐标才能直接调用 fishAt / 建造确认 */
  target: {
    tx: number;
    ty: number;
    terrain: string | null;
    /** 该格是否为可钓水域（§16） */
    water: boolean;
    inRange: boolean;
    /** 目标上挂着的实体类型 */
    occupancy: 'plant' | 'building' | 'resource' | null;
  } | null;
  /**
   * 按下主动作键真正会执行什么。必须由核心给出：
   * 按钮文案若由 UI 自己按"当前工具"推导，就会和"目标+工具"共同决定的真实动作分叉
   * （玩家看到"翻土"、按下去却在砍树，表现为"点了没反应"）。
   */
  action: {
    verb: string;
    enabled: boolean;
    /** enabled=false 时给玩家的原因 */
    reason: string | null;
    kind: 'work' | 'build' | 'idle';
  };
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
  /** 畜牧：在商店买活体动物并入住指定畜舍 */
  buyAnimal(animalId: string, homeBuildingId: string | null): void;
  /** 畜牧：卖出/屠宰一只 */
  sellAnimal(animalId: string): void;
  /** 畜牧：清理畜舍（粪便→堆肥，§20） */
  cleanCoop(buildingId: string): void;
  /** 畜牧：给畜舍补饲料 */
  feedCoop(buildingId: string, itemId: string, count: number): void;
  /** 建筑：升级 / 拆除 */
  upgradeBuilding(buildingId: string): void;
  removeBuilding(buildingId: string): void;
  /** 商店购买（§28 玩家也可买入种子/工具/材料） */
  buyItem(itemId: string, count: number): void;
  /** 钓鱼（§16）：在选中水域用鱼竿 */
  fishAt(tx: number, ty: number): void;
  /** 从任意储物/生产建筑把成品取回背包 */
  collectOutput(buildingId: string): void;
  /** 把背包物品存进仓库建筑 */
  storeItem(buildingId: string, itemId: string, count: number): void;
  save(): void;
  load(): void;
  newGame(): void;
  setPaused(value: boolean): void;
  toggleFullscreen(): void;
  listBuildOptions(): BuildOption[];
  listCraftOptions(): CraftOption[];
  listTechOptions(): TechOption[];
  listAnimalOptions(): AnimalOption[];
  listShopOptions(): ShopItemOption[];
  /** 玩家当前站在哪栋建筑旁就返回它的信息（用于建筑详情面板） */
  nearbyBuildingInfo(): BuildingInfoView | null;
  /** 全部畜舍（畜牧面板要能远程查看/喂食，不能只靠走到跟前） */
  listLivestockBuildings(): BuildingInfoView[];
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
