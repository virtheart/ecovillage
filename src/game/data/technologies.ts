/**
 * 科技树（AGENTS.md §30 六大分支 / §35 研究与解锁 / §31 自动化 / §22 能源管理）。
 *
 * 分支：agriculture / husbandry / forestry / energy / industry / ai，tier 1~5。
 * tier1 cost 3~8（只解锁基础配方与工具），最高 tier cost 60~90。
 * 成长链遵循 §35：农业 → 先进农业 → 智能农业 → 自动化 → AI Agriculture；
 * requires 跨分支互锁（如 auto_irrigation 需要 industry 的 machinery、
 * smart_grid 需要 energy 的 battery_storage 与 wind_energy），避免出现单一线性爬塔。
 * unlocksBuildings / unlocksItems 全部引用 data/*.ts 中真实存在的 id。
 */

import type { TechnologyDefinition } from '../types';

export const TECHNOLOGIES: Record<string, TechnologyDefinition> = {
  // =========================================================================
  // 农业科技
  // =========================================================================
  basic_tools: {
    id: 'basic_tools', name: '基础农具', branch: 'agriculture', tier: 1, cost: 3, requires: [],
    unlocksBuildings: ['workbench'], unlocksItems: ['plank', 'stick', 'rope'],
    description: '开荒与翻土的第一步，解锁工作台与最基础的木制品配方。'
  },
  soil_management: {
    id: 'soil_management', name: '土壤管理', branch: 'agriculture', tier: 1, cost: 5, requires: ['basic_tools'],
    unlocksBuildings: ['compost_bin'], unlocksItems: ['compost'],
    description: '把粪便与秸秆变成堆肥，开始 §13 的土壤七维管理而非只盯肥力。'
  },
  crop_rotation: {
    id: 'crop_rotation', name: '轮作与覆盖种植', branch: 'agriculture', tier: 2, cost: 12, requires: ['soil_management'],
    unlocksBuildings: [], unlocksItems: ['seed_clover', 'green_manure'],
    description: '三叶草固氮回补肥力，长期连作的土壤退化可被主动修复。'
  },
  water_management: {
    id: 'water_management', name: '用水管理', branch: 'agriculture', tier: 2, cost: 14, requires: ['soil_management'],
    unlocksBuildings: ['reservoir', 'sewage_plant'], unlocksItems: ['bucket'],
    description: '雨水收集→蓄水→灌溉的第一环，也是抗旱防洪的基础设施。'
  },
  greenhouse_farming: {
    id: 'greenhouse_farming', name: '温室栽培', branch: 'agriculture', tier: 3, cost: 26, requires: ['crop_rotation', 'glass_making'],
    unlocksBuildings: ['greenhouse'], unlocksItems: [],
    description: '用电力与水换来冬季反季节生产，代价是能源与水资源账单。'
  },
  auto_irrigation: {
    id: 'auto_irrigation', name: '自动灌溉', branch: 'agriculture', tier: 3, cost: 30, requires: ['water_management', 'machinery'],
    unlocksBuildings: ['water_tower'], unlocksItems: ['irrigation_pipe', 'water_pump'],
    description: '水塔→水泵→管道→农田，玩家不再逐块浇水（§31）。'
  },
  smart_agriculture: {
    id: 'smart_agriculture', name: '智慧农业', branch: 'agriculture', tier: 4, cost: 52, requires: ['auto_irrigation', 'electronics'],
    unlocksBuildings: [], unlocksItems: ['auto_tool'],
    description: '按土壤七维与天气预报自动决定灌溉与施肥量。'
  },
  precision_farming: {
    id: 'precision_farming', name: '精准农业', branch: 'agriculture', tier: 5, cost: 80, requires: ['smart_agriculture', 'drone_tech'],
    unlocksBuildings: [], unlocksItems: [],
    description: '地块级变量播种与采收，把 farmEfficiency 推到上限。'
  },

  // =========================================================================
  // 畜牧科技
  // =========================================================================
  poultry_keeping: {
    id: 'poultry_keeping', name: '家禽饲养', branch: 'husbandry', tier: 1, cost: 4, requires: [],
    unlocksBuildings: ['chicken_coop', 'duck_pond'], unlocksItems: ['live_chicken', 'live_duck', 'live_goose'],
    description: 'MVP 的核心一步：建鸡舍、买鸡、收蛋、鸡粪进堆肥。'
  },
  livestock_farming: {
    id: 'livestock_farming', name: '家畜饲养', branch: 'husbandry', tier: 2, cost: 14, requires: ['poultry_keeping'],
    unlocksBuildings: ['barn', 'sheep_pen', 'pigsty'], unlocksItems: ['live_cow', 'live_sheep', 'live_pig', 'live_goat'],
    description: '牛羊猪进入畜舍，饲料与空间需求急剧上升（§15 限制）。'
  },
  aquaculture: {
    id: 'aquaculture', name: '水产养殖', branch: 'husbandry', tier: 2, cost: 16, requires: ['water_management'],
    unlocksBuildings: ['fish_pond'], unlocksItems: ['live_fish'],
    description: '鱼苗、饲料、增氧与水质检测构成独立的鱼塘生态系统（§16）。'
  },
  beekeeping: {
    id: 'beekeeping', name: '养蜂', branch: 'husbandry', tier: 3, cost: 22, requires: ['crop_rotation'],
    unlocksBuildings: ['bee_farm'], unlocksItems: ['live_bee', 'honey'],
    description: '授粉率提升→果树与蔬菜增产→生物多样性上升（§61）。'
  },
  auto_feeding: {
    id: 'auto_feeding', name: '自动喂养', branch: 'husbandry', tier: 3, cost: 28, requires: ['livestock_farming', 'machinery'],
    unlocksBuildings: [], unlocksItems: ['conveyor'],
    description: '粮仓→传送带→喂食器→鸡舍，畜舍开始持续耗电。'
  },
  animal_health_monitor: {
    id: 'animal_health_monitor', name: '动物健康监测', branch: 'husbandry', tier: 4, cost: 46, requires: ['auto_feeding', 'electronics'],
    unlocksBuildings: [], unlocksItems: [],
    description: '提前发现疾病与应激，降低疫病在畜群中的传播概率。'
  },
  smart_husbandry: {
    id: 'smart_husbandry', name: '智慧畜牧', branch: 'husbandry', tier: 5, cost: 72, requires: ['animal_health_monitor', 'ai_farming'],
    unlocksBuildings: [], unlocksItems: [],
    description: '配种、出栏与产出的全自动排程，畜舍实现自运转。'
  },

  // =========================================================================
  // 林业科技
  // =========================================================================
  tree_cultivation: {
    id: 'tree_cultivation', name: '植树育苗', branch: 'forestry', tier: 1, cost: 5, requires: [],
    unlocksBuildings: [], unlocksItems: ['sapling'],
    description: '砍伐后能补种，森林覆盖不再单向流失。'
  },
  quick_nursery: {
    id: 'quick_nursery', name: '快速育苗', branch: 'forestry', tier: 2, cost: 12, requires: ['tree_cultivation'],
    unlocksBuildings: [], unlocksItems: [],
    description: '树苗成熟周期缩短，人工林跟上采伐速度。'
  },
  forest_management: {
    id: 'forest_management', name: '森林经营', branch: 'forestry', tier: 3, cost: 24, requires: ['quick_nursery'],
    unlocksBuildings: ['forest_reserve'], unlocksItems: [],
    description: '划定保护区与采伐限额，换取碳吸收与野生动物。'
  },
  landscape: {
    id: 'landscape', name: '景观营造', branch: 'forestry', tier: 2, cost: 15, requires: ['tree_cultivation'],
    unlocksBuildings: ['park'], unlocksItems: ['flower'],
    description: '花园与生态公园提升幸福度的自然与娱乐维度（§27）。'
  },
  sustainable_timber: {
    id: 'sustainable_timber', name: '可持续木材', branch: 'forestry', tier: 4, cost: 44, requires: ['forest_management'],
    unlocksBuildings: [], unlocksItems: [],
    description: '间伐与木屑回收，让木材循环闭合（§20）。'
  },
  auto_harvest: {
    id: 'auto_harvest', name: '自动采伐', branch: 'forestry', tier: 5, cost: 68, requires: ['sustainable_timber', 'robotics'],
    unlocksBuildings: [], unlocksItems: [],
    description: '机器人按限额自动采伐与补种，但会侵蚀生物多样性。'
  },

  // =========================================================================
  // 能源科技
  // =========================================================================
  firewood_fuel: {
    id: 'firewood_fuel', name: '柴火与木炭', branch: 'energy', tier: 1, cost: 4, requires: [],
    unlocksBuildings: [], unlocksItems: ['firewood', 'charcoal'],
    description: '最初级能源，取之森林，也直接消耗森林。'
  },
  water_power: {
    id: 'water_power', name: '水力发电', branch: 'energy', tier: 2, cost: 16, requires: ['firewood_fuel', 'woodworking'],
    unlocksBuildings: ['water_mill'], unlocksItems: [],
    description: '临河发电，出力随径流与季节波动。'
  },
  steam_power: {
    id: 'steam_power', name: '蒸汽动力', branch: 'energy', tier: 3, cost: 30, requires: ['water_power', 'basic_metalwork'],
    unlocksBuildings: ['generator'], unlocksItems: ['generator'],
    description: '煤炭与柴油发电机带来稳定电力，也带来污染与碳排放。'
  },
  bio_energy: {
    id: 'bio_energy', name: '生物质能', branch: 'energy', tier: 3, cost: 28, requires: ['firewood_fuel', 'soil_management'],
    unlocksBuildings: ['biomass_plant'], unlocksItems: [],
    description: '把秸秆、薪柴与木屑变成电（§20 循环的末端），燃料来自畜牧垫料与林业余料。'
  },
  solar_energy: {
    id: 'solar_energy', name: '太阳能', branch: 'energy', tier: 3, cost: 34, requires: ['steam_power', 'glass_making'],
    unlocksBuildings: ['solar_panel'], unlocksItems: [],
    description: '晴天正午效率最高，夏季强、冬季弱（§8 §9）。'
  },
  wind_energy: {
    id: 'wind_energy', name: '风力发电', branch: 'energy', tier: 4, cost: 40, requires: ['steam_power', 'machinery'],
    unlocksBuildings: ['wind_turbine'], unlocksItems: [],
    description: '大风天气出力激增，与太阳能形成互补。'
  },
  battery_storage: {
    id: 'battery_storage', name: '储能电池', branch: 'energy', tier: 4, cost: 48, requires: ['solar_energy', 'electronics'],
    unlocksBuildings: ['battery_bank'], unlocksItems: ['battery'],
    description: '把白天多余电力存到夜间与冬季，削峰填谷。'
  },
  smart_grid: {
    id: 'smart_grid', name: '智能电网', branch: 'energy', tier: 5, cost: 84, requires: ['battery_storage', 'wind_energy'],
    unlocksBuildings: [], unlocksItems: [],
    description: '太阳能→电池→智能电网→农场→工厂的自动调度（§22）。'
  },

  // =========================================================================
  // 工业科技
  // =========================================================================
  woodworking: {
    id: 'woodworking', name: '木材加工', branch: 'industry', tier: 1, cost: 5, requires: [],
    unlocksBuildings: ['sawmill', 'house'], unlocksItems: ['plank', 'board', 'beam'],
    description: '原木变板材与房梁，住宅（§26 人口）与畜舍的用料等级跃升。'
  },
  basic_metalwork: {
    id: 'basic_metalwork', name: '基础冶金', branch: 'industry', tier: 1, cost: 8, requires: [],
    unlocksBuildings: ['stamp_mill', 'smithy'], unlocksItems: ['iron', 'tool_head', 'nail'],
    description: '锻铁与工具头，是全部机械设备的原料起点。'
  },
  marketplace: {
    id: 'marketplace', name: '集市贸易', branch: 'industry', tier: 1, cost: 6, requires: [],
    unlocksBuildings: ['market_stall'], unlocksItems: [],
    description: '开放订单与批量交易，让生产与需求产生关系（§28）。'
  },
  masonry: {
    id: 'masonry', name: '石工', branch: 'industry', tier: 2, cost: 12, requires: ['basic_metalwork'],
    unlocksBuildings: ['stone_house', 'road_stone'], unlocksItems: [],
    description: '更耐久的石砌建筑，人口容量与防灾能力提升。'
  },
  glass_making: {
    id: 'glass_making', name: '玻璃工艺', branch: 'industry', tier: 2, cost: 14, requires: ['basic_metalwork'],
    unlocksBuildings: [], unlocksItems: ['glass'],
    description: '温室、太阳能板与电路板的共同前置材料。'
  },
  textile: {
    id: 'textile', name: '纺织', branch: 'industry', tier: 2, cost: 13, requires: ['crop_rotation'],
    unlocksBuildings: [], unlocksItems: ['cloth'],
    description: '棉花→布料，给经济作物找到高附加值出口。'
  },
  food_processing: {
    id: 'food_processing', name: '食品加工', branch: 'industry', tier: 2, cost: 15, requires: ['marketplace'],
    unlocksBuildings: ['kitchen'], unlocksItems: ['flour', 'bread', 'cheese'],
    description: '把过剩农产品转成耐储高价品，稳定供给与价格。'
  },
  storage_logistics: {
    id: 'storage_logistics', name: '仓储物流', branch: 'industry', tier: 2, cost: 16, requires: ['woodworking'],
    unlocksBuildings: ['warehouse'], unlocksItems: ['chest'],
    description: '集中存储与运输效率，是自动化的先决条件。'
  },
  fermentation: {
    id: 'fermentation', name: '发酵工艺', branch: 'industry', tier: 3, cost: 26, requires: ['food_processing', 'crop_rotation'],
    unlocksBuildings: [], unlocksItems: ['wine', 'jam'],
    description: '水果深加工，吸收季节性的过剩产量。'
  },
  machinery: {
    id: 'machinery', name: '机械制造', branch: 'industry', tier: 3, cost: 32, requires: ['basic_metalwork', 'woodworking'],
    unlocksBuildings: [], unlocksItems: ['machine_part'],
    description: '机械零件让水泵、磨坊与喂食器成为可能。'
  },
  power_tools: {
    id: 'power_tools', name: '电动工具', branch: 'industry', tier: 3, cost: 36, requires: ['machinery', 'steam_power'],
    unlocksBuildings: [], unlocksItems: ['chainsaw', 'electric_drill'],
    description: '采伐与挖矿效率翻倍，但耗电且加速资源枯竭。'
  },
  chemistry: {
    id: 'chemistry', name: '化肥工业', branch: 'industry', tier: 3, cost: 28, requires: ['machinery', 'glass_making'],
    unlocksBuildings: [], unlocksItems: ['fertilizer'],
    description: '矿石路线合成化肥：当季产量上升，代价是土壤健康、河流水质与鱼类存量长期下降（§13 §16）。'
  },
  conveyor_belt: {
    id: 'conveyor_belt', name: '传送带', branch: 'industry', tier: 4, cost: 50, requires: ['machinery'],
    unlocksBuildings: [], unlocksItems: ['conveyor'],
    description: '农场→仓库→加工厂→市场的自动物流（§31 §32）。'
  },
  robotics: {
    id: 'robotics', name: '机器人', branch: 'industry', tier: 4, cost: 58, requires: ['conveyor_belt', 'electronics'],
    unlocksBuildings: [], unlocksItems: ['robot'],
    description: '自动采收、自动喂养与自动采伐的执行体。'
  },
  industrial_automation: {
    id: 'industrial_automation', name: '工业自动线', branch: 'industry', tier: 5, cost: 86, requires: ['robotics', 'smart_grid'],
    unlocksBuildings: [], unlocksItems: [],
    description: '机械臂与自动仓库组成全天候生产线，能源需求巨大。'
  },

  // =========================================================================
  // AI 科技
  // =========================================================================
  electronics: {
    id: 'electronics', name: '电子技术', branch: 'ai', tier: 3, cost: 38, requires: ['machinery', 'glass_making'],
    unlocksBuildings: ['research_station'], unlocksItems: ['circuit'],
    description: '电路板与研究站，科技点开始自我增殖。'
  },
  ai_farming: {
    id: 'ai_farming', name: '农业 AI 分析', branch: 'ai', tier: 4, cost: 60, requires: ['electronics'],
    unlocksBuildings: [], unlocksItems: [],
    description: '自动预测天气、安排播种与收获窗口。'
  },
  drone_tech: {
    id: 'drone_tech', name: '无人机', branch: 'ai', tier: 4, cost: 62, requires: ['electronics', 'power_tools'],
    unlocksBuildings: [], unlocksItems: ['drone'],
    description: '巡田、植保与生态测绘，远程地块也能精细管理。'
  },
  ai_ecosystem: {
    id: 'ai_ecosystem', name: 'AI 生态控制', branch: 'ai', tier: 5, cost: 88, requires: ['ai_farming', 'drone_tech'],
    unlocksBuildings: [], unlocksItems: ['ai_core'],
    description: '同时优化产量与生态指标，自动平衡污染与资源循环（§30）。'
  },
  smart_village: {
    id: 'smart_village', name: '智能生态村', branch: 'ai', tier: 5, cost: 90,
    requires: ['ai_ecosystem', 'industrial_automation', 'precision_farming', 'smart_husbandry'],
    unlocksBuildings: [], unlocksItems: [],
    description: '村庄进入高度自治状态：能源、水、生产与生态全部自动运转。'
  }
};
