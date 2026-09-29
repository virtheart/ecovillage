/**
 * 配方表（AGENTS.md §37 制作系统 / §31 自动化 / §32 工业物流）。
 *
 * station 取值只能是 'hand' 或 BuildingCategory 的字符串值：
 *   workbench / kitchen / sawmill / stamp_mill → 'production'
 *   research_station                          → 'tech'
 * 无 station 门槛（'hand'）的配方保证 MVP 阶段没有建筑也能做基础工具与建材。
 * 进阶链：木板/工具头/钉子/围栏/箱子/水桶 → 灌溉管/水泵/发电机/机械零件 → 机器人/无人机/AI 核心。
 */

import type { RecipeDefinition } from '../types';

export const RECIPES: Record<string, RecipeDefinition> = {
  // ---------------------------------------------------------------- 手工作业
  stick: {
    id: 'stick', name: '木棍', station: 'hand',
    input: [{ itemId: 'wood', count: 1 }], output: [{ itemId: 'stick', count: 4 }], craftTimeHours: 0.5
  },
  plank: {
    id: 'plank', name: '木板', station: 'hand',
    input: [{ itemId: 'wood', count: 2 }], output: [{ itemId: 'plank', count: 1 }], craftTimeHours: 2
  },
  thatch: {
    id: 'thatch', name: '茅草捆', station: 'hand',
    input: [{ itemId: 'grass', count: 3 }], output: [{ itemId: 'thatch', count: 2 }], craftTimeHours: 1
  },
  rope: {
    id: 'rope', name: '绳索', station: 'hand',
    input: [{ itemId: 'fiber', count: 3 }], output: [{ itemId: 'rope', count: 1 }], craftTimeHours: 1
  },
  sapling: {
    id: 'sapling', name: '育苗', station: 'hand',
    input: [{ itemId: 'stick', count: 1 }, { itemId: 'grass', count: 2 }],
    output: [{ itemId: 'sapling', count: 2 }], craftTimeHours: 1, unlockTechnology: 'tree_cultivation'
  },
  green_manure: {
    id: 'green_manure', name: '绿肥堆', station: 'hand',
    input: [{ itemId: 'clover', count: 2 }, { itemId: 'grass', count: 2 }],
    output: [{ itemId: 'green_manure', count: 3 }], craftTimeHours: 1, unlockTechnology: 'crop_rotation'
  },
  firewood: {
    id: 'firewood', name: '劈柴', station: 'hand',
    input: [{ itemId: 'wood', count: 1 }], output: [{ itemId: 'firewood', count: 3 }],
    craftTimeHours: 1, unlockTechnology: 'firewood_fuel'
  },
  watering_can: {
    id: 'watering_can', name: '水壶', station: 'hand',
    input: [{ itemId: 'bucket', count: 1 }, { itemId: 'stick', count: 1 }, { itemId: 'rope', count: 1 }],
    output: [{ itemId: 'watering_can', count: 1 }], craftTimeHours: 3
  },
  fishing_rod: {
    id: 'fishing_rod', name: '鱼竿', station: 'hand',
    input: [{ itemId: 'stick', count: 3 }, { itemId: 'rope', count: 1 }],
    output: [{ itemId: 'fishing_rod', count: 1 }], craftTimeHours: 2
  },

  // ---------------------------------------------------------------- 木工与铁工
  board: {
    id: 'board', name: '厚木板', station: 'production',
    input: [{ itemId: 'plank', count: 2 }], output: [{ itemId: 'board', count: 1 }],
    craftTimeHours: 3, unlockTechnology: 'woodworking'
  },
  // beam 被 house / stone_house 的造价引用，但原先没有任何配方或建筑产出它，
  // 导致 §26 人口所需的住宅永远建不出来 —— 这里补上唯一的自制来源
  beam: {
    id: 'beam', name: '房梁', station: 'production',
    input: [{ itemId: 'board', count: 1 }, { itemId: 'plank', count: 2 }, { itemId: 'rope', count: 1 }],
    output: [{ itemId: 'beam', count: 1 }], craftTimeHours: 4, unlockTechnology: 'woodworking'
  },
  fence: {
    id: 'fence', name: '围栏', station: 'production',
    input: [{ itemId: 'stick', count: 4 }, { itemId: 'plank', count: 1 }],
    output: [{ itemId: 'fence', count: 2 }], craftTimeHours: 2
  },
  chest: {
    id: 'chest', name: '木箱', station: 'production',
    input: [{ itemId: 'plank', count: 4 }], output: [{ itemId: 'chest', count: 1 }],
    craftTimeHours: 3, unlockTechnology: 'storage_logistics'
  },
  bucket: {
    id: 'bucket', name: '水桶', station: 'production',
    input: [{ itemId: 'plank', count: 2 }, { itemId: 'thatch', count: 2 }, { itemId: 'rope', count: 1 }],
    output: [{ itemId: 'bucket', count: 1 }], craftTimeHours: 2, unlockTechnology: 'water_management'
  },
  charcoal: {
    id: 'charcoal', name: '烧炭', station: 'production',
    input: [{ itemId: 'wood', count: 4 }], output: [{ itemId: 'charcoal', count: 2 }],
    craftTimeHours: 4, unlockTechnology: 'firewood_fuel'
  },
  tool_head: {
    id: 'tool_head', name: '工具头', station: 'production',
    input: [{ itemId: 'iron', count: 2 }], output: [{ itemId: 'tool_head', count: 1 }],
    craftTimeHours: 2, unlockTechnology: 'basic_metalwork'
  },
  nail: {
    id: 'nail', name: '铁钉', station: 'production',
    input: [{ itemId: 'iron', count: 1 }], output: [{ itemId: 'nail', count: 4 }],
    craftTimeHours: 1, unlockTechnology: 'basic_metalwork'
  },
  glass: {
    id: 'glass', name: '玻璃', station: 'production',
    input: [{ itemId: 'stone', count: 3 }, { itemId: 'coal', count: 1 }],
    output: [{ itemId: 'glass', count: 1 }], craftTimeHours: 4, unlockTechnology: 'glass_making'
  },

  // ---------------------------------------------------------------- 基础工具
  axe: {
    id: 'axe', name: '斧头', station: 'production',
    input: [{ itemId: 'tool_head', count: 1 }, { itemId: 'stick', count: 2 }, { itemId: 'plank', count: 1 }],
    output: [{ itemId: 'axe', count: 1 }], craftTimeHours: 4
  },
  hoe: {
    id: 'hoe', name: '锄头', station: 'production',
    input: [{ itemId: 'tool_head', count: 1 }, { itemId: 'stick', count: 1 }, { itemId: 'plank', count: 1 }],
    output: [{ itemId: 'hoe', count: 1 }], craftTimeHours: 4
  },
  pickaxe: {
    id: 'pickaxe', name: '镐', station: 'production',
    input: [{ itemId: 'tool_head', count: 1 }, { itemId: 'stick', count: 2 }, { itemId: 'iron', count: 1 }],
    output: [{ itemId: 'pickaxe', count: 1 }], craftTimeHours: 5, unlockTechnology: 'basic_metalwork'
  },
  sickle: {
    id: 'sickle', name: '镰刀', station: 'production',
    input: [{ itemId: 'tool_head', count: 1 }, { itemId: 'stick', count: 1 }],
    output: [{ itemId: 'sickle', count: 1 }], craftTimeHours: 3, unlockTechnology: 'basic_metalwork'
  },
  shovel: {
    id: 'shovel', name: '铲子', station: 'production',
    input: [{ itemId: 'tool_head', count: 1 }, { itemId: 'stick', count: 2 }],
    output: [{ itemId: 'shovel', count: 1 }], craftTimeHours: 3, unlockTechnology: 'basic_metalwork'
  },

  // ---------------------------------------------------------------- 食品加工
  flour: {
    id: 'flour', name: '磨面粉', station: 'production',
    input: [{ itemId: 'wheat', count: 3 }], output: [{ itemId: 'flour', count: 2 }],
    craftTimeHours: 1, unlockTechnology: 'food_processing'
  },
  bread: {
    id: 'bread', name: '烤面包', station: 'production',
    input: [{ itemId: 'flour', count: 2 }, { itemId: 'egg', count: 1 }],
    output: [{ itemId: 'bread', count: 3 }], craftTimeHours: 2, unlockTechnology: 'food_processing'
  },
  butter: {
    id: 'butter', name: '搅黄油', station: 'production',
    input: [{ itemId: 'milk', count: 2 }], output: [{ itemId: 'butter', count: 1 }],
    craftTimeHours: 2, unlockTechnology: 'food_processing'
  },
  cheese: {
    id: 'cheese', name: '制奶酪', station: 'production',
    input: [{ itemId: 'milk', count: 3 }, { itemId: 'herb', count: 1 }],
    output: [{ itemId: 'cheese', count: 1 }], craftTimeHours: 4, unlockTechnology: 'food_processing'
  },
  jam: {
    id: 'jam', name: '熬果酱', station: 'production',
    input: [{ itemId: 'berry', count: 3 }, { itemId: 'honey', count: 1 }],
    output: [{ itemId: 'jam', count: 2 }], craftTimeHours: 2, unlockTechnology: 'fermentation'
  },
  wine: {
    id: 'wine', name: '酿果酒', station: 'production',
    input: [{ itemId: 'grape', count: 5 }, { itemId: 'herb', count: 1 }],
    output: [{ itemId: 'wine', count: 1 }], craftTimeHours: 12, unlockTechnology: 'fermentation'
  },
  medicine: {
    id: 'medicine', name: '草药制剂', station: 'production',
    input: [{ itemId: 'herb', count: 3 }, { itemId: 'honey', count: 1 }],
    output: [{ itemId: 'medicine', count: 2 }], craftTimeHours: 3, unlockTechnology: 'food_processing'
  },
  cloth: {
    id: 'cloth', name: '织布', station: 'production',
    input: [{ itemId: 'cotton', count: 3 }], output: [{ itemId: 'cloth', count: 1 }],
    craftTimeHours: 3, unlockTechnology: 'textile'
  },

  // ---------------------------------------------------------------- 屠宰与副产（§14 §15 肉/羽）
  butcher_chicken: {
    id: 'butcher_chicken', name: '宰鸡', station: 'production',
    input: [{ itemId: 'live_chicken', count: 1 }],
    output: [{ itemId: 'chicken_meat', count: 2 }, { itemId: 'feather', count: 1 }], craftTimeHours: 1
  },
  butcher_duck: {
    id: 'butcher_duck', name: '宰鸭', station: 'production',
    input: [{ itemId: 'live_duck', count: 1 }],
    output: [{ itemId: 'duck_meat', count: 2 }, { itemId: 'feather', count: 2 }], craftTimeHours: 1
  },
  butcher_sheep: {
    id: 'butcher_sheep', name: '宰羊取肉', station: 'production',
    input: [{ itemId: 'live_sheep', count: 1 }],
    output: [{ itemId: 'wool', count: 2 }, { itemId: 'meat', count: 4 }], craftTimeHours: 2
  },
  butcher_pig: {
    id: 'butcher_pig', name: '出栏宰猪', station: 'production',
    input: [{ itemId: 'live_pig', count: 1 }],
    output: [{ itemId: 'pork', count: 6 }, { itemId: 'meat', count: 2 }], craftTimeHours: 2
  },
  butcher_cow: {
    id: 'butcher_cow', name: '屠宰肉牛', station: 'production',
    input: [{ itemId: 'live_cow', count: 1 }],
    output: [{ itemId: 'beef', count: 8 }, { itemId: 'meat', count: 4 }], craftTimeHours: 3
  },

  // ---------------------------------------------------------------- 化工（§13 化肥：短期增产、长期伤土）
  fertilizer: {
    id: 'fertilizer', name: '合成化肥', station: 'production',
    input: [{ itemId: 'iron_ore', count: 1 }, { itemId: 'coal', count: 2 }, { itemId: 'stone', count: 2 }],
    output: [{ itemId: 'fertilizer', count: 3 }], craftTimeHours: 4, unlockTechnology: 'chemistry'
  },

  // ---------------------------------------------------------------- 机械与自动化
  machine_part: {
    id: 'machine_part', name: '机械零件', station: 'production',
    input: [{ itemId: 'iron', count: 3 }, { itemId: 'plank', count: 1 }],
    output: [{ itemId: 'machine_part', count: 1 }], craftTimeHours: 6, unlockTechnology: 'machinery'
  },
  irrigation_pipe: {
    id: 'irrigation_pipe', name: '灌溉管', station: 'production',
    input: [{ itemId: 'iron', count: 2 }, { itemId: 'stone', count: 2 }],
    output: [{ itemId: 'irrigation_pipe', count: 2 }], craftTimeHours: 4, unlockTechnology: 'auto_irrigation'
  },
  water_pump: {
    id: 'water_pump', name: '水泵', station: 'production',
    input: [{ itemId: 'iron', count: 4 }, { itemId: 'machine_part', count: 1 }, { itemId: 'plank', count: 2 }],
    output: [{ itemId: 'water_pump', count: 1 }], craftTimeHours: 8, unlockTechnology: 'auto_irrigation'
  },
  generator: {
    id: 'generator', name: '发电机', station: 'production',
    input: [{ itemId: 'iron', count: 6 }, { itemId: 'machine_part', count: 2 }, { itemId: 'coal', count: 2 }],
    output: [{ itemId: 'generator', count: 1 }], craftTimeHours: 10, unlockTechnology: 'steam_power'
  },
  conveyor: {
    id: 'conveyor', name: '传送带', station: 'production',
    input: [{ itemId: 'machine_part', count: 1 }, { itemId: 'plank', count: 3 }, { itemId: 'iron', count: 2 }],
    output: [{ itemId: 'conveyor', count: 2 }], craftTimeHours: 6, unlockTechnology: 'conveyor_belt'
  },
  battery: {
    id: 'battery', name: '储能电池', station: 'production',
    input: [{ itemId: 'iron', count: 2 }, { itemId: 'glass', count: 2 }, { itemId: 'coal', count: 1 }],
    output: [{ itemId: 'battery', count: 1 }], craftTimeHours: 5, unlockTechnology: 'battery_storage'
  },
  chainsaw: {
    id: 'chainsaw', name: '电锯', station: 'production',
    input: [{ itemId: 'machine_part', count: 1 }, { itemId: 'iron', count: 3 }, { itemId: 'plank', count: 2 }],
    output: [{ itemId: 'chainsaw', count: 1 }], craftTimeHours: 8, unlockTechnology: 'power_tools'
  },
  electric_drill: {
    id: 'electric_drill', name: '电钻', station: 'production',
    input: [{ itemId: 'machine_part', count: 1 }, { itemId: 'iron', count: 3 }, { itemId: 'circuit', count: 1 }],
    output: [{ itemId: 'electric_drill', count: 1 }], craftTimeHours: 10, unlockTechnology: 'power_tools'
  },

  // ---------------------------------------------------------------- 电子与 AI
  circuit: {
    id: 'circuit', name: '电路板', station: 'tech',
    input: [{ itemId: 'iron', count: 1 }, { itemId: 'glass', count: 2 }, { itemId: 'coal', count: 1 }],
    output: [{ itemId: 'circuit', count: 1 }], craftTimeHours: 6, unlockTechnology: 'electronics'
  },
  robot: {
    id: 'robot', name: '农用机器人', station: 'tech',
    input: [{ itemId: 'machine_part', count: 2 }, { itemId: 'iron', count: 4 }, { itemId: 'circuit', count: 1 }],
    output: [{ itemId: 'robot', count: 1 }], craftTimeHours: 16, unlockTechnology: 'robotics'
  },
  drone: {
    id: 'drone', name: '无人机', station: 'tech',
    input: [{ itemId: 'machine_part', count: 1 }, { itemId: 'circuit', count: 1 }, { itemId: 'glass', count: 2 }],
    output: [{ itemId: 'drone', count: 1 }], craftTimeHours: 20, unlockTechnology: 'drone_tech'
  },
  auto_tool: {
    id: 'auto_tool', name: '自动工具组', station: 'tech',
    input: [{ itemId: 'robot', count: 1 }, { itemId: 'circuit', count: 1 }, { itemId: 'iron', count: 2 }],
    output: [{ itemId: 'auto_tool', count: 1 }], craftTimeHours: 16, unlockTechnology: 'smart_agriculture'
  },
  ai_core: {
    id: 'ai_core', name: 'AI 生态核心', station: 'tech',
    input: [{ itemId: 'circuit', count: 4 }, { itemId: 'glass', count: 4 }, { itemId: 'machine_part', count: 2 }],
    output: [{ itemId: 'ai_core', count: 1 }], craftTimeHours: 24, unlockTechnology: 'ai_ecosystem'
  }
};
