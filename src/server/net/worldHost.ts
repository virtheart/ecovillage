/**
 * WorldHost：一个在线世界 = 一个 GameCore 实例 + 若干条连接。
 *
 * 三条设计前提，都能在代码里看到落点：
 *  1. 模拟通过 `createCore(CoreEnv)` 这一条接缝跑在服务端，seed 与存档都落 Postgres。
 *     浏览器那份 `browserEnv` 把 seed 放在 localStorage['ecovillage.worldSeed']，
 *     换设备就等于换一张图——把 seed 变成库里的列，正是 M1 的全部意义。
 *  2. 服务端是唯一时钟：`step()` 由 loop.ts 按固定步长驱动，客户端没有推进时间的权力
 *     （`fastForward` 变成"申请"，核心自己还会再夹一遍范围）。
 *  3. 全量世界只在下行走消息一次：连接/重连时发 `worldFull`（实测 855 KB），
 *     稳态发 `hud` + `clock` + 差量。
 *
 * 关于全局 EventBus（为什么这里不用 `core.onEvent()`）：
 * `src/game/events/EventBus.ts` 导出的是**进程级单例** `bus`；`core.onEvent()` 往上挂监听，
 * 而 `core.dispose()` 是 `bus.removeAllListeners()`（把别人的监听也一起摘）。
 * 同一进程跑多个世界时，前者会把 A 世界的日结事件推给 B 世界的连接，
 * 后者会让还在跑的世界静默失去生态日结算。所以：
 *  - 事件由我自己从**权威时钟的差分**里推（日/季/天气变了才发 event）；
 *  - 只有在确认本进程只剩这一个世界时才调用 `dispose()`。
 * 真正的修法在交付说明里（bus 变成 core 的实例成员）。
 */

import { SAVE_SLOT_AUTO, TILE_SIZE } from '../../game/constants';
import { GameEvent } from '../../game/types';
import { createCore } from '../../game/core/createCore';
import { loadGame } from '../../game/systems/SaveSystem';
import type { CoreEnv, GameCoreAPI, WorkOutcome } from '../../game/GameCoreAPI';
import type { SaveSnapshot } from '../../game/types';
import type { ClientMsg, ServerMsg, TilePatch } from '../../shared/protocol';
import { StateDiffer, TileDiffer, TILE_BURST_LIMIT } from './diffs';
import { checkOpArgs, dispatchOp, outcomeMessage } from './messages';
import { PgSaveStore, WorldRepository, randomSeed } from './saveStore';
import type { Database } from './db';

// --- 可调项 -----------------------------------------------------------------
/** HUD 下发频率：2 Hz。§40 那些数字不需要 60 Hz 才显得"活着" */
const HUD_INTERVAL_MS = 500;
/** 权威时钟：1 Hz 一次，另外只在日/季/天气真的变了时补 event */
const CLOCK_INTERVAL_MS = 1_000;
/** 动态差量（stateDiff）下发周期 */
const DIFF_INTERVAL_MS = 1_000;
/**
 * 静态 tile 差量：**3 秒一次**，或者一次攒够 TILE_BURST_LIMIT 格就当场发。
 * lead 的更正记录在案：我先前收到的"这轮根本不发 worldDiff"是没改过的说法，
 * 别照旧执行——StatePatch 无法表达"删除"，`occupancy = null` 只能靠这条消息说话。
 */
const WORLD_DIFF_INTERVAL_MS = 3_000;
/** 单条 worldDiff 最多带多少格：大面积翻土时分批，别把一个包撑成第二个 worldFull */
const MAX_TILE_PATCHES_PER_MESSAGE = 2_000;
/**
 * 落盘周期：30 s。
 * 这个数字是量出来的，不是拍的：payload ~855 KB，1 s 一存等于让数据库每秒为一个世界
 * 吃 855 KB；而"最多丢 30 秒操作"在种田游戏里是可以接受的代价（docs/multiplayer.md §1）。
 */
const SAVE_INTERVAL_MS = 30_000;
/** 摇杆意图保鲜期：客户端每帧都发，断流就当作松手，不能让角色自己走下去 */
const MOVE_INTENT_TTL_MS = 400;
/** 走近判定距离（像素） */
const WALK_STOP_PX = TILE_SIZE * 0.6;
/** 寻路的超时与卡住判定：刻意与 createCore.resolvePendingAct 用的 6000/1200 对齐，两边同时放弃 */
const WALK_MAX_MS = 6_000;
const WALK_STUCK_MS = 1_200;
const WALK_STUCK_PX = 1;
/** 连续 N 次写盘失败 = 判定数据库不可用（见 degradeNow） */
const MAX_DB_FAILURES = 3;
/** 降级后的恢复探测周期 */
const DB_RETRY_INTERVAL_MS = 5_000;
/** M1 一个世界一条连接；第二玩家是 M2 的范围（那时这里换成成员表 + 多条连接） */
const MAX_LINKS_PER_WORLD = 1;
/** 重开一局的二次确认窗口：协议里 newGame 没有 confirm 字段，服务端自己加一道保险 */
const RESTART_ARM_MS = 10_000;
/** 最后一条连接断开后的空转宽限：世界继续跑这么久，然后冻结（刷新页面不该被当成下线） */
/**
 * 重连不重发全量：把最近的 stateDiff / worldDiff 留在一个小环形窗口里，
 * 客户端报上"我手上的 worldId + seq + epoch"对得上就只补它缺的那几包。
 * 实测一份 worldFull 走网线 636 KB（裸 1.7 MB，deflate 省 63.1%），
 * 手机上 wifi 抖一下就付一次，太贵；而稳态差量实测只有 2～3 KB。
 */
const RESUME_WINDOW_PACKETS = 240;
/** 窗口按包数和字节数双重裁剪：大面积翻土那种 tile 突发不能把内存吃掉 */
const RESUME_WINDOW_BYTES = 512_000;
/** 进程级随机基准：服务端重启后 epoch 必然不同，客户端那份旧副本就不会被误接 */
const PROCESS_EPOCH_BASE = Math.floor(Math.random() * 1_000_000_000);

const IDLE_GRACE_MS = 20_000;

export interface ClientLink {
  readonly id: string;
  /** 还能不能发（用来识别"刷新页面留下的僵尸连接"） */
  readonly isOpen: boolean;
  /**
   * 这条连接当前使用的会话令牌，鉴权通过后由 index 写入。
   * 挂在连接上而不是挂在世界上：M2 时同一个世界有多条连接，各有各的令牌，
   * 而 welcome 是按连接发的。
   */
  sessionToken: string;
  send(message: ServerMsg): void;
  close(reason: string): void;
}

export interface HostIdentity {
  readonly userId: string;
  readonly user: string;
}

export interface HostDeps {
  readonly db: Database;
  readonly repo: WorldRepository;
  readonly log: (message: string) => void;
  /** 由 WorldHost 注入：本进程是否只有这一个世界（决定 dispose 是否安全） */
  readonly isLastHostedWorld: () => boolean;
}

export interface CreatedWorld {
  readonly host: HostedWorld;
  /** 本次装载是新荒地还是有存档；both 时 payloadUnreadable 才可能是 true */
  readonly mode: 'new' | 'loaded';
}

interface MoveIntent {
  readonly dx: number;
  readonly dy: number;
  readonly running: boolean;
  readonly at: number;
}

interface WalkRequest {
  readonly x: number;
  readonly y: number;
  readonly startedAt: number;
  lastX: number;
  lastY: number;
  stuckMs: number;
}

export type SaveReason = 'interval' | 'disconnect' | 'client' | 'worldFull' | 'retry' | 'shutdown';

export class HostedWorld {
  /** 重开一局会换掉整个 core 实例，所以它不是 readonly */
  core: GameCoreAPI;
  readonly worldId: string;
  private readonly store: PgSaveStore;
  private readonly tileDiffer = new TileDiffer();
  private readonly stateDiffer = new StateDiffer();
  /** 攒着还没发出去的 tile 变化（同一格后发的覆盖先发的，所以按坐标建键） */
  private readonly pendingTiles = new Map<string, TilePatch>();
  private readonly links = new Set<ClientLink>();

  private seed: number | null;
  private seedDirty = false;
  private seq = 0;
  private dirty = false;
  private moveIntent: MoveIntent | null = null;
  private walk: WalkRequest | null = null;
  private lastHudAt = 0;
  private lastClockAt = 0;
  private lastDiffAt = 0;
  private lastWorldDiffAt = 0;
  private lastSaveAt = 0;
  private lastDbRetryAt = 0;
  private lastStepAt = 0;
  private dbFailures = 0;
  private degraded = false;
  private stopped = false;
  private leftAt = 0;
  private savedAt = 0;
  private lastDay = 0;
  private lastSeason = '';
  private lastWeather = '';
  private armedRestartAt = 0;
  private persisting: Promise<boolean> | null = null;
  /**
   * 握手是否走完。走完之前一律不发差量：
   * 探针就抓到过一次——greet() 还在 await 存档的时候 flush() 已经跑起来了，
   * 差量基线还是全 0，于是整张地图被当成"变过"，一上来就糊了客户端 114 KB worldDiff
   * + 170 KB stateDiff，而客户端这时连 worldFull 都还没拿到。
   */
  private ready = false;
  /**
   * 库里有 payload 但核心没能把它读成快照（版本不符或数据损坏）。
   * 这时**绝对不能**落盘：那份 855 KB 的 blob 是玩家唯一的存档，
   * 用一个新生成的世界盖掉它就是把"读不出来"变成"存档没了"。
   */
  private payloadUnreadable = false;

  /** 上面那个标记的具体原因（版本策略拒绝 / payload 损坏），只给日志用 */
  private unreadableReason: string | null = null;

  /**
   * 这份世界实例的代号。核心被重装载（重开一局 / 从库里重建）时 +1 并清空重放窗口，
   * 于是任何"我手上还有 seq=N"的声明都会对不上 —— 宁可重发全量，
   * 也不能让一份过期副本接在一个新世界上（那会表现为"我看到的东西按不下去"）。
   */
  private epoch = PROCESS_EPOCH_BASE;

  private readonly recent: { seq: number; bytes: number; msg: ServerMsg }[] = [];
  private recentBytes = 0;

  private constructor(
    private readonly deps: HostDeps,
    private readonly identity: HostIdentity,
    worldId: string,
    seed: number
  ) {
    this.worldId = worldId;
    this.seed = seed;
    this.store = new PgSaveStore(deps.repo, worldId);
    this.core = createCore(this.buildEnv());
    this.bindCore();
  }

  /**
   * 把核心的"请走近"请求接到服务端的驱动上。
   * 浏览器里这一路由 MainScene 注入（`core.onRequestMove = walkTo`），
   * 服务端没有场景，不接的话"点远处地块"就永远只在 1.2 秒后回一句"这条路被挡住了"。
   */
  private bindCore(): void {
    this.core.onRequestMove = (worldX: number, worldY: number) => {
      const player = this.core.view.state.player;
      this.walk = {
        x: worldX,
        y: worldY,
        startedAt: Date.now(),
        lastX: player.px,
        lastY: player.py,
        stuckMs: 0
      };
    };
  }

  get ownerId(): string {
    return this.identity.userId;
  }

  // -------------------------------------------------------------------------
  // 装载
  // -------------------------------------------------------------------------

  /** 建世界行（seed 立刻落库）→ 造 core → boot */
  static async create(deps: HostDeps, identity: HostIdentity): Promise<CreatedWorld> {
    let row = await deps.repo.findByOwner(identity.userId);
    if (!row) row = await deps.repo.create(identity.userId);
    const host = new HostedWorld(deps, identity, row.id, row.seed);
    const mode = await host.core.boot();
    host.primeDiffer();
    if (row.hasSave && mode === 'new' && !host.payloadUnreadable) {
      // 兜底：库里有 payload、核心却开了新荒地，而 CoreEnv.onSaveRejected 没报过原因。
      // 同样按"存档不可用"处理——写盘会把玩家唯一的存档盖掉。
      host.payloadUnreadable = true;
      host.unreadableReason = 'unknown';
      deps.log(
        `世界 ${row.id} 的存档读不出来（未上报原因）。已禁止写盘以免覆盖唯一存档；` +
          `迁移策略见 docs/multiplayer.md §4 M1 第 4 条。`
      );
    }
    deps.log(`世界 ${row.id} 已装载（${mode === 'new' ? '新荒地' : '读档'}），seed=${row.seed}`);
    return { host, mode };
  }

  /** 世界是否还该被 tick */
  shouldStep(nowMs: number): boolean {
    if (this.stopped || this.degraded || this.payloadUnreadable) return false;
    if (this.links.size > 0) return true;
    // 没人看着就冻住：M1 不做离线时间推进（否则回来会发现牲畜饿死、庄稼枯了）
    return this.leftAt !== 0 && nowMs - this.leftAt < IDLE_GRACE_MS;
  }

  isStopped(): boolean {
    return this.stopped;
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  // -------------------------------------------------------------------------
  // 连接
  // -------------------------------------------------------------------------

  /**
   * 握手：welcome →（能续上就 resumed + 补差量，否则 worldFull）。返回 false 表示这条连接不该继续。
   */
  async greet(link: ClientLink, resume?: { worldId: string; seq: number; epoch: number } | null): Promise<boolean> {
    this.ready = false;
    if (this.payloadUnreadable) {
      link.send({ t: 'bye', reason: BYE_UNREADABLE });
      link.close(BYE_UNREADABLE);
      return false;
    }
    link.send({
      t: 'welcome',
      session: {
        userId: this.identity.userId,
        user: this.identity.user,
        worldId: this.worldId,
        token: link.sessionToken
      },
      epoch: this.epoch
    });
    if (resume && this.canResume(resume)) {
      const missed = this.recent.filter((p) => p.seq > resume.seq);
      const to = missed.length > 0 ? missed[missed.length - 1]!.seq : resume.seq;
      link.send({ t: 'resumed', from: resume.seq, to });
      for (const packet of missed) link.send(packet.msg);
      this.ready = true;
      this.deps.log(
        `连接 ${link.id} 续上世界 ${this.worldId}（seq ${resume.seq}→${to}，补 ${missed.length} 包差量，` +
          `没有重发 worldFull）`
      );
      return true;
    }
    const full = await this.buildFullSnapshot();
    if (!full) {
      this.degradeNow('无法生成全量世界状态');
      return false;
    }
    link.send({ t: 'worldFull', seq: this.nextSeq(), seed: full.seed, snapshot: full.snapshot });
    // 差量基线要在 worldFull 之后建立：否则第一批差量会把客户端刚拿到的东西再发一遍
    this.primeDiffer();
    const clock = this.core.view.clock;
    this.lastDay = clock.day;
    this.lastSeason = clock.season;
    this.lastWeather = clock.weather;
    const now = Date.now();
    this.lastHudAt = now;
    this.lastClockAt = now;
    this.lastDiffAt = now;
    this.lastWorldDiffAt = now;
    this.ready = true;
    return true;
  }

  /**
   * 这份客户端副本还作数吗：worldId、epoch 都要对上，且缺的那段还在重放窗口里。
   * 任何一条不满足都退化成全量 —— 多发一次 636 KB 是可接受的代价，
   * 让客户端拿过期世界接新世界是不可接受的。
   */
  private canResume(resume: { worldId: string; seq: number; epoch: number }): boolean {
    if (resume.worldId !== this.worldId) return false;
    if (resume.epoch !== this.epoch) return false;
    // 一条都没缺（比如同一进程立刻重发 hello）：直接续
    if (resume.seq >= this.seq) return true;
    const oldest = this.recent[0];
    return !!oldest && oldest.seq <= resume.seq + 1;
  }

  /** 只记会改客户端世界里那份模型的两类包；hud/clock 一秒内会再来一份，不值得占窗口 */
  private remember(msg: ServerMsg): void {
    if (msg.t !== 'stateDiff' && msg.t !== 'worldDiff') return;
    const bytes = JSON.stringify(msg).length;
    this.recent.push({ seq: msg.seq, bytes, msg });
    this.recentBytes += bytes;
    while (this.recent.length > RESUME_WINDOW_PACKETS || this.recentBytes > RESUME_WINDOW_BYTES) {
      const dropped = this.recent.shift();
      if (!dropped) break;
      this.recentBytes -= dropped.bytes;
    }
  }

  /** 重装载世界后旧副本一律作废 */
  private invalidateResume(): void {
    this.epoch += 1;
    this.recent.length = 0;
    this.recentBytes = 0;
  }

  attach(link: ClientLink): { ok: boolean; reason?: string } {
    // 僵尸连接：刷新页面时旧 TCP 可能还没收到 close，但它的 readyState 已经不是 OPEN
    for (const existing of [...this.links]) {
      // 同一条连接重复进来（登录后又重发一次 login）要先摘掉自己，否则会被自己的名额挡住
      if (!existing.isOpen || existing.id === link.id) this.links.delete(existing);
    }
    if (this.links.size >= MAX_LINKS_PER_WORLD) {
      return { ok: false, reason: BYE_BUSY };
    }
    this.links.add(link);
    this.leftAt = 0;
    this.armedRestartAt = 0;
    return { ok: true };
  }

  detach(link: ClientLink): void {
    if (!this.links.delete(link)) return;
    this.moveIntent = null;
    this.walk = null;
    if (this.links.size === 0) {
      this.leftAt = Date.now();
      // 断线即落盘：这是"云上存档"唯一必须兑现的预期
      void this.persist('disconnect');
    }
  }

  // -------------------------------------------------------------------------
  // 命令入口（已通过 messages.ts 的校验与限流）
  // -------------------------------------------------------------------------

  handle(link: ClientLink, msg: ClientMsg): void {
    if (this.stopped || this.degraded || this.payloadUnreadable) {
      link.send({ t: 'bye', reason: this.degraded ? BYE_DEGRADED : BYE_UNREADABLE });
      return;
    }
    switch (msg.t) {
      case 'move': {
        this.moveIntent = { dx: msg.dx, dy: msg.dy, running: msg.running, at: Date.now() };
        // 玩家自己拿摇杆即取消寻路——与浏览器版"中途拿摇杆去了别处"同一条语义
        this.walk = null;
        this.dirty = true;
        return;
      }
      case 'action':
      case 'tap': {
        // 两者在服务端收敛成同一条入口：都是"对这格做一次动作，够远就先走过去再补做"。
        // 协议把它们分开是给客户端本地表现用的；权威侧只有 core.tapAt 这一个语义完整的口。
        this.guarded(link, msg.t, () => this.core.tapAt(msg.tx, msg.ty));
        return;
      }
      case 'eat': {
        // 必须先查定义表：PlayerSystem.eat 拿到不认识的 itemId 是**直接 throw** 的
        // （src/game/systems/PlayerSystem.ts:56），探针就是这么把进程打死的。
        if (msg.itemId !== undefined && !this.core.defs.items[msg.itemId]) {
          link.send(outcomeMessage('eat', { ok: false, sfx: 'error', toast: { message: '背包里没有这个东西', kind: 'bad' } }));
          return;
        }
        this.guarded(link, 'eat', () => this.core.eat(msg.itemId));
        return;
      }
      case 'fastForward':
        this.guarded(link, 'fastForward', () => this.core.fastForward(msg.days));
        return;
      case 'saveNow': {
        void this.persist('client').then((ok) => {
          if (!this.links.has(link)) return;
          link.send(
            ok
              ? outcomeMessage('saveNow', { ok: true, sfx: 'click', toast: { message: '已存入云端', kind: 'good' } })
              : outcomeMessage('saveNow', {
                  ok: false,
                  sfx: 'error',
                  toast: { message: '云端存档失败，服务器与数据库之间有问题', kind: 'bad' }
                })
          );
        });
        return;
      }
      case 'op':
        this.handleOp(link, msg);
        return;
      default:
        // hello / register / login / ping 属于会话层，由 index.ts 处理
        return;
    }
  }

  private handleOp(link: ClientLink, msg: Extract<ClientMsg, { t: 'op' }>): void {
    const checked = checkOpArgs(msg.op, msg.args, this.core.defs);
    if (!checked.ok) {
      link.send(
        outcomeMessage(msg.op, {
          ok: false,
          sfx: 'error',
          toast: { message: `这条命令的参数不合法：${checked.reason}`, kind: 'bad' }
        })
      );
      return;
    }
    if (msg.op === 'newGame') {
      this.requestRestart(link);
      return;
    }
    // 兜底 try/catch：白名单校验是主防线；这里保证"哪天核心里多了一个会抛的分支"
    // 也只是这一条命令失败，而不是打断 tick 或留下半次操作
    let dispatched;
    try {
      dispatched = dispatchOp(this.core, msg.op, checked.args);
    } catch (error) {
      this.deps.log(`操作 ${msg.op} 在核心里抛错：${error instanceof Error ? error.message : String(error)}`);
      link.send(
        outcomeMessage(msg.op, {
          ok: false,
          sfx: 'error',
          toast: { message: '这一步没做成，服务器拒绝了这条命令', kind: 'bad' }
        })
      );
      return;
    }
    if (dispatched.kind === 'outcome') this.outcome(link, msg.op, dispatched.outcome);
  }

  /**
   * 重开一局：清 payload + 换新 seed + 重建 core + 重发 worldFull。
   *
   * 不能走 `core.newGame()`：那一行直接读 `localStorage`（createCore.ts:1168），
   * 在 Node 里会 ReferenceError；而且它只清 seed 不清存档，语义是"下次刷新再说"。
   * seed 与存档都在数据库里之后，这里才是服务端版本。
   * 另外协议里 `newGame` 没有 confirm 字段——一条脚本消息就能毁档，
   * 所以加了"10 秒内点两次才算确认"这道保险。
   */
  private requestRestart(link: ClientLink): void {
    const now = Date.now();
    if (now - this.armedRestartAt > RESTART_ARM_MS) {
      this.armedRestartAt = now;
      link.send(
        outcomeMessage('newGame', {
          ok: false,
          toast: {
            message: `重开会清空当前云端存档。${Math.round(RESTART_ARM_MS / 1000)} 秒内再发一次 newGame 确认`,
            kind: 'warn'
          }
        })
      );
      return;
    }
    this.armedRestartAt = 0;
    void this.restartAll(link);
  }

  private async restartAll(link: ClientLink): Promise<void> {
    try {
      await this.store.remove(SAVE_SLOT_AUTO);
      const fresh = randomSeed();
      await this.deps.repo.setSeed(this.worldId, fresh);
      this.seed = fresh;
      this.seedDirty = false;
      this.payloadUnreadable = false;
      this.unreadableReason = null;
    } catch (error) {
      this.deps.log(`重开失败（数据库）：${error instanceof Error ? error.message : String(error)}`);
      link.send(outcomeMessage('newGame', { ok: false, toast: { message: '重开失败，数据库没答应', kind: 'bad' } }));
      return;
    }
    await this.rebuildCore();
    this.broadcast(outcomeMessage('newGame', { ok: true, sfx: 'build', toast: { message: '一块新荒地已经准备好', kind: 'good' } }));
    await this.greetEveryone();
    this.deps.log(`世界 ${this.worldId} 已重开，新 seed=${this.seed}`);
  }

  /** 换掉 core 实例（只用于重开一局）；EventBus 的限制见文件头 */
  private async rebuildCore(): Promise<void> {
    const previous = this.core;
    // 世界里层换了一份，任何"我手上还有 seq=N"的声明都不再作数
    this.invalidateResume();
    this.core = createCore(this.buildEnv());
    this.bindCore();
    if (this.deps.isLastHostedWorld()) {
      // 只有确认本进程就这一个世界时 dispose 才安全：它内部是 bus.removeAllListeners()
      previous.dispose();
    }
    await this.core.boot();
    this.primeDiffer();
    this.dirty = false;
    this.moveIntent = null;
    this.walk = null;
  }

  /**
   * 建立差量基线：必须在 core.boot() 之后、任何一次循环 tick 之前。
   * 空基线下第一次 patch() 会把整张资源表当成"首次变更"广播（实测一包 126 KB /
   * 1610 个节点），而且 greet 里 await 全量快照期间循环可能已经 tick 过一次，
   * 所以只在 greet 末尾 prime 是竞态：有时首包 143B，有时 126KB。boot 完立刻 prime
   * 才是确定性的。
   */
  primeDiffer(): void {
    this.tileDiffer.prime(this.core.view.world);
    this.pendingTiles.clear();
    this.stateDiffer.patch(this.core.view.state);
  }

  private async greetEveryone(): Promise<void> {
    for (const link of [...this.links]) await this.greet(link);
  }

  // -------------------------------------------------------------------------
  // 每一拍
  // -------------------------------------------------------------------------

  step(deltaMs: number): void {
    if (!this.shouldStep(Date.now())) return;
    const now = Date.now();
    this.lastStepAt = now;
    this.applyMovement(now, deltaMs);
    this.core.tick(deltaMs);
    // 点远处地块 → 走近 → 自动补做的那一次反馈：浏览器每帧取，服务端每拍取
    const auto = this.core.takeAutoOutcome();
    if (auto) {
      this.dirty = true;
      this.broadcast(outcomeMessage('auto', auto));
    }
  }

  private applyMovement(now: number, deltaMs: number): void {
    const intent =
      this.moveIntent && now - this.moveIntent.at <= MOVE_INTENT_TTL_MS
        ? { dx: this.moveIntent.dx, dy: this.moveIntent.dy, running: this.moveIntent.running }
        : null;
    const dir = intent ?? this.walkDirection(deltaMs);
    if (!dir || (dir.dx === 0 && dir.dy === 0)) return;
    // 步长 50 ms 时最大位移 = 150px/s × 0.05s = 7.5px < TILE_SIZE(32px)，
    // 核心"只检查目标格"的碰撞才不会穿墙。这就是 tick 步长不能拉到 1 秒的原因。
    this.core.movePlayer(dir.dx, dir.dy, dir.running, deltaMs);
    this.dirty = true;
  }

  /**
   * 服务端版"点远处先走过去"。
   * 浏览器是靠 MainScene 注入 `core.onRequestMove` 实现的，服务端没人驱动移动，
   * 所以这里自己接上同一个回调，并把核心的两条放弃规则复制过来。
   */
  private walkDirection(deltaMs: number): { dx: number; dy: number; running: boolean } | null {
    const walk = this.walk;
    if (!walk) return null;
    const player = this.core.view.state.player;
    const dx = walk.x - player.px;
    const dy = walk.y - player.py;
    const distance = Math.hypot(dx, dy);
    if (distance <= WALK_STOP_PX) {
      this.walk = null;
      return null;
    }
    const moved = Math.hypot(player.px - walk.lastX, player.py - walk.lastY);
    walk.lastX = player.px;
    walk.lastY = player.py;
    walk.stuckMs = moved < WALK_STUCK_PX ? walk.stuckMs + deltaMs : 0;
    if (this.lastStepAt - walk.startedAt > WALK_MAX_MS || walk.stuckMs > WALK_STUCK_MS) {
      this.walk = null;
      return null;
    }
    return { dx: dx / distance, dy: dy / distance, running: false };
  }

  /** 到周期就下发；由 loop.ts 每拍之后调用 */
  flush(nowMs: number): void {
    if (this.stopped) return;
    if (this.degraded) {
      this.retryDatabase(nowMs);
      return;
    }
    if (!this.ready) return;
    if (this.payloadUnreadable) {
      // 一条命令都不能被确认执行：世界是新生成的，落盘会盖掉读不出来的那份档
      return;
    }
    if (this.links.size === 0) return;
    if (nowMs - this.lastClockAt >= CLOCK_INTERVAL_MS) {
      this.lastClockAt = nowMs;
      this.sendClock();
    }
    if (nowMs - this.lastHudAt >= HUD_INTERVAL_MS) {
      this.lastHudAt = nowMs;
      this.sendHud();
    }
    if (nowMs - this.lastDiffAt >= DIFF_INTERVAL_MS) {
      this.lastDiffAt = nowMs;
      this.sendDiffs(nowMs);
    }
    if (nowMs - this.lastSaveAt >= SAVE_INTERVAL_MS && this.dirty) {
      void this.persist('interval');
    }
  }

  private sendClock(): void {
    const clock = this.core.view.clock;
    this.broadcast({
      t: 'clock',
      day: clock.day,
      hour: clock.hour,
      minute: clock.minute,
      season: clock.season,
      weather: clock.weather,
      temperature: clock.temperature
    });
    if (this.lastDay !== clock.day) {
      this.lastDay = clock.day;
      this.dirty = true;
      this.broadcast({ t: 'event', name: GameEvent.DayStarted, payload: { day: clock.day, hour: clock.hour } });
    }
    if (this.lastSeason !== clock.season) {
      this.lastSeason = clock.season;
      this.broadcast({ t: 'event', name: GameEvent.SeasonChanged, payload: { season: clock.season, year: clock.year } });
    }
    if (this.lastWeather !== clock.weather) {
      this.lastWeather = clock.weather;
      this.broadcast({ t: 'event', name: GameEvent.WeatherChanged, payload: { weather: clock.weather } });
    }
  }

  private sendHud(): void {
    const hud = this.core.snapshot();
    // 服务端关掉了 autoSave，核心给出的 lastSavedAt 永远是 0；
    // 界面要显示的是"多久没存过了"，所以填服务端自己那次落盘的时间
    hud.lastSavedAt = this.savedAt;
    this.broadcast({ t: 'hud', seq: this.nextSeq(), hud });
  }

  /**
   * 两条差量通道各有各的节奏：
   *  - stateDiff 每秒一次（玩家与实体的位置/需求是连续在动的）；
   *  - worldDiff 每 3 秒一次，但**一次攒够 2000 格就当场发**（大面积翻土不该等满 3 秒）。
   */
  private sendDiffs(nowMs: number): void {
    const view = this.core.view;
    const tiles = this.tileDiffer.diff(view.world);
    if (tiles.length > 0) {
      this.dirty = true;
      for (const patch of tiles) this.pendingTiles.set(`${patch.tx},${patch.ty}`, patch);
    }
    const dueByTime = nowMs - this.lastWorldDiffAt >= WORLD_DIFF_INTERVAL_MS;
    const dueByBurst = tiles.length >= TILE_BURST_LIMIT;
    if (this.pendingTiles.size > 0 && (dueByTime || dueByBurst)) {
      this.lastWorldDiffAt = nowMs;
      this.emitPendingTiles();
    }

    const state = this.stateDiffer.patch(view.state);
    if (state.changed) {
      this.dirty = true;
      const seq = this.nextSeq();
      this.broadcast({ t: 'stateDiff', seq, patch: { ...state.patch, seq } });
    }
  }

  /** 一批最多带 MAX_TILE_PATCHES_PER_MESSAGE 格，剩下的下一轮继续 */
  private emitPendingTiles(): void {
    const batch: TilePatch[] = [];
    for (const [key, patch] of this.pendingTiles) {
      if (batch.length >= MAX_TILE_PATCHES_PER_MESSAGE) break;
      this.pendingTiles.delete(key);
      batch.push(patch);
    }
    if (batch.length === 0) return;
    this.broadcast({ t: 'worldDiff', seq: this.nextSeq(), tiles: batch });
  }

  // -------------------------------------------------------------------------
  // 落盘与降级
  // -------------------------------------------------------------------------

  /** 同一个世界同时只允许一次写盘在跑（payload 855 KB，排队写两次只是浪费内存） */
  async persist(reason: SaveReason): Promise<boolean> {
    if (this.persisting) return this.persisting;
    if (this.payloadUnreadable) return false;
    if (this.degraded && reason !== 'shutdown') return false;
    if (this.stopped && reason !== 'shutdown') return false;
    const running = this.doPersist(reason).finally(() => {
      this.persisting = null;
    });
    this.persisting = running;
    return running;
  }

  private async doPersist(reason: SaveReason): Promise<boolean> {
    const before = Date.now();
    let outcome: WorkOutcome;
    try {
      // core.save() 内部就是 saveGame(SAVE_SLOT_AUTO, snapshot, env.store)：
      // 编码/压缩/摘要头全走 game 那份实现，服务端只负责把字符串放进 text 列
      outcome = await this.core.save();
    } catch (error) {
      this.deps.log(`存档调用抛错（${reason}）：${error instanceof Error ? error.message : String(error)}`);
      outcome = { ok: false };
    }
    if (outcome.ok) {
      this.dbFailures = 0;
      this.dirty = false;
      this.lastSaveAt = Date.now();
      this.savedAt = this.lastSaveAt;
      await this.flushSeed();
      const bytes = await this.payloadBytes();
      this.deps.log(`存档落库（${reason}）：${bytes ?? 0} 字节，耗时 ${this.lastSaveAt - before} ms，世界 ${this.worldId}`);
      return true;
    }
    this.dbFailures += 1;
    // SaveSystem 把失败原因收在 toast 里；服务端日志要能看到它（不给客户端，见 handle 的 saveNow）
    const detail = outcome.toast?.message ?? '没有错误详情';
    this.deps.log(`存档失败 ${this.dbFailures}/${MAX_DB_FAILURES}（${reason}）：世界 ${this.worldId} — ${detail}`);
    if (this.dbFailures >= MAX_DB_FAILURES) this.degradeNow('连续存档失败');
    return false;
  }

  /** seed 只在核心自己生成过（clearSeed 之后）才需要回写；正常流程一次都不该走到 */
  private async flushSeed(): Promise<void> {
    if (!this.seedDirty || this.seed === null) return;
    await this.deps.repo.setSeed(this.worldId, this.seed);
    this.seedDirty = false;
  }

  private async payloadBytes(): Promise<number | null> {
    try {
      const payload = await this.deps.repo.readPayload(this.worldId);
      return payload === null ? null : Buffer.byteLength(payload, 'utf8');
    } catch {
      return null;
    }
  }

  /**
   * 数据库断了怎么办：停止 tick 这个世界（不再产生无法落盘的新状态），
   * 用 `bye` 如实告诉连接方，但**保留内存里的 core**——
   * 恢复后重连拿到的还是同一个世界，而不是丢档或凭空回滚。
   */
  private degradeNow(cause: string): void {
    if (this.degraded) return;
    this.degraded = true;
    this.lastDbRetryAt = Date.now();
    this.deps.log(`世界 ${this.worldId} 进入降级（${cause}）：暂停模拟，等待数据库恢复`);
    for (const link of [...this.links]) {
      link.send({ t: 'bye', reason: BYE_DEGRADED });
      link.close('degraded');
    }
    this.links.clear();
  }

  private retryDatabase(nowMs: number): void {
    if (nowMs - this.lastDbRetryAt < DB_RETRY_INTERVAL_MS) return;
    this.lastDbRetryAt = nowMs;
    void this.doPersist('retry').then((ok) => {
      if (!ok) return;
      this.degraded = false;
      this.dbFailures = 0;
      this.leftAt = 0;
      this.deps.log(`世界 ${this.worldId} 数据库恢复，模拟继续（客户端需重连取 worldFull）`);
    });
  }

  /** 关掉这个世界：先补一次落盘，再踢连接 */
  async shutdown(reason: string): Promise<void> {
    if (this.stopped) return;
    if (!this.degraded && !this.payloadUnreadable) await this.persist('shutdown');
    this.stopped = true;
    for (const link of [...this.links]) {
      link.send({ t: 'bye', reason });
      link.close(reason);
    }
    this.links.clear();
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  /** CoreEnv 的三个回调都指向 this，所以构造时闭包捕获 */
  private buildEnv(): CoreEnv {
    const host = this;
    return {
      readSeed(): number | null {
        return host.seed;
      },
      writeSeed(seed: number): void {
        host.seed = seed;
        host.seedDirty = true;
      },
      clearSeed(): void {
        // 与浏览器版同语义：忘掉种子，下一次 boot 让核心自己生成一个，
        // 生成完通过 writeSeed 交回来，由我写进 worlds.seed（数据库是唯一真相）
        host.seed = null;
        host.seedDirty = false;
      },
      store: this.store,
      autoSave: false,
      onSaveRejected({ reason, version }): void {
        // 读不出来还继续写盘 = 用一片新荒地盖掉玩家唯一的存档；立刻冻住，并把原因记准
        host.payloadUnreadable = true;
        host.unreadableReason = version === null ? reason : `${reason}（存档版本 ${version}）`;
        host.deps.log(
          `世界 ${host.worldId} 的存档不可用：${host.unreadableReason}。已禁止写盘以免覆盖唯一存档；` +
            `策略与后果见 docs/multiplayer.md §4 M1 第 4 条。`
        );
      }
    };
  }

  /**
   * worldFull 的 snapshot 从"已经落库的那一份"读回来。
   *
   * 为什么绕这一圈：核心只对外给 HUD 投影，SaveSnapshot 的编解码都在 SaveSystem 里，
   * 而客户端早就有 applySnapshot 这条读档路径——复用它就不必再造一套世界模型
   * （协议文件顶部记录的就是这个决定）。代价是 855 KB 一次 encode+decode，
   * 只在连接/重连付一次，顺带证明了"这份档真的写得进去、读得出来"。
   */
  private async buildFullSnapshot(): Promise<{ snapshot: SaveSnapshot; seed: number } | null> {
    const before = Date.now();
    const saved = await this.doPersist('worldFull');
    if (!saved) return null;
    const snapshot = await loadGame(SAVE_SLOT_AUTO, this.store);
    if (!snapshot) {
      this.deps.log(`worldFull 失败：世界 ${this.worldId} 的 payload 解不出快照（${this.unreadableReason ?? '原因未上报'}）`);
      this.payloadUnreadable = true;
      return null;
    }
    const seed = this.seed;
    if (seed === null) return null;
    this.deps.log(`worldFull 就绪：payload 往返 ${Date.now() - before} ms`);
    return { snapshot, seed };
  }

  /**
   * 每一次进入核心的调用都套一层兜底。
   * 白名单校验（messages.ts）是主防线，但核心里确实存在会抛的分支
   * （PlayerSystem.eat 对缺定义的物品直接 throw，探针把进程打死过一次），
   * 而"一条畸形消息让服务端崩掉"是绝对不能留的性质。
   */
  private guarded(link: ClientLink, op: string, run: () => WorkOutcome | null): void {
    let outcome: WorkOutcome | null;
    try {
      outcome = run();
    } catch (error) {
      this.deps.log(`操作 ${op} 在核心里抛错：${error instanceof Error ? error.message : String(error)}`);
      link.send(
        outcomeMessage(op, {
          ok: false,
          sfx: 'error',
          toast: { message: '这一步没做成，服务器拒绝了这条命令', kind: 'bad' }
        })
      );
      return;
    }
    this.outcome(link, op, outcome);
  }

  private outcome(link: ClientLink, op: string, outcome: WorkOutcome | null): void {
    if (!outcome) return;
    this.dirty = true;
    link.send(outcomeMessage(op, outcome));
    // 其它连接也要知道这次操作的结果（M1 只有一条连接；M2 的广播规则已经在这儿了）
    if (this.links.size > 1) this.broadcast(outcomeMessage(op, outcome));
  }

  private nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  private broadcast(message: ServerMsg): void {
    this.remember(message);
    for (const link of [...this.links]) link.send(message);
  }
}

// ---------------------------------------------------------------------------
// 断开原因（都是给人看的话，不是错误码）
// ---------------------------------------------------------------------------
export const BYE_DEGRADED = '服务器与数据库之间的连接出了问题，这个世界的模拟已暂停，请稍后重连。';
export const BYE_UNREADABLE = '云端存档读不出来（存档版本与当前程序不一致），已停写以免覆盖，请联系维护者做迁移。';
export const BYE_BUSY = '这个账号已经有另一个连接在用这个世界。多人同屏是 M2 的范围。';
export const BYE_SHUTDOWN = '服务器正在关闭，本次进度已经存档。';
export const BYE_LOOP_BROKEN = '这个世界的模拟连续出错，服务器已经把它摘下来以免继续破坏状态。';

// ---------------------------------------------------------------------------
// 注册表
// ---------------------------------------------------------------------------

export interface WorldHostDeps {
  readonly db: Database;
  readonly log: (message: string) => void;
}

/**
 * 世界注册表：M1 一个账号一个世界，按 userId 取/装，按 worldId 查。
 * 第二玩家需要的东西（成员表、同一世界多条连接）刻意留在这一层，不散进连接处理。
 */
export class WorldHost {
  private readonly repo: WorldRepository;
  private readonly byWorld = new Map<string, HostedWorld>();
  private readonly byUser = new Map<string, HostedWorld>();

  constructor(private readonly deps: WorldHostDeps) {
    this.repo = new WorldRepository(deps.db);
  }

  list(): HostedWorld[] {
    return [...this.byWorld.values()];
  }

  get size(): number {
    return this.byWorld.size;
  }

  /** 取该账号的世界；内存里没有就从 Postgres 装载一个 */
  async forUser(userId: string, user: string): Promise<HostedWorld> {
    const existing = this.byUser.get(userId);
    if (existing && !existing.isStopped()) return existing;
    const { host } = await HostedWorld.create(
      {
        db: this.deps.db,
        repo: this.repo,
        log: this.deps.log,
        isLastHostedWorld: () => this.byWorld.size <= 1
      },
      { userId, user }
    );
    this.byWorld.set(host.worldId, host);
    this.byUser.set(userId, host);
    return host;
  }

  async remove(host: HostedWorld, reason: string): Promise<void> {
    await host.shutdown(reason);
    this.byWorld.delete(host.worldId);
    this.byUser.delete(host.ownerId);
  }

  async shutdownAll(reason: string): Promise<void> {
    // 串行关：并发写多份 855 KB payload 会把连接池顶满
    for (const host of this.list()) await host.shutdown(reason);
    this.byWorld.clear();
    this.byUser.clear();
  }
}
