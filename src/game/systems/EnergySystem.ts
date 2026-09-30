import type { BuildingDefinition, BuildingInstance } from '../types';
import { toast, type GameState } from '../state/GameState';
import { clamp01 } from '../../utils/math';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§21 §22 能源参数）
const BIOMASS_FUEL_ITEMS = ['wood', 'charcoal', 'firewood'];
const COAL_FUEL_ITEMS = ['coal'];
/**
 * §22 供电半径缺省值（tile）：data/buildings.ts 里没有声明 gridRadius 的发电源
 * （太阳能板 / 风机 / 水车）用它。这三样体量小、就近供电，比柴油机组（gridRadius 9）
 * 短一档，玩家要靠电池组与智能电网把远处的负荷接进来。
 */
const DEFAULT_GRID_RADIUS = 6;
/** §30 智能电网科技 id：直读 state.unlockedTech，不建共享 tech helper（其他 agent owns ResearchSystem） */
const SMART_GRID_TECH = 'smart_grid';
/**
 * §30 智能电网的唯一硬效果：所有电源的供电半径 ×1.5（四舍五入）。
 * 半径变大 → 边缘农田/加工坊重新并网，brownout 名单缩短，这是可观测的。
 */
const SMART_GRID_RADIUS_MULT = 1.5;
/**
 * 电池组建成之前的公共蓄能量（§22 木配电盘级别）。留着是为了让
 * 前电力时代的 capacity 不为 0、充放电计算不会除零；建了电池组后由
 * Σ def.energyStorage 主导，这个底数可以忽略。
 */
const GRID_BASE_STORAGE = 8;
/** §22 储能电池组升级加成（与 BUILDING_CONST.storagePerLevel 同档：每级 +50%） */
const BATTERY_LEVEL_BONUS = 0.5;
/** 浮点容差：太阳能/风电是连续量，别让 1e-16 的残差把满载建筑判成限电 */
const POWER_EPS = 0.01;
/** 报表取整精度：village.energy.sources.rate 保留 2 位小数，HUD 只负责格式化 */
const RATE_DISPLAY_SCALE = 100;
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
  /** 烧燃料的电源库存空了：停机且必须显式报告（§21 断料要说得出口） */
  starving: boolean;
}

/** 建筑占地（tile，左上角 + 宽高），供电半径按 footprint 量，不按单点 */
interface Footprint {
  tx: number;
  ty: number;
  w: number;
  h: number;
}

/** 在网电源节点 */
interface SourceNode {
  b: BuildingInstance;
  name: string;
  renewable: boolean;
  starving: boolean;
  /** 本小时实际出力（用于报表） */
  rate: number;
  /** 分配过程中递减的可输出电量 */
  remaining: number;
  radius: number;
  cell: Footprint;
}

/** 负荷节点 */
interface LoadNode {
  b: BuildingInstance;
  name: string;
  need: number;
  prio: number;
  cell: Footprint;
}

/**
 * §22 距离度量（在本文件内固定为一种，便于玩家心算）：
 * 两个 footprint 之间的**切比雪夫空格间距** = 横向、纵向上必须跨过的空地格数取较大者。
 * 贴边或重叠 = 0；中间空 1 格 = 1。所以 radius=6 就是"最多跨过 6 格空地"。
 * 用 footprint 而不是中心点，是为了让大块地皮的电厂比小地块更容易够到邻居。
 */
function gapTiles(a: Footprint, z: Footprint): number {
  const aRight = a.tx + a.w - 1;
  const aBottom = a.ty + a.h - 1;
  const zRight = z.tx + z.w - 1;
  const zBottom = z.ty + z.h - 1;
  const dx = Math.max(0, z.tx - aRight - 1, a.tx - zRight - 1);
  const dy = Math.max(0, z.ty - aBottom - 1, a.ty - zBottom - 1);
  return Math.max(dx, dy);
}

function footprintOf(def: BuildingDefinition, b: BuildingInstance): Footprint {
  return { tx: b.tx, ty: b.ty, w: Math.max(1, def.width), h: Math.max(1, def.height) };
}

function byId(a: { b: BuildingInstance }, z: { b: BuildingInstance }): number {
  return a.b.id < z.b.id ? -1 : a.b.id > z.b.id ? 1 : 0;
}

function roundRate(rate: number): number {
  return Math.round(rate * RATE_DISPLAY_SCALE) / RATE_DISPLAY_SCALE;
}

export class EnergySystem {
  /**
   * 逐小时结算（§21 §22）：
   * 1) 供能侧：Σ 发电源瞬时功率（太阳能×sunlight、风电×wind、水电×库水位，
   *    柴电/生物质烧自己库存的燃料，断料 → starving=true 且出力 0）。
   * 2) 并网：负荷只有落在某个电源 gridRadius 内才算接上了网（半径见 gapTiles 注释）；
   *    未并网的建筑根本不占用发电预算，直接进 brownout。
   * 3) 限电：需求 > 出力 + 储能时，按 POWER_PRIORITY 从低到高砍（数值大的先断电），
   *    被砍的建筑 powered=false → 该小时无产出（真实断电后果）。
   * 4) 接线表：poweredBy 每小时先清空再按"实际供给了它的那几台电源"重写，
   *    纯储能补给时记最近的一台在网电源（电确实是从那条线路来的，UI 要能指认）。
   */
  hourly(ctx: DayContext): void {
    const { state } = ctx;
    const sources: SourceNode[] = [];
    const loads: LoadNode[] = [];

    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (!def) continue;
      // 每小时整体重算：先清掉上一小时的接线，杜绝 stale id
      b.poweredBy = [];
      // 发电约定（与 data/buildings.ts 对齐）：energyConsumption 负值 = 发电功率上限；
      // 兼容 production.output 里 itemId 'energy' 的写法。
      const outEnergy = def.production?.output.find((o) => o.itemId === 'energy');
      const baseRate = outEnergy ? outEnergy.count : def.energyConsumption < 0 ? -def.energyConsumption : 0;
      if (baseRate > 0) {
        const info = this.sourceFor(ctx, b, def.id, baseRate);
        sources.push({
          b,
          name: def.name,
          renewable: info.renewable,
          starving: info.starving,
          rate: info.rate,
          remaining: info.rate,
          radius: this.gridRadiusFor(def, state),
          cell: footprintOf(def, b)
        });
        b.powered = info.rate > 0;
        continue;
      }
      if (def.energyConsumption > 0) {
        loads.push({
          b,
          name: def.name,
          need: def.energyConsumption,
          prio: POWER_PRIORITY[def.category] ?? 5,
          cell: footprintOf(def, b)
        });
        continue; // powered 交由下面的限电分配决定
      }
      b.powered = true; // 免电建筑（§23 道路 / 保护区等），与 newBuildingInstance 语义一致
    }

    let supply = 0;
    let renewable = 0;
    let demand = 0;
    for (const s of sources) {
      supply += s.rate;
      if (s.renewable) renewable += s.rate;
    }
    for (const l of loads) demand += l.need;

    // 储能只来自真正的储能建筑（§22 battery_bank），不再按仓库栋数折算
    let capacity = GRID_BASE_STORAGE;
    for (const b of state.buildings.values()) {
      const storage = ctx.defs.buildings[b.defId]?.energyStorage;
      if (!storage) continue;
      capacity += Math.round(storage * (1 + BATTERY_LEVEL_BONUS * (b.level - 1)));
    }

    // 优先级小的先保电；同等优先级先保小负荷，让尽量多的建筑活着
    loads.sort((a, z) => a.prio - z.prio || a.need - z.need || byId(a, z));

    let reserve = Math.max(0, Math.min(capacity, state.village.energy.stored));
    const brownout: string[] = [];
    let served = 0;

    for (const l of loads) {
      // 在网判定只看几何（线路在不在），不看此刻有没有出力——
      // 否则夜间太阳能会把所有依赖它的农田打成"未并网"。
      const onGrid = sources
        .map((s) => ({ s, gap: gapTiles(s.cell, l.cell) }))
        .filter((e) => e.gap <= e.s.radius)
        .sort((a, z) => a.gap - z.gap || z.s.remaining - a.s.remaining || byId(a.s, z.s))
        .map((e) => e.s);
      if (onGrid.length === 0) {
        l.b.powered = false;
        brownout.push(l.name); // 未并网：不消耗电力，但同样是"停电"
        continue;
      }
      let need = l.need;
      // 先试算取电，不落地：供不满的建筑等于整小时停摆，不能把电"抽走又浪费掉"，
      // 否则同一小时后面的负荷会被误伤。
      const draw: { s: SourceNode; take: number }[] = [];
      for (const s of onGrid) {
        if (need <= POWER_EPS) break;
        const take = Math.min(s.remaining, need);
        if (take <= POWER_EPS) continue;
        need -= take;
        draw.push({ s, take });
      }
      // 线路上没电就放电池：储能是并网共用池，仍要求建筑在网（§22 削峰填谷）
      let fromStore = 0;
      if (need > POWER_EPS && reserve > POWER_EPS) {
        fromStore = Math.min(reserve, need);
        need -= fromStore;
      }
      if (need <= POWER_EPS) {
        for (const d of draw) {
          d.s.remaining -= d.take;
          l.b.poweredBy.push(d.s.b.id);
        }
        if (fromStore > 0) {
          reserve -= fromStore;
          // 纯储能补给：把线路归属记到最近的那台在网电源上（onGrid 已保证非空）
          const nearest = onGrid[0];
          if (l.b.poweredBy.length === 0 && nearest) l.b.poweredBy.push(nearest.b.id);
        }
        l.b.powered = true;
        served += l.need;
      } else {
        // 限电：接线表保持空，别留半截归属
        l.b.powered = false;
        brownout.push(l.name);
      }
    }

    let surplus = 0;
    for (const s of sources) surplus += s.remaining;
    state.village.energy.stored = Math.min(capacity, reserve + Math.max(0, surplus));
    state.village.energy.produced = supply;
    state.village.energy.consumed = served;
    state.village.energy.capacity = capacity;
    // §33 可再生占比：当前**产出**里的可再生份额；没在发电就是 0，不留 NaN
    state.village.energy.renewableShare = supply > POWER_EPS ? clamp01(renewable / supply) : 0;
    state.village.energy.sources = sources
      .map((s) => ({ name: s.name, rate: roundRate(s.rate), renewable: s.renewable, starving: s.starving }))
      .sort((a, z) => z.rate - a.rate);
    state.village.energy.brownout = brownout;
    // 生态指标口径不变：产/需里较大者作分母，供 EcologySystem 参考（§33）
    const total = Math.max(supply, demand);
    if (total > 0) state.eco.metrics.renewableShare = clamp01(renewable / total);
  }

  /** 发电源瞬时功率（正午晴天太阳能 > 夜间；供 UI / 验证） */
  sourceFor(ctx: DayContext, b: BuildingInstance, defId: string, baseRate: number): SourceInfo {
    const { state, weather } = ctx;
    switch (defId) {
      case 'solar_panel':
        return { renewable: true, rate: baseRate * weather.sunlight(ctx.time.clock), starving: false };
      case 'wind_turbine':
        return { renewable: true, rate: baseRate * weather.wind(), starving: false };
      case 'water_mill':
        return { renewable: true, rate: baseRate * clamp01(state.village.water.reservoir * 1.2), starving: false };
      case 'biomass_plant': {
        const fuel = BIOMASS_FUEL_ITEMS.find((f) => B.invCount(b, f) > 0);
        if (fuel) {
          B.invRemove(b, fuel, 1);
          return { renewable: true, rate: baseRate, starving: false };
        }
        return { renewable: true, rate: 0, starving: true };
      }
      case 'generator': {
        const fuel = COAL_FUEL_ITEMS.find((f) => B.invCount(b, f) > 0);
        if (fuel) {
          B.invRemove(b, fuel, 1);
          return { renewable: false, rate: baseRate, starving: false };
        }
        return { renewable: false, rate: 0, starving: true };
      }
      default:
        return { renewable: false, rate: 0, starving: false };
    }
  }

  /**
   * §30 智能电网是否生效。直接读 state.unlockedTech（Set），
   * 不 import 共享科技 helper——ResearchSystem 由别的 agent 维护。
   */
  smartGridActive(state: GameState): boolean {
    return state.unlockedTech.has(SMART_GRID_TECH);
  }

  /**
   * 某类发电源的实际供电半径（tile，§22）。建造预览 / HUD 覆盖圈请调这个，
   * 保证"玩家看见的圈"与 hourly 的并网判定是同一个数（含 §30 智能电网加成）。
   */
  gridRadiusFor(def: BuildingDefinition, state: GameState): number {
    const base = def.gridRadius ?? DEFAULT_GRID_RADIUS;
    return this.smartGridActive(state) ? Math.round(base * SMART_GRID_RADIUS_MULT) : base;
  }

  /** 每日汇总：断供提醒（未并网或被限电都算停产） */
  daily(ctx: DayContext): void {
    const { state } = ctx;
    let unpowered = 0;
    for (const b of state.buildings.values()) {
      const def = ctx.defs.buildings[b.defId];
      if (def && def.energyConsumption > 0 && !b.powered) unpowered++;
    }
    if (unpowered > 0) {
      toast(`${unpowered} 座建筑因未并网或电力不足停产`, 'warn');
    }
  }
}
