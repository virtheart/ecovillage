import Phaser from 'phaser';
import { TILE_SIZE, WORK_RANGE_TILES } from '../constants';
import type { GameState } from '../state/GameState';
import type { World } from '../world/World';
import type { TileOccupancy } from '../types';

export interface WorkTarget {
  tx: number;
  ty: number;
  occupancy: TileOccupancy | null;
  /** 玩家朝向推断出的前方地块（主动作默认作用于此） */
  facingTile: { tx: number; ty: number };
  /** 该目标是否已在可操作距离内 */
  inRange: boolean;
}

/**
 * 目标选择：把"玩家想对哪一块地做事"这件事收敛成一处。
 * 移动端没有精确指针悬停，因此优先信任点选，其次才用朝向推断，
 * 并在距离不够时给出可达的最近 tile —— 避免"点了没反应"。
 */
export class TargetSelector {
  private tapped: { tx: number; ty: number } | null = null;

  constructor(
    private world: World,
    private state: GameState
  ) {}

  /** 由 HUD/输入层写入玩家点选的地块 */
  setTapTile(tx: number, ty: number): void {
    if (!this.world.inBounds(tx, ty)) return;
    this.tapped = { tx, ty };
  }

  clearTapTile(): void {
    this.tapped = null;
  }

  private facing(): { dx: number; dy: number } {
    switch (this.state.player.facing) {
      case 'up':
        return { dx: 0, dy: -1 };
      case 'down':
        return { dx: 0, dy: 1 };
      case 'left':
        return { dx: -1, dy: 0 };
      default:
        return { dx: 1, dy: 0 };
    }
  }

  private playerTile(): { tx: number; ty: number } {
    return {
      tx: Math.floor(this.state.player.px / TILE_SIZE),
      ty: Math.floor((this.state.player.py - TILE_SIZE * 0.4) / TILE_SIZE)
    };
  }

  private occupiedNear(from: { tx: number; ty: number }, radius: number): { tx: number; ty: number } | null {
    const pt = this.playerTile();
    let best: { tx: number; ty: number } | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let y = from.ty - radius; y <= from.ty + radius; y++) {
      for (let x = from.tx - radius; x <= from.tx + radius; x++) {
        const tile = this.world.getTile(x, y);
        if (!tile || !tile.occupancy) continue;
        const d = Math.hypot(x - pt.tx, y - pt.ty);
        if (d < bestDist) {
          bestDist = d;
          best = { tx: x, ty: y };
        }
      }
    }
    return best;
  }

  current(): WorkTarget {
    const pt = this.playerTile();
    const dir = this.facing();
    const facingTile = { tx: pt.tx + dir.dx, ty: pt.ty + dir.dy };

    // 点选优先：玩家在手机上明确点了哪块，就作用在哪块
    const candidate = this.tapped ?? this.occupiedNear(facingTile, 1) ?? facingTile;
    const tile = this.world.getTile(candidate.tx, candidate.ty);
    const center = new Phaser.Math.Vector2(
      candidate.tx * TILE_SIZE + TILE_SIZE / 2,
      candidate.ty * TILE_SIZE + TILE_SIZE / 2
    );
    // v4 的 Vector2.subtract 只接受一个参数并原地修改，这里直接算差值更清楚
    const dx = center.x - this.state.player.px;
    const dy = center.y - this.state.player.py;
    const distanceInTiles = Math.hypot(dx, dy) / TILE_SIZE;

    return {
      tx: candidate.tx,
      ty: candidate.ty,
      occupancy: tile?.occupancy ?? null,
      facingTile,
      inRange: distanceInTiles <= WORK_RANGE_TILES
    };
  }

  /** 走到目标附近所需的方向（用于"太远就先走过去"） */
  walkOffsetFor(target: WorkTarget): { x: number; y: number } | null {
    if (target.inRange) return null;
    const px = target.tx * TILE_SIZE + TILE_SIZE / 2;
    const py = target.ty * TILE_SIZE + TILE_SIZE / 2;
    const dx = px - this.state.player.px;
    const dy = py - this.state.player.py;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  }
}
