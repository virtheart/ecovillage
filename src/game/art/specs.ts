import type { SpriteSpec } from './TextureKeys';
import { TextureKey } from './TextureKeys';

export type SpriteKind =
  | 'terrain'
  | 'resource'
  | 'crop'
  | 'animal'
  | 'character'
  | 'building'
  | 'fx'
  | 'icon';

export interface ArtSpec extends SpriteSpec {
  kind: SpriteKind;
  /** 传给 draw 层的形态标识（如 'oak' / 'wheat' / 'chicken' / 'hut'） */
  variant: string;
}

/** 地块边长，与 constants.TILE_SIZE 一致；此处独立定义避免 art 层依赖游戏常量 */
export const TILE = 32;
/** 3/4 视角下实体允许向上溢出地块的基准画布 */
export const ENTITY = 48;

/** 方向顺序：0=down 1=left 2=right 3=up，玩家/NPC 帧号 = dir * PLAYER_DIR_FRAMES + step */
export const PLAYER_DIR_FRAMES = 4;
export const PLAYER_FACING = { down: 0, left: 1, right: 2, up: 3 } as const;

export function playerFrame(facing: string, step: number): number {
  const dir = PLAYER_FACING[facing as keyof typeof PLAYER_FACING] ?? 0;
  return dir * PLAYER_DIR_FRAMES + (step % PLAYER_DIR_FRAMES);
}

export function frameKey(key: string, frame: number): string {
  return frame <= 0 ? key : `${key}_${frame}`;
}

export function missingKeys(required: readonly string[], produced: readonly string[]): string[] {
  const have = new Set(produced);
  return [...new Set(required)].filter((k) => !have.has(k));
}

const t = (key: string, variant: string, width = TILE, height = TILE): ArtSpec => ({
  key,
  variant,
  kind: 'terrain',
  width,
  height,
  frames: 1,
  transparent: false,
  anchorY: 0.5
});

const e = (
  key: string,
  variant: string,
  kind: SpriteKind,
  width: number,
  height: number,
  frames = 1,
  anchorY = 1
): ArtSpec => ({ key, variant, kind, width, height, frames, transparent: true, anchorY });

function terrainSpecs(): ArtSpec[] {
  return [
    t(TextureKey.TerrainGrass, 'grass'),
    t(TextureKey.TerrainDirt, 'dirt'),
    t(TextureKey.TerrainForestGround, 'forest'),
    t(TextureKey.TerrainDeepForestGround, 'deepForest'),
    t(TextureKey.TerrainRiver, 'river'),
    t(TextureKey.TerrainLake, 'lake'),
    t(TextureKey.TerrainBeach, 'beach'),
    t(TextureKey.TerrainMountain, 'mountain'),
    t(TextureKey.TerrainRock, 'rock'),
    t(TextureKey.TerrainWetland, 'wetland'),
    t(TextureKey.TerrainFarmlandDry, 'farmlandDry'),
    t(TextureKey.TerrainFarmlandWet, 'farmlandWet'),
    t(TextureKey.TerrainRoadDirt, 'roadDirt'),
    t(TextureKey.TerrainRoadStone, 'roadStone'),
    t(TextureKey.TerrainVillage, 'village')
  ];
}

function resourceSpecs(): ArtSpec[] {
  return [
    // 画布一律正方形：EntityView 会 setDisplaySize(TILE, TILE)，正方形才不会被非等比压扁
    e(TextureKey.TreeOak, 'oak', 'resource', 64, 64, 4),
    e(TextureKey.TreePine, 'pine', 'resource', 56, 56, 4),
    e(TextureKey.TreeWillow, 'willow', 'resource', 64, 64, 4),
    e(TextureKey.TreeFruitApple, 'apple', 'resource', 56, 56, 4),
    e(TextureKey.TreeFruitPear, 'pear', 'resource', 56, 56, 4),
    e(TextureKey.BushBerry, 'berryBush', 'resource', 40, 40, 4),
    e(TextureKey.RockNode, 'rock', 'resource', 32, 32, 1, 0.9),
    e(TextureKey.StoneNode, 'stone', 'resource', 40, 40, 1, 0.9),
    e(TextureKey.GrassTuft, 'grassTuft', 'resource', 32, 32, 4, 0.95),
    e(TextureKey.Sapling, 'sapling', 'resource', 32, 32, 4),
    e(TextureKey.Reed, 'reed', 'resource', 32, 32, 4),
    e(TextureKey.FlowerWild, 'flower', 'resource', 32, 32, 4, 0.95)
  ];
}

const CROP_FRAMES = 6;
/** key 与作物 id 必须与 TextureKeys.CROP_TEXTURE 同步，这里显式列举以免拼串漂移 */
const CROP_KEYS: ReadonlyArray<readonly [string, string]> = [
  [TextureKey.CropWheat, 'wheat'],
  [TextureKey.CropCorn, 'corn'],
  [TextureKey.CropRice, 'rice'],
  [TextureKey.CropCarrot, 'carrot'],
  [TextureKey.CropPotato, 'potato'],
  [TextureKey.CropTomato, 'tomato'],
  [TextureKey.CropCabbage, 'cabbage'],
  [TextureKey.CropPumpkin, 'pumpkin'],
  [TextureKey.CropOnion, 'onion'],
  [TextureKey.CropStrawberry, 'strawberry'],
  [TextureKey.CropGrape, 'grape'],
  [TextureKey.CropCotton, 'cotton'],
  [TextureKey.CropTea, 'tea'],
  [TextureKey.CropHerb, 'herb'],
  [TextureKey.CropFlower, 'flower'],
  [TextureKey.CropClover, 'clover']
];

function cropSpecs(): ArtSpec[] {
  return CROP_KEYS.map(([key, id]) => e(key, id, 'crop', ENTITY, ENTITY, CROP_FRAMES));
}

function playerSpecs(): ArtSpec[] {
  // 两个 key 都用 dir*4+step 的 16 帧索引：PlayerView 静止时也按 playerFrame(facing, 0) 取图，
  // 若 idle 只有 4 帧会取到 idle_4/8/12 而回退成"永远朝下"。
  const total = PLAYER_DIR_FRAMES * PLAYER_DIR_FRAMES;
  return [
    e(TextureKey.PlayerIdle, 'playerIdle', 'character', ENTITY, ENTITY, total),
    e(TextureKey.PlayerWalk, 'playerWalk', 'character', ENTITY, ENTITY, total)
  ];
}

function animalSpecs(): ArtSpec[] {
  return [
    e(TextureKey.AnimalChicken, 'chicken', 'animal', 40, 40, 4),
    e(TextureKey.AnimalDuck, 'duck', 'animal', 40, 40, 4),
    e(TextureKey.AnimalGoose, 'goose', 'animal', 44, 44, 4),
    e(TextureKey.AnimalCow, 'cow', 'animal', 56, 56, 4),
    e(TextureKey.AnimalSheep, 'sheep', 'animal', 48, 48, 4),
    e(TextureKey.AnimalPig, 'pig', 'animal', 48, 48, 4),
    e(TextureKey.AnimalGoat, 'goat', 'animal', 48, 48, 4),
    e(TextureKey.AnimalBee, 'bee', 'animal', 24, 24, 4, 0.5),
    e(TextureKey.AnimalFish, 'fish', 'animal', 32, 32, 4, 0.5)
  ];
}

function npcSpecs(): ArtSpec[] {
  return [
    e(TextureKey.NpcFarmer, 'farmer', 'character', ENTITY, ENTITY, 2),
    e(TextureKey.NpcMerchant, 'merchant', 'character', ENTITY, ENTITY, 2)
  ];
}

/* 建筑画布 = 占地 width*TILE x 占地 height*TILE，与 EntityView.setDisplaySize 完全等比；
   想屋身向上溢出需渲染端改用贴图自然高度（origin 0.5,1），届时只改这张尺寸表即可。
   顺序与 data/buildings.ts 的 width/height 对齐。 */
function buildingSpecs(): ArtSpec[] {
  const b = (key: string, variant: string, tilesW: number, tilesH: number, frames = 1): ArtSpec =>
    e(key, variant, 'building', tilesW * TILE, tilesH * TILE, frames);
  return [
    b(TextureKey.BuildingHut, 'hut', 2, 2),
    b(TextureKey.BuildingHouse, 'house', 3, 2),
    b(TextureKey.BuildingStoneHouse, 'stoneHouse', 3, 3),
    b(TextureKey.BuildingCoop, 'coop', 2, 2),
    b(TextureKey.BuildingBarn, 'barn', 3, 2),
    b(TextureKey.BuildingGreenhouse, 'greenhouse', 3, 2),
    b(TextureKey.BuildingWarehouse, 'warehouse', 3, 2),
    b(TextureKey.BuildingWell, 'well', 1, 1),
    b(TextureKey.BuildingWaterTower, 'waterTower', 1, 2),
    b(TextureKey.BuildingReservoir, 'reservoir', 3, 3),
    b(TextureKey.BuildingCompost, 'compost', 1, 1),
    b(TextureKey.BuildingWorkbench, 'workbench', 2, 1),
    b(TextureKey.BuildingKitchen, 'kitchen', 2, 2),
    b(TextureKey.BuildingSawmill, 'sawmill', 3, 2),
    b(TextureKey.BuildingMarket, 'market', 2, 1),
    b(TextureKey.BuildingResearch, 'research', 2, 2),
    b(TextureKey.BuildingSolar, 'solar', 2, 1),
    b(TextureKey.BuildingWindmill, 'windmill', 2, 2, 4),
    b(TextureKey.BuildingWaterwheel, 'waterwheel', 2, 2, 4),
    b(TextureKey.BuildingFishPond, 'fishPond', 4, 3),
    b(TextureKey.BuildingBeeFarm, 'beeFarm', 1, 2),
    b(TextureKey.BuildingForestReserve, 'forestReserve', 4, 3),
    b(TextureKey.BuildingPark, 'park', 2, 2),
    b(TextureKey.BuildingCorral, 'corral', 3, 3),
    b(TextureKey.BuildingStamp, 'stamp', 2, 2),
    b(TextureKey.BuildingDuckPond, 'duckPond', 3, 2),
    b(TextureKey.BuildingSheepPen, 'sheepPen', 3, 2),
    b(TextureKey.BuildingPigsty, 'pigsty', 2, 2),
    // EntityView.syncBuildings 恒取 frame 0，所以建筑一律 1 帧（多帧只会白烘）
    b(TextureKey.BuildingSmithy, 'smithy', 2, 2),
    // §21 能源机组 / §19 污水回用 / §25 文教 / §30 科研：都是静态机组与房屋，无旋转部件 → 1 帧
    b(TextureKey.BuildingGenerator, 'generator', 2, 2),
    b(TextureKey.BuildingBiomass, 'biomassPlant', 2, 2),
    b(TextureKey.BuildingBattery, 'batteryBank', 1, 2),
    b(TextureKey.BuildingSewage, 'sewagePlant', 2, 2),
    b(TextureKey.BuildingSchool, 'school', 2, 2),
    b(TextureKey.BuildingLab, 'lab', 2, 2),
    b(TextureKey.BuildingRoadDirt, 'roadDirtTile', 1, 1),
    b(TextureKey.BuildingRoadStone, 'roadStoneTile', 1, 1)
  ];
}

function fxSpecs(): ArtSpec[] {
  return [
    e(TextureKey.IconCoin, 'coin', 'icon', TILE, TILE, 1, 0.5),
    e(TextureKey.IconEnergy, 'energy', 'icon', TILE, TILE, 1, 0.5),
    e(TextureKey.IconWater, 'water', 'icon', TILE, TILE, 1, 0.5),
    e(TextureKey.IconLeaf, 'leaf', 'icon', TILE, TILE, 1, 0.5),
    e(TextureKey.Highlight, 'highlight', 'fx', TILE, TILE, 1, 0.5),
    e(TextureKey.GhostValid, 'ghostValid', 'fx', TILE, TILE, 1, 0.5),
    e(TextureKey.GhostInvalid, 'ghostInvalid', 'fx', TILE, TILE, 1, 0.5),
    e(TextureKey.Shadow, 'shadow', 'fx', 48, 24, 1, 0.5),
    e(TextureKey.RainDrop, 'rainDrop', 'fx', 8, 24, 1, 0.5),
    e(TextureKey.SnowFlake, 'snowFlake', 'fx', 12, 12, 1, 0.5),
    e(TextureKey.ParticleLeaf, 'leafParticle', 'fx', 16, 16, 4, 0.5),
    e(TextureKey.DayNightTint, 'dayNight', 'fx', 64, 64, 1, 0.5)
  ];
}

const ALL: ArtSpec[] = [
  ...terrainSpecs(),
  ...resourceSpecs(),
  ...cropSpecs(),
  ...playerSpecs(),
  ...animalSpecs(),
  ...npcSpecs(),
  ...buildingSpecs(),
  ...fxSpecs()
];

export const SPECS: Record<string, ArtSpec> = {};
for (const spec of ALL) {
  SPECS[spec.key] = spec;
}

export const DRAW_VARIANTS: Record<SpriteKind, string[]> = ALL.reduce(
  (acc, spec) => {
    if (!acc[spec.kind].includes(spec.variant)) {
      acc[spec.kind].push(spec.variant);
    }
    return acc;
  },
  { terrain: [], resource: [], crop: [], animal: [], character: [], building: [], fx: [], icon: [] } as Record<SpriteKind, string[]>
);
