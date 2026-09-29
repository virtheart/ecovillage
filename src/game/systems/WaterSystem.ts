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

export class WaterSystem {
  state: WaterView;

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
    this.state = { ...v };
  }
}
