/**
 * RemoteCore：与本地 GameCore **同一个客户端接口**，但它一次玩法都不算（M1）。
 *
 * 场景层（MainScene）拿到的仍然是 `GameCoreAPI`：
 *   · `snapshot()` 返回服务端 `hud` 消息的那份投影（不是本地再算一遍的数字）；
 *   · 所有会改变世界的调用都变成一条 `ClientMsg`，结论由服务端用 `outcome` 回；
 *   · `view.world / view.state / view.clock / view.target` 是一份只读副本，只为渲染服务；
 *   · `outcome` / `event` 继续走场景层既有的音效/飘字/提示路径，反馈不会因为换了服务端而消失。
 *
 * "一个世界只有一个玩家"是 M1 的服务端约束，不是这里的假设：
 * 世界与用户身份全部来自服务端 `welcome.session`，M2 换世界/换成员只需要换 session，
 * 代码里没有任何"我是房主""地图是我的"的分支。
 */
import { TILE_SIZE } from '../constants';
import { GameEvent, type ClockState, type SaveSnapshot, type ToolType } from '../types';
import { bus } from '../events/EventBus';
import { canPlace } from '../entities/Building';
import type { CoreDefs, CoreView, GameCoreAPI, WorkOutcome } from '../GameCoreAPI';
import type { SfxName } from '../managers/AudioManager';
import type {
  AnimalOption,
  BuildingInfoView,
  HUDStateSnapshot,
  ShopItemOption,
  VillagerView
} from '../../ui/contract';
import type { ClientMsg, OpName, ServerMsg } from '../../shared/protocol';
import { Connection, type NetState, type TokenStore } from './connection';
import { RemoteWorldModel } from './worldModel';
import {
  REPLICA_DEFS,
  REPLICA_DEFINITIONS,
  replicaAnimalOptions,
  replicaBuildOptions,
  replicaCraftOptions,
  replicaLivestockBuildings,
  replicaNearbyBuildingInfo,
  replicaShopOptions,
  replicaSnapshot,
  replicaTechOptions,
  replicaVillagers,
  type ProjectionInput
} from './projections';
import {
  createLoginGate,
  createNetBadge,
  type AuthRequest,
  type GateHandlers,
  type LoginGate,
  type NetBadge
} from '../../ui/login';

/** 天气→雨滴密度/压暗强度：与本地核心那张表同源（那边是私有常量、未导出） */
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

/** welcome 之后多久还没等到 worldFull，就承认"世界没送来"（855 KB 在局域网实测远快于此） */
const WORLD_FULL_TIMEOUT_MS = 12_000;
/** 结论队列上限：服务端一口气回太多时丢掉最老的，别让屏幕被一分钟前的提示刷屏 */
const OUTCOME_QUEUE_LIMIT = 24;

export interface RemoteSession {
  userId: string;
  user: string;
  worldId: string;
}

/**
 * 登录界面与状态徽标只读这一份视图。
 * 只给读口：UI 拿不到可写的世界引用，就不会出现"界面顺手改了个数值"。
 */
export interface NetView {
  readonly serverUrl: string;
  readonly session: RemoteSession | null;
  readonly net: NetState;
  /** worldFull 已落地（可以开始渲染世界） */
  readonly worldReady: boolean;
  /** 第一份服务端 hud 已到（HUD 上的数字开始是真的） */
  readonly hudReady: boolean;
  readonly hasToken: boolean;
}

export interface RemoteCoreOptions {
  /** 覆盖 WS 地址（真机联调 / 验证脚本用） */
  url?: string;
  tokenStore?: TokenStore;
  /** 注入已建好的连接：验证脚本用它把假服务端接进来 */
  connection?: Connection;
  /** 登录闸门工厂：默认 DOM 实现；无浏览器环境传 () => null */
  gateFactory?: (view: NetView, handlers: GateHandlers) => LoginGate | null;
  /** 连接状态徽标工厂：默认挂到 #hud-root；传 () => null 关闭 */
  badgeFactory?: (view: NetView, handlers: GateHandlers) => NetBadge | null;
}

export class RemoteCore implements GameCoreAPI, NetView {
  readonly defs: CoreDefs = REPLICA_DEFS;
  readonly model: RemoteWorldModel;
  readonly connection: Connection;

  /** 由 MainScene 注入：请求把玩家朝某世界坐标移动（点远处地块先走近） */
  onRequestMove: ((worldX: number, worldY: number) => void) | null = null;

  private hudSnapshot: HUDStateSnapshot | null = null;
  private netState: NetState;
  private sessionValue: RemoteSession | null = null;
  /** 建造模式与暂停是玩家的界面态：本地立刻生效，服务端 hud 到达后以它为准 */
  private buildModeLocal: string | null = null;
  private pausedLocal = false;
  private lastSavedAt = 0;
  private worldReadyValue = false;

  /** welcome 带回来的世界实例代号，重连时原样交回服务端 */
  private epochValue = 0;
  private hudReadyValue = false;

  /** 服务端回来的结论排队，场景层每帧取一条（与本地核心 takeAutoOutcome 同一条通道） */
  private outcomes: WorkOutcome[] = [];
  /** 点远处地块：走近之后再补发一次 tap 的挂起项 */
  private pendingWalk: {
    tx: number;
    ty: number;
    lastX: number;
    lastY: number;
    stuckMs: number;
    since: number;
  } | null = null;
  /** 摇杆回中后已经补发过一次"停止"，不每帧刷 */
  private stopSent = false;
  private gameTimeMs = 0;

  private pendingAuth: AuthRequest | null = null;
  private worldTimer = 0;
  private saveWaiters: ((outcome: WorkOutcome) => void)[] = [];
  private busCleanups: (() => void)[] = [];
  private gate: LoginGate | null = null;
  private badge: NetBadge | null = null;
  private readonly handlers: GateHandlers;
  private bootResolve: ((mode: 'loaded' | 'new') => void) | null = null;
  private disposed = false;
  /** 交给登录闸门与状态徽标的只读视图工厂；默认用 src/ui/login.ts 的 DOM 实现 */
  private readonly gateFactory: (view: NetView, handlers: GateHandlers) => LoginGate | null;

  constructor(options: RemoteCoreOptions = {}) {
    this.model = new RemoteWorldModel(0);
    this.netState = {
      phase: 'connecting',
      attempt: 0,
      retryInMs: 0,
      reason: 'boot',
      latencyMs: 0,
      url: options.url ?? ''
    };
    this.connection =
      options.connection ??
      new Connection({
        url: options.url,
        tokenStore: options.tokenStore,
        onMessage: (msg) => this.onServerMessage(msg),
        onState: (state) => this.onNetState(state),
        onLinkOpen: () => this.flushPendingAuth()
      });
    this.netState = this.connection.current;
    this.gateFactory = options.gateFactory ?? ((view, handlers) => createLoginGate(view, handlers));
    this.handlers = {
      onSubmit: (request) => this.submitAuth(request),
      onRetry: () => this.retryConnection(),
      onSignOut: () => this.signOut()
    };
    const badgeFactory =
      options.badgeFactory ?? ((view: NetView, handlers: GateHandlers) => createNetBadge(view, handlers));
    this.badge = badgeFactory(this, this.handlers);
  }

  // -------------------------------------------------------------------------
  // NetView
  // -------------------------------------------------------------------------

  get serverUrl(): string {
    return this.connection.serverUrl;
  }

  get session(): RemoteSession | null {
    return this.sessionValue;
  }

  get net(): NetState {
    return this.netState;
  }

  get worldReady(): boolean {
    return this.worldReadyValue;
  }

  get hudReady(): boolean {
    return this.hudReadyValue;
  }

  get hasToken(): boolean {
    return this.connection.tokenAvailable;
  }

  /** 令牌被服务端拒绝 / 玩家主动退出：回到登录闸门 */
  signOut(): void {
    this.connection.forgetToken();
    this.connection.revokeResume();
    this.connection.signedOut('manual_signout');
    this.sessionValue = null;
    this.worldReadyValue = false;
    this.hudSnapshot = null;
    this.gate?.show();
    this.gate?.showAuth();
  }

  // -------------------------------------------------------------------------
  // 渲染层读的视图
  // -------------------------------------------------------------------------

  get view(): CoreView {
    const clock = this.model.state.clock;
    return {
      world: this.model.world,
      state: this.model.state,
      clock,
      weather: clock.weather,
      weatherIntensity: WEATHER_INTENSITY[clock.weather] ?? 0,
      timeOfDay: clock.timeOfDay,
      isNight: clock.timeOfDay === 'night',
      season: clock.season,
      target: this.model.target,
      buildMode: this.hudSnapshot?.buildMode ?? this.buildModeLocal,
      paused: this.hudSnapshot?.paused ?? this.pausedLocal
    };
  }

  /** 服务端 hud 那份投影（+ 本地即时的 target 几何），见 replicaSnapshot 的取舍说明 */
  snapshot(): HUDStateSnapshot {
    return replicaSnapshot(this.projectionInput());
  }

  /**
   * 服务端差量落到副本后哪些 tile 需要重画。
   * TileRenderer 只在可视矩形变化或有脏块时写纹理，所以这些坐标必须交给场景层。
   */
  consumeDirtyTiles(): { tx: number; ty: number }[] {
    return this.model.consumeDirtyTiles();
  }

  /** 服务端此刻的时钟（客户端不再自己走时间，也不做本地插值） */
  get serverClock(): ClockState {
    return this.model.state.clock;
  }

  // -------------------------------------------------------------------------
  // 生命周期
  // -------------------------------------------------------------------------

  /**
   * 连接 → （需要时）登录/注册 → worldFull → 副本落地 → 场景开始渲染。
   * 返回值与本地核心同义：'loaded' = 读到的世界，'new' = 刚开的荒地。
   *
   * ⚠️ 协议没有"新档/读档"标志（交付说明里已请求 `worldFull.fresh`），只能按世界内容推断；
   * 推断只决定开场那一句提示，不参与任何状态判断。
   * 无 DOM 环境（验证脚本）传 `gateFactory: () => null`：那时必须有可用令牌，
   * 否则没人能输入账号，boot 会停在登录阶段 —— 这是设计如此，不是卡死。
   */
  boot(): Promise<'loaded' | 'new'> {
    return new Promise((resolve) => {
      this.bootResolve = resolve;
      this.gate = this.gateFactory(this, this.handlers);
      this.gate?.show();
      this.gate?.setStage(this.hasToken ? 'resuming' : 'auth');
      this.connection.start();
      this.armWorldTimer();
    });
  }

  tick(deltaMs: number): void {
    this.gameTimeMs += deltaMs;
    // 只有玩家位置值得预测，所以每帧也只有它需要对账
    this.model.reconcile(deltaMs);
    this.resolvePendingWalk(deltaMs);
  }

  dispose(): void {
    this.disposed = true;
    this.clearWorldTimer();
    for (const cleanup of this.busCleanups.splice(0)) cleanup();
    this.connection.destroy();
    this.gate?.destroy();
    this.gate = null;
    this.badge?.destroy();
    this.badge = null;
  }

  // -------------------------------------------------------------------------
  // 玩家动作 → 请求
  // -------------------------------------------------------------------------

  movePlayer(dirX: number, dirY: number, running: boolean, deltaMs: number): void {
    // 链路不通就不预测：没有服务端会兑现这段位移，让它"先走过去"等于画一个假位置，
    // 重连后再被拽回来 —— 那正是玩家说的"我断网了角色还在乱走"。
    if (this.netState.phase !== 'online' || !this.connection.linkOpen) {
      this.model.settle();
      return;
    }
    this.model.predictMove(dirX, dirY, running, deltaMs);
    if (dirX === 0 && dirY === 0) {
      // 服务端只会"按最后收到的方向继续走"，所以回中必须补一条零方向 ——
      // 但只补一次，每帧发零方向是在空转带宽。
      if (!this.stopSent) {
        this.stopSent = true;
        this.model.settle();
        this.request({ t: 'move', dx: 0, dy: 0, running: false });
      }
      return;
    }
    this.stopSent = false;
    // 协议注释写明"按住摇杆时每帧发，服务端自己节流"，这里就按它来。
    this.request({ t: 'move', dx: dirX, dy: dirY, running });
  }

  primaryAction(): WorkOutcome {
    const target = this.model.target;
    this.request({ t: 'action', tx: target.tx, ty: target.ty });
    return inputAcknowledgement();
  }

  eat(itemId?: string): WorkOutcome {
    this.request(itemId ? { t: 'eat', itemId } : { t: 'eat' });
    return inputAcknowledgement();
  }

  /**
   * 点一块地：点选先写进副本（高亮与按钮文案立刻跟手），再发 `tap`。
   * 够不够得着由服务端最终判定；本地只负责"人确实走过去"这段位移，
   * 走近后补发同一个 tap —— 与本地核心"点远处先走近"的语义一致。
   */
  tapAt(tx: number, ty: number): WorkOutcome | null {
    this.model.tapTile(tx, ty);
    if (this.view.buildMode) {
      // 建造模式下的点地就是"在这格放置"，服务端按它自己的 buildMode 裁决
      this.pendingWalk = null;
      this.request({ t: 'tap', tx, ty });
      return inputAcknowledgement();
    }
    if (this.model.target.inRange) {
      this.pendingWalk = null;
      this.request({ t: 'tap', tx, ty });
      return inputAcknowledgement();
    }
    this.pendingWalk = {
      tx,
      ty,
      since: this.gameTimeMs,
      lastX: this.model.state.player.px,
      lastY: this.model.state.player.py,
      stuckMs: 0
    };
    // 赶路期间不发 tap：发了只会被服务端判成"够不着"，白刷一条失败提示
    this.onRequestMove?.(tx * TILE_SIZE + TILE_SIZE / 2, ty * TILE_SIZE + TILE_SIZE / 2);
    return null;
  }

  /** "等待生长"：请服务端推进 N 个游戏日。时钟不在客户端，所以这里不给任何本地结论 */
  fastForward(days: number): WorkOutcome {
    this.request({ t: 'fastForward', days });
    return { ok: false };
  }

  setPaused(value: boolean): void {
    this.pausedLocal = value;
    this.op('setPaused', [value]);
  }

  selectTool(tool: ToolType): void {
    this.op('selectTool', [tool]);
    // 换工具是手感：本地按服务端给的 tools 白名单先采纳（按钮文案要立刻跟着变），
    // "这工具到底能不能用"仍由下一个 outcome 说话。
    if (this.model.state.player.tools.includes(tool)) this.model.state.player.selectedTool = tool;
  }

  cycleTool(dir: 1 | -1): void {
    this.op('cycleTool', [dir]);
  }

  setBuildMode(buildingId: string | null): WorkOutcome {
    // 定义表是静态内容，客户端也有：不认识的 id 直接本地拒绝，省一次无用的往返（与本地核心一致）
    if (buildingId && !REPLICA_DEFS.buildings[buildingId]) {
      return { ok: false, toast: { message: '未知建筑', kind: 'bad' } };
    }
    this.buildModeLocal = buildingId;
    this.op('setBuildMode', [buildingId]);
    return { ok: true };
  }

  /**
   * 建造预览的合法性：副本 + 同一份 `canPlace` 纯函数算轮廓颜色。
   * 这是**预览**不是结论：真能不能盖，服务端按它自己的世界判（见 tryBuildAt）。
   */
  canPlaceBuilding(defId: string, tx: number, ty: number): boolean {
    if (!this.worldReadyValue) return false;
    return canPlace(this.model.world, this.model.state, REPLICA_DEFINITIONS, defId, tx, ty).ok;
  }

  /**
   * 在玩家点的那格确认建造。
   * ⚠️ 这里把 tile 一起发给服务端：`op:'confirmBuildAtCursor'` 原本没有参数，
   * 而玩家看的幽灵是他点的那格 —— 不带坐标的话服务端只能按自己的朝向猜，会盖错地方。
   * 服务端需要把这条 op 的参数白名单收 [tx, ty]（交付说明里已列为必须对齐项）。
   */
  tryBuildAt(tx: number, ty: number): WorkOutcome {
    if (!this.view.buildMode) {
      return { ok: false, toast: { message: '先选一种建筑', kind: 'warn' } };
    }
    this.request({ t: 'op', op: 'confirmBuildAtCursor', args: [tx, ty] });
    return inputAcknowledgement();
  }

  fishAt(tx: number, ty: number): WorkOutcome {
    this.op('fishAt', [tx, ty]);
    return { ok: false };
  }

  sell(itemId: string, count: number): WorkOutcome {
    this.op('sellItem', [itemId, count]);
    return { ok: false };
  }

  sellAll(): WorkOutcome {
    this.op('sellAll', []);
    return { ok: false };
  }

  craft(recipeId: string): WorkOutcome {
    this.op('craft', [recipeId]);
    return { ok: false };
  }

  acceptOrder(orderId: string): WorkOutcome {
    this.op('acceptOrder', [orderId]);
    return { ok: false };
  }

  deliverOrder(orderId: string): WorkOutcome {
    this.op('deliverOrder', [orderId]);
    return { ok: false };
  }

  research(techId: string): WorkOutcome {
    this.op('research', [techId]);
    return { ok: false };
  }

  buyAnimal(animalId: string, homeBuildingId: string | null): WorkOutcome {
    this.op('buyAnimal', [animalId, homeBuildingId]);
    return { ok: false };
  }

  sellAnimal(animalId: string): WorkOutcome {
    this.op('sellAnimal', [animalId]);
    return { ok: false };
  }

  cleanCoop(buildingId: string): WorkOutcome {
    this.op('cleanCoop', [buildingId]);
    return { ok: false };
  }

  feedCoop(buildingId: string, itemId: string, count: number): WorkOutcome {
    this.op('feedCoop', [buildingId, itemId, count]);
    return { ok: false };
  }

  upgradeBuilding(buildingId: string): WorkOutcome {
    this.op('upgradeBuilding', [buildingId]);
    return { ok: false };
  }

  removeBuilding(buildingId: string): WorkOutcome {
    this.op('removeBuilding', [buildingId]);
    return { ok: false };
  }

  buyItem(itemId: string, count: number): WorkOutcome {
    this.op('buyItem', [itemId, count]);
    return { ok: false };
  }

  storeItem(buildingId: string, itemId: string, count: number): WorkOutcome {
    this.op('storeItem', [buildingId, itemId, count]);
    return { ok: false };
  }

  collectOutput(buildingId: string): WorkOutcome {
    this.op('collectOutput', [buildingId]);
    return { ok: false };
  }

  newGame(): WorkOutcome {
    this.op('newGame', []);
    return { ok: true };
  }

  /**
   * 存档 = 请服务端落库（`saveNow`）。协议没为它定义回执，所以这里等一条
   * `outcome{op:'saveNow'}` 或 `event: save:completed`；等不到就如实说没确认，
   * 绝不把"请求已发出"演成"已保存"。
   */
  save(): Promise<WorkOutcome> {
    return new Promise((resolve) => {
      if (!this.request({ t: 'saveNow' })) {
        resolve({
          ok: false,
          toast: { message: '现在连不上服务器，这条存档请求没能发出去', kind: 'warn' }
        });
        return;
      }
      this.saveWaiters.push(resolve);
    });
  }

  /**
   * 云端存档只在进入世界时下发一次（worldFull）；协议里没有"再拉一次世界"的请求，
   * 所以 load 不做假装重读，只把规则说清楚（已请求补 `{t:'reload'}`）。
   */
  load(): Promise<WorkOutcome> {
    return Promise.resolve({
      ok: false,
      toast: { message: '进度由服务器保管，重新进入世界就会载入最新一份', kind: 'info' }
    });
  }

  // -------------------------------------------------------------------------
  // 面板列表（协议里没有对应的投影消息，取舍见 projections.ts 头部）
  // -------------------------------------------------------------------------

  buildOptions(): ReturnType<GameCoreAPI['buildOptions']> {
    return this.worldReadyValue ? replicaBuildOptions(this.projectionInput()) : [];
  }

  craftOptions(): ReturnType<GameCoreAPI['craftOptions']> {
    return this.worldReadyValue ? replicaCraftOptions(this.projectionInput()) : [];
  }

  techOptions(): ReturnType<GameCoreAPI['techOptions']> {
    return this.worldReadyValue ? replicaTechOptions(this.projectionInput()) : [];
  }

  animalOptions(): AnimalOption[] {
    return this.worldReadyValue ? replicaAnimalOptions(this.projectionInput()) : [];
  }

  shopOptions(): ShopItemOption[] {
    return this.worldReadyValue ? replicaShopOptions(this.projectionInput()) : [];
  }

  nearbyBuildingInfo(): BuildingInfoView | null {
    if (!this.worldReadyValue) return null;
    return replicaNearbyBuildingInfo(this.model.state, this.model.target);
  }

  listLivestockBuildings(): BuildingInfoView[] {
    if (!this.worldReadyValue) return [];
    return replicaLivestockBuildings(this.model.state);
  }

  villagers(): VillagerView[] {
    if (!this.worldReadyValue) return [];
    return replicaVillagers(this.model.state);
  }

  /** 场景层每帧取一条服务端结论：与本地核心的 takeAutoOutcome 同一条反馈通道 */
  takeAutoOutcome(): WorkOutcome | null {
    return this.outcomes.shift() ?? null;
  }

  /** 与本地核心一致：把日/季/天气/生态事件桥到事件总线，场景层的音效接线一行不用改 */
  onEvent(handler: (event: string, payload: unknown) => void): void {
    for (const event of [
      GameEvent.DayStarted,
      GameEvent.SeasonChanged,
      GameEvent.WeatherChanged,
      GameEvent.EcologyChanged
    ]) {
      const wrapped = (payload?: unknown): void => handler(event, payload);
      bus.on(event, wrapped);
      this.busCleanups.push(() => bus.off(event, wrapped));
    }
  }

  // -------------------------------------------------------------------------
  // 内部：连接与消息
  // -------------------------------------------------------------------------

  private projectionInput(): ProjectionInput {
    return {
      state: this.model.state,
      world: this.model.world,
      target: this.model.target,
      hud: this.hudSnapshot,
      buildMode: this.view.buildMode,
      paused: this.view.paused,
      lastSavedAt: this.lastSavedAt
    };
  }

  private op(name: OpName, args: unknown[]): boolean {
    return this.request({ t: 'op', op: name, args });
  }

  /** 唯一的写出口：链路不通就一个字都不往 socket 上写（往死管子里写只有假成功） */
  private request(msg: ClientMsg): boolean {
    if (this.disposed) return false;
    return this.connection.send(msg);
  }

  private onNetState(state: NetState): void {
    this.netState = state;
    if (state.phase !== 'online' && this.saveWaiters.length > 0) {
      this.resolveSaveWaiters({ ok: false, toast: { message: '连接断开了，这条存档没能确认', kind: 'warn' } });
    }
    if (state.phase === 'signedOut') {
      this.sessionValue = null;
      this.worldReadyValue = false;
      this.hudSnapshot = null;
      this.gate?.show();
      this.gate?.showAuth();
    }
    this.badge?.update(this);
    this.gate?.setNet(state);
    if (state.phase === 'online' && !this.worldReadyValue) this.armWorldTimer();
  }

  private onServerMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'welcome': {
        this.sessionValue = {
          userId: msg.session.userId,
          user: msg.session.user,
          worldId: msg.session.worldId
        };
        // epoch 是服务端这份世界实例的代号，只有 welcome 里给一次；
        // 重连时原样带回去，对不上就说明世界实例换过（重启/重装载），必须走全量。
        this.epochValue = msg.epoch;
        // 令牌只在这条消息里出现过一次：存不下来，下次刷新就只能回登录页重输密码。
        const issued = msg.session.token;
        if (typeof issued === 'string' && issued.length > 0) this.connection.saveToken(issued);
        this.gate?.setStage('world');
        this.badge?.update(this);
        break;
      }
      case 'authError':
        this.gate?.setAuthError(msg.code, msg.message);
        break;
      case 'worldFull':
        this.clearWorldTimer();
        this.applyWorldFull(msg.seed, msg.snapshot, msg.seq);
        break;
      case 'resumed':
        // 服务端认了这份副本，只补发缺的差量：不会有 worldFull，所以世界就绪状态要自己续上
        this.clearWorldTimer();
        this.worldReadyValue = true;
        if (this.hudReadyValue) this.gate?.setStage('ready');
        this.bootResolve?.('loaded');
        this.bootResolve = null;
        this.badge?.update(this);
        break;
      case 'worldDiff':
        this.model.applyWorldDiff(msg.seq, msg.tiles);
        break;
      case 'stateDiff':
        this.model.applyStateDiff(msg.seq, msg.patch);
        break;
      case 'hud':
        this.hudSnapshot = msg.hud;
        if (msg.hud.lastSavedAt > 0) this.lastSavedAt = msg.hud.lastSavedAt;
        // hud 带的是完整 ClockState：副本的时钟以它为准（客户端不自走时间）
        this.model.adoptClock(msg.hud.clock);
        if (!this.hudReadyValue) {
          this.hudReadyValue = true;
          this.gate?.setStage('ready');
        }
        break;
      case 'clock':
        this.model.applyClock(msg);
        break;
      case 'outcome':
        this.onOutcome(msg);
        break;
      case 'event':
        this.onEventMessage(msg.name, msg.payload);
        break;
      case 'bye':
        // 服务端明确说再见：不自动重连，原因原样交给界面（区分"断网"与"被请出去"）
        this.resolveSaveWaiters({
          ok: false,
          toast: { message: `服务器结束了这次连接：${msg.reason}`, kind: 'warn' }
        });
        this.badge?.update(this);
        break;
      case 'pong':
        break; // 往返时延已在 connection.ts 里消化成 latency
    }
  }

  private applyWorldFull(seed: number, snapshot: SaveSnapshot, seq: number): void {
    this.model.applyWorldFull(seed, snapshot, seq);
    this.worldReadyValue = true;
    // 到这里手上这份才是完整的：允许下一次重连只补差量
    this.connection.allowResume(this.sessionValue?.worldId ?? '', this.epochValue, () => this.model.lastSeq);
    this.lastSavedAt = snapshot.savedAt;
    this.gate?.setWorldLoaded(measureSnapshotBytes(snapshot), this.model.world.width, this.model.world.height);
    if (this.hudReadyValue) this.gate?.setStage('ready');
    this.bootResolve?.(this.looksFreshWorld(snapshot) ? 'new' : 'loaded');
    this.bootResolve = null;
    this.badge?.update(this);
  }

  /**
   * 「荒地」判定：第 1 天、没有作物也没有建筑。
   * 协议没有 fresh/loaded 标志（已请求 `worldFull.fresh`），所以按内容推断；
   * 它只决定开场那一句提示说什么，不参与任何状态判断。
   */
  private looksFreshWorld(snapshot: SaveSnapshot): boolean {
    return snapshot.clock.day <= 1 && snapshot.buildings.length === 0 && snapshot.plants.length === 0;
  }

  private onOutcome(msg: Extract<ServerMsg, { t: 'outcome' }>): void {
    const outcome: WorkOutcome = {
      ok: msg.ok,
      toast: msg.toast,
      popup: msg.popup,
      sfx: msg.sfx as SfxName | undefined,
      animate: msg.animate
    };
    // 建造成功 = 这个模式已经被用掉：本地镜像立刻退出，
    // 否则幽灵要一直跟到下一份 hud（最多一秒）才消失。
    if (msg.ok && (msg.op === 'confirmBuildAtCursor' || msg.op === 'tap')) this.buildModeLocal = null;
    if (msg.op === 'saveNow') {
      if (msg.ok) this.lastSavedAt = Date.now();
      this.resolveSaveWaiters(outcome);
      return;
    }
    this.outcomes.push(outcome);
    if (this.outcomes.length > OUTCOME_QUEUE_LIMIT) this.outcomes.splice(0, this.outcomes.length - OUTCOME_QUEUE_LIMIT);
  }

  private onEventMessage(name: string, payload: unknown): void {
    if (name === 'save:completed' || name === 'saved') {
      this.lastSavedAt = Date.now();
      this.resolveSaveWaiters({ ok: true, toast: { message: '已存档（服务器）', kind: 'good' } });
      return;
    }
    // 服务端事件原样进 EventBus：MainScene 的 DayStarted / SeasonChanged 音效、
    // UIScene 的飘字与高亮这些既有反馈路径，换了网络也照样响
    bus.emit(name, payload);
  }

  private resolveSaveWaiters(outcome: WorkOutcome): void {
    for (const resolve of this.saveWaiters.splice(0)) resolve(outcome);
  }

  /** 走近了就把那一次点地补发出去；1.2 秒没挪窝就如实说这条路被挡了 */
  private resolvePendingWalk(deltaMs: number): void {
    const pending = this.pendingWalk;
    if (!pending) return;
    const player = this.model.state.player;
    const target = this.model.target;
    if (target.tx === pending.tx && target.ty === pending.ty && target.inRange) {
      this.pendingWalk = null;
      this.request({ t: 'tap', tx: pending.tx, ty: pending.ty });
      return;
    }
    const moved = Math.hypot(player.px - pending.lastX, player.py - pending.lastY);
    pending.lastX = player.px;
    pending.lastY = player.py;
    pending.stuckMs = moved < 1 ? pending.stuckMs + deltaMs : 0;
    if (pending.stuckMs > 1_200) {
      this.pendingWalk = null;
      this.outcomes.push({
        ok: false,
        toast: { message: '这条路被挡住了，绕一下再点', kind: 'warn' }
      });
      return;
    }
    // 6 秒还没到（玩家中途拿摇杆去了别处）就作废，免得他早就走开了却突然干起活
    if (this.gameTimeMs - pending.since > 6_000) this.pendingWalk = null;
  }

  private flushPendingAuth(): void {
    const pending = this.pendingAuth;
    if (!pending || !this.connection.linkOpen) return;
    const sent =
      pending.kind === 'login'
        ? this.connection.login(pending.user, pending.pass)
        : this.connection.register(pending.user, pending.pass);
    if (sent) this.pendingAuth = null;
  }

  /** 登录界面提交：链路没开就挂起来，onopen 时补发（玩家不需要等按钮） */
  private submitAuth(request: AuthRequest): void {
    this.pendingAuth = request;
    if (!this.connection.linkOpen) {
      this.retryConnection();
      this.gate?.setStage('connecting');
      return;
    }
    this.flushPendingAuth();
    this.gate?.setStage('auth');
  }

  private retryConnection(): void {
    this.clearWorldTimer();
    this.connection.retryNow();
    this.armWorldTimer();
  }

  private armWorldTimer(): void {
    this.clearWorldTimer();
    this.worldTimer = window.setTimeout(() => {
      this.worldTimer = 0;
      if (this.worldReadyValue) return;
      this.gate?.setStage('world-timeout');
    }, WORLD_FULL_TIMEOUT_MS);
  }

  private clearWorldTimer(): void {
    if (this.worldTimer !== 0) {
      window.clearTimeout(this.worldTimer);
      this.worldTimer = 0;
    }
  }
}

/**
 * 请求已发出的本地回执：不是"成功"，只是"手指按下要有动静"。
 * `ok:false` 表示结论还没来（服务端会用 outcome 给真正的成/败），
 * animate 让角色压一下身 —— 触屏没有悬停可依赖，这一下就是"我收到你的输入了"。
 */
function inputAcknowledgement(): WorkOutcome {
  return { ok: false, animate: true };
}

/** worldFull 那帧的真实体量：测量序列化长度，界面显示的是量出来的 KB，不是估的 */
function measureSnapshotBytes(snapshot: SaveSnapshot): number {
  try {
    return new Blob([JSON.stringify(snapshot)]).size;
  } catch {
    return JSON.stringify(snapshot).length;
  }
}

export function createRemoteCore(options: RemoteCoreOptions = {}): GameCoreAPI {
  return new RemoteCore(options);
}

export type { NetState };
