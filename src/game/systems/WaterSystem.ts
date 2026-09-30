// AGENTS.md §19 水循环：降雨收集 → 蓄水库 → 灌溉/饮用 → 污水 → 净化回用
import type { VillageState } from '../types';
import { clamp01 } from '../../utils/math';

export type WaterView = VillageState['water'] & { capacity: number };

/** 每 mm 降水在 1 tile 汇水面上的可收集净水单位 */
const RAIN_YIELD_PER_MM_TILE = 0.02;
/** 净化过程的污泥损耗率 */
const TREATMENT_LOSS = 0.1;
/** 每日库面蒸发比例 */
const DAILY_EVAPORATION = 0.015;
/** 湿地/微生物每日自然分解污水比例 */
const NATURAL_SELF_PURIFY = 0.04;

/**
 * §22「建筑能耗/水耗必须真的被扣」的输入。composition root（createCore）把
 * `BuildingDefinition` + `BuildingInstance` 折成这坨扁平数字，由 lead 在
 * DayScheduler.run() 里传进来。
 *
 * WaterSystem 因此**不** import `data/*`、`state/GameState`、`systems/DayScheduler`
 * （docs/architecture.md §1：依赖严格自上而下，系统层不许反向依赖，装配归 composition root）。
 */
export interface BuildingWaterUnit {
  /** def.waterConsumption：单级日耗水。绝对单位，与 reservoir/clean/consume() 同量纲（不是 0..1） */
  waterConsumption: number;
  /** def.treatsWastePerDay：污水处理厂日处理量（§19 高级阶段）；非处理建筑传 0 或不传 */
  treatsWastePerDay?: number;
  /** BuildingInstance.level；缺省或异常值（0/NaN/负）按 1 计 */
  level?: number;
  /** def.energyConsumption > 0：这栋建筑的用水是"靠电的"（水泵 / 温控 / 增压） */
  needsPower?: boolean;
  /**
   * EnergySystem 当前是否给它供电（BuildingInstance.powered）。
   * 只有 needsPower=true 时才参与判定；缺省视为在网（漏传不该把整座村庄判成断水）。
   */
  powered?: boolean;
}

/** dailyBuildingCycle() 的结果：lead 拿 satisfaction/shortage 把"缺水"变成真实后果 */
export interface BuildingWaterReport {
  /** 计划抽水量 = Σ waterConsumption × level；已写入 state.demand（HUD 显示的就是它） */
  demand: number;
  /** 实际从蓄水/净水里抽到的量（consume() 的返回） */
  supplied: number;
  /** supplied / demand，0..1。无建筑（demand=0）时为 1 —— 没有缺口，而不是"满分" */
  satisfaction: number;
  /** demand - supplied：供不上的那部分。玩家唯一的出路是蓄水设施（§34）或污水回用（§19） */
  shortage: number;
  /** 已建污水处理装置的日装机处理量（含等级加成）；已写入 state.treatCapacity */
  treatCapacity: number;
  /** 本日真正被净化的污水量（进 treat() 的入量，10% 污泥损耗在 WaterSystem 内部扣） */
  treated: number;
}

/** 等级倍率：等级是整数（maxLevel()=3），异常值一律当 1 级，绝不放大成 NaN */
function levelFactor(level: number | undefined): number {
  return typeof level === 'number' && Number.isFinite(level) && level > 1 ? Math.floor(level) : 1;
}

/** 只接受有限的正数；NaN/Infinity/负数一律 0，避免一处脏数据把水库打成 NaN */
function positiveAmount(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export class WaterSystem {
  state: WaterView;

  /**
   * 最近一次建筑用水结算。日结算重算，不进存档：存档里的
   * `village.water.demand/treatCapacity` 已足以复现给 HUD 显示的口径。
   */
  lastBuildingUse: BuildingWaterReport = {
    demand: 0,
    supplied: 0,
    satisfaction: 1,
    shortage: 0,
    treatCapacity: 0,
    treated: 0
  };

  constructor(capacity = 200, startReservoir = 40) {
    this.state = { clean: 60, waste: 0, reservoir: startReservoir, capacity, demand: 0, treatCapacity: 0 };
  }

  addReservoir(amount: number): void {
    if (amount <= 0) return;
    const room = this.state.capacity - this.state.reservoir;
    const stored = Math.min(amount, room);
    this.state.reservoir += stored;
    // 超出容量的雨水成为径流污水，必须经处理才能回用（暴雨洪涝反馈，§9）
    const overflow = amount - stored;
    if (overflow > 0) this.state.waste += overflow * 0.5;
  }

  collectRainfall(mm: number, catchmentTiles: number): void {
    if (mm <= 0 || catchmentTiles <= 0) return;
    this.addReservoir(mm * catchmentTiles * RAIN_YIELD_PER_MM_TILE);
  }

  /** 灌溉/用水扣减：先取蓄水库（低成本），再取净化水；返回实际给水量 */
  consume(amount: number): number {
    if (amount <= 0) return 0;
    const fromReservoir = Math.min(amount, this.state.reservoir);
    this.state.reservoir -= fromReservoir;
    const remaining = amount - fromReservoir;
    const fromClean = Math.min(remaining, this.state.clean);
    this.state.clean -= fromClean;
    return fromReservoir + fromClean;
  }

  addWaste(amount: number): void {
    if (amount <= 0) return;
    // 污水量以库容为上限：装不下的部分作为径流离开水系，否则日结算里废水会无界增长，
    // 让 HUD 上出现"200/7985"这种玩家无法解读的数字。
    this.state.waste = Math.min(this.state.capacity, this.state.waste + amount);
  }

  /** 污水处理厂 / 人工湿地：污水 -> 蓄水，带损耗 */
  treat(amount: number): void {
    if (amount <= 0) return;
    const processed = Math.min(amount, this.state.waste);
    this.state.waste -= processed;
    const recoverable = processed * (1 - TREATMENT_LOSS);
    const room = this.state.capacity - this.state.reservoir;
    const stored = Math.min(recoverable, room);
    this.state.reservoir += stored;
    // 无处安放的净化水暂存为桶装净水，避免凭空消失
    this.state.clean += recoverable - stored;
  }

  /**
   * §19 + §22 的建筑用水日结算：把每栋建成建筑的 `waterConsumption × level` 汇总成
   * `state.demand`，先让通电的污水处理厂把污水变回可用水（净化水当天就能被抽水用上，
   * 回用环在同一个日结算里闭合），再真的用 consume() 把这份需求扣掉。
   * 温室 + 水塔 + 厨房一起开工时，蓄水库会被抽干 —— 玩家必须建蓄水/处理设施（§34）。
   *
   * 断电建筑算不算用水？**不算**，理由是它与生产门控口径一致（DayScheduler 里
   * `def.energyConsumption > 0 && !b.powered` 直接跳过生产）：靠电的泵、温控、增压停了，
   * 水也就不流。所以限电时 `demand` 会随之下降，HUD 上的缺口才是"当前运行中的村庄"的缺口。
   * `needsPower === false` 的畜舍/公园（energyConsumption 0）不看 powered 照常用饮水。
   *
   * 缺口不静默吃掉：`state.demand` 始终是计划抽水量（不回填成实供量），实际差额由返回值
   * 与 demandSatisfaction() 公开，lead 可据此减产、飘字或计入幸福度。
   *
   * 调用方（createCore / DayScheduler）只需把建筑表折平传进来：
   * `[...state.buildings.values()].map((b) => ({ waterConsumption: def?.waterConsumption ?? 0,
   * treatsWastePerDay: def?.treatsWastePerDay ?? 0, level: b.level,
   * needsPower: (def?.energyConsumption ?? 0) > 0, powered: b.powered }))`
   */
  dailyBuildingCycle(units: readonly BuildingWaterUnit[]): BuildingWaterReport {
    let demand = 0;
    let installedTreat = 0;
    /** 通电可运转的处理装置日额度；装机量与运行量分开，否则 HUD 看不出"有厂但停电" */
    const runningTreaters: number[] = [];

    for (const unit of units) {
      const level = levelFactor(unit.level);
      const needsPower = unit.needsPower === true;
      const online = !needsPower || unit.powered !== false;
      demand += online ? positiveAmount(unit.waterConsumption) * level : 0;
      const treat = positiveAmount(unit.treatsWastePerDay) * level;
      if (treat > 0) {
        installedTreat += treat;
        if (online) runningTreaters.push(treat);
      }
    }

    // 先净化后抽水：§19 的"污水→净化→回用灌溉"必须在同一天里接得上
    const wasteBefore = this.state.waste;
    for (const quota of runningTreaters) this.treat(quota);
    const treated = Math.max(0, wasteBefore - this.state.waste);

    this.state.demand = demand;
    this.state.treatCapacity = installedTreat;

    const supplied = this.consume(demand);
    // demand 为 0（还没建筑 / 全断电）时不做除法：此时没有缺口，满足率按 1 报
    const satisfaction = demand > 0 ? clamp01(supplied / demand) : 1;
    const report: BuildingWaterReport = {
      demand,
      supplied,
      satisfaction,
      shortage: Math.max(0, demand - supplied),
      treatCapacity: installedTreat,
      treated
    };
    this.lastBuildingUse = report;
    return report;
  }

  /** 最近一次日结算的供水满足率 0..1（1=计划用水全部供上）；生产/畜牧门控读它 */
  demandSatisfaction(): number {
    return this.lastBuildingUse.satisfaction;
  }

  /** 最近一次日结算没供上的水量（绝对单位，与 demand 同量纲） */
  unmetDemand(): number {
    return this.lastBuildingUse.shortage;
  }

  daily(): void {
    this.state.reservoir = Math.max(0, this.state.reservoir * (1 - DAILY_EVAPORATION));
    const selfClean = this.state.waste * NATURAL_SELF_PURIFY;
    this.state.waste -= selfClean;
    this.state.clean += selfClean * 0.6;
    // 生活用水由净水缓慢补给蓄水，模拟水塔回路
    const transfer = Math.min(this.state.clean * 0.05, Math.max(0, this.state.capacity - this.state.reservoir));
    this.state.clean -= transfer;
    this.state.reservoir += transfer;
    this.state.clean = Math.min(this.state.capacity, this.state.clean);
    this.state.reservoir = Math.min(this.state.capacity, this.state.reservoir);
  }

  /** 0..1 水质分：污染占比 + 枯库惩罚（EcologySystem 消费） */
  qualityScore(): number {
    const total = this.state.reservoir + this.state.clean + this.state.waste;
    const cleanShare = total > 0 ? (this.state.reservoir + this.state.clean) / total : 0;
    const fillRatio = this.state.capacity > 0 ? this.state.reservoir / this.state.capacity : 0;
    const shortagePenalty = fillRatio < 0.1 ? (0.1 - fillRatio) * 2 : 0;
    return clamp01(cleanShare - shortagePenalty);
  }

  fillRatio(): number {
    return this.state.capacity > 0 ? this.state.reservoir / this.state.capacity : 0;
  }

  serialize(): WaterView {
    return { ...this.state };
  }

  restore(v: WaterView): void {
    // 旧存档里没有 demand/treatCapacity：补 0。让 undefined 留在 state 上，
    // HUD 会渲染成空白，而日结算的算术会把 NaN 一路扩散进水库。
    this.state = { ...v, demand: positiveAmount(v.demand), treatCapacity: positiveAmount(v.treatCapacity) };
  }
}
