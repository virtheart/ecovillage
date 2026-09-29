import type { ClockState, CropDefinition, GrowthStage, Tile } from '../types';
import { GrowthStage as GS, Season } from '../types';
import { CROP_STRESS_WITHER } from '../constants';
import { clamp01 } from '../../utils/math';
import { defaultGrowthStage } from '../state/GameState';

// 待提升到 constants.ts（§8/§11 农业模拟系数）
export const PLANT_CONST: {
  offSeasonMult: number;
  winterOffSeasonMult: number;
  inSeasonMult: number;
  greenhouseBoost: number;
  waterShortMult: number;
  waterPartialMult: number;
  tempOutMult: number;
  frostKillStress: number;
  dryStressPerDay: number;
  stressDecay: number;
  weedPressurePerDay: number;
  fertilizerGrowthMult: number;
} = {
  /** 非适宜季节减速 */
  offSeasonMult: 0.35,
  /** 冬季非适宜基本停滞（§8 冬抑制农业） */
  winterOffSeasonMult: 0.15,
  /** 适宜 +15% */
  inSeasonMult: 1.15,
  /** 温室把当季惩罚压回近 1（§23 温室） */
  greenhouseBoost: 1.1,
  waterShortMult: 0.4,
  waterPartialMult: 0.75,
  tempOutMult: 0.4,
  frostKillStress: 0.18,
  dryStressPerDay: 0.16,
  stressDecay: 0.08,
  weedPressurePerDay: 0.05,
  /** 化肥短期生长加成 */
  fertilizerGrowthMult: 1.5
};

export function growthStageFor(progress: number, def: CropDefinition): GrowthStage {
  const p = def.growthDays > 0 ? progress / def.growthDays : 1;
  if (p >= 1) return GS.Harvestable;
  return defaultGrowthStage(p);
}

export interface PlantDayInput {
  clock: ClockState;
  /** tile 土壤当日状态（湿度已含降雨/浇水） */
  moisture: number;
  sunlight: number;
  greenhouse: boolean;
}

export interface PlantDayResult {
  gained: number;
  matured: boolean;
  withered: boolean;
}

/**
 * 每日生长点 = 1 × 季节 × 温度 × 水分 × 土壤 × 光照 × (1 - 压力惩罚) × 施肥
 * —— 生态互馈：土壤健康与肥力直接乘进产量速率，压力（缺水/冻害/草害）累积过阈值枯萎。
 */
export function simulatePlant(
  plant: import('../types').PlantInstance,
  def: CropDefinition,
  tile: Tile,
  input: PlantDayInput
): PlantDayResult {
  let result: PlantDayResult = { gained: 0, matured: false, withered: false };
  if (plant.stage === GS.Withered || plant.stage === GS.Harvestable) return result;

  const { clock } = input;

  let seasonMult = def.preferredSeason.includes(clock.season)
    ? PLANT_CONST.inSeasonMult
    : clock.season === Season.Winter
      ? PLANT_CONST.winterOffSeasonMult
      : PLANT_CONST.offSeasonMult;
  // 温室使冬季也可种植（§23 温室），把非适宜惩罚压回接近 1
  if (input.greenhouse && seasonMult < 0.5) seasonMult = PLANT_CONST.greenhouseBoost;

  const t = clock.temperature;
  let tempMult = 1;
  if (t < def.temperatureRange.min) {
    tempMult = t < def.temperatureRange.min - 8 ? 0.05 : PLANT_CONST.tempOutMult;
    if (clock.season === Season.Winter) plant.stress += PLANT_CONST.frostKillStress * 0.5;
  } else if (t > def.temperatureRange.max) {
    tempMult = 0.6;
  }

  const need = Math.max(0.05, def.waterRequirement);
  let waterMult: number;
  if (input.moisture >= need * 0.9) {
    waterMult = 1;
    plant.stress = Math.max(0, plant.stress - PLANT_CONST.stressDecay);
  } else if (input.moisture >= need * 0.5) {
    waterMult = PLANT_CONST.waterPartialMult;
    plant.stress += PLANT_CONST.dryStressPerDay * 0.5;
  } else {
    waterMult = PLANT_CONST.waterShortMult;
    plant.stress += PLANT_CONST.dryStressPerDay;
  }
  if (plant.watered) {
    waterMult = Math.max(waterMult, 0.9);
    plant.watered = false;
  }

  // 土壤：肥力按需求折算，健康整体缩放（§13 土壤不能只有一个数值）
  const fert = clamp01(tile.soil.fertility / Math.max(0.2, def.soilRequirement));
  const soilMult = (0.45 + 0.55 * fert) * (0.55 + 0.45 * clamp01(tile.soil.health));

  const fertMult = plant.fertilized ? PLANT_CONST.fertilizerGrowthMult : 1;
  const stressPenalty = 1 - 0.6 * clamp01(plant.stress);
  const gained =
    1 * seasonMult * tempMult * waterMult * soilMult * clamp01(input.sunlight + 0.15) *
    fertMult *
    stressPenalty;

  // 杂草压力持续累积，除草动作清掉（§11 除草环节）
  plant.stress += PLANT_CONST.weedPressurePerDay * (0.5 + 0.5 * (1 - clamp01(tile.biodiversity)));

  plant.growth = Math.min(def.growthDays, plant.growth + gained);
  result.gained = gained;

  if (plant.stress > CROP_STRESS_WITHER) {
    plant.stage = GS.Withered;
    result.withered = true;
    return result;
  }
  plant.stage = growthStageFor(plant.growth, def);
  result.matured = plant.stage === GS.Harvestable;
  return result;
}
