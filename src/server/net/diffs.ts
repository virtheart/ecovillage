/**
 * 动态状态差量：把"这一拍和上一拍有什么不一样"算成协议里的 StatePatch，
 * 外加静态世界的 TileDiffer（地形 + 占用）。
 *
 * 为什么要有这一层：新开局的整份存档实测 ~855 KB（docs/multiplayer.md §1），
 * 按秒广播全量会把带宽和客户端 GC 一起打死。
 *
 * 两个类别的处理方式不一样，原因是协议里 StatePatch **没有"删除"表达能力**
 * （它只有 upsert 数组），而 worldDiff 的 `occupancy: null` 是唯一能说"这格空了"的地方：
 *  - 作物 / 建筑 / 资源节点：它们都挂在某一格的 occupancy 上，删除会被 worldDiff 说出来，
 *    所以 stateDiff 只发**签名变过的那几项**（砍一棵树只发那一棵树，不是 2100 棵）。
 *  - 动物 / 村民 / 地面掉落物：不属于任何格子的 occupancy，删除没别的地方能表达，
 *    所以整表重发是唯一正确的做法（现实里几十到几百条，比 855 KB 小两个数量级）。
 */

import { WORLD_TILE_H, WORLD_TILE_W } from '../../game/constants';
import type { GameState } from '../../game/state/GameState';
import type { World } from '../../game/world/World';
import type { StatePatch, TilePatch } from '../../shared/protocol';

// --- 可调项 -----------------------------------------------------------------
/** 差量里浮点数的取整精度：0.9999999 与 1.0 不该被算成"变了" */
const ROUND_SCALE = 100;
const ROUND = (value: number): number => Math.round(value * ROUND_SCALE) / ROUND_SCALE;

/** tile 结构签名的取值域：地形 + 占用，各自查表编码 */
const TERRAIN_CODES: readonly string[] = [
  'grass',
  'dirt',
  'forest',
  'deepForest',
  'river',
  'lake',
  'beach',
  'mountain',
  'rock',
  'wetland',
  'farmland',
  'road',
  'village'
];
const OCCUPANCY_CODES: readonly string[] = ['', 'plant', 'building', 'resource'];
const TERRAIN_STRIDE = OCCUPANCY_CODES.length;
/** 一帧 tile 变化超过这个数就立刻下发，不等 3 秒周期（大面积翻土/洪水会是这种） */
const TILE_BURST_PATCHES = 2_000;

/** 类别键前缀：不同类别的实体 id 不会互相污染签名 */
const KIND = {
  player: 'player',
  plant: 'plant',
  building: 'building',
  resource: 'resource',
  animal: 'animal',
  npc: 'npc',
  ground: 'ground'
} as const;

/**
 * 玩家那一块的签名载体。id 固定成 'player'：M1 一个世界只有一个玩家，
 * 而 changedSince 是按 id 维护签名的——M2 要多玩家时把这些条目换成各自的实体就行。
 */
function playerBlock(player: GameState['player']): { id: string; sig: string } {
  return {
    id: 'player',
    sig: [
      ROUND(player.px),
      ROUND(player.py),
      player.facing,
      ROUND(player.stamina),
      ROUND(player.hunger),
      ROUND(player.thirst),
      ROUND(player.health)
    ].join('|')
  };
}

export class StateDiffer {
  private readonly signatures = new Map<string, string>();

  /**
   * 玩家那一小块永远随包给出（StatePatch 里它是必填字段，只有 7 个数），
   * 它自己变了也算一次差量；其余类别按文件头那条规则分别走"只发变过的"或"整表重发"。
   */
  patch(state: GameState): { patch: StatePatch; changed: boolean } {
    const player = state.player;
    const patch: StatePatch = {
      // 序号由 HostedWorld 发送时统一盖
      seq: 0,
      player: {
        px: ROUND(player.px),
        py: ROUND(player.py),
        facing: player.facing,
        stamina: ROUND(player.stamina),
        hunger: ROUND(player.hunger),
        thirst: ROUND(player.thirst),
        health: ROUND(player.health)
      }
    };
    // 玩家自己动也算变化：stateDiff 里唯一必填的就是这一块，
    // 只盯实体类别会让"客户端看不到另一个玩家走路"这种问题一路带到 M2
    let changed = this.changedSince(KIND.player, [playerBlock(player)], (p) => p.sig);

    const plants = [...state.plants.values()];
    const changedPlants = this.collect(KIND.plant, plants, (p) => `${p.cropId}|${p.tx}|${p.ty}|${ROUND(p.growth)}|${p.stage}|${p.watered}`);
    if (changedPlants.length > 0) {
      patch.plants = changedPlants.map((p) => ({
        id: p.id,
        tx: p.tx,
        ty: p.ty,
        cropId: p.cropId,
        growth: p.growth,
        stage: p.stage,
        watered: p.watered
      }));
      changed = true;
    }

    const changedBuildings = this.collect(KIND.building, [...state.buildings.values()], (b) =>
      `${b.defId}|${b.tx}|${b.ty}|${b.level}|${b.powered}|${ROUND(b.progress)}|${b.inventory.length}`
    );
    if (changedBuildings.length > 0) {
      patch.buildings = changedBuildings.map((b) => ({
        id: b.id,
        defId: b.defId,
        tx: b.tx,
        ty: b.ty,
        level: b.level,
        powered: b.powered,
        progress: ROUND(b.progress)
      }));
      changed = true;
    }

    const changedResources = this.collect(KIND.resource, [...state.resources.values()], (r) => `${r.defId}|${r.tx}|${r.ty}|${r.hp}|${r.stage}`);
    if (changedResources.length > 0) {
      patch.resources = changedResources.map((r) => ({
        id: r.id,
        defId: r.defId,
        tx: r.tx,
        ty: r.ty,
        hp: r.hp,
        stage: r.stage
      }));
      changed = true;
    }

    // 这三类不属于任何格子的 occupancy，"没了"没别的地方能表达 → 整表重发
    const animals = [...state.animals.values()];
    if (this.changedSince(KIND.animal, animals, (a) => `${a.defId}|${ROUND(a.px)}|${ROUND(a.py)}|${a.alive}`)) {
      patch.animals = animals.map((a) => ({ id: a.id, defId: a.defId, px: ROUND(a.px), py: ROUND(a.py), alive: a.alive }));
      changed = true;
    }

    const npcs = [...state.npcs.values()];
    if (this.changedSince(KIND.npc, npcs, (n) => `${n.name}|${n.job}|${ROUND(n.px)}|${ROUND(n.py)}|${ROUND(n.happiness)}`)) {
      patch.npcs = npcs.map((n) => ({ id: n.id, name: n.name, job: n.job, px: ROUND(n.px), py: ROUND(n.py), happiness: ROUND(n.happiness) }));
      changed = true;
    }

    const ground = [...state.groundItems.values()];
    if (this.changedSince(KIND.ground, ground, (g) => `${g.itemId}|${g.count}|${g.tx}|${g.ty}`)) {
      patch.ground = ground.map((g) => ({ id: g.id, itemId: g.itemId, count: g.count, tx: g.tx, ty: g.ty }));
      changed = true;
    }

    return { patch, changed };
  }

  /** 只取"签名变了或新增"的那些条目（删除靠 worldDiff 的 occupancy=null 表达） */
  private collect<T extends { id: string }>(kind: string, items: readonly T[], sig: (item: T) => string): T[] {
    const alive = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
      const key = `${kind}:${item.id}`;
      const value = sig(item);
      alive.add(key);
      if (this.signatures.get(key) !== value) {
        this.signatures.set(key, value);
        out.push(item);
      }
    }
    this.prune(kind, alive);
    return out;
  }

  /** 这一类有没有变过（含消失）；变了就把整表发出去 */
  private changedSince<T extends { id: string }>(kind: string, items: readonly T[], sig: (item: T) => string): boolean {
    const alive = new Set<string>();
    let different = false;
    for (const item of items) {
      const key = `${kind}:${item.id}`;
      const value = sig(item);
      alive.add(key);
      if (this.signatures.get(key) !== value) {
        this.signatures.set(key, value);
        different = true;
      }
    }
    different = different || this.prune(kind, alive);
    return different;
  }

  /**
   * 把签名表修剪成"当前在场"的那些 key——否则被砍掉的树会永远留在 Map 里，
   * 一个长局就变成一份只增不减的内存账单。返回是否删掉过东西。
   */
  private prune(kind: string, alive: ReadonlySet<string>): boolean {
    let removed = false;
    const prefix = `${kind}:`;
    for (const key of [...this.signatures.keys()]) {
      if (key.startsWith(prefix) && !alive.has(key)) {
        this.signatures.delete(key);
        removed = true;
      }
    }
    return removed;
  }
}

/**
 * 静态世界的结构差量：地形 + 占用。
 *
 * 只算这两样，**不算**含水量/肥力：passive 区的 soil 每次 tick 都在做缓慢弛豫
 * （createCore.dressPassiveArea），一旦把它们纳入签名，"这一格变过"会变成永真，
 * worldDiff 就退化成每秒重发整张 96×96。协议里 TilePatch 确实带 moisture/fertility
 * 两个可选字段，但那需要"多快算变、变化多大才发"的规则——M1 没定，就先不发，
 * 这条已经写进交付说明。
 */
export class TileDiffer {
  private readonly count = WORLD_TILE_W * WORLD_TILE_H;
  private readonly baseline: Uint8Array;

  constructor() {
    this.baseline = new Uint8Array(this.count);
  }

  /** 与 worldFull 对齐用：把当前状态当作"客户端已经知道了" */
  prime(world: World): void {
    const tiles = world.tiles;
    for (let index = 0; index < this.count; index++) {
      this.baseline[index] = this.signature(tiles[index]);
    }
  }

  /** 返回变过的格子，并把基线推进到现在（调用方自己决定什么时候发、分几批发） */
  diff(world: World): TilePatch[] {
    const tiles = world.tiles;
    const patches: TilePatch[] = [];
    for (let index = 0; index < this.count; index++) {
      const signature = this.signature(tiles[index]);
      if (signature === this.baseline[index]) continue;
      this.baseline[index] = signature;
      const tile = tiles[index];
      if (!tile) continue;
      patches.push({
        tx: tile.x,
        ty: tile.y,
        terrain: tile.terrainType,
        // null 是这条消息存在的核心理由：那一格现在没有实体了（树被砍、作物被清）
        occupancy: tile.occupancy ? tile.occupancy.kind : null
      });
    }
    return patches;
  }

  /**
   * 一格的结构性签名：地形 × 占用类型。
   * 未知地形/占用落到 0（与 grass 同码）——这只会让那一格"看起来没变"，
   * 不会越界写坏整个数组；新增 TerrainType 时请同步 TERRAIN_CODES。
   */
  private signature(tile: World['tiles'][number] | undefined): number {
    if (!tile) return 0;
    const terrain = TERRAIN_CODES.indexOf(tile.terrainType);
    const occupancy = tile.occupancy ? OCCUPANCY_CODES.indexOf(tile.occupancy.kind) : 0;
    const code = (terrain < 0 ? 0 : terrain) * TERRAIN_STRIDE + (occupancy < 0 ? 0 : occupancy);
    // Uint8Array 只装得下 0..255：13 种地形 × 4 种占用 = 52，本来就不会溢出，
    // 取模只是给将来表变长留一个"最坏是看不出来变了"的下限
    return code % 256;
  }
}

/** 攒够这么多格就立刻下发，不等周期 */
export const TILE_BURST_LIMIT = TILE_BURST_PATCHES;
