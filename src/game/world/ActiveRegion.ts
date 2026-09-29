// AGENTS.md §51 性能 / §52 世界模拟：Active 完整模拟、Passive 分帧低频结算
import { ACTIVE_RADIUS_TILES, REGION_SIZE_TILES } from '../constants';
import type { World } from '../world/World';

export class ChunkIndex {
  private readonly world: World;
  readonly chunkSize: number;
  private readonly chunksWide: number;
  private readonly chunksTall: number;
  /** Passive 日结算的轮转游标：把全图负载摊到多个 tick */
  private passiveCursor = 0;

  constructor(world: World, chunkSize = REGION_SIZE_TILES) {
    this.world = world;
    this.chunkSize = Math.max(1, chunkSize);
    this.chunksWide = Math.ceil(world.width / this.chunkSize);
    this.chunksTall = Math.ceil(world.height / this.chunkSize);
  }

  get chunkCount(): number {
    return this.chunksWide * this.chunksTall;
  }

  chunkOf(tx: number, ty: number): number {
    if (!this.world.inBounds(tx, ty)) return -1;
    return Math.floor(ty / this.chunkSize) * this.chunksWide + Math.floor(tx / this.chunkSize);
  }

  /** 与玩家半径圆有交集的所有 chunk（含四角相交的近似判定） */
  activeChunks(ptx: number, pty: number): number[] {
    const out: number[] = [];
    const minCx = Math.max(0, Math.floor((ptx - ACTIVE_RADIUS_TILES) / this.chunkSize));
    const maxCx = Math.min(this.chunksWide - 1, Math.floor((ptx + ACTIVE_RADIUS_TILES) / this.chunkSize));
    const minCy = Math.max(0, Math.floor((pty - ACTIVE_RADIUS_TILES) / this.chunkSize));
    const maxCy = Math.min(this.chunksTall - 1, Math.floor((pty + ACTIVE_RADIUS_TILES) / this.chunkSize));
    const r2 = ACTIVE_RADIUS_TILES * ACTIVE_RADIUS_TILES;
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        // chunk 矩形到玩家点的最近距离 <= 半径 才算 Active
        const nearestX = Math.max(cx * this.chunkSize - ptx, 0, (cx + 1) * this.chunkSize - 1 - ptx);
        const nearestY = Math.max(cy * this.chunkSize - pty, 0, (cy + 1) * this.chunkSize - 1 - pty);
        if (nearestX * nearestX + nearestY * nearestY > r2) continue;
        out.push(cy * this.chunksWide + cx);
      }
    }
    return out;
  }

  /**
   * 返回从轮转游标开始的完整 chunk 顺序表：
   * 调用方每 tick 从头取固定数量处理并调 advancePassive(n)，实现 Passive 分帧摊销。
   */
  passiveChunks(): number[] {
    const total = this.chunkCount;
    const out: number[] = [];
    for (let i = 0; i < total; i++) {
      out.push((this.passiveCursor + i) % total);
    }
    return out;
  }

  advancePassive(count: number): void {
    const total = this.chunkCount;
    this.passiveCursor = (this.passiveCursor + Math.max(0, Math.floor(count))) % total;
  }

  tilesOf(chunk: number): { tx: number; ty: number }[] {
    const out: { tx: number; ty: number }[] = [];
    if (chunk < 0 || chunk >= this.chunkCount) return out;
    const cx = chunk % this.chunksWide;
    const cy = Math.floor(chunk / this.chunksWide);
    const maxX = Math.min(this.world.width - 1, (cx + 1) * this.chunkSize - 1);
    const maxY = Math.min(this.world.height - 1, (cy + 1) * this.chunkSize - 1);
    for (let ty = cy * this.chunkSize; ty <= maxY; ty++) {
      for (let tx = cx * this.chunkSize; tx <= maxX; tx++) {
        out.push({ tx, ty });
      }
    }
    return out;
  }
}
