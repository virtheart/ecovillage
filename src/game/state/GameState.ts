import type {
  ActiveOrder,
  AnimalDefinition,
  AnimalInstance,
  BuildingDefinition,
  BuildingInstance,
  ClockState,
  CropDefinition,
  EcoGrade,
  EcoReport,
  ItemStack,
  ItemCost,
  NPCInstance,
  OrderDefinition,
  PlantInstance,
  PlayerState,
  RecipeDefinition,
  ResourceNode,
  ResourceNodeDefinition,
  SaveSnapshot,
  SoilProfile,
  TechnologyDefinition,
  TerrainType,
  Tile,
  TileOccupancy,
  VillageState
} from '../types';
import { SkillType, ToolType, GrowthStage, TimeOfDay, WeatherType, GameEvent } from '../types';
import {
  DAY_START_HOUR,
  ECO_GRADE_THRESHOLDS,
  ECO_WEIGHTS,
  PLAYER_MAX_STAMINA,
  PLAYER_MAX_HEALTH,
  PLAYER_START_GOLD,
  TEMPERATURE_BY_SEASON
} from '../constants';
import type { GroundItem, Season } from '../types';
import type { BuildingWaterReport, BuildingWaterUnit } from '../systems/WaterSystem';
import { clamp01 } from '../../utils/math';

// ---------------------------------------------------------------------------
// 依赖注入契约：Definition 表由 lead 从 ../data/* 装配后注入 ctx.defs。
// ---------------------------------------------------------------------------

export interface Definitions {
  crops: Record<string, CropDefinition>;
  animals: Record<string, AnimalDefinition>;
  buildings: Record<string, BuildingDefinition>;
  items: Record<string, import('../types').ItemDefinition>;
  resources: Record<string, ResourceNodeDefinition>;
  recipes: Record<string, RecipeDefinition>;
  technologies: Record<string, TechnologyDefinition>;
  orders: Record<string, OrderDefinition>;
}

export function need<T>(table: Record<string, T>, id: string): T {
  const value = table[id];
  if (!value) throw new Error('missing def: ' + id);
  return value;
}

// ---------------------------------------------------------------------------
// 世界 / 天气 / 水利 / 生态 侧门面（§52 世界 agent 已锁定 World API；
// 其余 facade 由 lead 按此签名装配实现）
// ---------------------------------------------------------------------------

export interface WorldFacade {
  getTile(tx: number, ty: number): Tile | undefined;
  tileAt(tx: number, ty: number): Tile;
  inBounds(tx: number, ty: number): boolean;
  isWalkable(tx: number, ty: number): boolean;
  isOccupied(tx: number, ty: number): boolean;
  occupancyAt(tx: number, ty: number): TileOccupancy | null;
  setOccupancy(tx: number, ty: number, occ: TileOccupancy | null): void;
  clearOccupancyRef(refId: string): void;
  terrainAt(tx: number, ty: number): TerrainType | null;
  setTerrain(tx: number, ty: number, next: TerrainType): void;
  tilesInRadius(tx: number, ty: number, r: number): Tile[];
  tilesInRect(tx: number, ty: number, w: number, h: number): Tile[];
  forEachTile(cb: (tile: Tile) => void): void;
  countTerrain(t: TerrainType): number;
  averageSoil(metric: keyof SoilProfile): number;
  averageBiodiversity(): number;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
}

export interface WeatherFacade {
  /** 0..1，含昼夜与云雨的当前日照 */
  sunlight(clock: ClockState): number;
  /** 0..1 风速因子 */
  wind(): number;
  /** 0..1 降雨强度 */
  rain(): number;
  /** 0..1 当日平均有效光照（每日作物结算用，区别于逐小时瞬时值） */
  dailySunlight(): number;
  /** 每日对土壤湿度的净增益（负值=蒸发主导） */
  moistureGainPerDay(): number;
  /** 0..1 湿度/雾等对蒸腾的抑制，简化为与 rain 同源 */
  evaporationFactor(): number;
}

export interface WaterFacade {
  /** 每日水循环：降雨→蓄水→灌溉消耗→污水净化 */
  dailyCycle(state: GameState, weather: WeatherFacade, days: number): void;
  /**
   * §22 建筑日耗水 + §19 污水处理厂运转。
   * 必须在 dailyCycle 之前跑：adaptWater 是在 dailyCycle 里把 water.state 拷进
   * village.water 的，顺序反了 HUD 的耗水/净化额度就永远晚一天。
   */
  buildingCycle(units: readonly BuildingWaterUnit[]): BuildingWaterReport;
  /** 从最近水源取水，返回实际取到的量 */
  draw(tx: number, ty: number, amount: number): number;
  /** 从水库/水塔灌溉，返回实际供水量（消耗 reservoir） */
  irrigate(amount: number): number;
  /** 0..1 河湖水系水质 */
  quality(): number;
}

export interface TimeFacade {
  readonly clock: ClockState;
}

export interface EcoInputs {
  world: WorldFacade;
  animalTotal: number;
  buildingDefs: string[];
  pollutionSources: number;
  renewableEnergy: number;
  totalEnergy: number;
  recycledWaste: number;
  totalWaste: number;
  harvestedYield: number;
  farmedTiles: number;
  fishStock: number;
  /** 玩法侧补充：树木碳吸收/天、授粉强度（蜂场×蜜蜂） */
  carbonAbsorbed: number;
  pollination: number;
}

export interface EcologyFacade {
  recompute(inputs: EcoInputs): EcoReport | void;
}

// ---------------------------------------------------------------------------
// EventBus 桥：core 只依赖 gameEmit；lead 启动时 setEventEmitter 接到 Phaser bus，
// 无头验证脚本可注入 spy（避免 Phaser 在 Node 下不可用）。
// ---------------------------------------------------------------------------

export type EmitFn = (event: GameEvent, payload?: unknown) => void;

let emitImpl: EmitFn = () => undefined;

export function setEventEmitter(fn: EmitFn): void {
  emitImpl = fn;
}

export function gameEmit(event: GameEvent, payload?: unknown): void {
  emitImpl(event, payload);
}

export function toast(message: string, kind: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
  gameEmit(GameEvent.Toast, { message, kind });
}

// ---------------------------------------------------------------------------
// 附加运行态：类型契约（types.ts 冻结）之外的玩法状态集中放在这里。
// ---------------------------------------------------------------------------

export interface CraftJob {
  recipeId: string;
  remainingHours: number;
  stationId: string;
  /** 产出投递到最近的该类建筑 id，'' 表示玩家背包 */
  deliverTo: string;
}

export interface GameState {
  clock: ClockState;
  player: PlayerState;
  village: VillageState;
  eco: EcoReport;
  plants: Map<string, PlantInstance>;
  animals: Map<string, AnimalInstance>;
  buildings: Map<string, BuildingInstance>;
  resources: Map<string, ResourceNode>;
  npcs: Map<string, NPCInstance>;
  /** 掉在地上的物品（背包满 / 晕倒掉落），走到格子上拾回 */
  groundItems: Map<string, GroundItem>;
  unlockedTech: Set<string>;
  techPoints: number;
  activeOrders: ActiveOrder[];
  completedOrders: Set<string>;
  achievements: Set<string>;
  dayCounter: number;

  /** 玩家水壶余量 0..1（水壶容量不在冻结类型内，放这里） */
  waterCan: number;
  /** §20 粪便→堆肥 有机循环的中间池 */
  manurePool: number;
  /** 畜舍清洁度 filth 0..+，按建筑 id */
  filth: Map<string, number>;
  /** 每 tile 上一茬作物，轮作检测（§13） */
  lastCrop: Map<number, string>;
  /** 区域野生鱼群存量，key = tile.region */
  fishStock: Map<number, number>;
  /** 果树结果就绪：nodeId -> { readyDay, harvestsLeft } */
  fruitTrees: Map<string, { readyDay: number; harvestsLeft: number }>;
  /** 砍伐后萌生桩：key = stump:tx:ty:defId -> 萌发日 */
  stumps: Map<string, number>;
  /** 工作台队列 */
  craftQueue: Map<string, CraftJob>;
  /** 玩法计数器：成就 / 生态输入用（sold_、compost_、manure_…） */
  stats: Record<string, number>;
  /** 经济：昨日销量（供给衰减前的瞬量） */
  soldToday: number;

  // 查询
  plantAt(tx: number, ty: number): PlantInstance | undefined;
  buildingAt(tx: number, ty: number): BuildingInstance | undefined;
  resourceAt(tx: number, ty: number): ResourceNode | undefined;
  animalsOf(defId?: string): AnimalInstance[];
  buildingsOf(defId: string): BuildingInstance[];
  hasTech(id: string): boolean;
  animalTotal(): number;
  population(): number;

  // 生命周期
  addPlant(p: PlantInstance): void;
  removePlant(id: string): void;
  addAnimal(a: AnimalInstance): void;
  removeAnimal(id: string): void;
  addBuilding(b: BuildingInstance, def?: BuildingDefinition): void;
  removeBuilding(id: string): void;
  addResource(r: ResourceNode): void;
  removeResource(id: string): void;
  addNpc(n: NPCInstance): void;
  addGroundItem(g: GroundItem): void;
  removeGroundItem(id: string): void;
  /** 玩家饿昏晕倒时把身上的一部分东西落在原地，走过来可捡回 */
  groundItemsAt(tx: number, ty: number): GroundItem[];
  bump(stat: string, amount: number): void;

  serialize(): Omit<SaveSnapshot, 'version' | 'savedAt' | 'tiles'>;
  restore(data: Omit<SaveSnapshot, 'version' | 'savedAt' | 'tiles'>): void;
}

function skey(tx: number, ty: number): number {
  return ty * 1024 + tx;
}

function emptySkills(): Record<SkillType, number> {
  const skills = {} as Record<SkillType, number>;
  (Object.values(SkillType) as SkillType[]).forEach((s) => {
    skills[s] = 0;
  });
  return skills;
}

/**
 * 村庄聚合状态的唯一出处：开局用它，读档也用它兜缺字段。
 * 两处各写一份的话，加一个 VillageState 字段就会漏一处，漏在存档上就是读档即崩。
 */
function villageDefaults(): VillageState {
  return {
    population: 0,
    happiness: {
      food: 0.5,
      housing: 0.5,
      health: 0.6,
      safety: 0.5,
      nature: 0.7,
      social: 0.3,
      entertainment: 0.3,
      income: 0.5,
      environment: 0.7,
      workload: 0.6
    },
    supply: {},
    demand: {},
    prices: {},
    energy: {
      produced: 0,
      consumed: 0,
      stored: 0,
      capacity: 0,
      renewableShare: 0,
      sources: [],
      brownout: []
    },
    water: { clean: 0.65, waste: 0.05, reservoir: 0.5, demand: 0, treatCapacity: 0 }
  };
}

export function timeOfDayFor(hour: number): TimeOfDay {
  if (hour < 6) return TimeOfDay.Night;
  if (hour < 8) return TimeOfDay.Dawn;
  if (hour < 11) return TimeOfDay.Morning;
  if (hour < 14) return TimeOfDay.Noon;
  if (hour < 18) return TimeOfDay.Afternoon;
  if (hour < 21) return TimeOfDay.Evening;
  return TimeOfDay.Night;
}

export const SEASON_ORDER: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

export function gradeFor(score: number): EcoGrade {
  for (const band of ECO_GRADE_THRESHOLDS) {
    if (score >= band.min) return band.grade;
  }
  return 'D';
}

export function scoreFromMetrics(metrics: EcoReport['metrics']): number {
  let score = 0;
  for (const key of Object.keys(ECO_WEIGHTS) as (keyof typeof ECO_WEIGHTS)[]) {
    score += clamp01(metrics[key]) * ECO_WEIGHTS[key] * 100;
  }
  return Math.round(score * 10) / 10;
}

// ---------------------------------------------------------------------------
// GameState 类：全部实体集合的单一持有者
// ---------------------------------------------------------------------------

/** buildingAt 需要 footprint：BuildingSystem 注册 def.width/height 到此表 */
export const BUILDING_FOOTPRINT_CACHE = new Map<string, { x: number; y: number }[]>();

export function registerBuildingFootprint(def: BuildingDefinition): void {
  if (BUILDING_FOOTPRINT_CACHE.has(def.id)) return;
  const cells: { x: number; y: number }[] = [];
  for (let dy = 0; dy < def.height; dy++) {
    for (let dx = 0; dx < def.width; dx++) cells.push({ x: dx, y: dy });
  }
  BUILDING_FOOTPRINT_CACHE.set(def.id, cells);
}

class GameStateStore implements GameState {
  clock!: ClockState;
  player!: PlayerState;
  village!: VillageState;
  eco!: EcoReport;
  plants!: Map<string, PlantInstance>;
  animals!: Map<string, AnimalInstance>;
  buildings!: Map<string, BuildingInstance>;
  resources!: Map<string, ResourceNode>;
  npcs!: Map<string, NPCInstance>;
  groundItems!: Map<string, GroundItem>;
  unlockedTech!: Set<string>;
  techPoints!: number;
  activeOrders!: ActiveOrder[];
  completedOrders!: Set<string>;
  achievements!: Set<string>;
  dayCounter!: number;
  waterCan!: number;
  manurePool!: number;
  filth!: Map<string, number>;
  lastCrop!: Map<number, string>;
  fishStock!: Map<number, number>;
  fruitTrees!: Map<string, { readyDay: number; harvestsLeft: number }>;
  stumps!: Map<string, number>;
  craftQueue!: Map<string, CraftJob>;
  stats!: Record<string, number>;
  soldToday!: number;

  private plantIndex = new Map<number, PlantInstance>();
  private buildingIndex = new Map<number, BuildingInstance>();
  private resourceIndex = new Map<number, ResourceNode>();

  // --- 查询 ---
  plantAt(tx: number, ty: number): PlantInstance | undefined {
    return this.plantIndex.get(skey(tx, ty));
  }
  buildingAt(tx: number, ty: number): BuildingInstance | undefined {
    return this.buildingIndex.get(skey(tx, ty));
  }
  resourceAt(tx: number, ty: number): ResourceNode | undefined {
    return this.resourceIndex.get(skey(tx, ty));
  }
  animalsOf(defId?: string): AnimalInstance[] {
    const out: AnimalInstance[] = [];
    for (const a of this.animals.values()) {
      if (!a.alive) continue;
      if (defId && a.defId !== defId) continue;
      out.push(a);
    }
    return out;
  }
  buildingsOf(defId: string): BuildingInstance[] {
    const out: BuildingInstance[] = [];
    for (const b of this.buildings.values()) if (b.defId === defId) out.push(b);
    return out;
  }
  hasTech(id: string): boolean {
    return this.unlockedTech.has(id);
  }
  animalTotal(): number {
    let n = 0;
    for (const a of this.animals.values()) if (a.alive) n++;
    return n;
  }
  population(): number {
    return this.npcs.size;
  }

  // --- 生命周期 ---
  addPlant(p: PlantInstance): void {
    this.plants.set(p.id, p);
    this.plantIndex.set(skey(p.tx, p.ty), p);
  }
  removePlant(id: string): void {
    const p = this.plants.get(id);
    if (!p) return;
    this.plants.delete(id);
    if (this.plantIndex.get(skey(p.tx, p.ty))?.id === id) this.plantIndex.delete(skey(p.tx, p.ty));
  }
  addAnimal(a: AnimalInstance): void {
    this.animals.set(a.id, a);
  }
  removeAnimal(id: string): void {
    const a = this.animals.get(id);
    if (!a) return;
    this.animals.delete(id);
    if (a.homeBuildingId) {
      const b = this.buildings.get(a.homeBuildingId);
      if (b) b.animals = b.animals.filter((x) => x !== id);
    }
  }
  addBuilding(b: BuildingInstance, def?: BuildingDefinition): void {
    this.buildings.set(b.id, b);
    if (def) registerBuildingFootprint(def);
    const cells = BUILDING_FOOTPRINT_CACHE.get(b.defId) ?? [{ x: 0, y: 0 }];
    for (const o of cells) this.buildingIndex.set(skey(b.tx + o.x, b.ty + o.y), b);
  }
  removeBuilding(id: string): void {
    const b = this.buildings.get(id);
    if (!b) return;
    this.buildings.delete(id);
    const cells = BUILDING_FOOTPRINT_CACHE.get(b.defId) ?? [{ x: 0, y: 0 }];
    for (const o of cells) {
      const k = skey(b.tx + o.x, b.ty + o.y);
      if (this.buildingIndex.get(k)?.id === id) this.buildingIndex.delete(k);
    }
    this.filth.delete(id);
  }
  addResource(r: ResourceNode): void {
    this.resources.set(r.id, r);
    this.resourceIndex.set(skey(r.tx, r.ty), r);
  }
  removeResource(id: string): void {
    const r = this.resources.get(id);
    if (!r) return;
    this.resources.delete(id);
    if (this.resourceIndex.get(skey(r.tx, r.ty))?.id === id) this.resourceIndex.delete(skey(r.tx, r.ty));
    this.fruitTrees.delete(id);
  }
  addNpc(n: NPCInstance): void {
    this.npcs.set(n.id, n);
  }
  addGroundItem(g: GroundItem): void {
    this.groundItems.set(g.id, g);
  }
  removeGroundItem(id: string): void {
    this.groundItems.delete(id);
  }
  groundItemsAt(tx: number, ty: number): GroundItem[] {
    const out: GroundItem[] = [];
    for (const g of this.groundItems.values()) if (g.tx === tx && g.ty === ty) out.push(g);
    return out;
  }

  bump(stat: string, amount: number): void {
    this.stats[stat] = (this.stats[stat] ?? 0) + amount;
  }

  // --- 存档结构（不含 tiles/version，由 SaveSystem 拼装） ---
  serialize(): Omit<SaveSnapshot, 'version' | 'savedAt' | 'tiles'> {
    return {
      clock: this.clock,
      player: this.player,
      plants: [...this.plants.values()],
      animals: [...this.animals.values()],
      buildings: [...this.buildings.values()],
      resources: [...this.resources.values()],
      npcs: [...this.npcs.values()],
      groundItems: [...this.groundItems.values()],
      village: this.village,
      eco: this.eco.metrics,
      unlockedTech: [...this.unlockedTech],
      activeOrders: this.activeOrders,
      completedOrders: [...this.completedOrders],
      achievements: [...this.achievements]
    };
  }

  restore(data: Omit<SaveSnapshot, 'version' | 'savedAt' | 'tiles'>): void {
    this.clock = data.clock;
    this.player = data.player;
    this.plants = new Map(data.plants.map((p) => [p.id, p]));
    this.animals = new Map(data.animals.map((a) => [a.id, a]));
    this.buildings = new Map(data.buildings.map((b) => [b.id, b]));
    this.resources = new Map(data.resources.map((r) => [r.id, r]));
    this.npcs = new Map(data.npcs.map((n) => [n.id, n]));
    this.groundItems = new Map((data.groundItems ?? []).map((g) => [g.id, g]));
    // 加字段前后的旧档：health 缺席会一路算成 NaN，最后卡在"永远醒不来"
    this.player = { ...freshPlayer(0), ...data.player };
    this.village = { ...villageDefaults(), ...data.village };
    // 旧存档里没有的字段（电网实况、限点名册、耗水与净化额度）必须补成可读的空状态，
    // 否则读档后 HUD 一渲染 sources/brownout 就炸 —— 存档是外部输入，按边界数据校验。
    this.village.energy = { ...villageDefaults().energy, ...data.village?.energy };
    this.village.water = { ...villageDefaults().water, ...data.village?.water };
    this.village.happiness = { ...villageDefaults().happiness, ...data.village?.happiness };
    this.eco = {
      metrics: data.eco,
      score: scoreFromMetrics(data.eco),
      grade: gradeFor(scoreFromMetrics(data.eco)),
      population: data.npcs.length,
      animals: data.animals.filter((a) => a.alive).length,
      buildings: data.buildings.length,
      forestTiles: 0
    };
    this.unlockedTech = new Set(data.unlockedTech);
    this.activeOrders = data.activeOrders;
    this.completedOrders = new Set(data.completedOrders);
    this.achievements = new Set(data.achievements);
    this.dayCounter = data.clock.day;
    this.rebuildIndexes();
  }

  private rebuildIndexes(): void {
    this.plantIndex.clear();
    this.buildingIndex.clear();
    this.resourceIndex.clear();
    for (const p of this.plants.values()) this.plantIndex.set(skey(p.tx, p.ty), p);
    for (const r of this.resources.values()) this.resourceIndex.set(skey(r.tx, r.ty), r);
    for (const b of this.buildings.values()) {
      const cells = BUILDING_FOOTPRINT_CACHE.get(b.defId) ?? [{ x: 0, y: 0 }];
      for (const o of cells) this.buildingIndex.set(skey(b.tx + o.x, b.ty + o.y), b);
    }
  }
}

export { GameStateStore };

// ---------------------------------------------------------------------------
// freshGameState（§57：空地 + 初始背包 + 金币，无预置建筑）
// ---------------------------------------------------------------------------

// 待提升到 constants.ts：开局背包
const STARTER_INVENTORY: ItemStack[] = [
  { itemId: 'seed_wheat', count: 12 },
  { itemId: 'compost', count: 4 },
  { itemId: 'wood', count: 8 },
  { itemId: 'stone', count: 4 }
];

export function freshGameClock(): ClockState {
  const season = SEASON_ORDER[0]!;
  return {
    totalMinutes: DAY_START_HOUR * 60,
    day: 1,
    seasonIndex: 0,
    year: 1,
    hour: DAY_START_HOUR,
    minute: 0,
    timeOfDay: timeOfDayFor(DAY_START_HOUR),
    season,
    weather: WeatherType.Sunny,
    weatherRemaining: 240,
    temperature: TEMPERATURE_BY_SEASON[season]
  };
}

/**
 * 玩家初始状态的唯一出处：开局与"旧存档补字段"共用一份。
 * restore() 需要它来兜住后加的字段（health 缺席会算成 NaN，一路卡到醒不过来）。
 */
function freshPlayer(seed: number): PlayerState {
  return {
    name: '村民·先驱',
    px: seed % 1000,
    py: seed % 800,
    facing: 'down',
    stamina: PLAYER_MAX_STAMINA,
    maxStamina: PLAYER_MAX_STAMINA,
    hunger: 0.15,
    thirst: 0.15,
    health: PLAYER_MAX_HEALTH,
    gold: PLAYER_START_GOLD,
    skills: emptySkills(),
    tools: [
      ToolType.Hands,
      ToolType.Axe,
      ToolType.Hoe,
      ToolType.Pickaxe,
      ToolType.WateringCan,
      ToolType.Sickle,
      ToolType.Shovel
    ],
    selectedTool: ToolType.Hoe,
    inventory: STARTER_INVENTORY.map((s) => ({ ...s })),
    reputation: 0,
    techLevel: 0
  };
}

export function freshGameState(seed: number): GameState {
  const clock = freshGameClock();
  const state: GameState = new GameStateStore();
  state.clock = clock;
  state.player = freshPlayer(seed);
  state.village = villageDefaults();
  const baseMetrics: EcoReport['metrics'] = {
    airQuality: 0.75,
    waterQuality: 0.7,
    soilHealth: 0.65,
    forestCover: 0.4,
    biodiversity: 0.6,
    renewableShare: 0,
    wasteRecycling: 0.2,
    carbon: 0.55,
    farmEfficiency: 0.3,
    resourceCycle: 0.2
  };
  state.eco = {
    metrics: baseMetrics,
    score: scoreFromMetrics(baseMetrics),
    grade: gradeFor(scoreFromMetrics(baseMetrics)),
    population: 0,
    animals: 0,
    buildings: 0,
    forestTiles: 0
  };
  state.plants = new Map();
  state.animals = new Map();
  state.buildings = new Map();
  state.resources = new Map();
  state.npcs = new Map();
  state.groundItems = new Map();
  state.unlockedTech = new Set();
  state.techPoints = 0;
  state.activeOrders = [];
  state.completedOrders = new Set();
  state.achievements = new Set();
  state.dayCounter = 1;
  state.waterCan = 1;
  state.manurePool = 0;
  state.filth = new Map();
  state.lastCrop = new Map();
  state.fishStock = new Map();
  state.fruitTrees = new Map();
  state.stumps = new Map();
  state.craftQueue = new Map();
  state.stats = {};
  state.soldToday = 0;
  return state;
}

export function defaultGrowthStage(progress01: number): GrowthStage {
  if (progress01 >= 1) return GrowthStage.Harvestable;
  if (progress01 >= 0.8) return GrowthStage.Mature;
  if (progress01 >= 0.25) return GrowthStage.Growing;
  if (progress01 >= 0.08) return GrowthStage.Sprout;
  return GrowthStage.Seed;
}

/** 玩家技能等级：100 xp 一级，上限 10 */
export function skillLevel(xp: number): number {
  return Math.min(10, 1 + Math.floor(xp / 100));
}

export function totalCostItems(costs: readonly ItemCost[]): ItemStack[] {
  return costs.map((c) => ({ itemId: c.itemId, count: c.count }));
}
