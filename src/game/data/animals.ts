/**
 * 动物表（AGENTS.md §14 畜牧 / §15 繁殖与产出限制 / §20 有机循环）。
 *
 * 硬约束：animalId 必须命中 art/TextureKeys.ANIMAL_TEXTURE（9 种，fish 为鱼塘养殖）。
 * basePrice 与 data/items.ts 的 live_<animalId> 物品价格一一对应。
 * 生态闭环（§20）：dailyFeed 由作物 feedValue（小麦1.0/玉米1.4/三叶草1.1/干草0.6）抵扣，
 * dailyManure 进入 compost_bin（manure×2 → compost×1，对应 MANURE_TO_COMPOST_RATIO 0.5），
 * 堆肥回田提升产量，形成 作物→饲料→动物→粪便→堆肥→农田 循环。
 * 数量上限由 spacePerAnimal + 畜舍容量（types.housingSlots，支持多物种）+ dailyFeed 三重约束（§15）。
 * frames 固定 4（idle0/idle1/walk/eat）。
 */

import type { AnimalDefinition } from '../types';

export const ANIMALS: Record<string, AnimalDefinition> = {
  // ---------------------------------------------------------------- 家禽
  chicken: {
    id: 'chicken', name: '鸡', class: 'poultry',
    dailyFeed: 0.6, matureDays: 5, lifespan: 900, produceEveryDays: 2,
    product: { type: 'egg', itemId: 'egg', count: 1 },
    dailyManure: 0.4, spacePerAnimal: 2, basePrice: 40,
    breedGestationDays: 3, speed: 40, frames: 4
  },
  duck: {
    id: 'duck', name: '鸭', class: 'poultry',
    dailyFeed: 0.8, matureDays: 6, lifespan: 800, produceEveryDays: 3,
    product: { type: 'egg', itemId: 'duck_egg', count: 1 },
    dailyManure: 0.5, spacePerAnimal: 3, basePrice: 55,
    breedGestationDays: 4, speed: 45, frames: 4
  },
  goose: {
    id: 'goose', name: '鹅', class: 'poultry',
    dailyFeed: 1.0, matureDays: 8, lifespan: 950, produceEveryDays: 6,
    product: { type: 'feather', itemId: 'feather', count: 2 },
    dailyManure: 0.6, spacePerAnimal: 4, basePrice: 70,
    breedGestationDays: 5, speed: 42, frames: 4
  },

  // ---------------------------------------------------------------- 家畜
  cow: {
    id: 'cow', name: '牛', class: 'livestock',
    dailyFeed: 3.0, matureDays: 20, lifespan: 1500, produceEveryDays: 4,
    product: { type: 'milk', itemId: 'milk', count: 3 },
    dailyManure: 2.0, spacePerAnimal: 10, basePrice: 320,
    breedGestationDays: 24, speed: 30, frames: 4
  },
  sheep: {
    id: 'sheep', name: '羊', class: 'livestock',
    dailyFeed: 1.6, matureDays: 15, lifespan: 1200, produceEveryDays: 12,
    product: { type: 'wool', itemId: 'wool', count: 2 },
    dailyManure: 0.8, spacePerAnimal: 6, basePrice: 180,
    breedGestationDays: 15, speed: 34, frames: 4
  },
  pig: {
    id: 'pig', name: '猪', class: 'livestock',
    dailyFeed: 2.2, matureDays: 14, lifespan: 900, produceEveryDays: 25,
    product: { type: 'meat', itemId: 'pork', count: 2 },
    dailyManure: 1.4, spacePerAnimal: 6, basePrice: 160,
    breedGestationDays: 12, speed: 32, frames: 4
  },
  goat: {
    id: 'goat', name: '山羊', class: 'livestock',
    dailyFeed: 1.2, matureDays: 12, lifespan: 1000, produceEveryDays: 5,
    product: { type: 'milk', itemId: 'goat_milk', count: 2 },
    dailyManure: 0.6, spacePerAnimal: 5, basePrice: 150,
    breedGestationDays: 15, speed: 40, frames: 4
  },

  // ---------------------------------------------------------------- 特殊
  bee: {
    id: 'bee', name: '蜜蜂', class: 'special',
    dailyFeed: 0.1, matureDays: 3, lifespan: 120, produceEveryDays: 6,
    product: { type: 'honey', itemId: 'honey', count: 1 },
    dailyManure: 0, spacePerAnimal: 1, basePrice: 90,
    breedGestationDays: 2, speed: 70, frames: 4
  },
  fish: {
    id: 'fish', name: '鱼', class: 'special',
    dailyFeed: 1.0, matureDays: 10, lifespan: 400, produceEveryDays: 8,
    product: { type: 'meat', itemId: 'fish', count: 2 },
    dailyManure: 0.1, spacePerAnimal: 2, basePrice: 30,
    breedGestationDays: 6, speed: 25, frames: 4
  }
};
