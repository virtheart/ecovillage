/**
 * 建筑表（AGENTS.md §23 建筑分类 / §24 道路 / §19 水循环 / §21-22 能源 / §26 人口 / §31 自动化）。
 *
 * 硬约束：buildingId 必须命中 art/TextureKeys.BUILDING_TEXTURE（31 栋），category 按 §23 归类。
 * 成本约束：MVP 可建的 player_hut / compost_bin / well / animal_corral / chicken_coop /
 * duck_pond / road_dirt / smithy 只消耗 wood / stone / thatch / grass / stick 级材料
 * （无需锯木厂即可采集获得）；solar_panel / research_station / wind_turbine 等才要求
 * iron / glass / circuit / machine_part。
 * 材料链（§21 §37）：rock 节点→iron_ore+coal → smithy(木炭锻铁)→iron → workbench→
 * tool_head/machine_part → stamp_mill 量产 iron → research_station→circuit→solar_panel。
 * energyConsumption 为负值表示该建筑是发电设施（BuildingDefinition 缺 energyProduction 字段）。
 * width/height 为 tile 数，范围 1x1 ~ 4x3。roadTerrain 见 §24（道路改 terrainType）。
 */

import type { BuildingDefinition } from '../types';

export const BUILDINGS: Record<string, BuildingDefinition> = {
  // ---------------------------------------------------------------- 住宅
  player_hut: {
    id: 'player_hut', name: '玩家小屋', category: 'residential', width: 2, height: 2,
    cost: [{ itemId: 'wood', count: 12 }, { itemId: 'stone', count: 6 }, { itemId: 'thatch', count: 8 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    residentCapacity: 2, interactive: true,
    description: '村庄的第一座房子，提供休息与体力恢复，也是吸引首批村民的前提。'
  },
  house: {
    id: 'house', name: '住宅', category: 'residential', width: 3, height: 2,
    cost: [{ itemId: 'wood', count: 24 }, { itemId: 'stone', count: 14 }, { itemId: 'thatch', count: 10 }, { itemId: 'plank', count: 4 }, { itemId: 'beam', count: 2 }],
    goldCost: 150, energyConsumption: 1, waterConsumption: 1, workersRequired: 0,
    residentCapacity: 4, unlockTechnology: 'woodworking', interactive: true,
    description: '木石结构的村民住宅，可入住 4 人，是人口增长的直接条件（§26）。'
  },
  stone_house: {
    id: 'stone_house', name: '石屋', category: 'residential', width: 3, height: 3,
    cost: [{ itemId: 'stone', count: 36 }, { itemId: 'plank', count: 12 }, { itemId: 'beam', count: 4 }, { itemId: 'iron', count: 3 }],
    goldCost: 300, energyConsumption: 1, waterConsumption: 1, workersRequired: 0,
    residentCapacity: 6, unlockTechnology: 'masonry', interactive: true,
    description: '坚固的石砌住宅，容量大、冬季保温好，可显著提升幸福度中的住房与安全感维度。'
  },

  // ---------------------------------------------------------------- 农业
  chicken_coop: {
    id: 'chicken_coop', name: '鸡舍', category: 'farm', width: 2, height: 2,
    cost: [{ itemId: 'wood', count: 10 }, { itemId: 'stone', count: 4 }, { itemId: 'thatch', count: 6 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    animalCapacity: { animalId: 'chicken', max: 10 },
    unlockTechnology: 'poultry_keeping', interactive: true,
    description: 'MVP 核心畜舍：产蛋、积累鸡粪进入堆肥循环；解锁自动喂养后消耗电力。'
  },
  duck_pond: {
    id: 'duck_pond', name: '鸭塘', category: 'farm', width: 3, height: 2,
    cost: [{ itemId: 'wood', count: 10 }, { itemId: 'stone', count: 6 }, { itemId: 'thatch', count: 8 }, { itemId: 'grass', count: 6 }],
    goldCost: 60, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    // 主物种走旧字段（旧存档/旧读取方兼容），鹅作为第二个物种写在 animalSpecies
    animalCapacity: { animalId: 'duck', max: 8 },
    animalSpecies: [{ animalId: 'duck', max: 8 }, { animalId: 'goose', max: 5 }],
    requiresWaterAdjacency: true,
    unlockTechnology: 'poultry_keeping', interactive: true,
    description: '鸭与鹅共用的临水禽舍（§14）：必须紧邻河流/湖泊/湿地；鸭蛋进厨房、鹅羽做羽毛制品。'
  },
  animal_corral: {
    id: 'animal_corral', name: '畜栏', category: 'farm', width: 3, height: 3,
    cost: [{ itemId: 'wood', count: 8 }, { itemId: 'stone', count: 6 }, { itemId: 'thatch', count: 8 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    animalCapacity: { animalId: 'goat', max: 6 },
    // 描述里承诺的"家禽"这里真的能养了：畜栏是最廉价的多物种混养围栏
    animalSpecies: [{ animalId: 'goat', max: 6 }, { animalId: 'chicken', max: 6 }, { animalId: 'duck', max: 4 }],
    interactive: true,
    description: '最廉价的家畜围栏，早期用来圈养山羊与家禽，空间不足会降低动物心情与健康。'
  },
  sheep_pen: {
    id: 'sheep_pen', name: '羊圈', category: 'farm', width: 3, height: 2,
    cost: [{ itemId: 'wood', count: 12 }, { itemId: 'stone', count: 8 }, { itemId: 'thatch', count: 6 }, { itemId: 'fence', count: 2 }],
    goldCost: 80, energyConsumption: 0, waterConsumption: 1, workersRequired: 0,
    animalCapacity: { animalId: 'sheep', max: 6 },
    animalSpecies: [{ animalId: 'sheep', max: 6 }, { animalId: 'goat', max: 5 }],
    unlockTechnology: 'livestock_farming', interactive: true,
    description: '剪羊毛与收羊奶的圈舍（§14），羊毛是纺织线（§37 布料）的原料；围栏用料来自工作台。'
  },
  pigsty: {
    id: 'pigsty', name: '猪圈', category: 'farm', width: 2, height: 2,
    cost: [{ itemId: 'plank', count: 8 }, { itemId: 'stone', count: 10 }, { itemId: 'wood', count: 6 }, { itemId: 'fence', count: 2 }],
    goldCost: 70, energyConsumption: 0, waterConsumption: 1, workersRequired: 0,
    animalCapacity: { animalId: 'pig', max: 5 },
    animalSpecies: [{ animalId: 'pig', max: 5 }],
    unlockTechnology: 'livestock_farming', interactive: true,
    description: '猪吃残粮与剩菜，出栏产猪肉；粪量高，是堆肥工业最划算的原料（§20 有机循环）。'
  },
  barn: {
    id: 'barn', name: '谷仓牛棚', category: 'farm', width: 3, height: 2,
    cost: [{ itemId: 'plank', count: 16 }, { itemId: 'board', count: 4 }, { itemId: 'stone', count: 10 }, { itemId: 'iron', count: 2 }],
    goldCost: 120, energyConsumption: 1, waterConsumption: 1, workersRequired: 1,
    animalCapacity: { animalId: 'cow', max: 8 }, storageCapacity: 12,
    unlockTechnology: 'livestock_farming', interactive: true,
    description: '大型家畜舍与饲料缓存点，牛产奶、产粪量最大，是堆肥工业的核心。'
  },
  greenhouse: {
    id: 'greenhouse', name: '温室', category: 'farm', width: 3, height: 2,
    cost: [{ itemId: 'plank', count: 12 }, { itemId: 'glass', count: 10 }, { itemId: 'iron', count: 4 }],
    goldCost: 200, energyConsumption: 3, waterConsumption: 2, workersRequired: 1,
    unlockTechnology: 'greenhouse_farming', ecoDelta: -0.2, interactive: true,
    description: '抵消冬季低温（§8）实现全年种植，代价是持续的电力与灌溉用水。'
  },
  fish_pond: {
    id: 'fish_pond', name: '鱼塘', category: 'farm', width: 4, height: 3,
    cost: [{ itemId: 'stone', count: 12 }, { itemId: 'plank', count: 8 }, { itemId: 'thatch', count: 6 }],
    goldCost: 120, energyConsumption: 1, waterConsumption: 1, workersRequired: 1,
    animalCapacity: { animalId: 'fish', max: 20 },
    unlockTechnology: 'aquaculture', interactive: true,
    description: '人工养鱼场：鱼苗、饲料、增氧与水质检测决定产量，过度捕捞会崩溃（§16）。'
  },

  // ---------------------------------------------------------------- 生产
  workbench: {
    id: 'workbench', name: '工作台', category: 'production', width: 2, height: 1,
    cost: [{ itemId: 'wood', count: 8 }, { itemId: 'stone', count: 6 }, { itemId: 'thatch', count: 4 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'basic_tools', interactive: true,
    description: '基础制作站，§37 的工具、木器与金属件配方在此加工。'
  },
  smithy: {
    id: 'smithy', name: '锻炉', category: 'production', width: 2, height: 2,
    // §21 初级能源（木炭）驱动的土炉：造价刻意只用 wood/stone/thatch，
    // 否则 iron 只能靠 stamp_mill（stamp_mill 又要 iron）→ 整条冶金链锁死
    cost: [{ itemId: 'stone', count: 10 }, { itemId: 'wood', count: 8 }, { itemId: 'thatch', count: 4 }],
    goldCost: 40, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    production: {
      everyHours: 8,
      input: [{ itemId: 'iron_ore', count: 2 }, { itemId: 'charcoal', count: 1 }],
      output: [{ itemId: 'iron', count: 1 }]
    },
    unlockTechnology: 'basic_metalwork', ecoDelta: -0.3, interactive: true,
    description: '石矿脉挖出的铁矿石 + 木炭锻出铁锭（§21 初级能源 / §37 基础制作）。把矿石与木炭存进炉内即可开工，是铁钉、工具头、机械零件的唯一自制来源；不用电，断电也能炼。'
  },
  kitchen: {
    id: 'kitchen', name: '厨房', category: 'production', width: 2, height: 2,
    cost: [{ itemId: 'plank', count: 8 }, { itemId: 'stone', count: 8 }, { itemId: 'iron', count: 2 }],
    goldCost: 80, energyConsumption: 1, waterConsumption: 1, workersRequired: 1,
    production: { everyHours: 3, input: [{ itemId: 'wheat', count: 3 }], output: [{ itemId: 'flour', count: 2 }] },
    unlockTechnology: 'food_processing', interactive: true,
    description: '把原粮变成面粉/面包/奶酪，加工品售价更高且能消化过剩农产品。'
  },
  sawmill: {
    id: 'sawmill', name: '木工厂', category: 'production', width: 3, height: 2,
    cost: [{ itemId: 'plank', count: 10 }, { itemId: 'stone', count: 8 }, { itemId: 'wood', count: 10 }],
    goldCost: 100, energyConsumption: 2, waterConsumption: 0, workersRequired: 1,
    production: { everyHours: 3, input: [{ itemId: 'wood', count: 5 }], output: [{ itemId: 'plank', count: 4 }] },
    unlockTechnology: 'woodworking', ecoDelta: -0.3, interactive: true,
    description: '原木制板材；木屑进入堆肥或生物质燃料（§20 木材循环）。'
  },
  stamp_mill: {
    id: 'stamp_mill', name: '碎石锻打坊', category: 'production', width: 2, height: 2,
    cost: [{ itemId: 'stone', count: 14 }, { itemId: 'plank', count: 10 }, { itemId: 'iron', count: 4 }],
    goldCost: 150, energyConsumption: 3, waterConsumption: 0, workersRequired: 1,
    production: { everyHours: 6, input: [{ itemId: 'iron_ore', count: 3 }, { itemId: 'coal', count: 1 }], output: [{ itemId: 'iron', count: 2 }] },
    unlockTechnology: 'basic_metalwork', ecoDelta: -1.2, interactive: true,
    description: '矿石粉碎与锻铁，是自动化设备的原料来源，也是主要污染源（需生态补偿）。'
  },

  // ---------------------------------------------------------------- 科技
  research_station: {
    id: 'research_station', name: '研究站', category: 'tech', width: 2, height: 2,
    // 旧造价含 circuit×2，而 circuit 配方的 station 就是 research_station —— 死循环，
    // 导致 solar_panel / greenhouse 永远造不出来。改为机械零件（machinery 可达）
    cost: [{ itemId: 'plank', count: 12 }, { itemId: 'glass', count: 6 }, { itemId: 'machine_part', count: 2 }, { itemId: 'iron', count: 6 }],
    goldCost: 400, energyConsumption: 4, waterConsumption: 1, workersRequired: 1,
    unlockTechnology: 'electronics', interactive: true,
    description: '把科技点转化为科技树节点，并为周边农田提供分析加成（§30 §35）。电路板只在此装配。'
  },
  lab: {
    id: 'lab', name: '实验室', category: 'tech', width: 2, height: 2,
    // ResearchSystem.daily 一直在遍历 buildingsOf('lab') 发科技点，但建筑表里没有 lab，
    // 那条循环从未执行过 —— 补上定义，自动化/AI 分支才有第三条科技点来源。
    cost: [{ itemId: 'plank', count: 10 }, { itemId: 'glass', count: 8 }, { itemId: 'iron', count: 5 }, { itemId: 'circuit', count: 1 }],
    goldCost: 420, energyConsumption: 5, waterConsumption: 1, workersRequired: 1,
    unlockTechnology: 'robotics', interactive: true,
    description: '研究站的进阶：为机械与 AI 分支提供算力，断电即停摆（§30 §35）。'
  },

  // ---------------------------------------------------------------- 公共设施
  well: {
    id: 'well', name: '水井', category: 'public', width: 1, height: 1,
    cost: [{ itemId: 'stone', count: 8 }, { itemId: 'wood', count: 4 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0, interactive: true,
    description: 'MVP 饮水与取水点，玩家在此补给水壶；上游污染会使水井水质变差。'
  },
  water_tower: {
    id: 'water_tower', name: '水塔', category: 'public', width: 1, height: 2,
    cost: [{ itemId: 'stone', count: 14 }, { itemId: 'plank', count: 8 }, { itemId: 'irrigation_pipe', count: 1 }, { itemId: 'iron', count: 3 }],
    goldCost: 150, energyConsumption: 2, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'auto_irrigation',
    description: '自动灌溉的起点：水塔→水泵→管道→农田（§31），无需玩家逐块浇水。'
  },
  reservoir: {
    id: 'reservoir', name: '蓄水池', category: 'public', width: 3, height: 3,
    cost: [{ itemId: 'stone', count: 28 }, { itemId: 'plank', count: 10 }],
    goldCost: 100, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'water_management', ecoDelta: 0.6, pollutionFilter: 0.8, interactive: true,
    description: '收集雨水缓解干旱、削减暴雨洪水风险，并提供污水沉淀与净化（§19 §34）。'
  },
  market_stall: {
    id: 'market_stall', name: '集市摊位', category: 'public', width: 2, height: 1,
    cost: [{ itemId: 'plank', count: 6 }, { itemId: 'stone', count: 4 }, { itemId: 'thatch', count: 4 }],
    goldCost: 60, energyConsumption: 0, waterConsumption: 0, workersRequired: 1,
    unlockTechnology: 'marketplace', interactive: true,
    description: '出售农产品与接订单的场所，价格随全村供需每日浮动（§28 §29）。'
  },
  school: {
    id: 'school', name: '村学', category: 'public', width: 2, height: 2,
    // 同 lab：ResearchSystem.daily 里 buildingsOf('school') 的循环此前没有对应建筑
    cost: [{ itemId: 'plank', count: 12 }, { itemId: 'stone', count: 10 }, { itemId: 'thatch', count: 6 }],
    goldCost: 180, energyConsumption: 2, waterConsumption: 0, workersRequired: 1,
    interactive: true,
    ecoDelta: 0.3,
    description: '孩子有学上，科技点稳步进账（§35），居民的社交与就业预期也落在这里（§25 §27）。'
  },
  sewage_plant: {
    id: 'sewage_plant', name: '污水处理厂', category: 'public', width: 2, height: 2,
    cost: [{ itemId: 'stone', count: 20 }, { itemId: 'iron', count: 4 }, { itemId: 'plank', count: 8 }],
    goldCost: 240, energyConsumption: 3, waterConsumption: 0, workersRequired: 1,
    treatsWastePerDay: 12, unlockTechnology: 'water_management', ecoDelta: 1.2, interactive: true,
    description: '污水→净化→回用灌溉（§19 高级阶段）；10% 会变成污泥损耗，净化量受蓄水池余量限制。'
  },
  park: {
    id: 'park', name: '生态公园', category: 'public', width: 2, height: 2,
    cost: [{ itemId: 'flower', count: 8 }, { itemId: 'grass', count: 10 }, { itemId: 'stone', count: 6 }],
    goldCost: 80, energyConsumption: 0, waterConsumption: 1, workersRequired: 0,
    unlockTechnology: 'landscape', ecoDelta: 2.0, pollutionFilter: 0.5, interactive: true,
    description: '提升休闲与社交维度，居民活动增加并带动周边生物多样性（§27 §18）。'
  },

  // ---------------------------------------------------------------- 生态
  compost_bin: {
    id: 'compost_bin', name: '堆肥桶', category: 'ecology', width: 1, height: 1,
    cost: [{ itemId: 'wood', count: 6 }, { itemId: 'stone', count: 2 }, { itemId: 'grass', count: 8 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    production: { everyHours: 24, input: [{ itemId: 'thatch', count: 3 }, { itemId: 'grass', count: 3 }], output: [{ itemId: 'compost', count: 2 }] },
    unlockTechnology: 'soil_management', outputsCompost: true, ecoDelta: 0.8, interactive: true,
    description: '垫料秸秆与杂草堆肥（§20 投入 thatch×3+grass×3 → compost×2）；畜舍粪便另走自动折算（manurePool→compost，MANURE_TO_COMPOST_RATIO 0.5）。'
  },
  bee_farm: {
    id: 'bee_farm', name: '蜂场', category: 'ecology', width: 1, height: 2,
    cost: [{ itemId: 'plank', count: 6 }, { itemId: 'grass', count: 6 }, { itemId: 'stone', count: 2 }],
    goldCost: 100, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    animalCapacity: { animalId: 'bee', max: 12 },
    unlockTechnology: 'beekeeping', ecoDelta: 2.5, interactive: true,
    description: '蜜蜂授粉→果树与蔬菜增产→村庄收入上升（§61 的典型生态反馈）。'
  },
  forest_reserve: {
    id: 'forest_reserve', name: '森林保护区', category: 'ecology', width: 4, height: 3,
    cost: [{ itemId: 'sapling', count: 10 }, { itemId: 'wood', count: 8 }, { itemId: 'stone', count: 6 }],
    goldCost: 50, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'forest_management', ecoDelta: 4.0, pollutionFilter: 1.2,
    description: '禁止采伐的保护区：固碳、涵养水源、维持野生动物与生物多样性（§17 §18）。'
  },

  // ---------------------------------------------------------------- 能源
  solar_panel: {
    id: 'solar_panel', name: '太阳能板', category: 'energy', width: 2, height: 1,
    cost: [{ itemId: 'glass', count: 6 }, { itemId: 'iron', count: 4 }, { itemId: 'circuit', count: 1 }, { itemId: 'plank', count: 4 }],
    goldCost: 250, energyConsumption: -6, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'solar_energy', ecoDelta: 1.5,
    description: '晴天正午输出最高、冬季与暴雨显著下降（energyConsumption 负值=发电）。'
  },
  wind_turbine: {
    id: 'wind_turbine', name: '风力发电机', category: 'energy', width: 2, height: 2,
    cost: [{ itemId: 'plank', count: 10 }, { itemId: 'board', count: 2 }, { itemId: 'iron', count: 8 }, { itemId: 'machine_part', count: 2 }],
    goldCost: 300, energyConsumption: -10, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'wind_energy', ecoDelta: 2.0,
    description: '大风天气输出激增、无风时几乎停转，适合与水/太阳能互补构成微电网。'
  },
  water_mill: {
    id: 'water_mill', name: '水力磨坊', category: 'energy', width: 2, height: 2,
    cost: [{ itemId: 'wood', count: 16 }, { itemId: 'stone', count: 10 }, { itemId: 'plank', count: 6 }, { itemId: 'machine_part', count: 1 }],
    goldCost: 200, energyConsumption: -8, waterConsumption: 0, workersRequired: 0,
    unlockTechnology: 'water_power', ecoDelta: 1.0,
    description: '需临河/临湖建造，旱季出力的下降会逼玩家修建蓄水池调节径流。'
  },
  generator: {
    id: 'generator', name: '柴油发电机', category: 'energy', width: 2, height: 2,
    // 机体是工作台线的成品（recipes.ts 的 generator 配方）。EnergySystem.sourceFor
    // 一直在 switch 'generator' 这栋建筑，但建筑表里没有它，所以煤电这条线根本点不着。
    cost: [{ itemId: 'generator', count: 1 }, { itemId: 'stone', count: 10 }, { itemId: 'iron', count: 4 }, { itemId: 'plank', count: 6 }],
    goldCost: 260, energyConsumption: -12, waterConsumption: 0, workersRequired: 1,
    gridRadius: 9, unlockTechnology: 'steam_power', interactive: true,
    ecoDelta: -1.2,
    description: '烧煤取电，不看天也不分昼夜（§21 中期能源）；稳定出力的代价是污染与碳排放（§33）。'
  },
  biomass_plant: {
    id: 'biomass_plant', name: '生物质电厂', category: 'energy', width: 2, height: 2,
    cost: [{ itemId: 'stone', count: 16 }, { itemId: 'plank', count: 10 }, { itemId: 'iron', count: 3 }],
    goldCost: 210, energyConsumption: -6, waterConsumption: 1, workersRequired: 1,
    gridRadius: 8, unlockTechnology: 'bio_energy', interactive: true,
    ecoDelta: 0.4,
    description: '秸秆、薪柴与木屑发电（§20 木材循环的末端出口）；燃料断供就停机，逼你把畜牧与林业接上。'
  },
  battery_bank: {
    id: 'battery_bank', name: '储能电池组', category: 'energy', width: 1, height: 2,
    cost: [{ itemId: 'battery', count: 2 }, { itemId: 'circuit', count: 1 }, { itemId: 'stone', count: 6 }, { itemId: 'plank', count: 4 }],
    goldCost: 300, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    energyStorage: 60, unlockTechnology: 'battery_storage', interactive: true,
    description: '把白天富余的电存到夜间与冬季再放（§22 削峰填谷），是太阳能/风力真正可用的前提。'
  },

  // ---------------------------------------------------------------- 物流
  road_dirt: {
    id: 'road_dirt', name: '土路', category: 'logistics', width: 1, height: 1,
    cost: [{ itemId: 'grass', count: 2 }, { itemId: 'stone', count: 1 }],
    energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    // §24：BuildingSystem.roadAt() 读的是 tile.terrainType，所以道路靠改地形生效
    roadTerrain: 'road',
    description: '夯实土路：踩实草皮与碎石的通道，行走速度 ×1.15，是 NPC 通勤与日后物流线的骨架（§24）。'
  },
  road_stone: {
    id: 'road_stone', name: '石板路', category: 'logistics', width: 1, height: 1,
    cost: [{ itemId: 'stone', count: 4 }, { itemId: 'plank', count: 1 }],
    goldCost: 5, energyConsumption: 0, waterConsumption: 0, workersRequired: 0,
    roadTerrain: 'village',
    unlockTechnology: 'masonry',
    description: '石板主干道：速度 ×1.3、雨季不泥泞，连接农场—仓库—集市才能发挥自动物流的效率（§24 §32）。'
  },
  warehouse: {
    id: 'warehouse', name: '仓库', category: 'logistics', width: 3, height: 2,
    cost: [{ itemId: 'plank', count: 14 }, { itemId: 'stone', count: 10 }, { itemId: 'iron', count: 2 }],
    goldCost: 120, energyConsumption: 0, waterConsumption: 0, workersRequired: 1,
    storageCapacity: 40, unlockTechnology: 'storage_logistics', interactive: true,
    description: '大容量存储；接入传送带后成为全自动物流链的枢纽（§32）。'
  }
};
