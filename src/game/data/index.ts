/**
 * 数据层汇总入口（AGENTS.md §49 数据驱动 / §48 架构）。
 * 系统侧只从这里取表，不允许在 System 内部硬编码内容定义。
 * 末尾附 STARTER_INVENTORY 与若干只读查询/自检辅助函数。
 */

import type {
  BuildingCategory,
  BuildingDefinition,
  CropDefinition,
  ItemDefinition,
  ItemStack,
  OrderDefinition,
  RecipeDefinition,
  Season,
  TechnologyDefinition
} from '../types';

import { ITEMS } from './items';
import { CROPS } from './crops';
import { ANIMALS } from './animals';
import { BUILDINGS } from './buildings';
import { RESOURCE_NODES } from './resources';
import { TOOLS, SKILL_NAMES } from './tools';
import { RECIPES } from './recipes';
import { TECHNOLOGIES } from './technologies';
import { ORDERS } from './orders';
import { NPC_JOBS } from './npcProfiles';

export { ITEMS, CROPS, ANIMALS, BUILDINGS, RESOURCE_NODES, TOOLS, SKILL_NAMES, RECIPES, TECHNOLOGIES, ORDERS, NPC_JOBS };
export type { NpcJobProfile } from './npcProfiles';

/** 全物品表（库存 / 商店 / 存档按 id 查询） */
export function itemsById(): Record<string, ItemDefinition> {
  return ITEMS;
}

/** 当季可种作物（§8 季节限制播种列表） */
export function cropsBySeason(season: Season): CropDefinition[] {
  return Object.values(CROPS).filter((crop) => crop.preferredSeason.includes(season));
}

/** 全部建筑定义 */
export function buildingList(): BuildingDefinition[] {
  return Object.values(BUILDINGS);
}

/** 按 §23 分类取建筑 */
export function buildingsByCategory(c: BuildingCategory): BuildingDefinition[] {
  return Object.values(BUILDINGS).filter((b) => b.category === c);
}

/** 按分支取科技节点，按 tier→cost 升序，供科技树 UI 直接铺列 */
export function techListByBranch(b: TechnologyDefinition['branch']): TechnologyDefinition[] {
  return Object.values(TECHNOLOGIES)
    .filter((tech) => tech.branch === b)
    .sort((a, z) => (a.tier - z.tier) || (a.cost - z.cost));
}

/** 全部配方 */
export function recipeList(): RecipeDefinition[] {
  return Object.values(RECIPES);
}

/** 全部订单 */
export function orderList(): OrderDefinition[] {
  return ORDERS;
}

/** 作物种类总数（内容完成度自检） */
export function totalCropCount(): number {
  return Object.keys(CROPS).length;
}

/** 自检：返回 seedItemId 在 ITEMS 中不存在的作物 id，正常应始终为空数组 */
export function missingSeedItems(): string[] {
  return Object.values(CROPS)
    .filter((crop) => ITEMS[crop.seedItemId] === undefined)
    .map((crop) => crop.id);
}

/**
 * 新手背包（§57 Vertical Slice）：只放消耗品。
 * 斧/锄/镐由工具系统直接授予（见 data/tools.ts），茅草/木材靠现场采集。
 */
export const STARTER_INVENTORY: ItemStack[] = [
  { itemId: 'seed_wheat', count: 10 },
  { itemId: 'wood', count: 5 },
  { itemId: 'stone', count: 3 }
];
