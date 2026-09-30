/**
 * 服务端状态的本地只读副本（M1 的"视图模型"）。
 *
 * 它**不是**第二份模拟：没有任何 tick、没有任何玩法判定，只做四件事
 *  1. 把 `worldFull` 的 SaveSnapshot 灌进真正的 {@link World} + {@link GameState}，
 *     这样 TileRenderer / EntityView 两条既有渲染路径不用为网络模式改一行；
 *  2. 把 `worldDiff` 的 tile 差量与 `stateDiff` 的实体差量叠上去（按 seq 丢乱序包）；
 *  3. 唯一被预测的东西：玩家位置，见 reconcile 的注释；
 *  4. 攒出"哪些 tile 变了"，交给场景层去标记脏块。
 *
 * 合法性、生长、经济、时钟一律服务端说了算：这里读到的只是它愿意让你看见的投影。
 */
import { REGION_SIZE_TILES, TILE_SIZE, WORLD_TILE_H, WORLD_TILE_W } from '../constants';
import {
  TerrainType,
  WeatherType,
  type AnimalStage,
  type ClockState,
  type GrowthStage,
  type SaveSnapshot,
  type PlayerState,
  type Season,
  type TileOccupancy
} from '../types';
import { World } from '../world/World';
import {
  SEASON_ORDER,
  freshGameState,
  registerBuildingFootprint,
  timeOfDayFor,
  type GameState
} from '../state/GameState';
import { movePlayer } from '../entities/Player';
import { speedMultiplierAt } from '../systems/BuildingSystem';
import { TargetSelector } from '../engine/TargetSelector';
import { ANIMALS, BUILDINGS } from '../data';
import type { ServerMsg, StatePatch, TilePatch } from '../../shared/protocol';

/** 服务端是外部输入：未知地形/天气值一律不写进副本，免得渲染拿到 undefined */
const TERRAIN_VALUES = new Set<string>(Object.values(TerrainType));
const WEATHER_VALUES = new Set<string>(Object.values(WeatherType));
/** StatePatch.player.facing 在协议里是宽 string：副本只接受四向，其它值保持上一次朝向 */
const FACING_VALUES = new Set<string>(['up', 'down', 'left', 'right']);

function asFacing(value: string): PlayerState['facing'] | null {
  return FACING_VALUES.has(value) ? (value as PlayerState['facing']) : null;
}

// --- 预测参数（移动是唯一值得预测的东西）-------------------------------------
/** 误差小于它就当"猜对了"：每个 stateDiff 都往服务端位置拽会把匀速走抖成橡皮筋 */
const PREDICT_DEADZONE_PX = 12;
/** 误差超过它（3 tile）就当场对齐：这不是预测抖动，是我对世界的理解错了 */
const PREDICT_SNAP_PX = TILE_SIZE * 3;
/** 中间地带把视觉位置拉向服务端位置的时间常数（看得见"被拽一下"，不是静默瞬移） */
const NUDGE_TAU_MS = 110;

type ClockMsg = Extract<ServerMsg, { t: 'clock' }>;

export interface DirtyTile {
  tx: number;
  ty: number;
}

export class RemoteWorldModel {
  /** 服务端下发的世界种子（渲染诊断用；World.seed 是构造时那份，见 applyWorldFull） */
  seed = 0;
  readonly world: World;
  readonly state: GameState;
  readonly selector: TargetSelector;

  /** 收到过 worldFull 之前，界面上任何"村庄数字"都不该出现 */
  synced = false;
  /** 已应用的最大 seq：差量包必须单调，迟到/重复包直接丢（协议注释的要求） */
  lastSeq = -1;

  /** 服务端权威玩家位置（stateDiff.player 写进来） */
  serverPx = 0;
  serverPy = 0;
  /** 上一次对齐的校正量（px）：界面可以诚实地说"刚被网络拽了 x 像素" */
  lastCorrectionPx = 0;

  private dirty = new Set<number>();
  private moving = false;

  constructor(placeholderSeed: number) {
    // World / GameState 用真实类而不是自造结构：渲染层（TileRenderer 吃 World、
    // EntityView 吃 GameState）才能一行不改地跑在网络模式上。
    this.world = new World(WORLD_TILE_W, WORLD_TILE_H, placeholderSeed, REGION_SIZE_TILES);
    this.state = freshGameState(placeholderSeed);
    this.selector = new TargetSelector(this.world, this.state);
    // buildingAt() 需要 footprint 索引到建筑的每一格；本地核心由 BuildingSystem 注册，
    // 网络模式不会调用它，所以这里按定义表补注册一次（纯数据，不含玩法判定）。
    for (const def of Object.values(BUILDINGS)) registerBuildingFootprint(def);
  }

  // -------------------------------------------------------------------------
  // 全量
  // -------------------------------------------------------------------------

  /**
   * worldFull：tile 进 World、实体进 GameState —— 复用 {@link World.load} 与
   * {@link GameState.restore}（协议注释里点明的既有读档路径），不另写一套渲染模型：
   * 两套模型迟早漂。
   *
   * World 对象**不重建**：MainScene 在 boot 之后就把引用交给 TileRenderer 长期持有，
   * 换对象会让它一直画旧世界（newGame 之后尤其明显）。所以 seed 只记账，格子原地覆盖。
   */
  applyWorldFull(seed: number, snapshot: SaveSnapshot, seq: number): void {
    this.seed = seed;
    this.world.load(snapshot.tiles);
    this.state.restore(snapshot);
    // restore 让 clock 直接引用存档那份对象；拷一次，后面的 clock/hud 才不会改写服务端原数据
    this.state.clock = { ...this.state.clock, ...snapshot.clock };
    this.serverPx = this.state.player.px;
    this.serverPy = this.state.player.py;
    // 这份副本对应的就是 worldFull 那一号：之后重连要靠它向服务端声明"我从这里往后给我补"
    this.lastSeq = seq;
    this.synced = true;
    this.markAllDirty();
  }

  // -------------------------------------------------------------------------
  // 差量
  // -------------------------------------------------------------------------

  /** tile 差量：只带真正变过的字段，没带的字段保持原样 */
  applyWorldDiff(seq: number, tiles: TilePatch[]): void {
    if (!this.acceptSeq(seq)) return;
    for (const patch of tiles) {
      const tile = this.world.getTile(patch.tx, patch.ty);
      if (!tile) continue;
      if (patch.terrain !== undefined) {
        if (TERRAIN_VALUES.has(patch.terrain)) this.world.setTerrain(patch.tx, patch.ty, patch.terrain as TerrainType);
        else console.warn('[net] 未知地形，已忽略：', patch.terrain);
      }
      if (patch.moisture !== undefined) tile.soil.moisture = patch.moisture;
      if (patch.fertility !== undefined) tile.soil.fertility = patch.fertility;
      if (patch.moisture !== undefined || patch.fertility !== undefined) {
        // §13 的土壤健康是派生值：肥力/湿度变了就要重算，否则格子上的干湿度与 HUD 的
        // 土壤条会互相矛盾。公式与 world/World.computeSoilHealth 一致（那边未导出，故此处内联）。
        tile.soil.health = Math.min(
          1,
          Math.max(
            0,
            0.3 * tile.soil.fertility +
              0.25 * tile.soil.organicMatter +
              0.25 * tile.soil.microbes +
              0.14 -
              0.55 * tile.soil.pollution
          )
        );
      }
      // occupancy 有值时不在这条消息里落地：TilePatch 只给种类不给 refId（协议缺口，
      // 交付说明已请求补 refId / removed 列表），由同批 stateDiff 的实体把自己挂上格子。
      if (patch.occupancy === null) this.clearOccupancyOwner(patch.tx, patch.ty);
      this.markDirty(patch.tx, patch.ty);
    }
  }

  /**
   * 实体差量：按 id upsert，**只覆盖消息里列出的字段**。
   * 不整表替换的原因：协议把每个数组当成"这些变了"，而 worldFull 带到的 stress /
   * harvestsLeft / inventory / residents 都不在差量字段里，整表替换会把它们抹成 0 ——
   * 建筑面板的库存与容量条会凭空变空，那是丢数据，不是省流量。
   *
   * 新出现的实体只能按已有字段 + 定义表推导初值（差量没带完整实例，见交付说明的协议请求）：
   * 这些推导都是"服务端没说的那部分按定义与常识补"，不影响任何数值结论，
   * 下一次 worldFull 会被真实值覆盖。
   */
  applyStateDiff(seq: number, patch: StatePatch): void {
    if (!this.acceptSeq(seq)) return;
    const player = patch.player;
    if (player) {
      this.serverPx = player.px;
      this.serverPy = player.py;
      const p = this.state.player;
      p.stamina = player.stamina;
      p.hunger = player.hunger;
      p.thirst = player.thirst;
      p.health = player.health;
      // 推着摇杆时不采纳服务端朝向：本地朝向跟手，服务端那份晚一个 RTT，
      // 采纳会让角色转身瞬间被拽回去。静止时才按服务端朝向校准。
      const facing = asFacing(player.facing);
      if (facing && !this.moving) p.facing = facing;
    }

    for (const item of patch.plants ?? []) {
      const plant = this.state.plants.get(item.id) ?? {
        id: item.id,
        cropId: item.cropId,
        tx: item.tx,
        ty: item.ty,
        growth: item.growth,
        stage: item.stage as GrowthStage,
        // 差量没带的三维：stress/施肥次数按"尚未发生"计（0/false 是缺失而非结论），
        // 剩余收获次数按定义表的首茬来给。
        stress: 0,
        watered: item.watered,
        fertilized: false,
        plantedDay: this.state.clock.day,
        harvestsLeft: 1
      };
      plant.cropId = item.cropId;
      plant.tx = item.tx;
      plant.ty = item.ty;
      plant.growth = item.growth;
      plant.stage = item.stage as GrowthStage;
      plant.watered = item.watered;
      this.state.addPlant(plant);
      this.setOccupancy('plant', plant.id, plant.tx, plant.ty);
      this.markDirty(plant.tx, plant.ty);
    }

    for (const item of patch.buildings ?? []) {
      const building = this.state.buildings.get(item.id) ?? {
        id: item.id,
        defId: item.defId,
        tx: item.tx,
        ty: item.ty,
        level: item.level,
        progress: item.progress,
        animals: [],
        inventory: [],
        residents: [],
        powered: item.powered,
        poweredBy: [],
        builtDay: this.state.clock.day
      };
      building.defId = item.defId;
      building.tx = item.tx;
      building.ty = item.ty;
      building.level = item.level;
      building.powered = item.powered;
      building.progress = item.progress;
      this.state.addBuilding(building, BUILDINGS[building.defId]);
      // 道路只改 terrain 不占格子（BuildingSystem.place 同源规则：occupancy=building 会让
      // isWalkable 判假，§24 的路必须能走）；其余建筑按 footprint 逐格占位。
      const def = BUILDINGS[building.defId];
      if (def && !def.roadTerrain) {
        for (let dy = 0; dy < def.height; dy += 1) {
          for (let dx = 0; dx < def.width; dx += 1) {
            this.setOccupancy('building', building.id, building.tx + dx, building.ty + dy);
            this.markDirty(building.tx + dx, building.ty + dy);
          }
        }
      } else {
        this.markDirty(building.tx, building.ty);
      }
    }

    for (const item of patch.animals ?? []) {
      const def = ANIMALS[item.defId];
      const animal = this.state.animals.get(item.id) ?? {
        id: item.id,
        defId: item.defId,
        // 名字取自定义表（差量不给名字，也不该由客户端编一个玩家看得见的新名字）
        name: def?.name ?? item.defId,
        ageDays: 0,
        stage: (def && def.matureDays > 0 ? 'juvenile' : 'adult') as AnimalStage,
        health: 1,
        hunger: 0,
        mood: 1,
        produceIn: def?.produceEveryDays ?? 0,
        gestation: 0,
        tx: Math.floor(item.px / TILE_SIZE),
        ty: Math.floor(item.py / TILE_SIZE),
        px: item.px,
        py: item.py,
        homeBuildingId: null,
        alive: item.alive
      };
      animal.defId = item.defId;
      animal.px = item.px;
      animal.py = item.py;
      animal.alive = item.alive;
      this.state.addAnimal(animal);
    }

    for (const item of patch.npcs ?? []) {
      const npc = this.state.npcs.get(item.id) ?? {
        id: item.id,
        name: item.name,
        job: item.job,
        // 差量没带年龄/技能/住所/工作地：按"服务端还没告诉我"处理（0 / 空 / null），
        // 面板会显示"还没有住处"这类真实空缺，而不是编一个住址。
        age: 0,
        skills: {},
        homeBuildingId: null,
        workBuildingId: null,
        happiness: item.happiness,
        scheduleIndex: 0,
        tx: Math.floor(item.px / TILE_SIZE),
        ty: Math.floor(item.py / TILE_SIZE),
        px: item.px,
        py: item.py
      };
      npc.name = item.name;
      npc.job = item.job;
      npc.px = item.px;
      npc.py = item.py;
      npc.happiness = item.happiness;
      npc.tx = Math.floor(npc.px / TILE_SIZE);
      npc.ty = Math.floor(npc.py / TILE_SIZE);
      this.state.addNpc(npc);
    }

    for (const item of patch.resources ?? []) {
      const node = this.state.resources.get(item.id) ?? {
        id: item.id,
        defId: item.defId,
        tx: item.tx,
        ty: item.ty,
        hp: item.hp,
        ageDays: 0,
        health: 1,
        stage: item.stage as 'sapling' | 'young' | 'mature' | 'old' | 'dead'
      };
      node.defId = item.defId;
      node.tx = item.tx;
      node.ty = item.ty;
      node.hp = item.hp;
      node.stage = item.stage as typeof node.stage;
      this.state.addResource(node);
      this.setOccupancy('resource', node.id, node.tx, node.ty);
      this.markDirty(node.tx, node.ty);
    }

    for (const item of patch.ground ?? []) {
      const ground = this.state.groundItems.get(item.id) ?? {
        id: item.id,
        itemId: item.itemId,
        count: item.count,
        tx: item.tx,
        ty: item.ty,
        droppedDay: this.state.clock.day
      };
      ground.itemId = item.itemId;
      ground.count = item.count;
      ground.tx = item.tx;
      ground.ty = item.ty;
      this.state.addGroundItem(ground);
      this.markDirty(ground.tx, ground.ty);
    }
  }

  /**
   * 服务端权威时间：客户端不再自己推时间，只把收到的值写进副本给 HUD 与渲染用。
   * `clock` 消息没带 seasonIndex / totalMinutes / weatherRemaining（协议缺口）：
   * seasonIndex 由 season 反查，totalMinutes 由 day/hour/minute 折算（都是算术，不是编数），
   * weatherRemaining 保持上一次已知值（hud 里的完整 ClockState 会补上）。
   */
  applyClock(msg: ClockMsg): void {
    const clock = this.state.clock;
    const seasonIndex = SEASON_ORDER.indexOf(msg.season as Season);
    clock.day = msg.day;
    clock.hour = msg.hour;
    clock.minute = msg.minute;
    clock.season = msg.season as Season;
    if (seasonIndex >= 0) clock.seasonIndex = seasonIndex;
    clock.timeOfDay = timeOfDayFor(msg.hour);
    if (WEATHER_VALUES.has(msg.weather)) clock.weather = msg.weather as WeatherType;
    clock.temperature = msg.temperature;
    clock.totalMinutes = (msg.day - 1) * 24 * 60 + msg.hour * 60 + msg.minute;
  }

  /** hud 消息里带的是完整 ClockState：拿它覆盖副本，目标距离与季节条都用它 */
  adoptClock(clock: ClockState): void {
    this.state.clock = { ...clock };
  }

  // -------------------------------------------------------------------------
  // 目标（玩家想对哪块地做事）
  // -------------------------------------------------------------------------

  /** 点选优先、其次朝向推断：与本地核心同一个 TargetSelector */
  tapTile(tx: number, ty: number): void {
    this.selector.setTapTile(tx, ty);
  }

  clearTapTile(): void {
    this.selector.clearTapTile();
  }

  get target() {
    return this.selector.current();
  }

  // -------------------------------------------------------------------------
  // 预测：只有移动
  // -------------------------------------------------------------------------

  /**
   * 本地预测一帧移动。
   *
   * 为什么只预测移动：摇杆在手指底下，任何延迟都直接表现为"拖着走"；而砍树/建造/买入是
   * "请求—结论"，玩家本来就接受结论由世界决定，预测它们只会带来回滚动画和谎报的产量。
   *
   * 复用 entities/Player.movePlayer：速度、体力衰减、道路加成、逐轴碰撞与本地核心是同一份
   * 代码，预测轨迹天然和服务端的模拟对齐，误差只来自 RTT，而不是来自"两套物理"。
   */
  predictMove(dirX: number, dirY: number, running: boolean, deltaMs: number): boolean {
    this.moving = dirX !== 0 || dirY !== 0;
    if (!this.moving) return false;
    const tx = Math.floor(this.state.player.px / TILE_SIZE);
    const ty = Math.floor(this.state.player.py / TILE_SIZE);
    return movePlayer(
      this.state,
      this.world,
      dirX,
      dirY,
      Math.min(deltaMs, 250) / 1000,
      running,
      speedMultiplierAt(this.world, tx, ty)
    );
  }

  /**
   * 与服务端位置对账。三种情形，各自的做法都为了让"不一致"看起来像物理而不是像 bug：
   *  · ≤12px：认为预测正确，不动它。
   *  · 12px ~ 3tile：按时间常数把视觉位置拉向服务端位置 —— 玩家看见角色"被轻轻拽回半步"。
   *    这比静默瞬移诚实：他能立刻明白"网络在影响我的走位"，而静默瞬移只会被读成"游戏吃操作"。
   *  · ≥3tile：直接对齐。走到墙里/被水冲走/晕倒被抬回家这种事只有服务端知道，
   *    假装平滑等于把真实世界状态藏起来。校正量记在 lastCorrectionPx 供界面说话。
   */
  reconcile(deltaMs: number): void {
    if (!this.synced) return;
    const p = this.state.player;
    const dx = this.serverPx - p.px;
    const dy = this.serverPy - p.py;
    const error = Math.hypot(dx, dy);
    if (error <= PREDICT_DEADZONE_PX) return;
    if (error >= PREDICT_SNAP_PX) {
      p.px = this.serverPx;
      p.py = this.serverPy;
      this.lastCorrectionPx = Math.round(error);
      return;
    }
    this.lastCorrectionPx = Math.round(error);
    const alpha = 1 - Math.exp(-Math.max(1, deltaMs) / NUDGE_TAU_MS);
    // 摇杆还压着时只补一半：另一半是预测继续往前走的权利，全补会让推摇杆的力气
    // 被服务端那个晚到一帧的位置一点点吃掉，手感变成"逆风走路"。
    const pull = this.moving ? alpha * 0.5 : alpha;
    p.px += dx * pull;
    p.py += dy * pull;
  }

  /** 摇杆回中：把 moving 交出去，下一包对账按静止处理（收到位置就收住，不再往前溜） */
  settle(): void {
    this.moving = false;
  }

  get isMovingPredicted(): boolean {
    return this.moving;
  }

  // -------------------------------------------------------------------------
  // 脏块
  // -------------------------------------------------------------------------

  consumeDirtyTiles(): DirtyTile[] {
    if (this.dirty.size === 0) return [];
    const out: DirtyTile[] = [];
    for (const index of this.dirty) {
      out.push({ tx: index % this.world.width, ty: Math.floor(index / this.world.width) });
    }
    this.dirty.clear();
    return out;
  }

  markAllDirty(): void {
    this.dirty.clear();
    for (let i = 0; i < this.world.tiles.length; i += 1) this.dirty.add(i);
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  private acceptSeq(seq: number): boolean {
    if (seq <= this.lastSeq) return false;
    this.lastSeq = seq;
    return true;
  }

  private markDirty(tx: number, ty: number): void {
    if (!this.world.inBounds(tx, ty)) return;
    this.dirty.add(ty * this.world.width + tx);
  }

  /**
   * 副本里的占位落地。
   * 直接写 tile.occupancy 而不是 world.setOccupancy()：后者是为"玩法不许作弊"设计的守卫
   * （同格不同 refId 拒绝覆盖、不可走地形拒绝占位），而这里是在转述服务端已经做出的结论。
   * 守卫照旧执行只会让画面缺一栋楼，并把这一格永远卡成和真实世界不一致。
   */
  private setOccupancy(kind: TileOccupancy['kind'], refId: string, tx: number, ty: number): void {
    const tile = this.world.getTile(tx, ty);
    if (!tile) return;
    tile.occupancy = { kind, refId };
  }

  /**
   * 服务端把这格清空了：谁还挂在这格上，谁就不存在了。
   * 靠反查而不是差量里的 id，因为 TilePatch 不给 refId（已请求协议补 removed 列表）。
   */
  private clearOccupancyOwner(tx: number, ty: number): void {
    const tile = this.world.getTile(tx, ty);
    if (!tile) return;
    const kind = tile.occupancy?.kind;
    tile.occupancy = null;
    if (kind === 'plant') {
      const plant = this.state.plantAt(tx, ty);
      if (plant) this.state.removePlant(plant.id);
    } else if (kind === 'resource') {
      const node = this.state.resourceAt(tx, ty);
      if (node) this.state.removeResource(node.id);
    } else if (kind === 'building') {
      const building = this.state.buildingAt(tx, ty);
      if (building) this.state.removeBuilding(building.id);
    }
  }
}
