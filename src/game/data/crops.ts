/**
 * 作物表（AGENTS.md §11 农业流程 / §12 作物 / §13 土壤生态 / §8 四季）。
 *
 * 硬约束：cropId 必须命中 art/TextureKeys.CROP_TEXTURE（共 16 种）。
 * 数值设计（§61 生态反馈）：
 *   - temperatureRange 对齐 constants.TEMPERATURE_BY_SEASON（春14 / 夏26 / 秋11 / 冬-3），
 *     冬季自然落在所有作物区间之外 → 无温室则农业停摆；
 *     玉米/水稻/棉花 min 高于春温，体现"喜温作物早春不长"。
 *   - 高价值作物（茶叶/药草/花卉）土壤与温度要求更苛刻，而非单纯更赚。
 *   - 三叶草 clover 唯一带 fertilityGain，用于 §13 轮作与覆盖种植；
 *     重肥作物（玉米/南瓜/水稻）fertilityDrain 明显，连作会触发土壤退化链。
 *   - 化肥 fertilizer 短期增产但损害 soilHealth / 增加 pollution：ItemDefinition 无对应字段，
 *     由 FarmingSystem 按 itemId === 'fertilizer' 特判（见最终报告契约缺口）。
 * frames 固定 6，与 TextureKeys 注释的 GrowthStage 序列一致。
 */

import type { CropDefinition } from '../types';

export const CROPS: Record<string, CropDefinition> = {
  // ---------------------------------------------------------------- 谷物
  wheat: {
    id: 'wheat', name: '小麦', seedItemId: 'seed_wheat',
    yields: [{ itemId: 'wheat', count: 3 }, { itemId: 'thatch', count: 1 }],
    growthDays: 12, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.5, soilRequirement: 0.5, temperatureRange: { min: 10, max: 24 },
    marketValue: 9, fertilityDrain: 0.06, frames: 6
  },
  corn: {
    id: 'corn', name: '玉米', seedItemId: 'seed_corn',
    yields: [{ itemId: 'corn', count: 3 }, { itemId: 'grass', count: 1 }],
    growthDays: 16, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.8, soilRequirement: 0.7, temperatureRange: { min: 16, max: 32 },
    marketValue: 12, fertilityDrain: 0.1, frames: 6
  },
  rice: {
    id: 'rice', name: '水稻', seedItemId: 'seed_rice',
    yields: [{ itemId: 'rice', count: 4 }, { itemId: 'grass', count: 2 }],
    growthDays: 20, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.95, soilRequirement: 0.6, temperatureRange: { min: 18, max: 30 },
    marketValue: 16, fertilityDrain: 0.09, frames: 6
  },

  // ---------------------------------------------------------------- 蔬菜
  carrot: {
    id: 'carrot', name: '胡萝卜', seedItemId: 'seed_carrot',
    yields: [{ itemId: 'carrot', count: 4 }],
    growthDays: 8, preferredSeason: ['spring', 'autumn'],
    waterRequirement: 0.45, soilRequirement: 0.45, temperatureRange: { min: 8, max: 22 },
    marketValue: 12, fertilityDrain: 0.05, frames: 6
  },
  potato: {
    id: 'potato', name: '土豆', seedItemId: 'seed_potato',
    yields: [{ itemId: 'potato', count: 5 }],
    growthDays: 14, preferredSeason: ['spring', 'autumn'],
    waterRequirement: 0.5, soilRequirement: 0.6, temperatureRange: { min: 7, max: 20 },
    marketValue: 15, fertilityDrain: 0.09, frames: 6
  },
  tomato: {
    id: 'tomato', name: '番茄', seedItemId: 'seed_tomato',
    yields: [{ itemId: 'tomato', count: 6 }],
    growthDays: 14, preferredSeason: ['summer', 'autumn'],
    waterRequirement: 0.6, soilRequirement: 0.65, temperatureRange: { min: 15, max: 30 },
    marketValue: 24, fertilityDrain: 0.08, frames: 6
  },
  cabbage: {
    id: 'cabbage', name: '白菜', seedItemId: 'seed_cabbage',
    yields: [{ itemId: 'cabbage', count: 3 }],
    growthDays: 10, preferredSeason: ['spring', 'autumn'],
    waterRequirement: 0.65, soilRequirement: 0.55, temperatureRange: { min: 8, max: 21 },
    marketValue: 12, fertilityDrain: 0.07, frames: 6
  },
  pumpkin: {
    id: 'pumpkin', name: '南瓜', seedItemId: 'seed_pumpkin',
    yields: [{ itemId: 'pumpkin', count: 2 }],
    growthDays: 20, preferredSeason: ['summer', 'autumn'],
    waterRequirement: 0.7, soilRequirement: 0.65, temperatureRange: { min: 14, max: 28 },
    marketValue: 20, fertilityDrain: 0.12, frames: 6
  },
  onion: {
    id: 'onion', name: '洋葱', seedItemId: 'seed_onion',
    yields: [{ itemId: 'onion', count: 4 }],
    growthDays: 12, preferredSeason: ['spring', 'autumn'],
    waterRequirement: 0.4, soilRequirement: 0.45, temperatureRange: { min: 9, max: 22 },
    marketValue: 12, fertilityDrain: 0.05, frames: 6
  },

  // ---------------------------------------------------------------- 水果
  strawberry: {
    id: 'strawberry', name: '草莓', seedItemId: 'seed_strawberry',
    yields: [{ itemId: 'strawberry', count: 5 }],
    growthDays: 9, preferredSeason: ['summer', 'autumn'],
    waterRequirement: 0.6, soilRequirement: 0.45, temperatureRange: { min: 10, max: 24 },
    marketValue: 20, fertilityDrain: 0.04, frames: 6
  },
  grape: {
    id: 'grape', name: '葡萄', seedItemId: 'seed_grape',
    yields: [{ itemId: 'grape', count: 4 }],
    growthDays: 24, preferredSeason: ['summer', 'autumn'],
    waterRequirement: 0.5, soilRequirement: 0.5, temperatureRange: { min: 13, max: 30 },
    marketValue: 20, fertilityDrain: 0.05, frames: 6
  },

  // ---------------------------------------------------------------- 特殊植物
  cotton: {
    id: 'cotton', name: '棉花', seedItemId: 'seed_cotton',
    yields: [{ itemId: 'cotton', count: 3 }, { itemId: 'fiber', count: 1 }],
    growthDays: 18, preferredSeason: ['summer'],
    waterRequirement: 0.75, soilRequirement: 0.6, temperatureRange: { min: 18, max: 32 },
    marketValue: 18, fertilityDrain: 0.08, frames: 6
  },
  tea: {
    id: 'tea', name: '茶树', seedItemId: 'seed_tea',
    yields: [{ itemId: 'tea', count: 2 }],
    growthDays: 8, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.6, soilRequirement: 0.7, temperatureRange: { min: 12, max: 26 },
    marketValue: 20, fertilityDrain: 0.03, frames: 6
  },
  herb: {
    id: 'herb', name: '药草', seedItemId: 'seed_herb',
    yields: [{ itemId: 'herb', count: 3 }],
    growthDays: 7, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.35, soilRequirement: 0.65, temperatureRange: { min: 11, max: 27 },
    marketValue: 21, fertilityDrain: 0.06, frames: 6
  },
  flower: {
    id: 'flower', name: '花卉', seedItemId: 'seed_flower',
    yields: [{ itemId: 'flower', count: 3 }],
    growthDays: 6, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.5, soilRequirement: 0.35, temperatureRange: { min: 10, max: 26 },
    marketValue: 15, fertilityDrain: 0.02, frames: 6
  },

  // ------------------------------------------------------- 绿肥（§13 轮作核心）
  clover: {
    id: 'clover', name: '三叶草', seedItemId: 'seed_clover',
    yields: [{ itemId: 'clover', count: 4 }, { itemId: 'green_manure', count: 1 }],
    growthDays: 5, preferredSeason: ['spring', 'summer', 'autumn'],
    waterRequirement: 0.4, soilRequirement: 0.2, temperatureRange: { min: 6, max: 25 },
    marketValue: 8, fertilityDrain: 0, fertilityGain: 0.12, frames: 6
  }
};
