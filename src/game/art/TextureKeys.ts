/**
 * 纹理 key 契约（§46 §47）。art/TextureFactory.ts 必须为每个 key 生成贴图，
 * 缺失 key 会在 BootScene 校验时报错。命名规范：`<类别>_<名称>[_<帧号>]`。
 *
 * 尺寸约定：tile 类 32x32；实体类 48x48（3/4 视角允许溢出地块）；UI 图标 32x32。
 * frames 表示该素材需要几张连续帧（动画 idle/walk 等），0 表示静态单图。
 */

export const TextureKey = {
  // 地形（静态，32x32）
  TerrainGrass: 't_grass',
  TerrainDirt: 't_dirt',
  TerrainForestGround: 't_forestGround',
  TerrainDeepForestGround: 't_deepForestGround',
  TerrainRiver: 't_river',
  TerrainLake: 't_lake',
  TerrainBeach: 't_beach',
  TerrainMountain: 't_mountain',
  TerrainRock: 't_rock',
  TerrainWetland: 't_wetland',
  TerrainFarmlandDry: 't_farmlandDry',
  TerrainFarmlandWet: 't_farmlandWet',
  TerrainRoadDirt: 't_roadDirt',
  TerrainRoadStone: 't_roadStone',
  TerrainVillage: 't_village',

  // 资源节点（树/石/草，含多帧摇摆）
  TreeOak: 'oak',
  TreePine: 'pine',
  TreeWillow: 'willow',
  TreeFruitApple: 'apple_tree',
  TreeFruitPear: 'pear_tree',
  BushBerry: 'bush_berry',
  RockNode: 'rock_node',
  StoneNode: 'stone_node',
  GrassTuft: 'grass_tuft',
  Sapling: 'sapling',
  Reed: 'reed',
  FlowerWild: 'flower_wild',

  // 作物：每种 6 帧 = GrowthStage 序列（seed/sprout/early/mid/late/mature）
  CropWheat: 'crop_wheat',
  CropCorn: 'crop_corn',
  CropRice: 'crop_rice',
  CropCarrot: 'crop_carrot',
  CropPotato: 'crop_potato',
  CropTomato: 'crop_tomato',
  CropCabbage: 'crop_cabbage',
  CropPumpkin: 'crop_pumpkin',
  CropOnion: 'crop_onion',
  CropStrawberry: 'crop_strawberry',
  CropGrape: 'crop_grape',
  CropCotton: 'crop_cotton',
  CropTea: 'crop_tea',
  CropHerb: 'crop_herb',
  CropFlower: 'crop_flower',
  CropClover: 'crop_clover',

  // 玩家：4 方向 x 4 帧行走 + idle
  PlayerIdle: 'player_idle',
  PlayerWalk: 'player_walk',

  // 动物：每类 4 帧（idle0/idle1/walk/eat）
  AnimalChicken: 'animal_chicken',
  AnimalDuck: 'animal_duck',
  AnimalGoose: 'animal_goose',
  AnimalCow: 'animal_cow',
  AnimalSheep: 'animal_sheep',
  AnimalPig: 'animal_pig',
  AnimalGoat: 'animal_goat',
  AnimalBee: 'animal_bee',
  AnimalFish: 'animal_fish',

  // NPC：2 帧
  NpcFarmer: 'npc_farmer',
  NpcMerchant: 'npc_merchant',

  // 建筑（按 BuildingDefinition.width/height 组合，单图覆盖整栋）
  BuildingHut: 'b_hut',
  BuildingHouse: 'b_house',
  BuildingStoneHouse: 'b_stoneHouse',
  BuildingCoop: 'b_coop',
  BuildingBarn: 'b_barn',
  BuildingGreenhouse: 'b_greenhouse',
  BuildingWarehouse: 'b_warehouse',
  BuildingWell: 'b_well',
  BuildingWaterTower: 'b_waterTower',
  BuildingReservoir: 'b_reservoir',
  BuildingCompost: 'b_compost',
  BuildingWorkbench: 'b_workbench',
  BuildingKitchen: 'b_kitchen',
  BuildingSawmill: 'b_sawmill',
  BuildingMarket: 'b_market',
  BuildingResearch: 'b_research',
  BuildingSolar: 'b_solar',
  BuildingWindmill: 'b_windmill',
  BuildingWaterwheel: 'b_waterwheel',
  BuildingFishPond: 'b_fishPond',
  BuildingBeeFarm: 'b_beeFarm',
  BuildingForestReserve: 'b_forestReserve',
  BuildingPark: 'b_park',
  BuildingCorral: 'b_corral',
  BuildingStamp: 'b_stamp',
  BuildingDuckPond: 'b_duckPond',
  BuildingSheepPen: 'b_sheepPen',
  BuildingPigsty: 'b_pigsty',
  BuildingSmithy: 'b_smithy',
  // §21 中期/绿色能源机组、§19 污水回用、§25 文教、§30 科研进阶
  BuildingGenerator: 'b_generator',
  BuildingBiomass: 'b_biomass',
  BuildingBattery: 'b_battery',
  BuildingSewage: 'b_sewage',
  BuildingSchool: 'b_school',
  BuildingLab: 'b_lab',
  /** §24 道路：1x1 满铺贴图，必须与自身四边无缝平铺 */
  BuildingRoadDirt: 'b_roadDirt',
  BuildingRoadStone: 'b_roadStone',

  // UI / 效果
  IconCoin: 'ui_coin',
  IconEnergy: 'ui_energy',
  IconWater: 'ui_water',
  IconLeaf: 'ui_leaf',
  Highlight: 'fx_highlight',
  GhostValid: 'fx_ghostValid',
  GhostInvalid: 'fx_ghostInvalid',
  Shadow: 'fx_shadow',
  RainDrop: 'fx_rainDrop',
  SnowFlake: 'fx_snowFlake',
  ParticleLeaf: 'fx_leaf',
  DayNightTint: 'fx_dayNight'
} as const;
export type TextureKey = (typeof TextureKey)[keyof typeof TextureKey];

/** art 模块必须满足的生成规格；width/height 为像素，frames 为横向排列帧数 */
export interface SpriteSpec {
  key: string;
  width: number;
  height: number;
  frames: number;
  /** 是否透明背景（除地形外全部为 true） */
  transparent: boolean;
  /** 锚点：地形 0.5，带高度的实体/建筑用 bottom-center 以便 y-sort */
  anchorY: number;
}

export const TILE_KEYS: readonly string[] = [
  TextureKey.TerrainGrass,
  TextureKey.TerrainDirt,
  TextureKey.TerrainForestGround,
  TextureKey.TerrainDeepForestGround,
  TextureKey.TerrainRiver,
  TextureKey.TerrainLake,
  TextureKey.TerrainBeach,
  TextureKey.TerrainMountain,
  TextureKey.TerrainRock,
  TextureKey.TerrainWetland,
  TextureKey.TerrainFarmlandDry,
  TextureKey.TerrainFarmlandWet,
  TextureKey.TerrainRoadDirt,
  TextureKey.TerrainRoadStone,
  TextureKey.TerrainVillage
];

/** 地形 key 解析：tile -> 贴图 key */
export const TERRAIN_TEXTURE: Record<string, string> = {
  grass: TextureKey.TerrainGrass,
  dirt: TextureKey.TerrainDirt,
  forest: TextureKey.TerrainForestGround,
  deepForest: TextureKey.TerrainDeepForestGround,
  river: TextureKey.TerrainRiver,
  lake: TextureKey.TerrainLake,
  beach: TextureKey.TerrainBeach,
  mountain: TextureKey.TerrainMountain,
  rock: TextureKey.TerrainRock,
  wetland: TextureKey.TerrainWetland,
  farmland: TextureKey.TerrainFarmlandDry,
  road: TextureKey.TerrainRoadDirt,
  village: TextureKey.TerrainVillage
};

/** 作物 id -> 贴图 key（data/crops.ts 的 cropId 必须落在此表） */
export const CROP_TEXTURE: Record<string, string> = {
  wheat: TextureKey.CropWheat,
  corn: TextureKey.CropCorn,
  rice: TextureKey.CropRice,
  carrot: TextureKey.CropCarrot,
  potato: TextureKey.CropPotato,
  tomato: TextureKey.CropTomato,
  cabbage: TextureKey.CropCabbage,
  pumpkin: TextureKey.CropPumpkin,
  onion: TextureKey.CropOnion,
  strawberry: TextureKey.CropStrawberry,
  grape: TextureKey.CropGrape,
  cotton: TextureKey.CropCotton,
  tea: TextureKey.CropTea,
  herb: TextureKey.CropHerb,
  flower: TextureKey.CropFlower,
  clover: TextureKey.CropClover
};

export const ANIMAL_TEXTURE: Record<string, string> = {
  chicken: TextureKey.AnimalChicken,
  duck: TextureKey.AnimalDuck,
  goose: TextureKey.AnimalGoose,
  cow: TextureKey.AnimalCow,
  sheep: TextureKey.AnimalSheep,
  pig: TextureKey.AnimalPig,
  goat: TextureKey.AnimalGoat,
  bee: TextureKey.AnimalBee,
  fish: TextureKey.AnimalFish
};

export const RESOURCE_TEXTURE: Record<string, string> = {
  tree_oak: TextureKey.TreeOak,
  tree_pine: TextureKey.TreePine,
  tree_willow: TextureKey.TreeWillow,
  tree_apple: TextureKey.TreeFruitApple,
  tree_pear: TextureKey.TreeFruitPear,
  bush_berry: TextureKey.BushBerry,
  rock: TextureKey.RockNode,
  stone: TextureKey.StoneNode,
  grass_tuft: TextureKey.GrassTuft,
  reed: TextureKey.Reed,
  flower_wild: TextureKey.FlowerWild
};

export const BUILDING_TEXTURE: Record<string, string> = {
  player_hut: TextureKey.BuildingHut,
  house: TextureKey.BuildingHouse,
  stone_house: TextureKey.BuildingStoneHouse,
  chicken_coop: TextureKey.BuildingCoop,
  barn: TextureKey.BuildingBarn,
  greenhouse: TextureKey.BuildingGreenhouse,
  warehouse: TextureKey.BuildingWarehouse,
  well: TextureKey.BuildingWell,
  water_tower: TextureKey.BuildingWaterTower,
  reservoir: TextureKey.BuildingReservoir,
  compost_bin: TextureKey.BuildingCompost,
  workbench: TextureKey.BuildingWorkbench,
  kitchen: TextureKey.BuildingKitchen,
  sawmill: TextureKey.BuildingSawmill,
  market_stall: TextureKey.BuildingMarket,
  research_station: TextureKey.BuildingResearch,
  solar_panel: TextureKey.BuildingSolar,
  wind_turbine: TextureKey.BuildingWindmill,
  water_mill: TextureKey.BuildingWaterwheel,
  fish_pond: TextureKey.BuildingFishPond,
  bee_farm: TextureKey.BuildingBeeFarm,
  forest_reserve: TextureKey.BuildingForestReserve,
  park: TextureKey.BuildingPark,
  animal_corral: TextureKey.BuildingCorral,
  stamp_mill: TextureKey.BuildingStamp,
  duck_pond: TextureKey.BuildingDuckPond,
  sheep_pen: TextureKey.BuildingSheepPen,
  pigsty: TextureKey.BuildingPigsty,
  smithy: TextureKey.BuildingSmithy,
  generator: TextureKey.BuildingGenerator,
  biomass_plant: TextureKey.BuildingBiomass,
  battery_bank: TextureKey.BuildingBattery,
  sewage_plant: TextureKey.BuildingSewage,
  school: TextureKey.BuildingSchool,
  lab: TextureKey.BuildingLab,
  road_dirt: TextureKey.BuildingRoadDirt,
  road_stone: TextureKey.BuildingRoadStone
};

/** 由注册表推导：art 模块必须覆盖的全部 key */
export function allRequiredKeys(): string[] {
  const set = new Set<string>(Object.values(TextureKey) as string[]);
  return [...set];
}
