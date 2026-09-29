import type { BuildingDefinition, BuildingInstance, ItemStack } from '../types';
import { BUILDABLE_TERRAIN } from '../types';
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

export function footprintCells(def: BuildingDefinition, tx: number, ty: number): { x: number; y: number }[] {
  const cells: { x: number; y: number }[] = [];
  for (let dy = 0; dy < def.height; dy++) {
    for (let dx = 0; dx < def.width; dx++) cells.push({ x: tx + dx, y: ty + dy });
  }
  return cells;
}

export type PlaceCheck = { ok: true } | { ok: false; reason: string };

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

export function animalCapacityOf(def: BuildingDefinition, level: number): number {
  if (!def.animalCapacity) return 0;
  return Math.ceil(def.animalCapacity.max * (1 + 0.25 * (level - 1)));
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
