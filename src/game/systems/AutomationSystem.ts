import type { BuildingInstance } from '../types';
import { isHousingBuilding } from '../types';
import { toast, type GameState } from '../state/GameState';
import * as B from '../entities/Building';
import { automationReady, type AutomationCapability } from '../core/TechGate';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§31 §32 自动化半径与速率）
const IRRIGATION_RADIUS = 8;
const FEED_STORAGE_RADIUS = 12;
const CONVEYOR_RADIUS = 6;
const IRRIGATION_WATER_PER_FIELD = 0.3;
/** 自动收获每次搬运上限（传送带运力） */
const AUTO_HARVEST_CAPACITY_PER_WAREHOUSE = 6;

export class AutomationSystem {
  /**
   * 水塔/水库 → 水泵 → 管道 → 农田：半径内农田每日自动补水（§31）。
   * 科技门：`auto_irrigation`（见 core/TechGate.ts）——没研究就一律不自动补水，
   * 已经站着的蓄水池/水塔也不会"偷偷开始灌溉"。
   */
  autoIrrigation(ctx: DayContext): number {
    const { state, world } = ctx;
    if (!automationReady(state, 'irrigation')) return 0;
    const sources = this.irrigationSources(state);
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

  /** 通电的灌溉水源（§22 断电不工作） */
  private irrigationSources(state: GameState): BuildingInstance[] {
    return [...state.buildingsOf('water_tower'), ...state.buildingsOf('reservoir')].filter((b) => b.powered);
  }

  /** 谷仓/仓库：自动供料与自动收集的起点设施 */
  private storageBuildings(state: GameState): BuildingInstance[] {
    const out: BuildingInstance[] = [];
    for (const b of state.buildings.values()) {
      if (b.defId === 'barn' || b.defId === 'warehouse') out.push(b);
    }
    return out;
  }

  private nearIrrigation(sources: BuildingInstance[], tx: number, ty: number): boolean {
    return sources.some((s) => Math.max(Math.abs(s.tx - tx), Math.abs(s.ty - ty)) <= IRRIGATION_RADIUS);
  }

  /** 纯空间判定：畜舍的供料半径内有没有粮仓/仓库（不含科技，供 autoCollect 复用） */
  private hasFeedStorageNear(state: GameState, coop: BuildingInstance): boolean {
    return this.storageBuildings(state).some(
      (b) => Math.max(Math.abs(b.tx - coop.tx), Math.abs(b.ty - coop.ty)) <= FEED_STORAGE_RADIUS
    );
  }

  /**
   * 粮仓(barn/warehouse) → 自动喂食器：畜舍在半径内则自动供料（drawFeed 联动）。
   * 科技门：`auto_feeding`。AnimalSystem 的远程取料、自动清洁加速、鱼塘自动投喂
   * 都读这个谓词，所以科技未到时那三处一起停手，玩家仍要每天手动倒饲料。
   */
  autoFeedingActive(state: GameState, coop: BuildingInstance): boolean {
    return automationReady(state, 'feeding') && this.hasFeedStorageNear(state, coop);
  }

  /**
   * 自动收集鸡蛋/牛奶入仓库：畜舍产出达到阈值时搬运（§31 自动喂食/收集链的 MVP 版）。
   * 科技门：`conveyor_belt` —— 搬运是传送带的活，机器人还不是必需（robotics 的前置里
   * 已含 conveyor_belt，所以阶梯不会跳档）。
   */
  autoCollect(ctx: DayContext): number {
    const { state } = ctx;
    if (!automationReady(state, 'collection')) return 0;
    const warehouses = state.buildingsOf('warehouse');
    if (warehouses.length === 0) return 0;
    let moved = 0;
    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (!def || !isHousingBuilding(def)) continue;
      if (!this.hasFeedStorageNear(state, b)) continue;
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

  /**
   * 传送带自动收获：成熟作物在仓库运力内自动收割入仓（玩家不在场也能周转，§32）。
   * 科技门：`robotics`（该科技描述即"自动采收…的执行体"；
   * `data/technologies.ts` 的 `auto_harvest` 是林业"自动采伐"，收的是树，不是作物）。
   */
  autoHarvest(ctx: DayContext): void {
    const { state, world, defs } = ctx;
    if (!automationReady(state, 'harvesting')) return;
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

  /**
   * 自动化设施总数（幸福度 workload 与成就用）。
   * 只统计**真的在干活**的设施：科技没到时，一座水塔不该让村民觉得"农活变轻了"
   * （§69 反馈要诚实）。对应关系见 TechGate.AUTOMATION_TECH。
   */
  automationCount(state: GameState): number {
    let n = 0;
    if (automationReady(state, 'irrigation')) n += state.buildingsOf('water_tower').length;
    if (automationReady(state, 'collection')) n += state.buildingsOf('warehouse').length;
    if (automationReady(state, 'feeding')) n += state.buildingsOf('barn').length;
    return n;
  }

  /**
   * 这项能力现在能驱动几处已就位设施（`serving` = 设施已在、只差科技）。
   * ResearchSystem 在玩家点下研究的瞬间用它决定要不要补一条"今日开始运转"的提示，
   * 免得玩家建好了水塔、研究完了，却要等到第二天结算才看得出区别（§70）。
   * 名称文案由 TechGate.CAPABILITY_NAME 提供，这里只报数量。
   */
  servingFacilities(state: GameState, capability: AutomationCapability): number {
    switch (capability) {
      case 'irrigation':
        return this.irrigationSources(state).length;
      case 'feeding':
        return this.storageBuildings(state).length;
      case 'collection':
      case 'harvesting':
        // 两者的执行设施都是仓库（传送带落点 / 机器人工作栈）
        return state.buildingsOf('warehouse').length;
    }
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
