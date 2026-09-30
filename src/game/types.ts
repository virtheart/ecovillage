/**
 * 全局类型契约 —— 所有系统 / UI / 存档 / 美术模块共用。
 * 修改前必须同步更新 docs/architecture.md；下游 agent 只消费，不得改签名。
 */

// ---------------------------------------------------------------------------
// 地形 / 地块
// ---------------------------------------------------------------------------

export const TerrainType = {
  Grass: 'grass',
  Dirt: 'dirt',
  Forest: 'forest',
  DeepForest: 'deepForest',
  River: 'river',
  Lake: 'lake',
  Beach: 'beach',
  Mountain: 'mountain',
  Rock: 'rock',
  Wetland: 'wetland',
  Farmland: 'farmland',
  Road: 'road',
  Village: 'village'
} as const;
export type TerrainType = (typeof TerrainType)[keyof typeof TerrainType];

/** 可建设 / 可行走的地形（§23 建筑系统约束） */
export const BUILDABLE_TERRAIN: readonly TerrainType[] = [
  TerrainType.Grass,
  TerrainType.Dirt,
  TerrainType.Forest,
  TerrainType.Farmland,
  TerrainType.Beach
];

/** 玩家无法直接走过的水 / 陡峭地形 */
export const BLOCKING_TERRAIN: readonly TerrainType[] = [
  TerrainType.River,
  TerrainType.Lake,
  TerrainType.Mountain
];

/** 土壤七维（§13）：全部归一化 0..1 */
export interface SoilProfile {
  fertility: number;
  moisture: number;
  organicMatter: number;
  ph: number;
  health: number;
  pollution: number;
  microbes: number;
}

export interface Tile {
  x: number;
  y: number;
  terrainType: TerrainType;
  /** 覆盖层：农田 / 建筑 / 资源节点等，null 表示无 */
  occupancy: TileOccupancy | null;
  soil: SoilProfile;
  temperature: number;
  biodiversity: number;
  hasWater: boolean;
  /** 区域 id，供 Region 聚合统计 */
  region: number;
}

export interface TileOccupancy {
  kind: 'plant' | 'building' | 'resource';
  /** 指向 PlantInstance / BuildingInstance / ResourceNode 的 id */
  refId: string;
}

// ---------------------------------------------------------------------------
// 世界区域（§5）
// ---------------------------------------------------------------------------

export const RegionType = {
  Grassland: 'grassland',
  Forest: 'forest',
  River: 'river',
  Lake: 'lake',
  Mountain: 'mountain',
  Swamp: 'swamp',
  Farmland: 'farmland',
  Village: 'village',
  IndustrialArea: 'industrial'
} as const;
export type RegionType = (typeof RegionType)[keyof typeof RegionType];

export interface RegionInfo {
  id: number;
  type: RegionType;
  name: string;
  /** 左上角 tile 坐标 + 尺寸 */
  tx: number;
  ty: number;
  tw: number;
  th: number;
}

// ---------------------------------------------------------------------------
// 时间 / 季节 / 天气（§7 §8 §9）
// ---------------------------------------------------------------------------

export const Season = {
  Spring: 'spring',
  Summer: 'summer',
  Autumn: 'autumn',
  Winter: 'winter'
} as const;
export type Season = (typeof Season)[keyof typeof Season];

export const TimeOfDay = {
  Dawn: 'dawn',
  Morning: 'morning',
  Noon: 'noon',
  Afternoon: 'afternoon',
  Evening: 'evening',
  Night: 'night'
} as const;
export type TimeOfDay = (typeof TimeOfDay)[keyof typeof TimeOfDay];

export const WeatherType = {
  Sunny: 'sunny',
  Cloudy: 'cloudy',
  LightRain: 'lightRain',
  Storm: 'storm',
  Thunderstorm: 'thunderstorm',
  Windy: 'windy',
  Drought: 'drought',
  ColdSnap: 'coldSnap',
  Snow: 'snow'
} as const;
export type WeatherType = (typeof WeatherType)[keyof typeof WeatherType];

export interface ClockState {
  /** 游戏内累计 tick 秒（1 sim tick = 1 游戏分钟） */
  totalMinutes: number;
  day: number;
  /** 0..3，春 夏 秋 冬 */
  seasonIndex: number;
  year: number;
  hour: number;
  minute: number;
  timeOfDay: TimeOfDay;
  season: Season;
  weather: WeatherType;
  /** 天气预计剩余游戏分钟 */
  weatherRemaining: number;
  temperature: number;
}

// ---------------------------------------------------------------------------
// 物品 / 资源
// ---------------------------------------------------------------------------

export const ItemCategory = {
  Material: 'material',
  Crop: 'crop',
  Produce: 'produce',
  Processed: 'processed',
  Tool: 'tool',
  Seed: 'seed',
  AnimalProduct: 'animalProduct'
} as const;
export type ItemCategory = (typeof ItemCategory)[keyof typeof ItemCategory];

export interface ItemDefinition {
  id: string;
  name: string;
  category: ItemCategory;
  /** 基础售价；实际价格由 EconomySystem 按供给动态调整 */
  basePrice: number;
  stackSize: number;
  /** 可堆肥（进入堆肥桶） */
  compostable?: boolean;
  /** 可作为动物饲料 */
  feedValue?: number;
  icon: string;
}

export interface ItemCost {
  itemId: string;
  count: number;
}

export interface ItemStack {
  itemId: string;
  count: number;
}

/**
 * 掉在地上的物品（§39 必须进存档，否则读一次档东西就没了）。
 * 玩家走到格子上自动拾回；背包满时不再静默销毁，而是留在原地。
 */
export interface GroundItem {
  id: string;
  itemId: string;
  count: number;
  tx: number;
  ty: number;
  /** 掉落时的天数，用于将来做"隔天腐烂"之类的规则 */
  droppedDay: number;
}

// ---------------------------------------------------------------------------
// 作物（§11 §12）
// ---------------------------------------------------------------------------

export const GrowthStage = {
  Seed: 'seed',
  Sprout: 'sprout',
  Growing: 'growing',
  Mature: 'mature',
  Harvestable: 'harvestable',
  Withered: 'withered'
} as const;
export type GrowthStage = (typeof GrowthStage)[keyof typeof GrowthStage];

export interface CropDefinition {
  id: string;
  name: string;
  /** 产出物品 id */
  yields: ItemCost[];
  /** 成熟所需生长点；每日按季节/土壤/温度/水分折算 */
  growthDays: number;
  preferredSeason: Season[];
  waterRequirement: number;
  soilRequirement: number;
  temperatureRange: { min: number; max: number };
  /** 收获后是否可留种（种子物品 id） */
  seedItemId: string;
  marketValue: number;
  /** 每提升的土壤肥力消耗 */
  fertilityDrain: number;
  /** 固氮作物轮作可回补肥力 */
  fertilityGain?: number;
  frames: number;
}

export interface PlantInstance {
  id: string;
  cropId: string;
  tx: number;
  ty: number;
  /** 0..growthDays */
  growth: number;
  stage: GrowthStage;
  /** 缺水 / 低温 / 虫害压力 0..1 */
  stress: number;
  watered: boolean;
  fertilized: boolean;
  plantedDay: number;
  /** 结果计数（果树类多次收获） */
  harvestsLeft: number;
}

// ---------------------------------------------------------------------------
// 动物（§14 §15）
// ---------------------------------------------------------------------------

export const AnimalProduct = {
  Egg: 'egg',
  Milk: 'milk',
  Wool: 'wool',
  Meat: 'meat',
  Honey: 'honey',
  Feather: 'feather',
  Manure: 'manure'
} as const;
export type AnimalProduct = (typeof AnimalProduct)[keyof typeof AnimalProduct];

export interface AnimalDefinition {
  id: string;
  name: string;
  /** 家禽 / 家畜 / 特殊 */
  class: 'poultry' | 'livestock' | 'special';
  /** 每天消耗饲料点数 */
  dailyFeed: number;
  /** 成年所需天数 */
  matureDays: number;
  lifespan: number;
  /** 成年后每 N 天产一次 */
  produceEveryDays: number;
  product: { type: AnimalProduct; itemId: string; count: number };
  /** 排便量/天，进入堆肥循环 */
  dailyManure: number;
  /** 每只需要的活动空间（tile 数） */
  spacePerAnimal: number;
  basePrice: number;
  /** 最多同时怀孕 / 孵化天数 */
  breedGestationDays?: number;
  speed: number;
  frames: number;
}

export const AnimalStage = {
  Juvenile: 'juvenile',
  Adult: 'adult',
  Old: 'old'
} as const;
export type AnimalStage = (typeof AnimalStage)[keyof typeof AnimalStage];

export interface AnimalInstance {
  id: string;
  defId: string;
  name: string;
  ageDays: number;
  stage: AnimalStage;
  health: number;
  hunger: number;
  mood: number;
  /** 距下次产出所需天数 */
  produceIn: number;
  /** 怀孕/孵化剩余天数，0 = 未孕 */
  gestation: number;
  tx: number;
  ty: number;
  /** 舍内逻辑坐标（渲染用像素） */
  px: number;
  py: number;
  homeBuildingId: string | null;
  alive: boolean;
}

// ---------------------------------------------------------------------------
// 建筑（§23 §24）
// ---------------------------------------------------------------------------

export const BuildingCategory = {
  Residential: 'residential',
  Farm: 'farm',
  Production: 'production',
  Tech: 'tech',
  Public: 'public',
  Ecology: 'ecology',
  Energy: 'energy',
  Logistics: 'logistics'
} as const;
export type BuildingCategory = (typeof BuildingCategory)[keyof typeof BuildingCategory];

export interface ProductionDefinition {
  /** 每次生产耗时（游戏小时） */
  everyHours: number;
  input: ItemCost[];
  output: ItemCost[];
}

export interface BuildingDefinition {
  id: string;
  name: string;
  category: BuildingCategory;
  width: number;
  height: number;
  cost: ItemCost[];
  /** 需要额外金币 */
  goldCost?: number;
  energyConsumption: number;
  waterConsumption: number;
  workersRequired: number;
  /**
   * 畜舍"主物种"容量（§14）。保留作旧字段与旧存档别名：
   * 多物种畜舍请额外声明 animalSpecies，读取方一律走 housingSlots()。
   */
  animalCapacity?: { animalId: string; max: number };
  /**
   * 多物种畜舍容量表（§14 鸭+鹅 / 羊+山羊混养）。与 animalCapacity 合并去重后
   * 才是完整容量；同一 animalId 在两处都出现时取较大的 max。
   */
  animalSpecies?: { animalId: string; max: number }[];
  /**
   * §24 道路：建成后把 footprint 每个 tile 的 terrainType 改写为该地形。
   * roadAt() 读的正是 terrainType（不是 occupancy），所以道路必须改地形才会生效；
   * 道路建筑不写 occupancy，否则 isWalkable() 会把路面判为不可通行。
   */
  roadTerrain?: TerrainType;
  /** 需要邻水才能建造（§16 鱼塘 / §14 鸭鹅喜水）：footprint 半径内有水/河/湖/湿地 */
  requiresWaterAdjacency?: boolean;
  /** 居民容量（住宅） */
  residentCapacity?: number;
  /** 仓库容量（槽位数） */
  storageCapacity?: number;
  /**
   * 储能容量（§22 电池组）。EnergySystem 原本按"仓库栋数"折算抽象蓄能，
   * 读这个字段后才有真正的储能建筑；缺省视为 0。
   */
  energyStorage?: number;
  /**
   * 供电半径（tile，§22 电网）。发电源只给半径内的建筑供电，
   * 缺省走 EnergySystem 的默认半径；智能电网科技会放大它。
   */
  gridRadius?: number;
  /** 每天可处理的污水量（§19 污水处理），是 WaterSystem.treat() 的额度来源 */
  treatsWastePerDay?: number;
  production?: ProductionDefinition;
  /** 每天对生态的正/负贡献 */
  ecoDelta?: number;
  /** 提升周围 polluting 建筑的抵消能力等 */
  pollutionFilter?: number;
  /** 存储堆肥等 */
  outputsCompost?: boolean;
  unlockTechnology?: string;
  /** 建造后玩家可交互（打开面板 / 出售） */
  interactive?: boolean;
  description: string;
}

/**
 * 畜舍容量读取约定（§14 多物种畜舍）。
 *
 * animalCapacity 是"主物种"别名（旧字段，兼容既有存档与调用方），
 * animalSpecies 是扩展表；真实容量 = 两者并集，同一 animalId 取较大的 max。
 * 所有读取方（findCoopFor / AnimalSystem.buy / 自动收集 / UI 容量显示）
 * 必须走 housingSlots(def)，不要再直接读 def.animalCapacity。
 * 等级加成与逐物种占用统计见 entities/Building.ts 的 speciesCapacityOf()。
 */
export function housingSlots(def: BuildingDefinition): { animalId: string; max: number }[] {
  const merged = new Map<string, number>();
  const put = (animalId: string | undefined, max: number | undefined): void => {
    if (!animalId || !max || max <= 0) return;
    merged.set(animalId, Math.max(merged.get(animalId) ?? 0, max));
  };
  put(def.animalCapacity?.animalId, def.animalCapacity?.max);
  for (const slot of def.animalSpecies ?? []) put(slot.animalId, slot.max);
  return [...merged.entries()].map(([animalId, max]) => ({ animalId, max }));
}

/**
 * 玩家能不能直接吃（§10 饥饿）。PlayerSystem.eat 的准入与 HUD 背包卡的「吃」按钮
 * 必须用同一个判断，否则界面自己维护一张"哪些能吃"的表，加作物时一定漂。
 */
export function isPlayerFood(def: ItemDefinition | undefined): boolean {
  if (!def) return false;
  return (
    def.category === ItemCategory.Crop ||
    def.category === ItemCategory.Produce ||
    def.category === ItemCategory.Processed
  );
}

/** 该建筑是否为畜舍（有任意一种可容纳动物） */
export function isHousingBuilding(def: BuildingDefinition): boolean {
  return housingSlots(def).length > 0;
}

export interface BuildingInstance {
  id: string;
  defId: string;
  tx: number;
  ty: number;
  level: number;
  /** 生产进度（小时） */
  progress: number;
  /** 畜舍内动物 id 列表 */
  animals: string[];
  /** 仓库 / 加工缓存 */
  inventory: ItemStack[];
  /** 住宅已入住 NPC */
  residents: string[];
  powered: boolean;
  poweredBy: string[];
  builtDay: number;
}

// ---------------------------------------------------------------------------
// 资源节点（树 / 石 / 采集物，§17 §36）
// ---------------------------------------------------------------------------

export interface ResourceNodeDefinition {
  id: string;
  name: string;
  /** 需要的工具 */
  tool: ToolType;
  /** 每次使用工具减少的耐久 */
  damagePerHit: number;
  hits: number;
  yields: ItemCost[];
  /** 砍伐后可否自然再生（种树苗） */
  regenerates: boolean;
  /** 该节点对生物多样性的贡献 */
  biodiversity: number;
  /** 每天碳吸收（树） */
  carbonAbsorb?: number;
  frames: number;
}

export interface ResourceNode {
  id: string;
  defId: string;
  tx: number;
  ty: number;
  /** 剩余耐久 */
  hp: number;
  /** 树龄（天），影响产量与碳吸收 */
  ageDays: number;
  health: number;
  stage: 'sapling' | 'young' | 'mature' | 'old' | 'dead';
}

// ---------------------------------------------------------------------------
// 工具（§38）
// ---------------------------------------------------------------------------

export const ToolType = {
  Axe: 'axe',
  Hoe: 'hoe',
  Pickaxe: 'pickaxe',
  WateringCan: 'wateringCan',
  FishingRod: 'fishingRod',
  Sickle: 'sickle',
  Shovel: 'shovel',
  Hands: 'hands'
} as const;
export type ToolType = (typeof ToolType)[keyof typeof ToolType];

export interface ToolDefinition {
  id: ToolType;
  name: string;
  icon: string;
  /** 体力消耗/次 */
  staminaCost: number;
  /** 技能 id，使用后累积经验 */
  skill: SkillType;
}

// ---------------------------------------------------------------------------
// 玩家 / 技能 / NPC（§10 §25 §26）
// ---------------------------------------------------------------------------

export const SkillType = {
  Farming: 'farming',
  Gathering: 'gathering',
  Woodcutting: 'woodcutting',
  Mining: 'mining',
  Fishing: 'fishing',
  AnimalHusbandry: 'husbandry',
  Building: 'building',
  Crafting: 'crafting',
  Machinery: 'machinery',
  Ecology: 'ecology',
  Technology: 'technology'
} as const;
export type SkillType = (typeof SkillType)[keyof typeof SkillType];

export interface PlayerState {
  name: string;
  /** 世界像素坐标 */
  px: number;
  py: number;
  facing: 'up' | 'down' | 'left' | 'right';
  stamina: number;
  maxStamina: number;
  hunger: number;
  thirst: number;
  /**
   * 健康 0..100。饿渴见底会持续扣，吃东西/喝水/睡一夜回。
   * 归零不是死亡而是晕倒（被抬回家、身上部分物品掉在原地可回来捡），
   * 生存压力要有出口，但别把自建的村庄一走了之。
   */
  health: number;
  gold: number;
  /** 技能经验值 */
  skills: Record<SkillType, number>;
  /** 已解锁工具 */
  tools: ToolType[];
  selectedTool: ToolType;
  inventory: ItemStack[];
  reputation: number;
  techLevel: number;
}

export interface NPCInstance {
  id: string;
  name: string;
  job: string;
  age: number;
  skills: Partial<Record<SkillType, number>>;
  homeBuildingId: string | null;
  workBuildingId: string | null;
  happiness: number;
  /** 当前日程项索引 */
  scheduleIndex: number;
  tx: number;
  ty: number;
  px: number;
  py: number;
}

/** 幸福度十维（§27） */
export interface HappinessBreakdown {
  food: number;
  housing: number;
  health: number;
  safety: number;
  nature: number;
  social: number;
  entertainment: number;
  income: number;
  environment: number;
  workload: number;
}

// ---------------------------------------------------------------------------
// 科技（§30 §35）
// ---------------------------------------------------------------------------

export interface TechnologyDefinition {
  id: string;
  name: string;
  branch: 'agriculture' | 'husbandry' | 'forestry' | 'energy' | 'industry' | 'ai';
  tier: number;
  cost: number;
  requires: string[];
  /** 解锁的建筑 id */
  unlocksBuildings: string[];
  /** 解锁的物品 / 配方 */
  unlocksItems: string[];
  description: string;
}

// ---------------------------------------------------------------------------
// 配方（§37）
// ---------------------------------------------------------------------------

export interface RecipeDefinition {
  id: string;
  name: string;
  /** 在哪个工作台类建筑制作 */
  station: BuildingCategory | 'hand';
  input: ItemCost[];
  output: ItemCost[];
  craftTimeHours: number;
  unlockTechnology?: string;
}

// ---------------------------------------------------------------------------
// 生态（§18 §33）
// ---------------------------------------------------------------------------

export const EcoGrade = { D: 'D', C: 'C', B: 'B', A: 'A', S: 'S' } as const;
export type EcoGrade = (typeof EcoGrade)[keyof typeof EcoGrade];

export interface EcoMetrics {
  airQuality: number;
  waterQuality: number;
  soilHealth: number;
  forestCover: number;
  biodiversity: number;
  renewableShare: number;
  wasteRecycling: number;
  carbon: number;
  farmEfficiency: number;
  resourceCycle: number;
}

export interface EcoReport {
  metrics: EcoMetrics;
  score: number;
  grade: EcoGrade;
  /** 人口 / 动物 / 建筑统计 */
  population: number;
  animals: number;
  buildings: number;
  forestTiles: number;
}

// ---------------------------------------------------------------------------
// 村庄 / 经济
// ---------------------------------------------------------------------------

export interface VillageState {
  population: number;
  happiness: HappinessBreakdown;
  /** 每日供需记录，用于动态价格 */
  supply: Record<string, number>;
  demand: Record<string, number>;
  prices: Record<string, number>;
  energy: {
    produced: number;
    consumed: number;
    stored: number;
    /** 储能上限：来自 def.energyStorage 的电池组（不再按仓库栋数折算） */
    capacity: number;
    /** 可再生出力占当前产出的比例 0..1（§33） */
    renewableShare: number;
    /** 在网电源实况；starving=燃料断供 */
    sources: { name: string; rate: number; renewable: boolean; starving: boolean }[];
    /** 断电中的建筑名（未并网或被限电，§22） */
    brownout: string[];
  };
  water: {
    clean: number;
    waste: number;
    reservoir: number;
    /** 全部建筑每天计划抽走的水量（§22 建筑耗水真的被扣） */
    demand: number;
    /** 污水处理厂每天可净化量（§19） */
    treatCapacity: number;
  };
}

export interface OrderDefinition {
  id: string;
  title: string;
  client: string;
  requires: ItemCost[];
  rewardGold: number;
  rewardTech: number;
  deadlineDays: number;
  minDay: number;
}

export interface ActiveOrder {
  orderId: string;
  acceptedDay: number;
  dueDay: number;
  delivered: Record<string, number>;
}

// ---------------------------------------------------------------------------
// 事件总线（§50）
// ---------------------------------------------------------------------------

export const GameEvent = {
  PlayerMoved: 'player:moved',
  PlayerUsedStamina: 'player:stamina',
  ItemCollected: 'item:collected',
  ItemSold: 'item:sold',
  CropPlanted: 'crop:planted',
  CropWatered: 'crop:watered',
  CropGrew: 'crop:grew',
  CropHarvested: 'crop:harvested',
  TreeChopped: 'tree:chopped',
  StoneMined: 'stone:mined',
  AnimalBorn: 'animal:born',
  AnimalDied: 'animal:died',
  AnimalProduced: 'animal:produced',
  BuildingCreated: 'building:created',
  BuildingUpgraded: 'building:upgraded',
  NPCMovedIn: 'npc:movedIn',
  WeatherChanged: 'weather:changed',
  SeasonChanged: 'season:changed',
  DayStarted: 'time:dayStarted',
  SimTick: 'time:simTick',
  EcologyChanged: 'ecology:changed',
  TechnologyUnlocked: 'technology:unlocked',
  OrderCompleted: 'quest:completed',
  Toast: 'ui:toast',
  /** 世界空间飘字（+3 木材），由 UIScene 渲染 */
  WorldPopup: 'ui:worldPopup',
  /** 目标地块高亮；payload 为 null 时清除 */
  UiHighlight: 'ui:highlight',
  /** 玩家主动作被触发（HUD 动作键 / 空格），由 InteractionController 消费 */
  WorkOnTile: 'ui:workOnTile',
  SaveCompleted: 'save:completed',
  LoadCompleted: 'load:completed'
} as const;
export type GameEvent = (typeof GameEvent)[keyof typeof GameEvent];

// ---------------------------------------------------------------------------
// 存档快照（§39）
// ---------------------------------------------------------------------------

export interface SaveSnapshot {
  version: number;
  savedAt: number;
  clock: ClockState;
  player: PlayerState;
  tiles: SerializedTile[];
  plants: PlantInstance[];
  animals: AnimalInstance[];
  buildings: BuildingInstance[];
  resources: ResourceNode[];
  npcs: NPCInstance[];
  groundItems: GroundItem[];
  village: VillageState;
  eco: EcoMetrics;
  unlockedTech: string[];
  activeOrders: ActiveOrder[];
  completedOrders: string[];
  achievements: string[];
}

/** tile 的紧凑序列化形式（大地图存档体积控制） */
export type SerializedTile = [
  terrain: string,
  soilFertility: number,
  soilMoisture: number,
  soilOrganic: number,
  soilPh: number,
  soilHealth: number,
  soilPollution: number,
  soilMicrobes: number,
  biodiversity: number,
  occupancy: string | null
];
