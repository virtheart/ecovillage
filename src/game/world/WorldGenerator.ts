// AGENTS.md §5 地图 / §6 地块 / §57 MVP：确定性世界生成（同种子 = 同世界）
import { REGION_SIZE_TILES, WORLD_TILE_H, WORLD_TILE_W } from '../constants';
import { type RegionType, TerrainType } from '../types';
import { Rng, clamp01 } from '../../utils/math';
import { World, computeSoilHealth } from './World';

export interface GeneratedWorld {
  world: World;
  spawn: { tx: number; ty: number };
  villageCenter: { tx: number; ty: number };
}

export interface ResourceSeed {
  defId: string;
  tx: number;
  ty: number;
  hits: number;
}

const REGIONS_X = Math.ceil(WORLD_TILE_W / REGION_SIZE_TILES);
const REGIONS_Y = Math.ceil(WORLD_TILE_H / REGION_SIZE_TILES);

/** 4x4 Region 模板（§5）：山在北、湖在东南、村庄居中、沼泽在南 */
const REGION_TEMPLATE: RegionType[] = [
  'mountain', 'mountain', 'grassland', 'forest',
  'forest', 'grassland', 'forest', 'grassland',
  'grassland', 'village', 'farmland', 'lake',
  'swamp', 'swamp', 'grassland', 'industrial'
];

const REGION_NAME_PREFIX: Record<RegionType, string> = {
  grassland: 'Meadow',
  forest: 'Old Wood',
  river: 'River Vale',
  lake: 'Mirror Lake',
  mountain: 'North Ridge',
  swamp: 'Green Marsh',
  farmland: 'Loam Flats',
  village: 'Home Clearing',
  industrial: 'Stone Yard'
};

/** 整数 hash 噪声：同 (x,y,scale,seed) 永远同值，保证世界可复现 */
function makeNoise(seed: number): (x: number, y: number, scale: number) => number {
  const lattice = (ix: number, iy: number): number => {
    let h = (ix * 374761393 + iy * 668265263 + seed * 2654435761) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
  };
  return (x, y, scale) => {
    const gx = x / scale;
    const gy = y / scale;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    // 平滑插值让地形连片而不是噪声盐粒
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = lattice(x0, y0);
    const n10 = lattice(x0 + 1, y0);
    const n01 = lattice(x0, y0 + 1);
    const n11 = lattice(x0 + 1, y0 + 1);
    return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
  };
}

interface SoilPreset {
  fertility: number;
  moisture: number;
  organicMatter: number;
  ph: number;
  pollution: number;
  microbes: number;
  biodiversity: number;
}

const SOIL_PRESETS: Record<string, SoilPreset> = {
  deepForest: { fertility: 0.8, moisture: 0.55, organicMatter: 0.75, ph: 0.55, pollution: 0, microbes: 0.65, biodiversity: 0.85 },
  forest: { fertility: 0.7, moisture: 0.5, organicMatter: 0.62, ph: 0.55, pollution: 0, microbes: 0.6, biodiversity: 0.7 },
  grass: { fertility: 0.5, moisture: 0.42, organicMatter: 0.4, ph: 0.55, pollution: 0, microbes: 0.45, biodiversity: 0.45 },
  dirt: { fertility: 0.42, moisture: 0.35, organicMatter: 0.3, ph: 0.5, pollution: 0, microbes: 0.35, biodiversity: 0.32 },
  farmland: { fertility: 0.65, moisture: 0.45, organicMatter: 0.45, ph: 0.55, pollution: 0, microbes: 0.5, biodiversity: 0.35 },
  wetland: { fertility: 0.55, moisture: 0.9, organicMatter: 0.6, ph: 0.48, pollution: 0.02, microbes: 0.6, biodiversity: 0.62 },
  beach: { fertility: 0.3, moisture: 0.55, organicMatter: 0.2, ph: 0.5, pollution: 0, microbes: 0.25, biodiversity: 0.4 },
  mountain: { fertility: 0.15, moisture: 0.25, organicMatter: 0.1, ph: 0.4, pollution: 0, microbes: 0.1, biodiversity: 0.15 },
  rock: { fertility: 0.18, moisture: 0.25, organicMatter: 0.1, ph: 0.42, pollution: 0, microbes: 0.12, biodiversity: 0.2 },
  water: { fertility: 0.3, moisture: 1, organicMatter: 0.3, ph: 0.55, pollution: 0.02, microbes: 0.4, biodiversity: 0.5 },
  village: { fertility: 0.52, moisture: 0.42, organicMatter: 0.4, ph: 0.55, pollution: 0, microbes: 0.42, biodiversity: 0.4 }
};

function applyPreset(world: World, tx: number, ty: number, preset: SoilPreset, rng: Rng): void {
  const tile = world.tileAt(tx, ty);
  const jitter = (): number => rng.range(-0.05, 0.05);
  tile.soil.fertility = clamp01(preset.fertility + jitter());
  tile.soil.moisture = clamp01(preset.moisture + jitter());
  tile.soil.organicMatter = clamp01(preset.organicMatter + jitter());
  tile.soil.ph = clamp01(preset.ph + jitter() * 0.5);
  tile.soil.pollution = clamp01(preset.pollution);
  tile.soil.microbes = clamp01(preset.microbes + jitter());
  tile.soil.health = computeSoilHealth(tile.soil);
  tile.biodiversity = clamp01(preset.biodiversity + jitter());
}

function regionAtGrid(rx: number, ry: number): RegionType {
  return REGION_TEMPLATE[ry * REGIONS_X + rx] ?? 'grassland';
}

function paintRegions(world: World, rng: Rng, noise: (x: number, y: number, s: number) => number): void {
  for (let ry = 0; ry < REGIONS_Y; ry++) {
    for (let rx = 0; rx < REGIONS_X; rx++) {
      const type = regionAtGrid(rx, ry);
      world.setRegionType(
        rx * REGION_SIZE_TILES + 1,
        ry * REGION_SIZE_TILES + 1,
        type,
        `${REGION_NAME_PREFIX[type]} ${ry * REGIONS_X + rx}`
      );
    }
  }

  world.forEachTile((tile, tx, ty) => {
    const type = regionAtGrid(Math.floor(tx / REGION_SIZE_TILES), Math.floor(ty / REGION_SIZE_TILES));
    const n = noise(tx, ty, 6);
    const n2 = noise(tx + 137, ty + 411, 10);
    let terrain: TerrainType = TerrainType.Grass;
    let preset: SoilPreset = SOIL_PRESETS.grass!;
    switch (type) {
      case 'mountain':
        if (n > 0.42) {
          terrain = TerrainType.Mountain;
          preset = SOIL_PRESETS.mountain!;
        } else if (n > 0.3) {
          terrain = TerrainType.Rock;
          preset = SOIL_PRESETS.rock!;
        } else {
          terrain = TerrainType.Grass;
          preset = SOIL_PRESETS.grass!;
        }
        break;
      case 'forest':
        if (n > 0.62) {
          terrain = TerrainType.DeepForest;
          preset = SOIL_PRESETS.deepForest!;
        } else if (n > 0.38) {
          terrain = TerrainType.Forest;
          preset = SOIL_PRESETS.forest!;
        } else {
          terrain = TerrainType.Grass;
          preset = SOIL_PRESETS.grass!;
        }
        break;
      case 'swamp':
        if (n > 0.45) {
          terrain = TerrainType.Wetland;
          preset = SOIL_PRESETS.wetland!;
        } else {
          terrain = TerrainType.Grass;
          preset = SOIL_PRESETS.grass!;
        }
        break;
      case 'farmland':
        terrain = n2 > 0.7 ? TerrainType.Dirt : TerrainType.Grass;
        preset = SOIL_PRESETS.farmland!;
        break;
      case 'industrial':
        if (n > 0.66) {
          terrain = TerrainType.Rock;
          preset = SOIL_PRESETS.rock!;
        } else {
          terrain = n2 > 0.55 ? TerrainType.Dirt : TerrainType.Grass;
          preset = terrain === TerrainType.Dirt ? SOIL_PRESETS.dirt! : SOIL_PRESETS.grass!;
        }
        break;
      case 'village':
        terrain = n2 > 0.82 ? TerrainType.Dirt : TerrainType.Grass;
        preset = SOIL_PRESETS.village!;
        break;
      case 'lake':
        terrain = n2 > 0.85 ? TerrainType.Dirt : TerrainType.Grass;
        preset = SOIL_PRESETS.grass!;
        break;
      default:
        terrain = n2 > 0.85 ? TerrainType.Dirt : TerrainType.Grass;
        preset = terrain === TerrainType.Dirt ? SOIL_PRESETS.dirt! : SOIL_PRESETS.grass!;
    }
    world.setTerrain(tx, ty, terrain);
    applyPreset(world, tx, ty, preset, rng);
    // 山地高、湖沼低：用区域纬度带 + 噪声近似气温
    tile.temperature = 17 - (ty / WORLD_TILE_H) * 6 - (terrain === TerrainType.Mountain ? 8 : 0) + rng.range(-1, 1);
  });
}

/** 湖：region(3,2) 中心椭圆，噪声扰动边缘 */
const LAKE_CENTER = { tx: 3 * REGION_SIZE_TILES + 12, ty: 2 * REGION_SIZE_TILES + 12 };

function isInsideLake(tx: number, ty: number, noise: (x: number, y: number, s: number) => number): boolean {
  const dx = (tx - LAKE_CENTER.tx) / 8;
  const dy = (ty - LAKE_CENTER.ty) / 6;
  return dx * dx + dy * dy < 0.75 + noise(tx, ty, 5) * 0.5;
}

function carveLake(world: World, noise: (x: number, y: number, s: number) => number, rng: Rng): void {
  world.forEachTile((_tile, tx, ty) => {
    if (isInsideLake(tx, ty, noise)) {
      world.setTerrain(tx, ty, TerrainType.Lake);
      applyPreset(world, tx, ty, SOIL_PRESETS.water!, rng);
    }
  });
}

/** 河：从北侧山地出口蜿蜒流入湖（§5 一条主水路，确定性随机行走） */
function carveRiver(world: World, noise: (x: number, y: number, s: number) => number, rng: Rng): void {
  let x = 2 * REGION_SIZE_TILES + 4;
  let y = REGION_SIZE_TILES - 4;
  const steps = 400;
  for (let i = 0; i < steps; i++) {
    world.setTerrain(x, y, TerrainType.River);
    applyPreset(world, x, y, SOIL_PRESETS.water!, rng);
    if (isInsideLake(x + 1, y, noise)) break;
    const dx = LAKE_CENTER.tx - x;
    const dy = LAKE_CENTER.ty - y;
    // 主轴推进 + 25% 概率横向摆动，制造蜿蜒
    if (Math.abs(dx) > Math.abs(dy)) {
      x += Math.sign(dx);
      if (rng.chance(0.25)) y += rng.chance(0.5) ? 1 : -1;
    } else {
      y += Math.sign(dy) || 1;
      if (rng.chance(0.25)) x += rng.chance(0.5) ? 1 : -1;
    }
    x = Math.max(1, Math.min(WORLD_TILE_W - 2, x));
    y = Math.max(1, Math.min(WORLD_TILE_H - 2, y));
  }
}

/** 水岸接触带：邻水的草地/泥地变沙滩，沙滩外侧低洼处变湿地（§19 水循环界面） */
function paintWaterfront(world: World, rng: Rng): void {
  const updates: { tx: number; ty: number; terrain: TerrainType }[] = [];
  world.forEachTile((tile, tx, ty) => {
    if (tile.terrainType !== TerrainType.River && tile.terrainType !== TerrainType.Lake) return;
    const neighbors = [
      world.getTile(tx + 1, ty),
      world.getTile(tx - 1, ty),
      world.getTile(tx, ty + 1),
      world.getTile(tx, ty - 1)
    ];
    for (const n of neighbors) {
      if (!n) continue;
      if (n.terrainType === TerrainType.Grass) {
        updates.push({ tx: n.x, ty: n.y, terrain: rng.chance(0.35) ? TerrainType.Wetland : TerrainType.Beach });
      }
    }
  });
  for (const u of updates) {
    world.setTerrain(u.tx, u.ty, u.terrain);
    applyPreset(world, u.tx, u.ty, u.terrain === TerrainType.Wetland ? SOIL_PRESETS.wetland! : SOIL_PRESETS.beach!, rng);
  }
  // 距水 2 tile 内的陆地土壤增湿
  world.forEachTile((tile, tx, ty) => {
    if (tile.terrainType === TerrainType.River || tile.terrainType === TerrainType.Lake) return;
    const near = world.tilesInRadius(tx, ty, 2).some((t) => t.terrainType === TerrainType.River || t.terrainType === TerrainType.Lake);
    if (near) {
      tile.soil.moisture = clamp01(tile.soil.moisture + 0.15);
      tile.soil.health = computeSoilHealth(tile.soil);
    }
  });
}

function findVillageCenter(world: World): { tx: number; ty: number } {
  // 村庄 Region 中心附近找第一块四周开阔的草地
  const base = { tx: 1 * REGION_SIZE_TILES + 12, ty: 2 * REGION_SIZE_TILES + 12 };
  for (let r = 0; r < 10; r++) {
    const tx = base.tx + (r % 5) - 2;
    const ty = base.ty + Math.floor(r / 5) - 2;
    const tiles = world.tilesInRadius(tx, ty, 3);
    if (tiles.length > 20 && tiles.every((t) => world.isBuildable(t.x, t.y))) return { tx, ty };
  }
  return base;
}

function findSpawn(world: World, villageCenter: { tx: number; ty: number }): { tx: number; ty: number } {
  for (let r = 0; r < 6; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const tx = villageCenter.tx + dx;
        const ty = villageCenter.ty + dy;
        const tile = world.getTile(tx, ty);
        if (tile && world.isWalkable(tx, ty) && !tile.hasWater) return { tx, ty };
      }
    }
  }
  return villageCenter;
}

export function generateWorld(seed: number): GeneratedWorld {
  const world = new World(WORLD_TILE_W, WORLD_TILE_H, seed, REGION_SIZE_TILES);
  const rng = new Rng(seed);
  const noise = makeNoise(seed);
  paintRegions(world, rng, noise);
  carveLake(world, noise, rng);
  carveRiver(world, noise, rng);
  paintWaterfront(world, rng);
  // 村庄中心再清一次草地核心（防被河/湖切到）
  const villageCenter = findVillageCenter(world);
  for (const tile of world.tilesInRadius(villageCenter.tx, villageCenter.ty, 3)) {
    if (tile.terrainType === TerrainType.River || tile.terrainType === TerrainType.Lake) continue;
    if (tile.terrainType === TerrainType.Mountain) world.setTerrain(tile.x, tile.y, TerrainType.Grass);
    if (world.isBuildable(tile.x, tile.y)) {
      tile.terrainType = rng.chance(0.15) ? TerrainType.Dirt : TerrainType.Grass;
      applyPreset(world, tile.x, tile.y, tile.terrainType === TerrainType.Dirt ? SOIL_PRESETS.dirt! : SOIL_PRESETS.village!, rng);
    }
  }
  const spawn = findSpawn(world, villageCenter);
  return { world, spawn, villageCenter };
}

const TREE_HITS = 5;
const ROCK_HITS = 4;
const STONE_HITS = 3;
const SMALL_HITS = 1;

/**
 * 资源节点播种（只返回种子数据，实体由玩法侧创建）。
 * 保证村庄边缘 8 tile 内 >=12 树 + >=6 石：先按生态规则撒全图，再在缺口处强制补种。
 */
export function seedResourceNodes(world: World, rng: Rng): ResourceSeed[] {
  const seeds: ResourceSeed[] = [];
  const placed = new Set<number>();
  const village = world.regions().find((r) => r.type === 'village');
  const vCenter = village
    ? { tx: village.tx + Math.floor(village.tw / 2), ty: village.ty + Math.floor(village.th / 2) }
    : { tx: Math.floor(world.width / 2), ty: Math.floor(world.height / 2) };

  const place = (defId: string, tx: number, ty: number, hits: number): boolean => {
    const index = world.indexOf(tx, ty);
    if (placed.has(index)) return false;
    // 资源节点要按"可通行且未被占"放置，不能用 isBuildable：岩地不在 BUILDABLE_TERRAIN 里，
    // 而岩粒（iron_ore/coal 的唯一来源）恰恰只长在岩地上——用 isBuildable 会让它一颗都放不出来。
    if (!world.isWalkable(tx, ty) || world.isOccupied(tx, ty)) return false;
    placed.add(index);
    seeds.push({ defId, tx, ty, hits });
    return true;
  };

  world.forEachTile((tile, tx, ty) => {
    const nearWater = world.tilesInRadius(tx, ty, 1).some((t) => t.terrainType === TerrainType.River || t.terrainType === TerrainType.Lake);
    switch (tile.terrainType) {
      case TerrainType.DeepForest:
        if (rng.chance(0.8)) place(rng.chance(0.65) ? 'tree_oak' : 'tree_pine', tx, ty, TREE_HITS);
        else if (rng.chance(0.1)) place('bush_berry', tx, ty, 2);
        break;
      case TerrainType.Forest:
        if (rng.chance(0.6)) {
          const pick = rng.pick(['tree_oak', 'tree_oak', 'tree_pine', 'tree_apple', 'tree_pear'] as const);
          place(pick, tx, ty, TREE_HITS);
        } else if (rng.chance(0.15)) place('bush_berry', tx, ty, 2);
        break;
      case TerrainType.Wetland:
        if (rng.chance(nearWater ? 0.4 : 0.15)) place(nearWater ? 'reed' : 'tree_willow', tx, ty, nearWater ? SMALL_HITS : TREE_HITS);
        break;
      case TerrainType.Beach:
        if (nearWater && rng.chance(0.25)) place('tree_willow', tx, ty, TREE_HITS);
        break;
      case TerrainType.Rock:
        if (rng.chance(0.5)) place('rock', tx, ty, ROCK_HITS);
        break;
      case TerrainType.Grass: {
        if (nearWater && rng.chance(0.06)) place('reed', tx, ty, SMALL_HITS);
        else if (rng.chance(0.05)) place('flower_wild', tx, ty, SMALL_HITS);
        else if (rng.chance(0.08)) place('grass_tuft', tx, ty, SMALL_HITS);
        else if (rng.chance(0.02)) place('stone', tx, ty, STONE_HITS);
        break;
      }
      case TerrainType.Dirt:
        if (rng.chance(0.08)) place('stone', tx, ty, STONE_HITS);
        break;
      default:
        break;
    }
  });

  // 开局保底：村庄 8 tile 环带内补足 12 树 + 6 石（§57 玩家 30 秒内有活干）
  const ring = world
    .tilesInRadius(vCenter.tx, vCenter.ty, 8)
    .filter((t) => Math.max(Math.abs(t.x - vCenter.tx), Math.abs(t.y - vCenter.ty)) >= 5)
    .sort((a, b) => world.indexOf(a.x, a.y) - world.indexOf(b.x, b.y));
  let trees = seeds.filter((s) => s.defId.startsWith('tree_') && Math.hypot(s.tx - vCenter.tx, s.ty - vCenter.ty) <= 8).length;
  let stones = seeds.filter((s) => (s.defId === 'rock' || s.defId === 'stone') && Math.hypot(s.tx - vCenter.tx, s.ty - vCenter.ty) <= 8).length;
  for (const tile of ring) {
    if (trees < 12) {
      if (place(tile.biodiversity > 0.5 ? 'tree_oak' : 'tree_pine', tile.x, tile.y, TREE_HITS)) trees++;
    }
  }
  for (const tile of ring) {
    if (stones < 6) {
      if (place(tile.terrainType === TerrainType.Rock ? 'rock' : 'stone', tile.x, tile.y, tile.terrainType === TerrainType.Rock ? ROCK_HITS : STONE_HITS)) stones++;
    }
  }
  return seeds;
}
