import { PLAYER_MAX_HEALTH, PLAYER_MAX_STAMINA, SAVE_SLOT_AUTO, TEMPERATURE_BY_SEASON, TILE_SIZE } from '../constants';
import {
  GameEvent,
  TerrainType,
  ToolType,
  type BuildingDefinition,
  type BuildingInstance,
  type ClockState,
  type HappinessBreakdown,
  type OrderDefinition,
  type ResourceNode,
  type SaveSnapshot
} from '../types';
import { bus, emit } from '../events/EventBus';
import { clamp, clamp01, Rng, uid } from '../../utils/math';
import { generateWorld, seedResourceNodes, type GeneratedWorld } from '../world/WorldGenerator';
import { World } from '../world/World';
import { ChunkIndex } from '../world/ActiveRegion';
import {
  freshGameState,
  setEventEmitter,
  type Definitions,
  type GameState
} from '../state/GameState';
import { TimeSystem } from '../systems/TimeSystem';
import { isAgingTree, stageForAge } from '../systems/ForestrySystem';
import { WeatherSystem } from '../systems/WeatherSystem';
import { WaterSystem } from '../systems/WaterSystem';
import { EcologySystem } from '../systems/EcologySystem';
import { createDayContext, DayScheduler, type DayContext } from '../systems/DayScheduler';
import { adaptEcology, adaptTime, adaptWater, adaptWeather } from './Facades';
import { speedMultiplierAt } from '../systems/BuildingSystem';
import {
  canPlace as canPlaceOn,
  housingSlotsAtLevel,
  speciesOccupants
} from '../entities/Building';
import { isHousingBuilding } from '../types';
import { AutoSave, hasAnySave, loadGame, loadGameDetailed, saveGame } from '../systems/SaveSystem';
import { SnapshotProjector, projectHappiness } from '../engine/SnapshotProjector';
import { TargetSelector, type WorkTarget } from '../engine/TargetSelector';
import { chooseVerb, pickFertilizer, pickSeedFor, VERB_LABEL, type Verb } from './PlayerVerbs';
import { isPlayerFood } from '../types';
import * as Inv from '../managers/InventoryManager';
import {
  ANIMALS,
  BUILDINGS,
  CROPS,
  ITEMS,
  ORDERS,
  RECIPES,
  RESOURCE_NODES,
  TECHNOLOGIES,
  TOOLS
} from '../data';
import type { CoreDefs, CoreEnv, CoreView, GameCoreAPI } from '../GameCoreAPI';
import type {
  AnimalOption,
  BuildingInfoView,
  HUDStateSnapshot,
  ShopItemOption,
  ToastKind,
  VillagerView
} from '../../ui/contract';
import { npcActivity } from '../entities/NPC';
import { canonicalJob } from '../data/npcProfiles';
import { isOnShift } from '../systems/VillageJobSystem';
import type { WorkOutcome } from '../GameCoreAPI';

const SEED_KEY = 'ecovillage.worldSeed';
/** 设施面板的"就近建筑"判定半径（tile）：超出就不该把远处的建筑当成当前目标 */
const NEARBY_BUILDING_TILES = 4;

/**
 * 工具物品 → 可用工具。player.tools 若只靠开局写死，玩家造出/买下鱼竿也永远用不了它，
 * §16 钓鱼就成了死内容；这里按背包自动解锁。
 */
const TOOL_ITEMS: Record<string, ToolType> = {
  axe: ToolType.Axe,
  hoe: ToolType.Hoe,
  pickaxe: ToolType.Pickaxe,
  watering_can: ToolType.WateringCan,
  fishing_rod: ToolType.FishingRod,
  sickle: ToolType.Sickle,
  shovel: ToolType.Shovel
};

const ORDERS_BY_ID: Record<string, OrderDefinition> = Object.fromEntries(
  ORDERS.map((o) => [o.id, o])
);

const WEATHER_INTENSITY: Record<string, number> = {
  sunny: 0,
  cloudy: 0.1,
  lightRain: 0.4,
  storm: 0.8,
  thunderstorm: 0.95,
  windy: 0.15,
  drought: 0.05,
  coldSnap: 0.2,
  snow: 0.55
};

/**
 * 集成核心：唯一同时认识世界、玩法系统、存档与视图需求的地方。
 * MainScene 只调这里；玩法系统只认 DayContext；日结算顺序由 DayScheduler 负责。
 */
/** 浏览器默认环境：种子进 localStorage，存档用 SaveSystem 自己的回落链 */
export const browserEnv: CoreEnv = {
  readSeed(): number | null {
    const stored = Number(localStorage.getItem(SEED_KEY));
    return Number.isFinite(stored) && stored > 0 ? stored : null;
  },
  writeSeed(seed: number): void {
    localStorage.setItem(SEED_KEY, String(seed));
  },
  clearSeed(): void {
    localStorage.removeItem(SEED_KEY);
  },
  autoSave: true
};

export class GameCore implements GameCoreAPI {
  readonly defs: CoreDefs = {
    crops: CROPS,
    animals: ANIMALS,
    buildings: BUILDINGS,
    resources: RESOURCE_NODES,
    items: ITEMS,
    recipes: RECIPES,
    technologies: TECHNOLOGIES
  };

  private generated!: GeneratedWorld;
  private world!: World;
  private state!: GameState;
  private time!: TimeSystem;
  private water!: WaterSystem;
  private weather!: WeatherSystem;
  private ecology!: EcologySystem;
  private chunks!: ChunkIndex;
  private selector!: TargetSelector;
  private projector!: SnapshotProjector;
  private ctx!: DayContext;
  private scheduler = new DayScheduler();

  private autoSave: AutoSave | null = null;
  private buildMode: string | null = null;
  private paused = false;
  private started = false;
  private passiveCursor = 0;

  constructor(private readonly env: CoreEnv = browserEnv) {
    // 玩法系统通过 gameEmit 说话，这里把它们接到 Phaser 事件总线
    setEventEmitter((event, payload) => emit(event, payload));
  }

  get view(): CoreView {
    if (!this.started) {
      return {
        world: this.world,
        state: this.state,
        clock: this.blankClock(),
        weather: 'sunny',
        weatherIntensity: 0,
        timeOfDay: 'dawn',
        isNight: false,
        season: 'spring',
        target: this.blankTarget(),
        buildMode: null,
        paused: false
      };
    }
    const clock = this.state.clock;
    return {
      world: this.world,
      state: this.state,
      clock,
      weather: clock.weather,
      weatherIntensity: WEATHER_INTENSITY[clock.weather] ?? 0,
      timeOfDay: clock.timeOfDay,
      isNight: clock.timeOfDay === 'night',
      season: clock.season,
      target: this.selector.current(),
      buildMode: this.buildMode,
      paused: this.paused
    };
  }

  // -------------------------------------------------------------------------
  // 启动
  // -------------------------------------------------------------------------

  async boot(): Promise<'loaded' | 'new'> {
    const seed = this.readSeed();
    this.generated = generateWorld(seed);
    this.world = this.generated.world;
    this.state = freshGameState(seed);
    this.time = new TimeSystem(1);
    this.water = new WaterSystem();
    this.weather = new WeatherSystem(this.world, this.water);
    this.ecology = new EcologySystem(this.world, this.water);
    this.chunks = new ChunkIndex(this.world);
    this.selector = new TargetSelector(this.world, this.state);

    this.ctx = createDayContext({
      world: this.world,
      state: this.state,
      defs: this.definitions(),
      time: adaptTime(this.time),
      weather: adaptWeather(this.weather),
      water: adaptWater(this.water, this.world),
      ecology: adaptEcology(this.ecology, this.definitions())
    });

    let saved: SaveSnapshot | null = null;
    if (await hasAnySave(this.env.store)) {
      const result = await loadGameDetailed(SAVE_SLOT_AUTO, this.env.store);
      if (result.ok) saved = result.snapshot;
      // 'empty' 是真的没档；其余四种是"档在，但用不了"——宿主必须据此保住原来那份 payload，
      // 否则开一片新荒地就把玩家唯一的存档盖掉了。
      else if (result.reason !== 'empty') {
        this.env.onSaveRejected?.({ reason: result.reason, version: result.version });
      }
    }
    if (saved) this.applySnapshot(saved);
    else this.openNewWorld();

    this.started = true;
    this.bindClock();
    this.wireClock();

    this.autoSave =
      this.env.autoSave === false
        ? null
        : new AutoSave(() => this.buildSaveSnapshot(), SAVE_SLOT_AUTO, this.env.store);
    this.autoSave?.onError((error) => {
      emit(GameEvent.Toast, { message: `自动存档失败：${error.message}`, kind: 'warn' as ToastKind });
    });
    return saved ? 'loaded' : 'new';
  }

  private definitions(): Definitions {
    return {
      crops: CROPS,
      animals: ANIMALS,
      buildings: BUILDINGS,
      items: ITEMS,
      resources: RESOURCE_NODES,
      recipes: RECIPES,
      technologies: TECHNOLOGIES,
      orders: ORDERS_BY_ID
    };
  }

  canPlaceBuilding(defId: string, tx: number, ty: number): boolean {
    if (!this.started) return false;
    return canPlaceOn(this.world, this.state, this.definitions(), defId, tx, ty).ok;
  }

  /**
   * TimeSystem 原地推进它自己那份 ClockState，而所有玩法系统读的是 state.clock。
   * 让两者指向同一个对象，时钟才会真的在 HUD 与各系统之间流动。
   */
  private bindClock(): void {
    this.state.clock = this.time.state;
  }

  private openNewWorld(): void {
    const { tx, ty } = this.generated.spawn;
    this.state.player.px = tx * TILE_SIZE + TILE_SIZE / 2;
    this.state.player.py = ty * TILE_SIZE + TILE_SIZE * 0.9;
    this.spawnResources();
    this.refreshEcology();
  }

  /** 世界生成器只给"种子"，实体由核心创建，保证 occupancy 与实体一致 */
  private spawnResources(): void {
    const rng = new Rng(this.world.seed ^ 0x5eed);
    for (const seed of seedResourceNodes(this.world, rng)) {
      const def = RESOURCE_NODES[seed.defId];
      if (!def) continue;
      const tree = isAgingTree(seed.defId);
      // 年龄与阶段同源：先按"想长成什么样"抽年龄，再由同一张阶段表反推 stage。
      // 原来 stage 是 rng.chance(0.75) 单独抽的，与 ageDays 无关，于是第一个日结
      // `stage = stageForAge(ageDays)` 会把整张图的节点重写成另一套值——
      // 实测一包 130 KB 的全量资源差量，而且开局 60～900 岁的林子约三成直接被判成 'dead'。
      // 抽年龄时避开 >700（'dead'）：新荒地上不该天生一片枯木。
      const ageDays = tree ? (rng.chance(0.25) ? rng.int(60, 89) : rng.int(90, 690)) : rng.int(60, 900);
      const node: ResourceNode = {
        id: uid('res'),
        defId: seed.defId,
        tx: seed.tx,
        ty: seed.ty,
        hp: def.hits,
        ageDays,
        health: 1,
        stage: tree ? stageForAge(ageDays) : 'mature'
      };
      this.state.addResource(node);
      this.world.setOccupancy(node.tx, node.ty, { kind: 'resource', refId: node.id });
    }
  }

  private readSeed(): number {
    const stored = this.env.readSeed();
    if (stored !== null) return stored;
    const created = Math.floor(Math.random() * 1_000_000) + 1;
    this.env.writeSeed(created);
    return created;
  }

  private wireClock(): void {
    this.time.onHour((hour) => {
      const clock = this.state.clock;
      this.weather.tickHour(hour, clock.season, clock.day, clock.temperature);
      // WeatherSystem 自己算出了天气/降水/温度，但它们是私有字段；
      // 不回写 clock 的话 HUD 永远显示晴天、作物也感知不到冬夏温差。
      clock.weather = this.weather.current();
      clock.weatherRemaining = this.weather.remainingMinutes();
      clock.temperature = this.weather.effectiveTemperature(TEMPERATURE_BY_SEASON[clock.season]);
      this.weather.applyPrecipitation();
      this.scheduler.runHourly(this.ctx);
    });
    this.time.onDaily(() => this.scheduler.run(this.ctx));
    this.time.onSeason((season) => {
      emit(GameEvent.SeasonChanged, { season, year: this.state.clock.year });
    });
    bus.on(GameEvent.DayStarted, () => {
      this.refreshEcology();
    });
  }

  /**
   * 生态分数统一走 DayScheduler 那一条路径（§33）。
   * 之前这里另算一套，导致 HUD 在"开局"与"过一天"之间看到两个互相矛盾的等级。
   */
  refreshEcology(): void {
    if (!this.ctx) return;
    const report = this.ctx.ecology.recompute(this.scheduler.ecoInputs(this.ctx));
    if (report) this.state.eco = report;
    this.scheduler.syncEcoStats(this.ctx);
  }

  // -------------------------------------------------------------------------
  // 每帧
  // -------------------------------------------------------------------------

  tick(deltaMs: number): void {
    if (!this.started || this.paused) return;
    this.syncToolsFromInventory();
    this.gameTimeMs += deltaMs;
    this.time.update(deltaMs);
    this.autoSave?.tick(Date.now());
    this.dressPassiveArea(deltaMs);
    this.resolvePendingAct(deltaMs);
    // 拾取放在 tick 而不是 movePlayer：movePlayer 在无方向时直接 return，
    // 玩家站在掉落物上（比如晕倒前那格）就永远捡不起来
    if (this.state.groundItems.size > 0) this.pickUpGroundItems();
  }

  /** 走近后自动补上那一次操作；走不过去就如实说，不让玩家对着静止的角色发呆 */
  private resolvePendingAct(deltaMs: number): void {
    const pending = this.pendingAct;
    if (!pending) return;

    const target = this.selector.current();
    if (target.tx === pending.tx && target.ty === pending.ty && target.inRange) {
      this.pendingAct = null;
      this.autoOutcome = this.primaryAction();
      return;
    }

    const px = this.state.player.px;
    const py = this.state.player.py;
    const moved = Math.hypot(px - (pending.lastX ?? px), py - (pending.lastY ?? py));
    pending.lastX = px;
    pending.lastY = py;
    pending.stuckMs = moved < 1 ? (pending.stuckMs ?? 0) + deltaMs : 0;
    if ((pending.stuckMs ?? 0) > 1200) {
      this.pendingAct = null;
      this.autoOutcome = {
        ok: false,
        toast: { message: '这条路被挡住了，绕一下再点', kind: 'warn' as ToastKind }
      };
      return;
    }
    // 6 秒还没到（玩家中途拿摇杆去了别处）就作废，免得他早就走开了却突然干起活
    if (this.gameTimeMs - pending.sinceMs > 6000) this.pendingAct = null;
  }

  /** 取走核心在 tick 内自行触发的动作反馈，由场景层转成音效/飘字/动画 */
  takeAutoOutcome(): WorkOutcome | null {
    const outcome = this.autoOutcome;
    this.autoOutcome = null;
    return outcome;
  }

  /** 造出或买到工具物品即解锁对应工具 */
  private syncToolsFromInventory(): void {
    for (const [itemId, tool] of Object.entries(TOOL_ITEMS)) {
      if (this.state.player.tools.includes(tool)) continue;
      if (Inv.has(this.state, itemId, 1)) this.state.player.tools.push(tool);
    }
  }

  /** 远处只做最廉价的水分弛豫，真正的生长留给日结算（§52 Active/Passive 分区） */
  private dressPassiveArea(deltaMs: number): void {
    const chunks = this.chunks.passiveChunks();
    if (chunks.length === 0 || deltaMs <= 0) return;
    const perFrame = Math.max(1, Math.ceil(chunks.length / 8));
    for (let i = 0; i < perFrame; i++) {
      const chunk = chunks[this.passiveCursor % chunks.length];
      this.passiveCursor += 1;
      if (chunk === undefined) continue;
      for (const { tx, ty } of this.chunks.tilesOf(chunk)) {
        const tile = this.world.getTile(tx, ty);
        if (!tile) continue;
        const target = tile.terrainType === TerrainType.Wetland ? 0.85 : 0.42;
        tile.soil.moisture = clamp01(tile.soil.moisture + (target - tile.soil.moisture) * 0.002);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 玩家
  // -------------------------------------------------------------------------

  movePlayer(dirX: number, dirY: number, running: boolean, deltaMs: number): void {
    if (dirX === 0 && dirY === 0) return;
    const tx = Math.floor(this.state.player.px / TILE_SIZE);
    const ty = Math.floor(this.state.player.py / TILE_SIZE);
    this.ctx.player.move(this.ctx, dirX, dirY, deltaMs / 1000, running, speedMultiplierAt(this.world, tx, ty));
  }

  /** 走过脚边的掉落物就捡起来；背包实在放不下就留在原地，等腾出格子再来 */
  private pickUpGroundItems(): void {
    const tx = Math.floor(this.state.player.px / TILE_SIZE);
    const ty = Math.floor((this.state.player.py - TILE_SIZE * 0.4) / TILE_SIZE);
    for (const g of this.state.groundItemsAt(tx, ty)) {
      const stack = ITEMS[g.itemId]?.stackSize;
      const room = Inv.canFit(this.state, g.itemId, stack);
      if (room <= 0) continue;
      const take = Math.min(room, g.count);
      Inv.addItem(this.state, g.itemId, take, stack);
      g.count -= take;
      if (g.count <= 0) this.state.removeGroundItem(g.id);
    }
  }

  /** 吃东西：点名就吃那一件（背包卡上的「吃」）；不点名挑最顶饿的（键盘 F / 一键救急） */
  eat(itemId?: string): WorkOutcome {
    if (!this.started) return { ok: false };
    const ok = itemId
      ? this.ctx.player.eat(this.ctx, itemId)
      : this.ctx.player.eatBest(this.ctx);
    // eatBest/eat 自己会把"吃了什么 / 为什么不能吃"说清楚，这里只负责动画与音效
    return ok ? { ok: true, sfx: 'harvest', animate: true } : { ok: false };
  }

  selectTool(tool: ToolType): void {
    if (!this.state.player.tools.includes(tool)) {
      emit(GameEvent.Toast, { message: '这个工具还没解锁', kind: 'warn' as ToastKind });
      return;
    }
    this.state.player.selectedTool = tool;
    this.ctx.player.selectTool(tool);
  }

  cycleTool(dir: 1 | -1): void {
    const tools = this.state.player.tools;
    const index = tools.indexOf(this.state.player.selectedTool);
    const next = tools[(index + dir + tools.length) % tools.length];
    if (next) this.selectTool(next);
  }

  // -------------------------------------------------------------------------
  // 主动作：一块地一次点到位（移动端核心交互）
  // -------------------------------------------------------------------------

  /**
   * 动作决策的唯一出口：primaryAction 与 HUD 按钮文案共用同一个判断，
   * 杜绝"按钮显示翻土、按下去却在砍树"这类文案与行为分叉。
   */
  private decideAction(): { verb: Verb; target: WorkTarget; enabled: boolean; reason: string | null } {
    const target = this.selector.current();
    if (!target.inRange) {
      return { verb: 'idle', target, enabled: false, reason: '先走近一点' };
    }
    const verb = chooseVerb(this.verbContext(target));
    if (verb === 'idle') {
      return { verb, target, enabled: false, reason: '这里暂时没什么可做' };
    }
    return { verb, target, enabled: true, reason: null };
  }

  primaryAction(): WorkOutcome {
    const { verb, target, enabled, reason } = this.decideAction();
    if (!enabled) {
      return { ok: false, toast: reason ? { message: reason, kind: 'info' as ToastKind } : undefined };
    }
    return this.applyVerb(verb, target);
  }

  private verbContext(target: WorkTarget) {
    const tile = this.world.getTile(target.tx, target.ty);
    const occ = target.occupancy;
    const plant = occ?.kind === 'plant' ? this.state.plantAt(target.tx, target.ty) : undefined;
    const resource = occ?.kind === 'resource' ? this.state.resourceAt(target.tx, target.ty) : undefined;
    const building = occ?.kind === 'building' ? this.state.buildingAt(target.tx, target.ty) : undefined;
    return {
      tool: this.state.player.selectedTool,
      terrain: tile?.terrainType ?? null,
      occupancy: occ,
      tile,
      resourceDef: resource ? RESOURCE_NODES[resource.defId] : undefined,
      cropDef: plant ? CROPS[plant.cropId] : undefined,
      harvestable: plant?.stage === 'harvestable',
      buildingId: building?.defId,
      season: this.state.clock.season,
      items: ITEMS,
      inventory: this.state.player.inventory,
      thirst: this.state.player.thirst
    };
  }

  private applyVerb(verb: Verb, target: WorkTarget): WorkOutcome {
    const ctx = this.ctx;
    const { tx, ty } = target;
    const here = { tx, ty };

    switch (verb) {
      case 'chop': {
        const before = Inv.count(this.state, 'wood');
        const ok = ctx.forestry.chop(ctx, tx, ty);
        if (!ok) return { ok: false, sfx: 'error', toast: { message: '砍不动，工具或树种不对', kind: 'warn' as ToastKind } };
        const gain = Inv.count(this.state, 'wood') - before;
        return {
          ok: true,
          sfx: 'chop',
          animate: true,
          popup: { text: gain > 0 ? `+${gain} 木材` : '再砍几下', ...here }
        };
      }
      case 'mine': {
        const before = Inv.count(this.state, 'stone');
        const ok = ctx.mining.mine(ctx, tx, ty);
        if (!ok) return { ok: false, sfx: 'error', toast: { message: '这里挖不出东西', kind: 'warn' as ToastKind } };
        return {
          ok: true,
          sfx: 'mine',
          animate: true,
          popup: { text: `+${Math.max(0, Inv.count(this.state, 'stone') - before)} 石`, ...here }
        };
      }
      case 'gather': {
        const got = ctx.forestry.harvestFruit(ctx, tx, ty);
        return got.length > 0
          ? { ok: true, sfx: 'harvest', animate: true, popup: { text: `+${got.reduce((s, g) => s + g.count, 0)}`, ...here } }
          : { ok: false, toast: { message: '还没到可以采的时候', kind: 'info' as ToastKind } };
      }
      case 'till': {
        const ok = ctx.farming.till(ctx, tx, ty);
        return ok
          ? { ok: true, sfx: 'till', animate: true, popup: { text: '翻土', ...here } }
          : { ok: false, sfx: 'error', toast: { message: '这块地开不了', kind: 'warn' as ToastKind } };
      }
      case 'plant': {
        const seed = pickSeedFor(this.state.player.inventory, CROPS, ITEMS, this.state.clock.season);
        if (!seed) return { ok: false, sfx: 'error', toast: { message: '没有可种的种子', kind: 'warn' as ToastKind } };
        const planted = ctx.farming.plant(ctx, tx, ty, seed.cropId);
        return planted
          ? { ok: true, sfx: 'plant', animate: true, popup: { text: `种下${CROPS[seed.cropId]?.name ?? seed.cropId}`, ...here } }
          : { ok: false, sfx: 'error', toast: { message: '先翻土才能播种', kind: 'warn' as ToastKind } };
      }
      case 'water': {
        if (this.state.waterCan < 0.05) {
          return { ok: false, sfx: 'error', toast: { message: '水壶空了，去水井或水边打水', kind: 'warn' as ToastKind } };
        }
        const ok = ctx.farming.water(ctx, tx, ty);
        return ok
          ? { ok: true, sfx: 'water', animate: true, popup: { text: '浇水', ...here } }
          : { ok: false, toast: { message: '这里不需要浇水', kind: 'info' as ToastKind } };
      }
      case 'refill': {
        const ok = ctx.farming.refillCan(ctx, tx, ty);
        return ok
          ? { ok: true, sfx: 'water', popup: { text: '水壶满了', ...here } }
          : { ok: false, toast: { message: '这里没有水可打', kind: 'warn' as ToastKind } };
      }
      case 'drink': {
        const ok = ctx.player.drink(ctx, tx, ty);
        return ok
          ? { ok: true, sfx: 'water', popup: { text: '喝水', ...here } }
          : { ok: false, toast: { message: '这里的水喝不了', kind: 'warn' as ToastKind } };
      }
      case 'fish':
        return this.fishAt(tx, ty);
      case 'fertilize': {
        const itemId = pickFertilizer(this.state.player.inventory);
        if (!itemId) return { ok: false, sfx: 'error', toast: { message: '没有堆肥或化肥', kind: 'warn' as ToastKind } };
        const ok = ctx.farming.fertilize(ctx, tx, ty, itemId);
        return ok
          ? {
              ok: true,
              sfx: 'plant',
              popup: { text: itemId === 'compost' ? '堆肥养地' : '化肥催长（伤地）', ...here }
            }
          : { ok: false, toast: { message: '这里施肥没用', kind: 'info' as ToastKind } };
      }
      case 'weed': {
        const ok = ctx.farming.weed(ctx, tx, ty);
        return ok
          ? { ok: true, sfx: 'till', popup: { text: '除草', ...here } }
          : { ok: false, toast: { message: '没有杂草', kind: 'info' as ToastKind } };
      }
      case 'harvest': {
        const before = this.state.stats['harvest_yield'] ?? 0;
        const plant = ctx.farming.harvest(ctx, tx, ty);
        if (!plant) return { ok: false, sfx: 'error', toast: { message: '还不能收获', kind: 'info' as ToastKind } };
        this.state.bump('harvest_yield', 0);
        const gain = Math.max(0, (this.state.stats['harvest_yield'] ?? 0) - before);
        return {
          ok: true,
          sfx: 'harvest',
          animate: true,
          popup: { text: gain > 0 ? `收获 +${gain}` : '收获', ...here }
        };
      }
      case 'collect': {
        const moved = this.drainStorage(tx, ty);
        return moved > 0
          ? { ok: true, sfx: 'harvest', animate: true, popup: { text: `收取 ${moved} 件`, ...here } }
          : { ok: true, sfx: 'cluck', toast: { message: '还没产出，等动物吃食', kind: 'info' as ToastKind } };
      }
      case 'use': {
        const building = this.state.buildingAt(tx, ty);
        const def = building ? BUILDINGS[building.defId] : undefined;
        return { ok: true, sfx: 'click', toast: { message: this.serviceHint(def), kind: 'info' as ToastKind } };
      }
      default:
        return { ok: false, toast: { message: VERB_LABEL.idle, kind: 'info' as ToastKind } };
    }
  }

  private serviceHint(def?: BuildingDefinition): string {
    if (!def) return '这里暂时用不上';
    if (def.id === 'market_stall') return '打开背包或市场面板出售农产品';
    if (def.id === 'workbench' || def.id === 'kitchen' || def.id === 'sawmill') return '在制作面板里开工';
    if (def.id === 'research_station') return '研究站每天为你积累科技点';
    if (def.id === 'compost_bin') return '堆肥桶把粪便变成肥料';
    return def.description;
  }

  /** 把畜舍/仓库缓存里的产物搬进玩家背包 */
  private drainStorage(tx: number, ty: number): number {
    const building = this.state.buildingAt(tx, ty);
    return building ? this.drainStorageById(building.id) : 0;
  }

  private drainStorageById(buildingId: string): number {
    const building = this.state.buildings.get(buildingId);
    if (!building) return 0;
    let moved = 0;
    for (const stack of [...building.inventory]) {
      const accepted = Inv.addItem(this.state, stack.itemId, stack.count);
      if (accepted > 0) {
        moved += accepted;
        stack.count -= accepted;
      }
    }
    building.inventory = building.inventory.filter((s) => s.count > 0);
    return moved;
  }

  // -------------------------------------------------------------------------
  // 建造
  // -------------------------------------------------------------------------

  setBuildMode(buildingId: string | null): WorkOutcome {
    this.buildMode = buildingId;
    if (!buildingId) return { ok: true };
    const def = BUILDINGS[buildingId];
    if (!def) return { ok: false, toast: { message: '未知建筑', kind: 'bad' as ToastKind } };
    return { ok: true, sfx: 'click', toast: { message: `放置${def.name}：点地块确认`, kind: 'info' as ToastKind } };
  }

  tryBuildAt(tx: number, ty: number): WorkOutcome {
    const defId = this.buildMode;
    if (!defId) return { ok: false, toast: { message: '先选一种建筑', kind: 'warn' as ToastKind } };
    const built = this.ctx.buildings.place(this.ctx, defId, tx, ty);
    if (!built) {
      // 具体原因由 BuildingSystem 以 toast 给出（避免两条矛盾提示）
      return { ok: false, sfx: 'error' };
    }
    this.buildMode = null;
    this.refreshEcology();
    return {
      ok: true,
      sfx: 'build',
      popup: { text: '建成', tx, ty },
      toast: { message: `${BUILDINGS[defId]?.name ?? defId} 建好了`, kind: 'good' as ToastKind }
    };
  }

  /**
   * 点某块地的唯一入口：近了就当场干活，远了就请求走近并把动作挂起。
   * 返回值交给场景层播音效/飘字；null 表示这次点击只在赶路。
   */
  tapAt(tx: number, ty: number): WorkOutcome | null {
    this.selector.setTapTile(tx, ty);
    if (this.buildMode) {
      this.pendingAct = null;
      return this.tryBuildAt(tx, ty);
    }
    if (this.selector.current().inRange) {
      this.pendingAct = null;
      return this.primaryAction();
    }
    this.pendingAct = { tx, ty, sinceMs: this.gameTimeMs };
    this.onRequestMove?.(tx * TILE_SIZE + TILE_SIZE / 2, ty * TILE_SIZE + TILE_SIZE / 2);
    return null;
  }

  /** 由 MainScene 注入：请求把玩家朝某世界坐标移动 */
  onRequestMove: ((worldX: number, worldY: number) => void) | null = null;
  private pendingAct: {
    tx: number;
    ty: number;
    sinceMs: number;
    lastX?: number;
    lastY?: number;
    stuckMs?: number;
  } | null = null;
  private autoOutcome: WorkOutcome | null = null;
  private gameTimeMs = 0;

  // -------------------------------------------------------------------------
  // 经济 / 制作 / 订单 / 科技
  // -------------------------------------------------------------------------

  sell(itemId: string, count: number): WorkOutcome {
    const gold = this.ctx.economy.sell(this.ctx, itemId, count);
    if (gold <= 0) return { ok: false, sfx: 'error', toast: { message: '现在没人收这个', kind: 'warn' as ToastKind } };
    return {
      ok: true,
      sfx: 'coin',
      popup: {
        text: `+${Math.round(gold)} 金`,
        tx: Math.floor(this.state.player.px / TILE_SIZE),
        ty: Math.floor(this.state.player.py / TILE_SIZE)
      }
    };
  }

  sellAll(): WorkOutcome {
    const gold = this.ctx.economy.sellAll(this.ctx);
    return gold > 0
      ? { ok: true, sfx: 'coin', toast: { message: `清仓卖了 ${Math.round(gold)} 金币`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: '没有可卖的东西', kind: 'info' as ToastKind } };
  }

  craft(recipeId: string): WorkOutcome {
    const check = this.ctx.crafting.canCraft(this.ctx, recipeId);
    if (!check.ok) return { ok: false, sfx: 'error', toast: { message: check.reason ?? '材料不足', kind: 'warn' as ToastKind } };
    const started = this.ctx.crafting.craft(this.ctx, recipeId);
    return started
      ? { ok: true, sfx: 'build', toast: { message: `${RECIPES[recipeId]?.name ?? recipeId} 开工`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: '现在做不了', kind: 'warn' as ToastKind } };
  }

  acceptOrder(orderId: string): WorkOutcome {
    const ok = this.ctx.orders.accept(this.ctx, orderId);
    return ok
      ? { ok: true, sfx: 'click', toast: { message: `接单：${ORDERS_BY_ID[orderId]?.title ?? orderId}`, kind: 'good' as ToastKind } }
      : { ok: false, sfx: 'error', toast: { message: '这个订单现在接不了', kind: 'warn' as ToastKind } };
  }

  deliverOrder(orderId: string): WorkOutcome {
    const ok = this.ctx.orders.deliver(this.ctx, orderId);
    return ok
      ? { ok: true, sfx: 'coin', toast: { message: '订单已交付', kind: 'good' as ToastKind } }
      : { ok: false, sfx: 'error', toast: { message: '货物还没凑齐', kind: 'warn' as ToastKind } };
  }

  research(techId: string): WorkOutcome {
    const check = this.ctx.research.canResearch(this.ctx, techId);
    if (!check.ok) return { ok: false, sfx: 'error', toast: { message: check.reason ?? '暂时研究不了', kind: 'warn' as ToastKind } };
    const ok = this.ctx.research.research(this.ctx, techId);
    return ok
      ? { ok: true, sfx: 'coin', toast: { message: `研究完成：${TECHNOLOGIES[techId]?.name ?? techId}`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: '研究失败', kind: 'warn' as ToastKind } };
  }

  fastForward(days: number): WorkOutcome {
    const before = this.state.clock.day;
    this.time.advance(clamp(days, 0.5, 12));
    const passed = Math.max(0, this.state.clock.day - before);
    this.refreshEcology();
    return {
      ok: true,
      sfx: 'day',
      toast: { message: passed > 0 ? `过了 ${passed} 天` : '时间没有推进', kind: 'info' as ToastKind }
    };
  }

  setPaused(value: boolean): void {
    this.paused = value;
    this.time.pause(value);
  }

  // -------------------------------------------------------------------------
  // 畜牧 / 商店 / 建筑管理
  // 第一版这些系统都已实现，但没有任何调用入口，玩家点不到；这里补上接口。
  // -------------------------------------------------------------------------

  buyAnimal(animalId: string, homeBuildingId: string | null): WorkOutcome {
    const inst = this.ctx.animals.buy(this.ctx, animalId, homeBuildingId);
    if (!inst) return { ok: false, sfx: 'error' };
    return {
      ok: true,
      sfx: 'cluck',
      animate: true,
      popup: { text: `+1 ${ANIMALS[animalId]?.name ?? animalId}`, ...this.playerTile() }
    };
  }

  sellAnimal(animalId: string): WorkOutcome {
    const price = this.ctx.animals.sell(this.ctx, animalId);
    if (price <= 0) return { ok: false, sfx: 'error', toast: { message: '这只已经不在栏里了', kind: 'warn' as ToastKind } };
    return {
      ok: true,
      sfx: 'coin',
      toast: { message: `卖出换回 ${price} 金币`, kind: 'good' as ToastKind }
    };
  }

  cleanCoop(buildingId: string): WorkOutcome {
    const ok = this.ctx.animals.cleanCoop(this.ctx, buildingId);
    return ok
      ? { ok: true, sfx: 'till', toast: { message: '粪便铲进堆肥了', kind: 'good' as ToastKind } }
      : { ok: false, sfx: 'error' };
  }

  feedCoop(buildingId: string, itemId: string, count: number): WorkOutcome {
    const building = this.state.buildings.get(buildingId);
    if (!building) return { ok: false, toast: { message: '畜舍不存在', kind: 'warn' as ToastKind } };
    const owned = Inv.count(this.state, itemId);
    const want = Math.min(count, owned);
    if (want <= 0) return { ok: false, sfx: 'error', toast: { message: `没有${ITEMS[itemId]?.name ?? itemId}`, kind: 'warn' as ToastKind } };
    Inv.removeItem(this.state, itemId, want);
    const added = this.ctx.buildings.addToBuilding(building, itemId, want);
    // 槽位装不下的部分要退还，不能凭空吞掉玩家的料
    if (added < want) Inv.addItem(this.state, itemId, want - added);
    return added > 0
      ? { ok: true, sfx: 'plant', toast: { message: `补进 ${added} 份饲料`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: '饲料槽满了', kind: 'info' as ToastKind } };
  }

  storeItem(buildingId: string, itemId: string, count: number): WorkOutcome {
    return this.feedCoop(buildingId, itemId, count);
  }

  upgradeBuilding(buildingId: string): WorkOutcome {
    const building = this.state.buildings.get(buildingId);
    const before = building?.level ?? 0;
    const ok = this.ctx.buildings.upgrade(this.ctx, buildingId);
    if (!ok) return { ok: false, sfx: 'error' };
    return {
      ok: true,
      sfx: 'build',
      toast: { message: `升级到 Lv.${before + 1}`, kind: 'good' as ToastKind }
    };
  }

  removeBuilding(buildingId: string): WorkOutcome {
    const ok = this.ctx.buildings.remove(this.ctx, buildingId);
    this.refreshEcology();
    return ok
      ? { ok: true, sfx: 'build', toast: { message: '已拆除，退回部分材料', kind: 'good' as ToastKind } }
      : { ok: false, sfx: 'error' };
  }

  buyItem(itemId: string, count: number): WorkOutcome {
    const ok = this.ctx.economy.buy(this.ctx, itemId, count);
    if (!ok) return { ok: false, sfx: 'error' };
    return {
      ok: true,
      sfx: 'coin',
      toast: { message: `买入 ${ITEMS[itemId]?.name ?? itemId} ×${count}`, kind: 'good' as ToastKind }
    };
  }

  /** §16 钓鱼：鱼竿点水域，钓获直接入包，并消耗鱼群存量 */
  fishAt(tx: number, ty: number): WorkOutcome {
    const tile = this.world.getTile(tx, ty);
    if (!tile || (tile.terrainType !== TerrainType.River && tile.terrainType !== TerrainType.Lake)) {
      return { ok: false, toast: { message: '这里没有水', kind: 'info' as ToastKind } };
    }
    if (!this.ctx.player.useStaminaOrKick(6)) {
      return { ok: false, sfx: 'error' };
    }
    const caught = this.ctx.animals.catchWildFish(this.ctx, tx, ty);
    if (caught.length === 0) {
      return { ok: true, sfx: 'water', toast: { message: '今天没咬钩，鱼群可能被打空了', kind: 'info' as ToastKind } };
    }
    for (const c of caught) Inv.addItem(this.state, c.itemId, c.count);
    const text = caught.map((c) => `${ITEMS[c.itemId]?.name ?? c.itemId}×${c.count}`).join(' ');
    return { ok: true, sfx: 'harvest', animate: true, popup: { text, tx, ty } };
  }

  animalOptions(): AnimalOption[] {
    if (!this.started) return [];
    const out: AnimalOption[] = [];
    // 无舍散养的判定与 AnimalSystem.buy 同源：玩家身边 4 格内要有水
    const pt = this.playerTile();
    const freeRangeOk = this.world.tilesInRadius(pt.tx, pt.ty, 4).some((t) => t.hasWater);
    for (const def of Object.values(ANIMALS)) {
      const home = this.ctx.buildings.findCoopFor(this.state, this.definitions(), def.id);
      const affordable = this.state.player.gold >= def.basePrice;
      const placeable = home !== null || freeRangeOk;
      out.push({
        animalId: def.id,
        name: def.name,
        price: def.basePrice,
        description: `${def.name}：每 ${def.produceEveryDays} 天产 ${ITEMS[def.product.itemId]?.name ?? def.product.itemId}`,
        productLabel: ITEMS[def.product.itemId]?.name ?? def.product.itemId,
        affordable,
        homeBuildingId: home?.id ?? null,
        homeLabel: home ? (BUILDINGS[home.defId]?.name ?? home.defId) : null,
        canBuy: affordable && placeable,
        reason: !affordable
          ? `金币不足（需 ${def.basePrice}）`
          : !placeable
            ? `还没有可容纳${def.name}的畜舍`
            : undefined
      });
    }
    return out;
  }

  /** 货架：种子、工具与工业基础料，保证玩家不必为了一个零件去赌采集运气（§28） */
  shopOptions(): ShopItemOption[] {
    if (!this.started) return [];
    const stocked = [
      ...Object.values(CROPS).map((c) => c.seedItemId),
      // ToolDefinition 没有 itemId 字段（契约缺口），物品 id 是 camelCase→snake_case 的约定
      ...Object.values(TOOLS).map((t) => t.id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
      'plank', 'board', 'beam', 'iron', 'glass', 'machine_part', 'circuit', 'fertilizer', 'compost'
    ];
    const out: ShopItemOption[] = [];
    for (const itemId of new Set(stocked)) {
      const def = ITEMS[itemId];
      if (!def) continue;
      const price = Math.round(this.ctx.economy.priceOf(this.ctx, itemId) * 1.3);
      out.push({
        itemId,
        name: def.name,
        category: def.category,
        price,
        affordable: this.state.player.gold >= price,
        owned: Inv.count(this.state, itemId)
      });
    }
    return out.sort((a, b) => a.category.localeCompare(b.category) || a.price - b.price);
  }

  nearbyBuildingInfo(): BuildingInfoView | null {
    if (!this.started) return null;
    const target = this.selector.current();
    const building =
      this.state.buildingAt(target.tx, target.ty) ??
      this.nearestBuilding(NEARBY_BUILDING_TILES);
    return building ? this.buildingInfo(building) : null;
  }

  listLivestockBuildings(): BuildingInfoView[] {
    if (!this.started) return [];
    return [...this.state.buildings.values()]
      .filter((b) => {
        const def = BUILDINGS[b.defId];
        return def ? isHousingBuilding(def) : false;
      })
      .map((b) => this.buildingInfo(b));
  }

  /** 村民名册（§25）：姓名/职业/住所/工作地/此刻在做什么，全部取真实状态 */
  villagers(): VillagerView[] {
    if (!this.started) return [];
    const hour = this.state.clock.hour;
    const placeName = (id: string | null): string | null => {
      if (!id) return null;
      const b = this.state.buildings.get(id);
      return b ? BUILDINGS[b.defId]?.name ?? b.defId : null;
    };
    return [...this.state.npcs.values()].map((n) => ({
      id: n.id,
      name: n.name,
      job: canonicalJob(n.job),
      activity: npcActivity(n, hour).label,
      homeName: placeName(n.homeBuildingId),
      workName: placeName(n.workBuildingId),
      happiness: Math.round(n.happiness),
      onShift: isOnShift(n, hour)
    }));
  }

  /** 把成品从任意储物/生产建筑取回背包（远程操作，移动端不必每次都跑一趟） */
  collectOutput(buildingId: string): WorkOutcome {
    const moved = this.drainStorageById(buildingId);
    return moved > 0
      ? { ok: true, sfx: 'harvest', toast: { message: `取回 ${moved} 件产物`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: '这里暂时没有可取的产物', kind: 'info' as ToastKind } };
  }

  private buildingInfo(building: BuildingInstance): BuildingInfoView {
    const def = BUILDINGS[building.defId];
    const animals = building.animals
      .map((id) => this.state.animals.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a && a.alive))
      .map((a) => ({
        id: a.id,
        animalId: a.defId,
        name: a.name,
        stage: a.stage,
        health: Math.round(a.health * 100),
        hunger: Math.round(a.hunger * 100),
        mood: Math.round(a.mood * 100),
        produceIn: Math.max(0, Math.round(a.produceIn)),
        alive: a.alive
      }));
    const slots = def ? housingSlotsAtLevel(def, building.level) : [];
    const filth = this.state.filth.get(building.id) ?? 0;
    return {
      id: building.id,
      defId: building.defId,
      name: `${def?.name ?? building.defId} Lv.${building.level}`,
      description: def?.description ?? '',
      level: building.level,
      powered: building.powered,
      needsPower: (def?.energyConsumption ?? 0) > 0,
      energyUse: def?.energyConsumption ?? 0,
      waterUse: def?.waterConsumption ?? 0,
      workers: def?.workersRequired ?? 0,
      powerSourceLabel: this.powerSourceLabelFor(building),
      animals,
      stock: building.inventory.map((s) => ({
        itemId: s.itemId,
        label: ITEMS[s.itemId]?.name ?? s.itemId,
        count: s.count
      })),
      upgradeCost: [{ label: '金币', have: Math.floor(this.state.player.gold), need: this.upgradeCost(building) }],
      canUpgrade: this.state.player.gold >= this.upgradeCost(building),
      refund: (def?.cost ?? []).map((c) => ({
        label: ITEMS[c.itemId]?.name ?? c.itemId,
        count: Math.floor(c.count * 0.5)
      })),
      capacityLabel: this.capacityLabelFor(building, def, slots),
      cleanliness: slots.length > 0 ? Math.round(clamp01(1 - filth) * 100) : null,
      feedOptions: this.feedOptionsFor(def)
    };
  }

  /** 这栋建筑的电是谁给的（§22 电网）；poweredBy 由 EnergySystem 在并网时写入 */
  private powerSourceLabelFor(building: BuildingInstance): string | null {
    const sourceId = building.poweredBy[0];
    if (!sourceId) return null;
    const source = this.state.buildings.get(sourceId);
    return source ? BUILDINGS[source.defId]?.name ?? source.defId : null;
  }

  /** 饲料候选：背包里带 feedValue 的物品（§14 谷物→鸡→蛋的循环入口） */
  private feedOptionsFor(def: BuildingDefinition | undefined): { itemId: string; label: string; owned: number }[] {
    if (!def?.animalCapacity && !def?.animalSpecies) return [];
    const out: { itemId: string; label: string; owned: number }[] = [];
    for (const stack of this.state.player.inventory) {
      const item = ITEMS[stack.itemId];
      if (!item?.feedValue || stack.count <= 0) continue;
      out.push({ itemId: stack.itemId, label: item.name, owned: stack.count });
    }
    return out.sort((a, b) => b.owned - a.owned);
  }

  /** 多物种畜舍要逐物种报"在册/上限"，只报主物种会让鸭塘里的鹅看不见位置 */
  private capacityLabelFor(
    building: BuildingInstance,
    def: BuildingDefinition | undefined,
    slots: { animalId: string; max: number }[]
  ): string | null {
    if (!def) return null;
    if (slots.length > 0) {
      return slots
        .map((s) => {
          const name = ITEMS[`live_${s.animalId}`]?.name ?? ANIMALS[s.animalId]?.name ?? s.animalId;
          return `${name} ${speciesOccupants(building, this.state, s.animalId)}/${s.max}`;
        })
        .join('　');
    }
    if (def.storageCapacity) return `库存槽 ${building.inventory.length}/${def.storageCapacity}`;
    if (def.residentCapacity) return `床位 ${building.residents.length}/${def.residentCapacity}`;
    return null;
  }

  private upgradeCost(building: BuildingInstance): number {
    return 120 * building.level;
  }

  private nearestBuilding(maxTiles: number): BuildingInstance | undefined {
    const px = this.state.player.px;
    const py = this.state.player.py;
    let best: BuildingInstance | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const b of this.state.buildings.values()) {
      const def = BUILDINGS[b.defId];
      const cx = (b.tx + (def?.width ?? 2) / 2) * TILE_SIZE;
      const cy = (b.ty + (def?.height ?? 2) / 2) * TILE_SIZE;
      const d = Math.hypot(cx - px, cy - py) / TILE_SIZE;
      // 不设上限的话，村庄另一头的仓库也会被当成"身边的建筑"，设施面板会莫名跳变
      if (d > maxTiles) continue;
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  private playerTile(): { tx: number; ty: number } {
    return {
      tx: Math.floor(this.state.player.px / TILE_SIZE),
      ty: Math.floor(this.state.player.py / TILE_SIZE)
    };
  }

  // -------------------------------------------------------------------------
  // 存档
  // -------------------------------------------------------------------------

  private buildSaveSnapshot(): SaveSnapshot {
    return {
      version: 3,
      savedAt: Date.now(),
      tiles: this.world.serialize(),
      ...this.state.serialize()
    };
  }

  private applySnapshot(data: SaveSnapshot): void {
    this.world.load(data.tiles);
    this.state.restore(data);
    this.state.clock = { ...this.state.clock, ...data.clock };
    this.time.restore(this.state.clock);
    this.bindClock();
    this.weather.restore(
      { weather: this.state.clock.weather, remaining: this.state.clock.weatherRemaining },
      this.state.clock.season
    );
    this.water.restore({ ...this.state.village.water, capacity: 200 });
    this.ecology.restore(this.state.eco.metrics);
    // 玩家位置来自存档，只做边界收敛，不能覆盖回出生点
    this.state.player.px = clamp(this.state.player.px, TILE_SIZE, this.world.width * TILE_SIZE - TILE_SIZE);
    this.state.player.py = clamp(this.state.player.py, TILE_SIZE, this.world.height * TILE_SIZE - TILE_SIZE);
  }

  async save(): Promise<WorkOutcome> {
    const result = await saveGame(SAVE_SLOT_AUTO, this.buildSaveSnapshot(), this.env.store);
    return result.ok
      ? { ok: true, sfx: 'click', toast: { message: `已保存（${this.backendName(result.backend)}）`, kind: 'good' as ToastKind } }
      : { ok: false, toast: { message: `保存失败：${result.error ?? '未知原因'}`, kind: 'bad' as ToastKind } };
  }

  private backendName(backend: string): string {
    return backend === 'indexeddb' ? 'IndexedDB' : '本地存储';
  }

  async load(): Promise<WorkOutcome> {
    const data = await loadGame(SAVE_SLOT_AUTO, this.env.store);
    if (!data) return { ok: false, toast: { message: '没有可用存档', kind: 'warn' as ToastKind } };
    this.applySnapshot(data);
    return { ok: true, sfx: 'click', toast: { message: '读档完成', kind: 'good' as ToastKind } };
  }

  newGame(): WorkOutcome {
    localStorage.removeItem(SEED_KEY);
    return {
      ok: true,
      sfx: 'click',
      toast: { message: '下次刷新将开启一块新荒地', kind: 'info' as ToastKind }
    };
  }

  // -------------------------------------------------------------------------
  // HUD 投影
  // -------------------------------------------------------------------------

  private ensureProjector(): SnapshotProjector {
    if (this.projector) return this.projector;
    this.projector = new SnapshotProjector({
      state: this.state,
      clock: () => this.state.clock,
      eco: () => this.state.eco,
      wateringCan: () => this.state.waterCan,
      energy: () => this.state.village.energy,
      items: ITEMS,
      buildings: BUILDINGS,
      recipes: RECIPES,
      technologies: TECHNOLOGIES,
      contextHint: () => this.contextHint(),
      action: () => this.actionView(),
      target: () => {
        if (!this.started) return null;
        const t = this.selector.current();
        const tile = this.world.getTile(t.tx, t.ty);
        const terrain = tile?.terrainType ?? null;
        return {
          tx: t.tx,
          ty: t.ty,
          terrain,
          water: terrain === TerrainType.River || terrain === TerrainType.Lake,
          inRange: t.inRange,
          occupancy: t.occupancy?.kind ?? null
        };
      },
      paused: () => this.paused,
      buildMode: () => this.buildMode,
      lastSavedAt: () => this.autoSave?.lastSavedAt() ?? 0
    });
    return this.projector;
  }

  /** 主动作键该显示什么、能不能按 —— 与 decideAction 同源 */
  private actionView(): HUDStateSnapshot['action'] {
    if (!this.started) return { verb: '动作', enabled: false, reason: null, kind: 'idle' };
    if (this.buildMode) {
      const def = BUILDINGS[this.buildMode];
      return { verb: `放置${def?.name ?? ''}`.trim(), enabled: true, reason: null, kind: 'build' };
    }
    const { verb, enabled, reason } = this.decideAction();
    return { verb: VERB_LABEL[verb], enabled, reason, kind: enabled ? 'work' : 'idle' };
  }

  /** 移动端最需要的一句话提示：这块地能干什么 */
  private contextHint(): string | null {
    if (!this.started) return null;
    const target = this.selector.current();
    const occ = target.occupancy;
    if (!occ) {
      const tile = this.world.getTile(target.tx, target.ty);
      if (!tile) return null;
      if (tile.terrainType === TerrainType.River || tile.terrainType === TerrainType.Lake) {
        return '水域 · 换鱼竿可钓鱼';
      }
      if (tile.terrainType === TerrainType.Wetland) return '湿地 · 可采芦苇';
      return tile.terrainType === TerrainType.Farmland ? '已翻土 · 可播种' : '空地 · 锄头可翻土';
    }
    const verb = chooseVerb(this.verbContext(target));
    return target.inRange ? VERB_LABEL[verb] : `${VERB_LABEL[verb]} · 需要走近`;
  }

  snapshot(): HUDStateSnapshot {
    if (!this.started) return this.blankSnapshot();
    this.state.waterCan = clamp01(this.state.waterCan);
    return this.ensureProjector().snapshot();
  }

  buildOptions(): ReturnType<GameCoreAPI['buildOptions']> {
    return this.started ? this.ensureProjector().buildOptions() : [];
  }

  craftOptions(): ReturnType<GameCoreAPI['craftOptions']> {
    return this.started ? this.ensureProjector().craftOptions() : [];
  }

  techOptions(): ReturnType<GameCoreAPI['techOptions']> {
    return this.started ? this.ensureProjector().techOptions() : [];
  }

  private blankClock(): ClockState {
    return {
      totalMinutes: 6 * 60,
      day: 1,
      seasonIndex: 0,
      year: 1,
      hour: 6,
      minute: 0,
      timeOfDay: 'dawn',
      season: 'spring',
      weather: 'sunny',
      weatherRemaining: 180,
      temperature: 14
    };
  }

  /** 还没建立村庄时的中性十维（§27），别拿 0 去吓人 */
  private blankHappiness(): HappinessBreakdown {
    return {
      food: 0.5,
      housing: 0.5,
      health: 0.5,
      safety: 0.5,
      nature: 0.5,
      social: 0.5,
      entertainment: 0.5,
      income: 0.5,
      environment: 0.5,
      workload: 0.5
    };
  }

  private blankTarget(): WorkTarget {
    return { tx: 0, ty: 0, occupancy: null, facingTile: { tx: 0, ty: 0 }, inRange: false };
  }

  private blankSnapshot(): HUDStateSnapshot {
    const state = this.state;
    return {
      clock: state?.clock ?? this.blankClock(),
      gold: state?.player.gold ?? 0,
      energy: state?.village.energy ?? {
        produced: 0,
        consumed: 0,
        stored: 0,
        capacity: 0,
        renewableShare: 0,
        sources: [],
        brownout: []
      },
      water: { clean: 0, waste: 0, reservoir: 0, can: 0, demand: 0, treatCapacity: 0 },
      eco: state?.eco ?? {
        metrics: {
          airQuality: 0,
          waterQuality: 0,
          soilHealth: 0,
          forestCover: 0,
          biodiversity: 0,
          renewableShare: 0,
          wasteRecycling: 0,
          carbon: 0,
          farmEfficiency: 0,
          resourceCycle: 0
        },
        score: 0,
        grade: 'D',
        population: 0,
        animals: 0,
        buildings: 0,
        forestTiles: 0
      },
      population: state?.population() ?? 0,
      happiness: projectHappiness(this.blankHappiness()),
      stamina: state?.player.stamina ?? PLAYER_MAX_STAMINA,
      maxStamina: state?.player.maxStamina ?? PLAYER_MAX_STAMINA,
      health: state?.player.health ?? PLAYER_MAX_HEALTH,
      hunger: Math.round((state?.player.hunger ?? 0) * 100),
      thirst: Math.round((state?.player.thirst ?? 0) * 100),
      selectedTool: state?.player.selectedTool ?? ToolType.Hoe,
      tools: state?.player.tools ?? [],
      inventory: (state?.player.inventory ?? []).map((slot) => ({
        ...slot,
        edible: isPlayerFood(ITEMS[slot.itemId])
      })),
      skills: state?.player.skills ?? ({} as never),
      techPoints: state?.techPoints ?? 0,
      unlockedTech: state ? [...state.unlockedTech] : [],
      orders: state?.activeOrders ?? [],
      contextHint: null,
      target: null,
      action: { verb: '动作', enabled: false, reason: null, kind: 'idle' },
      buildMode: null,
      paused: false,
      lastSavedAt: 0
    };
  }

  onEvent(handler: (event: string, payload: unknown) => void): void {
    for (const event of [GameEvent.DayStarted, GameEvent.SeasonChanged, GameEvent.WeatherChanged, GameEvent.EcologyChanged]) {
      bus.on(event, (payload?: unknown) => handler(event, payload));
    }
  }

  dispose(): void {
    bus.removeAllListeners();
  }
}

export function createCore(env: CoreEnv = browserEnv): GameCore {
  return new GameCore(env);
}
