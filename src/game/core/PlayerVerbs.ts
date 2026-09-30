import type {
  CropDefinition,
  ItemDefinition,
  ResourceNodeDefinition,
  Season,
  SoilProfile,
  TerrainType,
  Tile,
  TileOccupancy,
  ToolType
} from '../types';
import { TerrainType as TT, ToolType as Tool } from '../types';
import { DRINK_AT_THIRST } from '../constants';

/** 玩家在当前地块上可以做的动作。core 把它派发给对应系统，视图只负责展示文案 */
export type Verb =
  | 'gather'
  | 'chop'
  | 'mine'
  | 'till'
  | 'plant'
  | 'water'
  | 'fertilize'
  | 'weed'
  | 'harvest'
  | 'collect'
  | 'refill'
  | 'drink'
  | 'fish'
  | 'build'
  | 'use'
  | 'idle';

export interface VerbContext {
  tool: ToolType;
  terrain: TerrainType | null;
  occupancy: TileOccupancy | null;
  tile: Tile | undefined;
  /** 目标上的资源节点定义（树/石/灌木…） */
  resourceDef?: ResourceNodeDefinition;
  /** 目标上的作物定义 */
  cropDef?: CropDefinition;
  /** 作物是否已可收获 */
  harvestable: boolean;
  /** 建筑定义 id（用于 market/well/compost 等交互语义） */
  buildingId?: string;
  season: Season;
  items: Record<string, ItemDefinition>;
  inventory: { itemId: string; count: number }[];
  /** 口渴程度 0..1：渴到一定份上，站在井边/河边的动作就从"打水"切成"喝水" */
  thirst: number;
}

/** 会产水的建筑（§19 水循环），水壶在这些建筑旁自动补满 */
const WATER_BUILDINGS = new Set(['well', 'water_tower', 'reservoir']);
/** 会结蛋/收产品的畜舍（§14 生态循环） */
const COOP_BUILDINGS = new Set([
  'chicken_coop',
  'animal_corral',
  'barn',
  'bee_farm',
  'fish_pond',
  'duck_pond',
  'sheep_pen',
  'pigsty'
]);
/**
 * 产物落在建筑库存里、要玩家亲手取走的加工与仓储设施（§37）。
 * CraftingSystem.hourly 与 DayScheduler.buildingsProductionHourly 都把成品
 * invAdd 到 station / compost_bin / warehouse，而唯一的取回通道是
 * 'collect' → createCore.drainStorage；不列进来 glass / iron / machine_part /
 * compost 就会永久卡在台面上，§21 的整条材料链等于不存在。
 */
const STORAGE_LIKE_BUILDINGS = new Set([
  'workbench',
  'kitchen',
  'sawmill',
  'stamp_mill',
  'smithy',
  'research_station',
  'compost_bin',
  'warehouse'
]);
/** 需要"进入"才能操作的设施 */
const SERVICE_BUILDINGS = new Set(['market_stall', 'workbench', 'kitchen', 'sawmill', 'research_station', 'compost_bin', 'greenhouse', 'warehouse']);

export function isWaterBuilding(buildingId?: string): boolean {
  return buildingId ? WATER_BUILDINGS.has(buildingId) : false;
}

export function isCoopBuilding(buildingId?: string): boolean {
  return buildingId ? COOP_BUILDINGS.has(buildingId) : false;
}

/** 主动作 = 收取（畜舍产品 + 加工站成品） */
export function isCollectibleBuilding(buildingId?: string): boolean {
  return buildingId ? COOP_BUILDINGS.has(buildingId) || STORAGE_LIKE_BUILDINGS.has(buildingId) : false;
}

export function isServiceBuilding(buildingId?: string): boolean {
  return buildingId ? SERVICE_BUILDINGS.has(buildingId) : false;
}

function moistureNeedsWater(soil: SoilProfile): boolean {
  return soil.moisture < 0.42;
}

/** 决策表：移动端要求"一块地一次点到位"，所以工具只是修正项，缺省按地块语义推断 */
export function chooseVerb(ctx: VerbContext): Verb {
  const { occupancy, tool, tile } = ctx;

  if (occupancy?.kind === 'resource') {
    const def = ctx.resourceDef;
    if (!def) return 'gather';
    if (def.tool === Tool.Axe || /tree|bush|reed|grass/.test(def.id)) return 'chop';
    if (def.tool === Tool.Pickaxe || /rock|stone/.test(def.id)) return 'mine';
    return 'gather';
  }

  if (occupancy?.kind === 'building') {
    if (isWaterBuilding(ctx.buildingId)) return ctx.thirst >= DRINK_AT_THIRST ? 'drink' : 'refill';
    if (isCollectibleBuilding(ctx.buildingId)) return 'collect';
    if (isServiceBuilding(ctx.buildingId)) return 'use';
    return 'idle';
  }

  if (occupancy?.kind === 'plant') {
    if (ctx.harvestable) return tool === Tool.Sickle || tool === Tool.Hands ? 'harvest' : 'harvest';
    if (tool === Tool.WateringCan && tile && moistureNeedsWater(tile.soil)) return 'water';
    if (tool === Tool.Shovel) return 'weed';
    if (tile && moistureNeedsWater(tile.soil)) return 'water';
    return 'idle';
  }

  // 空地：按地形给最常用动作
  if (tool === Tool.FishingRod && (ctx.terrain === TT.River || ctx.terrain === TT.Lake)) return 'fish';
  // 选工具时先满足"渴"，再谈别的：站在河边却只能"无事可做"是死局
  if (ctx.thirst >= DRINK_AT_THIRST && (ctx.terrain === TT.River || ctx.terrain === TT.Lake || ctx.terrain === TT.Wetland)) {
    return 'drink';
  }
  if (tool === Tool.WateringCan && (ctx.terrain === TT.Farmland || ctx.terrain === TT.Dirt)) return 'water';
  if (ctx.terrain === TT.Farmland) return 'plant';
  if (ctx.terrain === TT.Grass || ctx.terrain === TT.Dirt || ctx.terrain === TT.Forest) {
    return tool === Tool.Hoe ? 'till' : 'idle';
  }
  return 'idle';
}

export const VERB_LABEL: Record<Verb, string> = {
  gather: '采集',
  chop: '砍伐',
  mine: '开采',
  till: '翻土',
  plant: '播种',
  water: '浇水',
  fertilize: '施肥',
  weed: '除草',
  harvest: '收获',
  collect: '收取产出',
  refill: '打水',
  drink: '喝水',
  fish: '钓鱼',
  build: '建造',
  use: '使用',
  idle: '无事可做'
};

/**
 * 移动端优先的选种策略：不要求玩家先打开背包逐件点选。
 * 优先返回当前季节适宜、且背包里有的种子；同类里挑生长最快的（回合短=反馈快）。
 */
export function pickSeedFor(
  inventory: { itemId: string; count: number }[],
  crops: Record<string, CropDefinition>,
  items: Record<string, ItemDefinition>,
  season: Season
): { cropId: string; seedItemId: string } | null {
  const owned = inventory.filter((s) => s.count > 0 && s.itemId.startsWith('seed_'));
  const candidates: { cropId: string; seedItemId: string; growth: number; inSeason: boolean }[] = [];
  for (const stack of owned) {
    const cropId = stack.itemId.slice('seed_'.length);
    const crop = crops[cropId];
    if (!crop || !items[crop.seedItemId]) continue;
    candidates.push({
      cropId,
      seedItemId: stack.itemId,
      growth: crop.growthDays,
      inSeason: crop.preferredSeason.includes(season)
    });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.inSeason !== b.inSeason) return a.inSeason ? -1 : 1;
    return a.growth - b.growth;
  });
  const chosen = candidates[0];
  return chosen ? { cropId: chosen.cropId, seedItemId: chosen.seedItemId } : null;
}

/** 施肥：优先用堆肥（养地），其次化肥（§13 长期代价由系统实现） */
export function pickFertilizer(inventory: { itemId: string; count: number }[]): string | null {
  const compost = inventory.find((s) => s.itemId === 'compost' && s.count > 0);
  if (compost) return 'compost';
  const fertilizer = inventory.find((s) => s.itemId === 'fertilizer' && s.count > 0);
  return fertilizer ? 'fertilizer' : null;
}
