import type { BuildingInstance } from '../types';
import { isHousingBuilding } from '../types';
import { toast, type GameState } from '../state/GameState';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§31 §32 自动化半径与速率）
const IRRIGATION_RADIUS = 8;
const FEED_STORAGE_RADIUS = 12;
const CONVEYOR_RADIUS = 6;
const IRRIGATION_WATER_PER_FIELD = 0.3;
/** 自动收获每次搬运上限（传送带运力） */
const AUTO_HARVEST_CAPACITY_PER_WAREHOUSE = 6;

export class AutomationSystem {
  /** 水塔/水库 → 水泵 → 管道 → 农田：半径内农田每日自动补水（§31） */
  autoIrrigation(ctx: DayContext): number {
    const { state, world } = ctx;
    const sources = [...state.buildingsOf('water_tower'), ...state.buildingsOf('reservoir')].filter(
      (b) => b.powered
    );
    if (sources.length === 0) return 0;
    let irrigated = 0;
    for (const plant of state.plants.values()) {
      if (!this.nearIrrigation(sources, plant.tx, plant.ty)) continue;
      const tile = world.getTile(plant.tx, plant.ty);
      if (!tile) continue;
      if (tile.soil.moisture < 0.55) {
        const given = ctx.water.irrigate(IRRIGATION_WATER_PER_FIELD);
        if (given > 0) {
          tile.soil.moisture = Math.min(1, tile.soil.moisture + given);
          plant.watered = true;
          irrigated++;
        }
      }
    }
    state.bump('auto_irrigated', irrigated);
    return irrigated;
  }

  private nearIrrigation(sources: BuildingInstance[], tx: number, ty: number): boolean {
    return sources.some((s) => Math.max(Math.abs(s.tx - tx), Math.abs(s.ty - ty)) <= IRRIGATION_RADIUS);
  }

  /** 粮仓(barn/warehouse) → 自动喂食器：畜舍在半径内则自动供料（drawFeed 联动） */
  autoFeedingActive(state: GameState, coop: BuildingInstance): boolean {
    for (const b of state.buildings.values()) {
      if (b.defId !== 'barn' && b.defId !== 'warehouse') continue;
      if (Math.max(Math.abs(b.tx - coop.tx), Math.abs(b.ty - coop.ty)) <= FEED_STORAGE_RADIUS) return true;
    }
    return false;
  }

  /** 自动收集鸡蛋/牛奶入仓库：畜舍产出达到阈值时搬运（§31 自动喂食/收集链的 MVP 版） */
  autoCollect(ctx: DayContext): number {
    const { state } = ctx;
    const warehouses = state.buildingsOf('warehouse');
    if (warehouses.length === 0) return 0;
    let moved = 0;
    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (!def || !isHousingBuilding(def)) continue;
      if (!this.autoFeedingActive(state, b)) continue;
      for (const slot of [...b.inventory]) {
        if (slot.count < 4) continue;
        const take = Math.floor(slot.count / 2);
        const target = nearestWarehouse(warehouses, b);
        if (!target) continue;
        const put = B.invAdd(target, slot.itemId, take);
        if (put > 0) {
          B.invRemove(b, slot.itemId, put);
          moved += put;
        }
      }
    }
    state.bump('auto_collected', moved);
    return moved;
  }

  /** 传送带自动收获：成熟作物在仓库运力内自动收割入仓（玩家不在场也能周转，§32） */
  autoHarvest(ctx: DayContext): void {
    const { state, world, defs } = ctx;
    const warehouses = state.buildingsOf('warehouse');
    if (warehouses.length === 0) return;
    let capacity = warehouses.length * AUTO_HARVEST_CAPACITY_PER_WAREHOUSE;
    if (capacity <= 0) return;
    for (const plant of [...state.plants.values()]) {
      if (capacity <= 0) break;
      if (plant.stage !== 'harvestable') continue;
      const def = defs.crops[plant.cropId];
      if (!def) continue;
      const near = warehouses.some((w) => Math.max(Math.abs(w.tx - plant.tx), Math.abs(w.ty - plant.ty)) <= CONVEYOR_RADIUS);
      if (!near) continue;
      // 直接收割入仓，不占玩家背包
      const warehouse = nearestWarehouse(warehouses, { tx: plant.tx, ty: plant.ty }) ?? warehouses[0];
      if (!warehouse) continue;
      let harvested = 0;
      for (const y of def.yields) {
        const pollination = ctx.buildings.pollinationMultiplier(state, plant.tx, plant.ty);
        const n = Math.max(1, Math.round(y.count * pollination));
        harvested += B.invAdd(warehouse, y.itemId, n);
        state.bump(`produced_${y.itemId}`, n);
      }
      state.removePlant(plant.id);
      world.clearOccupancyRef(plant.id);
      capacity -= 1;
      state.bump('auto_harvested', 1);
      if (harvested > 0 && state.dayCounter % 7 === 0) {
        toast('传送带把部分收成直接送进了仓库', 'info');
      }
    }
  }

  /** 自动化设施总数（幸福度 workload 与成就用） */
  automationCount(state: GameState): number {
    let n = 0;
    n += state.buildingsOf('water_tower').length;
    n += state.buildingsOf('warehouse').length;
    n += state.buildingsOf('barn').length;
    return n;
  }

  daily(ctx: DayContext): void {
    this.autoIrrigation(ctx);
    this.autoCollect(ctx);
    this.autoHarvest(ctx);
  }
}

function nearestWarehouse(warehouses: BuildingInstance[], near: { tx: number; ty: number }): BuildingInstance | null {
  let best: BuildingInstance | null = null;
  let bestD = Infinity;
  for (const w of warehouses) {
    const d = Math.max(Math.abs(w.tx - near.tx), Math.abs(w.ty - near.ty));
    if (d < bestD) {
      bestD = d;
      best = w;
    }
  }
  return best ?? warehouses[0] ?? null;
}
