import type { BuildingInstance } from '../types';
import { toast } from '../state/GameState';
import { clamp01 } from '../../utils/math';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§21 §22 能源参数）
const BATTERY_BASE = 20; // 无专用电池建筑时的基础蓄能
const BATTERY_PER_WAREHOUSE = 15;
const BIOMASS_FUEL_ITEMS = ['wood', 'charcoal', 'firewood'];
const COAL_FUEL_ITEMS = ['coal'];
/** 断电优先序：数值小的先保电（生活与生态 > 生产，§22 优先供能策略） */
const POWER_PRIORITY: Record<string, number> = {
  public: 0,
  ecology: 1,
  residential: 2,
  farm: 3,
  logistics: 4,
  tech: 5,
  production: 6,
  energy: 7
};

interface SourceInfo {
  renewable: boolean;
  /** 每小时产能（已含当前天气因子） */
  rate: number;
}

export class EnergySystem {
  /**
   * 逐小时结算：供给 = Σ 发电源瞬时功率（太阳能×sunlight、风电×wind、
   * 水电×库水位，火/生物质烧库存燃料）；需求按建筑优先级保电分配，
   * 欠电的生产建筑整小时 powered=false → 该小时无产出（真实断电后果）。
   */
  hourly(ctx: DayContext): void {
    const { state } = ctx;
    let supply = 0;
    let renewable = 0;
    const producers: { b: BuildingInstance; info: SourceInfo }[] = [];

    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (!def) continue;
      // 发电约定（与 data/buildings.ts 对齐）：energyConsumption 负值 = 发电功率上限；
      // 兼容 production.output 里 itemId 'energy' 的写法。
      const outEnergy = def.production?.output.find((o) => o.itemId === 'energy');
      const baseRate = outEnergy ? outEnergy.count : def.energyConsumption < 0 ? -def.energyConsumption : 0;
      if (baseRate <= 0) continue;
      const info = this.sourceFor(ctx, b, def.id, baseRate);
      producers.push({ b, info });
      supply += info.rate;
      if (info.renewable) renewable += info.rate;
    }

    let demand = 0;
    const demandList: { b: BuildingInstance; need: number; prio: number }[] = [];
    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (!def || def.energyConsumption <= 0) continue;
      if (def.production?.output.some((o) => o.itemId === 'energy')) continue; // 纯发电建筑不算需求
      demand += def.energyConsumption;
      demandList.push({ b, need: def.energyConsumption, prio: POWER_PRIORITY[def.category] ?? 5 });
    }

    const battery = BATTERY_BASE + state.buildingsOf('warehouse').length * BATTERY_PER_WAREHOUSE;
    let available = supply + state.village.energy.stored;

    demandList.sort((a, z) => a.prio - z.prio || a.need - z.need);
    let served = 0;
    for (const d of demandList) {
      if (available >= d.need) {
        available -= d.need;
        d.b.powered = true;
        served += d.need;
      } else {
        d.b.powered = false;
      }
    }
    for (const p of producers) p.b.powered = p.info.rate > 0;

    state.village.energy.stored = Math.min(battery, state.village.energy.stored + Math.max(0, available));
    state.village.energy.produced = supply;
    state.village.energy.consumed = served;
    const total = Math.max(supply, demand);
    if (total > 0) state.eco.metrics.renewableShare = clamp01(renewable / total);
  }

  /** 发电源瞬时功率（正午晴天太阳能 > 夜间；供 UI / 验证） */
  sourceFor(ctx: DayContext, b: BuildingInstance, defId: string, baseRate: number): SourceInfo {
    const { state, weather } = ctx;
    switch (defId) {
      case 'solar_panel':
        return { renewable: true, rate: baseRate * weather.sunlight(ctx.time.clock) };
      case 'wind_turbine':
        return { renewable: true, rate: baseRate * weather.wind() };
      case 'water_mill':
        return { renewable: true, rate: baseRate * clamp01(state.village.water.reservoir * 1.2) };
      case 'biomass_plant': {
        const fuel = BIOMASS_FUEL_ITEMS.find((f) => B.invCount(b, f) > 0);
        if (fuel) {
          B.invRemove(b, fuel, 1);
          return { renewable: true, rate: baseRate };
        }
        return { renewable: true, rate: 0 };
      }
      case 'generator': {
        const fuel = COAL_FUEL_ITEMS.find((f) => B.invCount(b, f) > 0);
        if (fuel) {
          B.invRemove(b, fuel, 1);
          return { renewable: false, rate: baseRate };
        }
        return { renewable: false, rate: 0 };
      }
      default:
        return { renewable: false, rate: 0 };
    }
  }

  /** 每日汇总：断供提醒 */
  daily(ctx: DayContext): void {
    const { state } = ctx;
    let unpowered = 0;
    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (def && def.energyConsumption > 0 && !b.powered) unpowered++;
    }
    if (unpowered > 0) {
      toast(`${unpowered} 座建筑因电力不足停产`, 'warn');
    }
  }
}
