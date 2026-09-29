/**
 * 物品总表（AGENTS.md §12 作物 / §14-15 畜产 / §17 林业 / §20 资源循环 / §23 建材 /
 * §37 制作 / §38 工具 / §40 库存 UI）。
 *
 * id 命名约定（与 crops/animals/buildings/resources/recipes 的引用严格对齐）：
 *   - 作物产出物品 id == cropId（wheat / corn / ...），果树与采集产出用 apple / pear / berry
 *   - 种子 seed_<cropId>，价格 ≈ 对应作物 basePrice 的 30%
 *   - 活畜 live_<animalId>
 *   - icon 解析到 art/TextureKeys 的真实纹理 key；材料、工具、加工品分别用
 *     mat_ 、tool_ 、proc_ 前缀命名
 */

import type { ItemDefinition } from '../types';
import { ANIMAL_TEXTURE, CROP_TEXTURE } from '../art/TextureKeys';

/** 作物类物品复用作物贴图，保证 inventory 图标与农田贴图一致 */
const cropIcon = (cropId: string): string => CROP_TEXTURE[cropId] ?? `crop_${cropId}`;
/** 活畜 / 畜产复用动物贴图 */
const animalIcon = (animalId: string): string => ANIMAL_TEXTURE[animalId] ?? `animal_${animalId}`;

export const ITEMS: Record<string, ItemDefinition> = {
  // -------------------------------------------------------------------------
  // 原材料（采集 / 砍伐 / 挖矿所得，§17 §36）
  // -------------------------------------------------------------------------
  wood: { id: 'wood', name: '木材', category: 'material', basePrice: 3, stackSize: 99, compostable: true, icon: 'mat_wood' },
  stone: { id: 'stone', name: '石块', category: 'material', basePrice: 2, stackSize: 99, icon: 'mat_stone' },
  stick: { id: 'stick', name: '木棍', category: 'material', basePrice: 1, stackSize: 99, compostable: true, icon: 'mat_stick' },
  thatch: { id: 'thatch', name: '茅草', category: 'material', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.4, icon: 'mat_thatch' },
  grass: { id: 'grass', name: '干草', category: 'material', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.6, icon: 'mat_grass' },
  fiber: { id: 'fiber', name: '植物纤维', category: 'material', basePrice: 2, stackSize: 99, compostable: true, icon: 'mat_fiber' },
  rope: { id: 'rope', name: '绳索', category: 'material', basePrice: 6, stackSize: 99, compostable: true, icon: 'mat_rope' },
  sapling: { id: 'sapling', name: '树苗', category: 'material', basePrice: 5, stackSize: 99, compostable: true, icon: 'mat_sapling' },
  reed_dried: { id: 'reed_dried', name: '干芦苇', category: 'material', basePrice: 2, stackSize: 99, compostable: true, feedValue: 0.3, icon: 'mat_reed' },

  // -------------------------------------------------------------------------
  // 土壤与循环（§13 土壤生态 / §20 有机循环）
  // -------------------------------------------------------------------------
  compost: { id: 'compost', name: '堆肥', category: 'material', basePrice: 8, stackSize: 99, icon: 'mat_compost' },
  fertilizer: { id: 'fertilizer', name: '化肥', category: 'material', basePrice: 12, stackSize: 99, icon: 'mat_fertilizer' },
  green_manure: { id: 'green_manure', name: '绿肥', category: 'material', basePrice: 3, stackSize: 99, compostable: true, feedValue: 0.8, icon: 'mat_greenmanure' },

  // -------------------------------------------------------------------------
  // 木材加工与建材（§23 §37）
  // -------------------------------------------------------------------------
  plank: { id: 'plank', name: '木板', category: 'material', basePrice: 6, stackSize: 99, compostable: true, icon: 'mat_plank' },
  board: { id: 'board', name: '厚木板', category: 'material', basePrice: 10, stackSize: 99, compostable: true, icon: 'mat_board' },
  fence: { id: 'fence', name: '围栏', category: 'material', basePrice: 8, stackSize: 99, compostable: true, icon: 'mat_fence' },
  chest: { id: 'chest', name: '木箱', category: 'material', basePrice: 15, stackSize: 99, compostable: true, icon: 'mat_chest' },
  bucket: { id: 'bucket', name: '水桶', category: 'material', basePrice: 10, stackSize: 99, icon: 'mat_bucket' },
  beam: { id: 'beam', name: '房梁', category: 'material', basePrice: 14, stackSize: 99, compostable: true, icon: 'mat_beam' },

  // -------------------------------------------------------------------------
  // 能源与矿物（§21 能源系统）
  // -------------------------------------------------------------------------
  firewood: { id: 'firewood', name: '柴火', category: 'material', basePrice: 3, stackSize: 99, compostable: true, icon: 'mat_firewood' },
  charcoal: { id: 'charcoal', name: '木炭', category: 'material', basePrice: 6, stackSize: 99, icon: 'mat_charcoal' },
  coal: { id: 'coal', name: '煤炭', category: 'material', basePrice: 8, stackSize: 99, icon: 'mat_coal' },
  iron_ore: { id: 'iron_ore', name: '铁矿石', category: 'material', basePrice: 6, stackSize: 99, icon: 'mat_ironore' },
  iron: { id: 'iron', name: '铁锭', category: 'material', basePrice: 14, stackSize: 99, icon: 'mat_iron' },
  nail: { id: 'nail', name: '铁钉', category: 'material', basePrice: 2, stackSize: 99, icon: 'mat_nail' },
  tool_head: { id: 'tool_head', name: '工具头', category: 'material', basePrice: 12, stackSize: 99, icon: 'mat_toolhead' },
  glass: { id: 'glass', name: '玻璃', category: 'material', basePrice: 20, stackSize: 99, icon: 'mat_glass' },

  // -------------------------------------------------------------------------
  // 机械与自动化（§22 §31 §32）
  // -------------------------------------------------------------------------
  machine_part: { id: 'machine_part', name: '机械零件', category: 'material', basePrice: 30, stackSize: 99, icon: 'mat_machinepart' },
  irrigation_pipe: { id: 'irrigation_pipe', name: '灌溉管', category: 'material', basePrice: 18, stackSize: 99, icon: 'mat_pipe' },
  water_pump: { id: 'water_pump', name: '水泵', category: 'material', basePrice: 60, stackSize: 20, icon: 'mat_waterpump' },
  generator: { id: 'generator', name: '发电机', category: 'material', basePrice: 90, stackSize: 10, icon: 'mat_generator' },
  conveyor: { id: 'conveyor', name: '传送带', category: 'material', basePrice: 55, stackSize: 20, icon: 'mat_conveyor' },
  battery: { id: 'battery', name: '储能电池', category: 'material', basePrice: 70, stackSize: 10, icon: 'mat_battery' },
  circuit: { id: 'circuit', name: '电路板', category: 'material', basePrice: 45, stackSize: 20, icon: 'mat_circuit' },
  robot: { id: 'robot', name: '农用机器人', category: 'material', basePrice: 200, stackSize: 5, icon: 'mat_robot' },
  drone: { id: 'drone', name: '无人机', category: 'material', basePrice: 260, stackSize: 5, icon: 'mat_drone' },
  ai_core: { id: 'ai_core', name: 'AI 生态核心', category: 'material', basePrice: 400, stackSize: 2, icon: 'mat_aicore' },

  // -------------------------------------------------------------------------
  // 谷物（§12）
  // -------------------------------------------------------------------------
  wheat: { id: 'wheat', name: '小麦', category: 'crop', basePrice: 3, stackSize: 99, compostable: true, feedValue: 1.0, icon: cropIcon('wheat') },
  corn: { id: 'corn', name: '玉米', category: 'crop', basePrice: 4, stackSize: 99, compostable: true, feedValue: 1.4, icon: cropIcon('corn') },
  rice: { id: 'rice', name: '水稻', category: 'crop', basePrice: 4, stackSize: 99, compostable: true, feedValue: 1.2, icon: cropIcon('rice') },

  // -------------------------------------------------------------------------
  // 蔬菜（§12）
  // -------------------------------------------------------------------------
  carrot: { id: 'carrot', name: '胡萝卜', category: 'crop', basePrice: 3, stackSize: 99, compostable: true, feedValue: 0.8, icon: cropIcon('carrot') },
  potato: { id: 'potato', name: '土豆', category: 'crop', basePrice: 3, stackSize: 99, compostable: true, feedValue: 0.9, icon: cropIcon('potato') },
  tomato: { id: 'tomato', name: '番茄', category: 'crop', basePrice: 4, stackSize: 99, compostable: true, feedValue: 0.7, icon: cropIcon('tomato') },
  cabbage: { id: 'cabbage', name: '白菜', category: 'crop', basePrice: 4, stackSize: 99, compostable: true, feedValue: 0.7, icon: cropIcon('cabbage') },
  pumpkin: { id: 'pumpkin', name: '南瓜', category: 'crop', basePrice: 10, stackSize: 99, compostable: true, feedValue: 0.8, icon: cropIcon('pumpkin') },
  onion: { id: 'onion', name: '洋葱', category: 'crop', basePrice: 3, stackSize: 99, compostable: true, feedValue: 0.5, icon: cropIcon('onion') },

  // -------------------------------------------------------------------------
  // 水果（§12）与特殊植物
  // -------------------------------------------------------------------------
  strawberry: { id: 'strawberry', name: '草莓', category: 'crop', basePrice: 4, stackSize: 99, compostable: true, feedValue: 0.6, icon: cropIcon('strawberry') },
  grape: { id: 'grape', name: '葡萄', category: 'crop', basePrice: 5, stackSize: 99, compostable: true, feedValue: 0.6, icon: cropIcon('grape') },
  cotton: { id: 'cotton', name: '棉花', category: 'crop', basePrice: 6, stackSize: 99, compostable: true, feedValue: 0.3, icon: cropIcon('cotton') },
  tea: { id: 'tea', name: '茶叶', category: 'crop', basePrice: 10, stackSize: 99, icon: cropIcon('tea') },
  herb: { id: 'herb', name: '药草', category: 'crop', basePrice: 7, stackSize: 99, compostable: true, feedValue: 0.2, icon: cropIcon('herb') },
  flower: { id: 'flower', name: '花卉', category: 'crop', basePrice: 5, stackSize: 99, compostable: true, feedValue: 0.2, icon: cropIcon('flower') },
  clover: { id: 'clover', name: '三叶草', category: 'crop', basePrice: 2, stackSize: 99, compostable: true, feedValue: 1.1, icon: cropIcon('clover') },

  // -------------------------------------------------------------------------
  // 采集类农产品（§17 果树 / §36 探索）
  // -------------------------------------------------------------------------
  apple: { id: 'apple', name: '苹果', category: 'produce', basePrice: 5, stackSize: 99, compostable: true, feedValue: 0.6, icon: 'mat_apple' },
  pear: { id: 'pear', name: '梨', category: 'produce', basePrice: 5, stackSize: 99, compostable: true, feedValue: 0.6, icon: 'mat_pear' },
  berry: { id: 'berry', name: '浆果', category: 'produce', basePrice: 4, stackSize: 99, compostable: true, feedValue: 0.7, icon: 'mat_berry' },

  // -------------------------------------------------------------------------
  // 种子（§11 播种；id === seed_<cropId>，价格 ≈ 对应作物 basePrice 的 30%）
  // -------------------------------------------------------------------------
  seed_wheat: { id: 'seed_wheat', name: '小麦种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.6, icon: cropIcon('wheat') },
  seed_corn: { id: 'seed_corn', name: '玉米种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.7, icon: cropIcon('corn') },
  seed_rice: { id: 'seed_rice', name: '稻谷种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.6, icon: cropIcon('rice') },
  seed_carrot: { id: 'seed_carrot', name: '胡萝卜种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, icon: cropIcon('carrot') },
  seed_potato: { id: 'seed_potato', name: '土豆种薯', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.5, icon: cropIcon('potato') },
  seed_tomato: { id: 'seed_tomato', name: '番茄种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, icon: cropIcon('tomato') },
  seed_cabbage: { id: 'seed_cabbage', name: '白菜种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, icon: cropIcon('cabbage') },
  seed_pumpkin: { id: 'seed_pumpkin', name: '南瓜种子', category: 'seed', basePrice: 3, stackSize: 99, compostable: true, icon: cropIcon('pumpkin') },
  seed_onion: { id: 'seed_onion', name: '洋葱种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, icon: cropIcon('onion') },
  seed_strawberry: { id: 'seed_strawberry', name: '草莓苗', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, icon: cropIcon('strawberry') },
  seed_grape: { id: 'seed_grape', name: '葡萄藤苗', category: 'seed', basePrice: 2, stackSize: 99, compostable: true, icon: cropIcon('grape') },
  seed_cotton: { id: 'seed_cotton', name: '棉种', category: 'seed', basePrice: 2, stackSize: 99, compostable: true, icon: cropIcon('cotton') },
  seed_tea: { id: 'seed_tea', name: '茶树苗', category: 'seed', basePrice: 3, stackSize: 99, compostable: true, icon: cropIcon('tea') },
  seed_herb: { id: 'seed_herb', name: '药草种子', category: 'seed', basePrice: 2, stackSize: 99, compostable: true, icon: cropIcon('herb') },
  seed_flower: { id: 'seed_flower', name: '花卉种子', category: 'seed', basePrice: 2, stackSize: 99, compostable: true, icon: cropIcon('flower') },
  seed_clover: { id: 'seed_clover', name: '三叶草种子', category: 'seed', basePrice: 1, stackSize: 99, compostable: true, feedValue: 0.6, icon: cropIcon('clover') },

  // -------------------------------------------------------------------------
  // 畜产品（§14 §15）
  // -------------------------------------------------------------------------
  egg: { id: 'egg', name: '鸡蛋', category: 'animalProduct', basePrice: 4, stackSize: 99, feedValue: 0.5, icon: animalIcon('chicken') },
  duck_egg: { id: 'duck_egg', name: '鸭蛋', category: 'animalProduct', basePrice: 6, stackSize: 99, feedValue: 0.5, icon: animalIcon('duck') },
  milk: { id: 'milk', name: '牛奶', category: 'animalProduct', basePrice: 8, stackSize: 99, icon: animalIcon('cow') },
  wool: { id: 'wool', name: '羊毛', category: 'animalProduct', basePrice: 10, stackSize: 99, icon: animalIcon('sheep') },
  honey: { id: 'honey', name: '蜂蜜', category: 'animalProduct', basePrice: 20, stackSize: 99, icon: animalIcon('bee') },
  feather: { id: 'feather', name: '羽毛', category: 'animalProduct', basePrice: 3, stackSize: 99, compostable: true, icon: animalIcon('goose') },
  manure: { id: 'manure', name: '粪便', category: 'animalProduct', basePrice: 1, stackSize: 99, compostable: true, icon: animalIcon('pig') },
  fish: { id: 'fish', name: '鲜鱼', category: 'animalProduct', basePrice: 9, stackSize: 99, compostable: true, feedValue: 1.0, icon: animalIcon('fish') },
  meat: { id: 'meat', name: '肉', category: 'animalProduct', basePrice: 12, stackSize: 99, icon: 'mat_meat' },
  beef: { id: 'beef', name: '牛肉', category: 'animalProduct', basePrice: 22, stackSize: 99, icon: animalIcon('cow') },
  pork: { id: 'pork', name: '猪肉', category: 'animalProduct', basePrice: 18, stackSize: 99, icon: animalIcon('pig') },
  chicken_meat: { id: 'chicken_meat', name: '鸡肉', category: 'animalProduct', basePrice: 10, stackSize: 99, icon: animalIcon('chicken') },
  duck_meat: { id: 'duck_meat', name: '鸭肉', category: 'animalProduct', basePrice: 12, stackSize: 99, icon: animalIcon('duck') },
  goat_milk: { id: 'goat_milk', name: '羊奶', category: 'animalProduct', basePrice: 11, stackSize: 99, icon: animalIcon('goat') },

  // -------------------------------------------------------------------------
  // 活畜（§14 §15 可购买；basePrice 与 ANIMALS 表一致）
  // -------------------------------------------------------------------------
  live_chicken: { id: 'live_chicken', name: '鸡', category: 'material', basePrice: 40, stackSize: 10, icon: animalIcon('chicken') },
  live_duck: { id: 'live_duck', name: '鸭', category: 'material', basePrice: 55, stackSize: 10, icon: animalIcon('duck') },
  live_goose: { id: 'live_goose', name: '鹅', category: 'material', basePrice: 70, stackSize: 10, icon: animalIcon('goose') },
  live_cow: { id: 'live_cow', name: '牛', category: 'material', basePrice: 320, stackSize: 5, icon: animalIcon('cow') },
  live_sheep: { id: 'live_sheep', name: '羊', category: 'material', basePrice: 180, stackSize: 5, icon: animalIcon('sheep') },
  live_pig: { id: 'live_pig', name: '猪', category: 'material', basePrice: 160, stackSize: 5, icon: animalIcon('pig') },
  live_goat: { id: 'live_goat', name: '山羊', category: 'material', basePrice: 150, stackSize: 5, icon: animalIcon('goat') },
  live_bee: { id: 'live_bee', name: '蜂群', category: 'material', basePrice: 90, stackSize: 5, icon: animalIcon('bee') },
  live_fish: { id: 'live_fish', name: '鱼苗', category: 'material', basePrice: 30, stackSize: 20, icon: animalIcon('fish') },

  // -------------------------------------------------------------------------
  // 加工品（§37 制作 / §29 订单）
  // -------------------------------------------------------------------------
  flour: { id: 'flour', name: '面粉', category: 'processed', basePrice: 6, stackSize: 99, compostable: true, feedValue: 1.2, icon: 'proc_flour' },
  bread: { id: 'bread', name: '面包', category: 'processed', basePrice: 10, stackSize: 99, compostable: true, feedValue: 1.0, icon: 'proc_bread' },
  cheese: { id: 'cheese', name: '奶酪', category: 'processed', basePrice: 20, stackSize: 99, icon: 'proc_cheese' },
  butter: { id: 'butter', name: '黄油', category: 'processed', basePrice: 16, stackSize: 99, icon: 'proc_butter' },
  jam: { id: 'jam', name: '果酱', category: 'processed', basePrice: 15, stackSize: 99, icon: 'proc_jam' },
  wine: { id: 'wine', name: '果酒', category: 'processed', basePrice: 35, stackSize: 99, icon: 'proc_wine' },
  cloth: { id: 'cloth', name: '布料', category: 'processed', basePrice: 18, stackSize: 99, compostable: true, icon: 'proc_cloth' },
  medicine: { id: 'medicine', name: '草药制剂', category: 'processed', basePrice: 28, stackSize: 99, icon: 'proc_medicine' },

  // -------------------------------------------------------------------------
  // 工具（§38；stackSize 1，id 与 ITEMS→TOOLS 映射见 data/tools.ts）
  // -------------------------------------------------------------------------
  axe: { id: 'axe', name: '斧头', category: 'tool', basePrice: 30, stackSize: 1, icon: 'tool_axe' },
  hoe: { id: 'hoe', name: '锄头', category: 'tool', basePrice: 28, stackSize: 1, icon: 'tool_hoe' },
  pickaxe: { id: 'pickaxe', name: '镐', category: 'tool', basePrice: 32, stackSize: 1, icon: 'tool_pickaxe' },
  watering_can: { id: 'watering_can', name: '水壶', category: 'tool', basePrice: 25, stackSize: 1, icon: 'tool_wateringcan' },
  fishing_rod: { id: 'fishing_rod', name: '鱼竿', category: 'tool', basePrice: 35, stackSize: 1, icon: 'tool_fishingrod' },
  sickle: { id: 'sickle', name: '镰刀', category: 'tool', basePrice: 26, stackSize: 1, icon: 'tool_sickle' },
  shovel: { id: 'shovel', name: '铲子', category: 'tool', basePrice: 27, stackSize: 1, icon: 'tool_shovel' },
  chainsaw: { id: 'chainsaw', name: '电锯', category: 'tool', basePrice: 180, stackSize: 1, icon: 'tool_chainsaw' },
  electric_drill: { id: 'electric_drill', name: '电钻', category: 'tool', basePrice: 200, stackSize: 1, icon: 'tool_drill' },
  auto_tool: { id: 'auto_tool', name: '自动工具组', category: 'tool', basePrice: 280, stackSize: 1, icon: 'tool_autotool' }
};
