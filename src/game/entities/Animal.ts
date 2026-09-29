import type { AnimalDefinition, AnimalInstance, ClockState, ItemCost } from '../types';
import { AnimalStage } from '../types';
import { HUNGER_DAMAGE_THRESHOLD } from '../constants';
import { approach, clamp01 } from '../../utils/math';

// 待提升到 constants.ts（§14 畜牧参数）
export const ANIMAL_CONST = {
  /** 饥饿逼近速度/天 */
  hungerStep: 0.4,
  starveHealthLoss: 0.1,
  dirtyHealthLoss: 0.06,
  crowdHealthLoss: 0.04,
  comfortableHealthGain: 0.03,
  /** filth 超过该值开始扣血 */
  filthDamageThreshold: 0.6,
  produceHealthMin: 0.35,
  breedHealthMin: 0.6,
  breedMoodMin: 0.5,
  oldAgeFraction: 0.75,
  /** 粪便堆积：每日 filth 增量 = manure / 清洁能力 */
  filthPerManure: 0.12,
  /** 每日自动清理比例（有人/有堆肥桶时更高，由 AnimalSystem 决定） */
  filthDecayBase: 0.15
} as const;

/** AnimalInstance 无 sex 字段（types 冻结），由 uid 序号段奇偶确定性派生，保证同存档性别稳定 */
export function sexOf(id: string): 'M' | 'F' {
  const seq = Number.parseInt(id.split('_')[1] ?? '0', 36);
  return Number.isFinite(seq) && seq % 2 === 0 ? 'F' : 'M';
}

export type AnimalBehavior = 'idle' | 'walk' | 'eat' | 'drink' | 'sleep';

/** lead 依此选择动画帧（§47） */
export function animalBehavior(inst: AnimalInstance, clock: ClockState): AnimalBehavior {
  if (clock.hour < 6 || clock.hour >= 21) return 'sleep';
  if (inst.hunger > 0.5) return 'eat';
  const h = clock.hour;
  if (h >= 11 && h <= 13) return 'drink';
  let acc = 0;
  for (let i = 0; i < inst.id.length; i++) acc += inst.id.charCodeAt(i);
  return (acc + clock.totalMinutes) % 8 < 4 ? 'walk' : 'idle';
}

export interface AnimalDayInput {
  days: number;
  /** 0..1 实际供料 / 需求 */
  feedRatio: number;
  /** 0..1 畜舍清洁度（1=干净） */
  cleanliness: number;
  /** 0..1 拥挤度（1=严重不足空间） */
  crowding: number;
}

export interface AnimalDayResult {
  products: ItemCost[];
  manure: number;
  died: boolean;
  /** 妊娠到期，需要生成幼崽 */
  birth: boolean;
}

/**
 * 纯函数日结算：饥饿→健康、清洁→健康、拥挤→心情 的真实数值链（§14 §15），
 * 供 Active 逐日与 Passive 批量（days>1）两种频率复用。
 */
export function simulateAnimal(
  a: AnimalInstance,
  def: AnimalDefinition,
  input: AnimalDayInput
): AnimalDayResult {
  const out: AnimalDayResult = { products: [], manure: 0, died: false, birth: false };
  if (!a.alive) return out;

  let producedCount = 0;
  for (let d = 0; d < input.days; d++) {
    if (!a.alive) break;
    a.ageDays += 1;

    if (a.ageDays >= def.lifespan) {
      a.alive = false;
      a.health = 0;
      out.died = true;
      break;
    }
    a.stage =
      a.ageDays < def.matureDays
        ? AnimalStage.Juvenile
        : a.ageDays > def.lifespan * ANIMAL_CONST.oldAgeFraction
          ? AnimalStage.Old
          : AnimalStage.Adult;

    a.hunger = clamp01(approach(a.hunger, 1 - input.feedRatio, ANIMAL_CONST.hungerStep));

    // 健康三源损耗（饿/脏/挤）与温饱恢复
    let delta = 0;
    if (a.hunger > HUNGER_DAMAGE_THRESHOLD) delta -= ANIMAL_CONST.starveHealthLoss;
    if (input.cleanliness < 1 - ANIMAL_CONST.filthDamageThreshold) delta -= ANIMAL_CONST.dirtyHealthLoss;
    if (input.crowding > 0.9) delta -= ANIMAL_CONST.crowdHealthLoss;
    if (delta === 0 && a.hunger < 0.4) delta = ANIMAL_CONST.comfortableHealthGain;
    a.health = clamp01(a.health + delta);

    const moodTarget =
      0.4 * input.feedRatio + 0.3 * input.cleanliness + 0.3 * (1 - clamp01(input.crowding));
    a.mood = clamp01(approach(a.mood, moodTarget, 0.25));

    if (a.stage !== AnimalStage.Juvenile && a.health > ANIMAL_CONST.produceHealthMin) {
      a.produceIn -= 1;
      if (a.produceIn <= 0) {
        producedCount += Math.max(1, Math.round(def.product.count * (0.5 + 0.5 * a.health)));
        a.produceIn = def.produceEveryDays;
      }
    }

    if (a.gestation > 0) {
      a.gestation -= 1;
      if (a.gestation <= 0) {
        a.gestation = 0;
        out.birth = true;
      }
    }

    const adultFactor = a.stage === AnimalStage.Juvenile ? 0.5 : 1;
    out.manure += def.dailyManure * adultFactor;
  }

  if (producedCount > 0) {
    out.products.push({ itemId: def.product.itemId, count: producedCount });
  }
  a.health = clamp01(a.health);
  return out;
}

export function canBreed(a: AnimalInstance, def: AnimalDefinition): boolean {
  return (
    a.alive &&
    a.stage === AnimalStage.Adult &&
    a.health >= ANIMAL_CONST.breedHealthMin &&
    a.mood >= ANIMAL_CONST.breedMoodMin &&
    a.gestation === 0 &&
    (def.breedGestationDays ?? 0) > 0
  );
}

export function newAnimalInstance(
  def: AnimalDefinition,
  id: string,
  tx: number,
  ty: number,
  homeBuildingId: string | null,
  ageDays = 0
): AnimalInstance {
  return {
    id,
    defId: def.id,
    name: def.name,
    ageDays,
    stage: ageDays < def.matureDays ? AnimalStage.Juvenile : AnimalStage.Adult,
    health: 0.9,
    hunger: 0.2,
    mood: 0.7,
    produceIn: def.produceEveryDays,
    gestation: 0,
    tx,
    ty,
    px: tx,
    py: ty,
    homeBuildingId,
    alive: true
  };
}

export class AnimalEntity {
  constructor(
    public readonly inst: AnimalInstance,
    public readonly def: AnimalDefinition
  ) {}

  get adult(): boolean {
    return this.inst.stage === AnimalStage.Adult || this.inst.stage === AnimalStage.Old;
  }

  behavior(clock: ClockState): AnimalBehavior {
    return animalBehavior(this.inst, clock);
  }

  simulate(input: AnimalDayInput): AnimalDayResult {
    return simulateAnimal(this.inst, this.def, input);
  }
}
