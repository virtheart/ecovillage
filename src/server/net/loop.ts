/**
 * 服务端唯一时钟（docs/multiplayer.md §2）。
 *
 * 为什么是固定步长 + 补帧上限，而不是"每 1000ms 推进一次"：
 *  1. 时间保真：核心内部 TimeSystem 是按累计毫秒数结算的（每满 SIM_TICK_MS=1000ms
 *     推进 5 个游戏分钟），所以只要每拍喂给它真实的经过时间，
 *     "1 真实秒 = 1 游戏秒"就自然成立——和浏览器把 Phaser 的 frame delta 传进去是同一件事。
 *  2. 碰撞保真：核心的 movePlayer 只检查**目标那一格**是否可走
 *     （src/game/entities/Player.ts:movePlayer）。浏览器 60 FPS 时单步位移约 1.5px；
 *     拉到 1 秒一步就是 ~150px ≈ 4.7 个 tile，玩家会直接穿墙、穿树林。
 *     50ms 一步最多 7.5px < TILE_SIZE(32px)，仍然是安全的。
 *  3. 不追帧：事件循环卡住（GC、别的玩家在存档）时，最多补 MAX_CATCHUP_STEPS 拍。
 *     后果是"世界比真实时间慢一点"，而不是"玩家回来看见一天突然结算完了"——
 *     后者会让日结算里的动物饿死/收成枯死来得毫无预兆。
 */

import type { HostedWorld, WorldHost } from './worldHost';
import { BYE_LOOP_BROKEN } from './worldHost';

// --- 可调项 -----------------------------------------------------------------
/** 模拟步长：20 Hz */
const STEP_MS = 50;
/** 卡住时一次最多补几拍（即最多让世界"欠" 200ms） */
const MAX_CATCHUP_STEPS = 4;
/** 连续 N 拍在同一世界上抛错就把这个世界摘掉，别让坏世界把整条循环拖成死循环 */
const MAX_CONSECUTIVE_STEP_FAILURES = 3;

export interface LoopStats {
  readonly stepMs: number;
  readonly ticks: number;
  readonly lastTickAt: number;
  readonly worlds: number;
}

export class SimulationLoop {
  private handle: NodeJS.Timeout | null = null;
  private accumulatorMs = 0;
  private lastAt = 0;
  private ticks = 0;
  private running = false;
  private readonly failures = new Map<string, number>();

  constructor(
    private readonly worlds: WorldHost,
    private readonly log: (message: string) => void
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastAt = Date.now();
    this.schedule();
    this.log(`模拟循环已启动：步长 ${STEP_MS} ms（1 真实秒 = 1 游戏秒）`);
  }

  /** 停表并把最后一拍的状态留在各世界自己的落盘逻辑里处理 */
  stop(): void {
    this.running = false;
    if (this.handle) clearTimeout(this.handle);
    this.handle = null;
  }

  stats(): LoopStats {
    return {
      stepMs: STEP_MS,
      ticks: this.ticks,
      lastTickAt: this.lastAt,
      worlds: this.worlds.size
    };
  }

  private schedule(): void {
    if (!this.running) return;
    this.handle = setTimeout(() => this.onTimer(), STEP_MS);
    // 定时器不该把进程钉住（测试与优雅退出时尤其重要）
    this.handle.unref?.();
  }

  private onTimer(): void {
    const now = Date.now();
    const elapsed = this.lastAt === 0 ? STEP_MS : now - this.lastAt;
    this.lastAt = now;
    this.accumulatorMs = Math.min(this.accumulatorMs + elapsed, STEP_MS * MAX_CATCHUP_STEPS);
    while (this.accumulatorMs >= STEP_MS) {
      this.accumulatorMs -= STEP_MS;
      this.stepAll(STEP_MS, now);
      this.ticks += 1;
    }
    // 下发/存档这类"按墙上时钟算"的周期，每拍只做一次，别在补帧里重复发
    for (const host of this.worlds.list()) {
      this.guard(host, () => host.flush(now));
    }
    this.schedule();
  }

  private stepAll(stepMs: number, now: number): void {
    for (const host of this.worlds.list()) {
      if (!host.shouldStep(now)) continue;
      this.guard(host, () => host.step(stepMs));
    }
  }

  /**
   * 一个世界抛错不能影响别的世界，更不能让循环停摆。
   * 连续抛错说明这个世界的状态已经不可信（或核心里有 bug），
   * 摘掉它、告诉连接方，比让它每 50ms 抛一次要诚实。
   */
  private guard(host: HostedWorld, run: () => void): void {
    try {
      run();
      if (this.failures.has(host.worldId)) this.failures.delete(host.worldId);
    } catch (error) {
      const count = (this.failures.get(host.worldId) ?? 0) + 1;
      this.failures.set(host.worldId, count);
      this.log(
        `世界 ${host.worldId} 第 ${count} 次在模拟里抛错：${error instanceof Error ? error.stack ?? error.message : String(error)}`
      );
      if (count >= MAX_CONSECUTIVE_STEP_FAILURES) {
        this.failures.delete(host.worldId);
        void this.worlds.remove(host, BYE_LOOP_BROKEN);
      }
    }
  }
}
