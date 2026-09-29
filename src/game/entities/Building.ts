import type { BuildingDefinition, BuildingInstance, ItemStack } from '../types';
import { BUILDABLE_TERRAIN, housingSlots, TerrainType } from '../types';
import type { GameState, Definitions, WorldFacade } from '../state/GameState';
import { need } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';

// 待提升到 constants.ts
export const BUILDING_CONST = {
  /** 升级成本倍率：cost × (level+1) */
  upgradeCostMult: 1.6,
  /** 每级产能加成 */
  productionPerLevel: 0.5,
  /** 每级仓库容量加成 */
  storagePerLevel: 0.5,
  /** 建筑内单堆上限 */
  inventoryStack: 200
} as const;

/** §14/§16 邻水判定半径（从 footprint 边缘算起的地块数） */
export const WATER_ADJACENCY_RADIUS = 3;

export function footprintCells(def: BuildingDefinition, tx: number, ty: number): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  for (let dy = 0; dy < def.height; dy++) {
    for (let dx = 0; dx < def.width; dx++) cells.push({ x: tx + dx, y: ty + dy });
  }
  return cells;
}

export type PlaceCheck = { ok: true } | { ok: false; reason: string };

/** §14 鸭/鹅、§16 鱼塘：footprint 周边 WATER_ADJACENCY_RADIUS 内必须有开阔水面 */
export function hasWaterAdjacency(world: WorldFacade, def: BuildingDefinition, tx: number, ty: number): boolean {
  for (const c of footprintCells(def, tx, ty)) {
    for (const t of world.tilesInRadius(c.x, c.y, WATER_ADJACENCY_RADIUS)) {
      if (t.hasWater) return true;
      if (
        t.terrainType === TerrainType.River ||
        t.terrainType === TerrainType.Lake ||
        t.terrainType === TerrainType.Wetland
      ) {
        return true;
      }
    }
  }
  return false;
}

/** 放置合法性：地形 + 尺寸内空闲 + 科技解锁 + 资源与金币（§23） */
export function canPlace(
  world: WorldFacade,
  state: GameState,
  defs: Definitions,
  defId: string,
  tx: number,
  ty: number
): PlaceCheck {
  const def = need(defs.buildings, defId);
  if (def.unlockTechnology && !state.hasTech(def.unlockTechnology)) {
    return { ok: false, reason: `需要科技 ${def.unlockTechnology}` };
  }
  for (const c of footprintCells(def, tx, ty)) {
    const terrain = world.terrainAt(c.x, c.y);
    if (terrain === null) return { ok: false, reason: '超出世界边界' };
    if (!BUILDABLE_TERRAIN.includes(terrain)) return { ok: false, reason: '该地形不能建造' };
    if (world.isOccupied(c.x, c.y)) return { ok: false, reason: '地块已被占用' };
  }
  // §24 道路改的是 terrainType，水面/山体本来就不能铺路，上面的地形判定已覆盖
  if (def.requiresWaterAdjacency && !hasWaterAdjacency(world, def, tx, ty)) {
    return { ok: false, reason: '需要邻近河流/湖泊/湿地（§14 §16）' };
  }
  for (const c of def.cost) {
    if (!Inv.has(state, c.itemId, c.count)) {
      return { ok: false, reason: `缺少 ${c.itemId} ×${c.count}` };
    }
  }
  if (def.goldCost && state.player.gold < def.goldCost) {
    return { ok: false, reason: `金币不足（需 ${def.goldCost}）` };
  }
  return { ok: true };
}

export function deductCost(state: GameState, def: BuildingDefinition): void {
  for (const c of def.cost) Inv.removeItem(state, c.itemId, c.count);
  if (def.goldCost) state.player.gold -= def.goldCost;
}

export function newBuildingInstance(
  def: BuildingDefinition,
  id: string,
  tx: number,
  ty: number,
  day: number
): BuildingInstance {
  return {
    id,
    defId: def.id,
    tx,
    ty,
    level: 1,
    progress: 0,
    animals: [],
    inventory: [],
    residents: [],
    powered: def.energyConsumption <= 0,
    poweredBy: [],
    builtDay: day
  };
}

export function upgradeCost(def: BuildingDefinition, currentLevel: number): ItemStack[] {
  const mult = BUILDING_CONST.upgradeCostMult * currentLevel;
  return def.cost.map((c) => ({ itemId: c.itemId, count: Math.ceil(c.count * mult) }));
}

export function upgradeGoldCost(def: BuildingDefinition, currentLevel: number): number {
  return Math.ceil((def.goldCost ?? def.cost.length * 20 + 30) * 0.8 * currentLevel);
}

export function maxLevel(): number {
  return 3;
}

export function productionOutputMult(level: number): number {
  return 1 + BUILDING_CONST.productionPerLevel * (level - 1);
}

export function storageCapacityOf(def: BuildingDefinition, level: number): number {
  if (!def.storageCapacity) return 0;
  return Math.ceil(def.storageCapacity * (1 + BUILDING_CONST.storagePerLevel * (level - 1)));
}

/** @deprecated 只返回"主物种"容量；多物种畜舍请用 speciesCapacityOf / totalCapacityOf */
export function animalCapacityOf(def: BuildingDefinition, level: number): number {
  if (!def.animalCapacity) return 0;
  return Math.ceil(def.animalCapacity.max * (1 + 0.25 * (level - 1)));
}

/** 等级加成后的完整容量表（§14 多物种畜舍；上限倍率沿用 animalCapacity 的 +25%/级） */
export function housingSlotsAtLevel(def: BuildingDefinition, level: number): { animalId: string; max: number }[] {
  const mult = 1 + 0.25 * (level - 1);
  return housingSlots(def).map((s) => ({ animalId: s.animalId, max: Math.ceil(s.max * mult) }));
}

/** 该畜舍允许容纳 animalId 的上限；0 = 不允许入住 */
export function speciesCapacityOf(def: BuildingDefinition, animalId: string, level: number): number {
  return housingSlotsAtLevel(def, level).find((s) => s.animalId === animalId)?.max ?? 0;
}

/** 畜舍总床位（各物种上限之和，§15 空间限制） */
export function totalCapacityOf(def: BuildingDefinition, level: number): number {
  return housingSlotsAtLevel(def, level).reduce((sum, s) => sum + s.max, 0);
}

/** 畜舍里某物种的在册数量（多物种容量判定；死个体在 removeAnimal 时已从 animals 摘除） */
export function speciesOccupants(coop: BuildingInstance, state: GameState, animalId: string): number {
  return coop.animals.filter((id) => state.animals.get(id)?.defId === animalId).length;
}

export function residentCapacityOf(def: BuildingDefinition, level: number): number {
  if (!def.residentCapacity) return 0;
  return def.residentCapacity + (level - 1);
}

// --- 建筑内库存操作 ---

export function invCount(b: BuildingInstance, itemId: string): number {
  let n = 0;
  for (const s of b.inventory) if (s.itemId === itemId) n += s.count;
  return n;
}

export function invAdd(b: BuildingInstance, itemId: string, amount: number): number {
  if (amount <= 0) return 0;
  let remaining = amount;
  for (const s of b.inventory) {
    if (remaining <= 0) break;
    if (s.itemId !== itemId || s.count >= BUILDING_CONST.inventoryStack) continue;
    const put = Math.min(BUILDING_CONST.inventoryStack - s.count, remaining);
    s.count += put;
    remaining -= put;
  }
  while (remaining > 0 && b.inventory.length < 40) {
    const put = Math.min(BUILDING_CONST.inventoryStack, remaining);
    b.inventory.push({ itemId, count: put });
    remaining -= put;
  }
  return amount - remaining;
}

export function invRemove(b: BuildingInstance, itemId: string, amount: number): boolean {
  if (invCount(b, itemId) < amount) return false;
  let remaining = amount;
  for (let i = b.inventory.length - 1; i >= 0 && remaining > 0; i--) {
    const s = b.inventory[i];
    if (!s || s.itemId !== itemId) continue;
    const take = Math.min(s.count, remaining);
    s.count -= take;
    remaining -= take;
    if (s.count === 0) b.inventory.splice(i, 1);
  }
  return true;
}
