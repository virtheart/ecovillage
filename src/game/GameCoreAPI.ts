import type {
  AnimalOption,
  BuildingInfoView,
  HUDStateSnapshot,
  HUDHost,
  ShopItemOption,
  VillagerView,
  ToastKind
} from '../ui/contract';
import type { WorkTarget } from './engine/TargetSelector';
import type { GameState } from './state/GameState';
import type { World } from './world/World';
import type { ClockState, Season, TimeOfDay, ToolType, WeatherType } from './types';

import type {
  BuildingDefinition,
  CropDefinition,
  ItemDefinition,
  RecipeDefinition,
  ResourceNodeDefinition,
  TechnologyDefinition,
  AnimalDefinition
} from './types';
import type { SfxName } from './managers/AudioManager';
import type { SaveRejectReason, SaveStore } from './systems/SaveSystem';

/**
 * 模拟的运行环境注入点（多人服务端的接缝）。
 *
 * 除这里之外，src/game 的 systems/state/entities/data/world 不碰任何浏览器对象，
 * 所以服务端可以直接复用同一份玩法，只是把它换成数据库与固定步长时钟。
 */
export interface CoreEnv {
  /** 世界种子：浏览器放 localStorage，服务端按世界记录放数据库（否则换设备会生成另一张图） */
  readSeed(): number | null;
  writeSeed(seed: number): void;
  clearSeed(): void;
  /** 存档仓库：缺省 = 浏览器 IndexedDB→localStorage 回落；服务端传数据库实现 */
  store?: SaveStore;
  /** 客户端才需要按真实时间节流的自动存档；服务端自己按 tick 落盘，这里关掉 */
  autoSave?: boolean;
  /**
   * 有档却被拒绝（版本策略 / payload 损坏）时的通知：boot 会照常开一片新荒地，
   * 但宿主必须知道——继续写盘就会把玩家唯一那份存档盖掉（服务端据此冻写盘）。
   */
  onSaveRejected?(info: { reason: SaveRejectReason; version: number | null }): void;
}

/** 一次玩家操作的结果，交给 MainScene 决定播什么音效/飘字/提示 */
export interface WorkOutcome {
  ok: boolean;
  toast?: { message: string; kind: ToastKind };
  popup?: { text: string; tx: number; ty: number };
  sfx?: SfxName;
  /** 让玩家视角做一次操作反馈动画 */
  animate?: boolean;
}

/** 定义表在核心与视图之间单向下发，视图不 import data 模块 */
export interface CoreDefs {
  crops: Record<string, CropDefinition>;
  animals: Record<string, AnimalDefinition>;
  buildings: Record<string, BuildingDefinition>;
  resources: Record<string, ResourceNodeDefinition>;
  items: Record<string, ItemDefinition>;
  recipes: Record<string, RecipeDefinition>;
  technologies: Record<string, TechnologyDefinition>;
}

/** MainScene 每帧需要同步到视图与 HUD 的世界快照 */
export interface CoreView {
  world: World;
  state: GameState;
  clock: ClockState;
  weather: WeatherType;
  /** 0..1，驱动雨滴密度与压暗强度 */
  weatherIntensity: number;
  timeOfDay: TimeOfDay;
  isNight: boolean;
  season: Season;
  target: WorkTarget;
  buildMode: string | null;
  paused: boolean;
}

/**
 * 场景层与玩法逻辑之间的唯一边界。MainScene 只认这个接口，
 * 玩法系统怎么组合（Farming/Animal/Building/…）都收敛在 GameCore 实现里，
 * 因此系统重构不会波及渲染与输入代码。
 */
export interface GameCoreAPI {
  readonly view: CoreView;
  readonly defs: CoreDefs;
  /** 有存档则读档，否则生成新世界；返回本次开局方式 */
  boot(): Promise<'loaded' | 'new'>;
  tick(deltaMs: number): void;
  movePlayer(dirX: number, dirY: number, running: boolean, deltaMs: number): void;
  /** 主动作：按当前目标地块与所选工具决定砍/挖/种/浇/收/捡/交谈 */
  primaryAction(): WorkOutcome;
  /** 吃东西：给 itemId 吃指定那件，不给就挑最顶饿的 */
  eat(itemId?: string): WorkOutcome;
  selectTool(tool: ToolType): void;
  cycleTool(dir: 1 | -1): void;
  setBuildMode(buildingId: string | null): WorkOutcome;
  /** 建造合法性：与 place() 同一判定，供预览轮廓着色 */
  canPlaceBuilding(defId: string, tx: number, ty: number): boolean;
  tryBuildAt(tx: number, ty: number): WorkOutcome;
  /** 点某块地：近则当场干活，远则请求走近后自动补上这次动作 */
  tapAt(tx: number, ty: number): WorkOutcome | null;
  /** 场景注入：核心请求把玩家移动到某世界坐标（点击远处地块时先走近） */
  onRequestMove: ((worldX: number, worldY: number) => void) | null;
  /** 取走核心在 tick 内自行触发的动作反馈（点远处地块→走近→自动干活），每帧调用 */
  takeAutoOutcome(): WorkOutcome | null;
  /**
   * 取走"这一帧需要重绘"的格子。只有远端核心有：本地核心的 tile 变更是自己改的，
   * 改完顺手就标了脏，不需要这条路。所以是可选方法，场景层用 ?. 调。
   */
  consumeDirtyTiles?(): { tx: number; ty: number }[];
  sell(itemId: string, count: number): WorkOutcome;
  sellAll(): WorkOutcome;
  craft(recipeId: string): WorkOutcome;
  acceptOrder(orderId: string): WorkOutcome;
  deliverOrder(orderId: string): WorkOutcome;
  research(techId: string): WorkOutcome;
  buyAnimal(animalId: string, homeBuildingId: string | null): WorkOutcome;
  sellAnimal(animalId: string): WorkOutcome;
  cleanCoop(buildingId: string): WorkOutcome;
  feedCoop(buildingId: string, itemId: string, count: number): WorkOutcome;
  upgradeBuilding(buildingId: string): WorkOutcome;
  removeBuilding(buildingId: string): WorkOutcome;
  buyItem(itemId: string, count: number): WorkOutcome;
  fishAt(tx: number, ty: number): WorkOutcome;
  storeItem(buildingId: string, itemId: string, count: number): WorkOutcome;
  collectOutput(buildingId: string): WorkOutcome;
  animalOptions(): AnimalOption[];
  shopOptions(): ShopItemOption[];
  nearbyBuildingInfo(): BuildingInfoView | null;
  listLivestockBuildings(): BuildingInfoView[];
  /** 村民名册（§25 职业/住所/工作地/日程） */
  villagers(): VillagerView[];
  /** 移动端等待生长：推进 days 个游戏日并汇总发生了什么 */
  fastForward(days: number): WorkOutcome;
  snapshot(): HUDStateSnapshot;
  buildOptions(): ReturnType<HUDHost['listBuildOptions']>;
  craftOptions(): ReturnType<HUDHost['listCraftOptions']>;
  techOptions(): ReturnType<HUDHost['listTechOptions']>;
  save(): Promise<WorkOutcome>;
  load(): Promise<WorkOutcome>;
  newGame(): WorkOutcome;
  setPaused(value: boolean): void;
  /** 每日/季节事件的音效与提示由场景层播放，核心只报事件 */
  onEvent(handler: (event: string, payload: unknown) => void): void;
  dispose(): void;
}
