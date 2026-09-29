// AGENTS.md §6 地块 / §5 地图：tile 网格的唯一真相源（行优先扁平数组）
import {
  BLOCKING_TERRAIN,
  BUILDABLE_TERRAIN,
  type RegionInfo,
  type RegionType,
  type SerializedTile,
  type SoilProfile,
  TerrainType,
  type Tile,
  type TileOccupancy
} from '../types';
import { clamp01 } from '../../utils/math';

/** 0..1 土壤综合健康度：肥力/有机质/微生物加权，污染反向惩罚（§13） */
export function computeSoilHealth(s: SoilProfile): number {
  return clamp01(
    0.3 * s.fertility + 0.25 * s.organicMatter + 0.25 * s.microbes + 0.14 - 0.55 * s.pollution
  );
}

const OCCUPANCY_KINDS: readonly TileOccupancy['kind'][] = ['plant', 'building', 'resource'];

const TERRAIN_BY_VALUE = new Map<string, TerrainType>(Object.values(TerrainType).map((t) => [t, t]));

function defaultSoil(): SoilProfile {
  return {
    fertility: 0.45,
    moisture: 0.4,
    organicMatter: 0.35,
    ph: 0.55,
    health: 0,
    pollution: 0,
    microbes: 0.4
  };
}

function defaultTile(x: number, y: number, region: number): Tile {
  const soil = defaultSoil();
  soil.health = computeSoilHealth(soil);
  return {
    x,
    y,
    terrainType: TerrainType.Grass,
    occupancy: null,
    soil,
    temperature: 15,
    biodiversity: 0.4,
    hasWater: false,
    region
  };
}

export class World {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly tiles: Tile[];
  private readonly regionGrid: RegionInfo[];
  private readonly regionSize: number;
  private readonly regionsWide: number;
  private regionById = new Map<number, RegionInfo>();

  /** occupancy 真值存在 tile.occupancy 上，Map 只是 refId 反查索引（clearOccupancyRef 用） */
  private occupancyIndex = new Map<number, TileOccupancy>();

  constructor(width: number, height: number, seed: number, regionSize: number) {
    this.width = width;
    this.height = height;
    this.seed = seed;
    this.regionSize = Math.max(1, regionSize);
    this.regionsWide = Math.ceil(width / this.regionSize);
    const regionTall = Math.ceil(height / this.regionSize);
    this.regionGrid = [];
    for (let ry = 0; ry < regionTall; ry++) {
      for (let rx = 0; rx < this.regionsWide; rx++) {
        this.regionGrid.push({
          id: ry * this.regionsWide + rx,
          type: 'grassland',
          name: `Grassland ${ry * this.regionsWide + rx}`,
          tx: rx * this.regionSize,
          ty: ry * this.regionSize,
          tw: this.regionSize,
          th: this.regionSize
        });
      }
    }
    this.tiles = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        this.tiles.push(defaultTile(x, y, this.regionGridAt(x, y).id));
      }
    }
    for (const r of this.regionGrid) this.regionById.set(r.id, r);
  }

  private regionGridAt(tx: number, ty: number): RegionInfo {
    const rx = Math.floor(tx / this.regionSize);
    const ry = Math.floor(ty / this.regionSize);
    const region = this.regionGrid[ry * this.regionsWide + rx];
    if (!region) throw new Error(`region grid out of bounds: ${tx},${ty}`);
    return region;
  }

  indexOf(tx: number, ty: number): number {
    return ty * this.width + tx;
  }

  posOf(index: number): { tx: number; ty: number } {
    return { tx: index % this.width, ty: Math.floor(index / this.width) };
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }

  getTile(tx: number, ty: number): Tile | undefined {
    if (!this.inBounds(tx, ty)) return undefined;
    return this.tiles[ty * this.width + tx];
  }

  tileAt(tx: number, ty: number): Tile {
    const tile = this.getTile(tx, ty);
    if (!tile) throw new Error(`tile out of bounds: ${tx},${ty}`);
    return tile;
  }

  terrainAt(tx: number, ty: number): TerrainType | null {
    return this.getTile(tx, ty)?.terrainType ?? null;
  }

  setTerrain(tx: number, ty: number, next: TerrainType): void {
    const tile = this.getTile(tx, ty);
    if (!tile) return;
    tile.terrainType = next;
    if (next === TerrainType.River || next === TerrainType.Lake) tile.hasWater = true;
  }

  /** 供 WorldGenerator 给 Region 网格贴类型（§5） */
  setRegionType(tx: number, ty: number, type: RegionType, name: string): void {
    if (!this.inBounds(tx, ty)) return;
    const info = this.regionGridAt(tx, ty);
    info.type = type;
    info.name = name;
  }

  isWalkable(tx: number, ty: number): boolean {
    const tile = this.getTile(tx, ty);
    if (!tile) return false;
    if (BLOCKING_TERRAIN.includes(tile.terrainType)) return false;
    // 建筑占满整格时不可通行；资源节点与植物可穿行
    return !(tile.occupancy?.kind === 'building');
  }

  isBuildable(tx: number, ty: number): boolean {
    const tile = this.getTile(tx, ty);
    if (!tile) return false;
    if (!BUILDABLE_TERRAIN.includes(tile.terrainType)) return false;
    return tile.occupancy === null;
  }

  isOccupied(tx: number, ty: number): boolean {
    const tile = this.getTile(tx, ty);
    if (!tile) return false;
    return tile.occupancy !== null;
  }

  occupancyAt(tx: number, ty: number): TileOccupancy | null {
    return this.getTile(tx, ty)?.occupancy ?? null;
  }

  /**
   * 占位互斥（§23）：水/山等不可建设地形拒绝占位；同格已有不同 refId 时拒绝覆盖。
   * 传入 null 表示清除。玩法侧用 isOccupied/occupancyAt 判断是否成功。
   */
  setOccupancy(tx: number, ty: number, occ: TileOccupancy | null): void {
    const tile = this.getTile(tx, ty);
    if (!tile) return;
    const current = tile.occupancy;
    if (occ === null) {
      tile.occupancy = null;
      this.occupancyIndex.delete(this.indexOf(tx, ty));
      return;
    }
    if (current !== null && current.refId !== occ.refId) return;
    // 只有"能不能盖房子"才要求 BUILDABLE_TERRAIN（由 BuildingSystem.canPlace 把关）；
    // 资源节点/作物只要地面可通行就该能占位，否则岩粒（iron_ore 唯一来源）长在岩地上永远挂不上。
    if (current === null && !this.isWalkable(tx, ty)) return;
    tile.occupancy = occ;
    this.occupancyIndex.set(this.indexOf(tx, ty), occ);
  }

  clearOccupancyRef(refId: string): void {
    for (const [index, occ] of [...this.occupancyIndex]) {
      if (occ.refId === refId) {
        const tile = this.tiles[index];
        if (tile) tile.occupancy = null;
        this.occupancyIndex.delete(index);
      }
    }
  }

  regionAt(tx: number, ty: number): RegionInfo {
    const cx = Math.max(0, Math.min(tx, this.width - 1));
    const cy = Math.max(0, Math.min(ty, this.height - 1));
    return this.regionGridAt(cx, cy);
  }

  regions(): RegionInfo[] {
    return this.regionGrid.map((r) => ({ ...r }));
  }

  forEachTile(cb: (tile: Tile, tx: number, ty: number) => void): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const tile = this.tiles[y * this.width + x];
        if (tile) cb(tile, x, y);
      }
    }
  }

  tilesInRect(tx: number, ty: number, w: number, h: number): Tile[] {
    const out: Tile[] = [];
    for (let y = ty; y < ty + h; y++) {
      for (let x = tx; x < tx + w; x++) {
        const tile = this.getTile(x, y);
        if (tile) out.push(tile);
      }
    }
    return out;
  }

  tilesInRadius(tx: number, ty: number, radius: number): Tile[] {
    const out: Tile[] = [];
    const r2 = radius * radius;
    const minX = Math.max(0, Math.floor(tx - radius));
    const maxX = Math.min(this.width - 1, Math.ceil(tx + radius));
    const minY = Math.max(0, Math.floor(ty - radius));
    const maxY = Math.min(this.height - 1, Math.ceil(ty + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - tx;
        const dy = y - ty;
        if (dx * dx + dy * dy > r2) continue;
        const tile = this.tiles[y * this.width + x];
        if (tile) out.push(tile);
      }
    }
    return out;
  }

  countTerrain(t: TerrainType): number {
    let n = 0;
    for (const tile of this.tiles) if (tile.terrainType === t) n++;
    return n;
  }

  /** 只对可耕作/可建设地形取均值：水面与山体没有农业统计意义 */
  averageSoil(metric: keyof SoilProfile): number {
    let sum = 0;
    let n = 0;
    for (const tile of this.tiles) {
      if (!BUILDABLE_TERRAIN.includes(tile.terrainType)) continue;
      sum += tile.soil[metric];
      n++;
    }
    return n === 0 ? 0 : sum / n;
  }

  averageBiodiversity(): number {
    let sum = 0;
    for (const tile of this.tiles) sum += tile.biodiversity;
    return this.tiles.length === 0 ? 0 : sum / this.tiles.length;
  }

  /** Passive 区批量日结算（§52）：把 delta 叠加进矩形内每块地的土壤并回算健康 */
  applySoilDelta(tx: number, ty: number, w: number, h: number, delta: Partial<SoilProfile>): void {
    for (const tile of this.tilesInRect(tx, ty, w, h)) {
      if (delta.fertility !== undefined) tile.soil.fertility = clamp01(tile.soil.fertility + delta.fertility);
      if (delta.moisture !== undefined) tile.soil.moisture = clamp01(tile.soil.moisture + delta.moisture);
      if (delta.organicMatter !== undefined)
        tile.soil.organicMatter = clamp01(tile.soil.organicMatter + delta.organicMatter);
      if (delta.ph !== undefined) tile.soil.ph = clamp01(tile.soil.ph + delta.ph);
      if (delta.pollution !== undefined) tile.soil.pollution = clamp01(tile.soil.pollution + delta.pollution);
      if (delta.microbes !== undefined) tile.soil.microbes = clamp01(tile.soil.microbes + delta.microbes);
      tile.soil.health = computeSoilHealth(tile.soil);
    }
  }

  /** occupancy 序列化为 `kind:refId`，restore 时拆解还原（§39 紧凑数组） */
  serialize(): SerializedTile[] {
    return this.tiles.map((t) => [
      t.terrainType,
      t.soil.fertility,
      t.soil.moisture,
      t.soil.organicMatter,
      t.soil.ph,
      t.soil.health,
      t.soil.pollution,
      t.soil.microbes,
      t.biodiversity,
      t.occupancy ? `${t.occupancy.kind}:${t.occupancy.refId}` : null
    ]);
  }

  load(tiles: SerializedTile[]): void {
    const count = Math.min(tiles.length, this.tiles.length);
    for (let i = 0; i < count; i++) {
      const src = tiles[i];
      const tile = this.tiles[i];
      if (!src || !tile) continue;
      tile.terrainType = TERRAIN_BY_VALUE.get(src[0]) ?? TerrainType.Grass;
      tile.soil.fertility = src[1] ?? 0;
      tile.soil.moisture = src[2] ?? 0;
      tile.soil.organicMatter = src[3] ?? 0;
      tile.soil.ph = src[4] ?? 0.5;
      tile.soil.health = src[5] ?? 0;
      tile.soil.pollution = src[6] ?? 0;
      tile.soil.microbes = src[7] ?? 0;
      tile.biodiversity = src[8] ?? 0;
      tile.hasWater = tile.terrainType === TerrainType.River || tile.terrainType === TerrainType.Lake;
      const index = this.indexOf(tile.x, tile.y);
      this.occupancyIndex.delete(index);
      const raw = src[9];
      if (typeof raw === 'string' && raw.length > 0) {
        const sep = raw.indexOf(':');
        const kindCandidate = sep >= 0 ? raw.slice(0, sep) : '';
        const kind = (OCCUPANCY_KINDS as readonly string[]).includes(kindCandidate)
          ? (kindCandidate as TileOccupancy['kind'])
          : 'resource';
        const refId = sep >= 0 ? raw.slice(sep + 1) : raw;
        const occ: TileOccupancy = { kind, refId };
        tile.occupancy = occ;
        this.occupancyIndex.set(index, occ);
      } else {
        tile.occupancy = null;
      }
    }
  }
}
