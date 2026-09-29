import Phaser from 'phaser';
import { TILE_SIZE } from '../constants';
import type { World } from '../world/World';
import { TERRAIN_TEXTURE, TextureKey } from '../art/TextureKeys';
import type { TerrainType, Tile } from '../types';

/**
 * 视口裁剪 + 对象池的地块渲染（§51：地图很大，不能每帧遍历全图）。
 * 只为当前相机可见矩形创建 Image，池化复用，9200+ tile 的世界也只有 ~500 个显示对象。
 */
export class TileRenderer {
  private pool: Phaser.GameObjects.Image[] = [];
  private used = 0;
  /** 攒着一次性更新的地块 */
  private dirty = new Set<number>();
  private lastRect = { x0: -1, y0: -1, x1: -1, y1: -1 };
  private readonly farmlandWet = TextureKey.TerrainFarmlandWet;
  private readonly farmlandDry = TextureKey.TerrainFarmlandDry;

  constructor(private scene: Phaser.Scene, private world: World) {}

  markDirty(tx: number, ty: number): void {
    if (!this.world.inBounds(tx, ty)) return;
    this.dirty.add(ty * this.world.width + tx);
  }

  markRectDirty(tx: number, ty: number, w: number, h: number): void {
    for (let y = ty; y < ty + h; y++) {
      for (let x = tx; x < tx + w; x++) this.markDirty(x, y);
    }
  }

  private takeNext(): Phaser.GameObjects.Image {
    let img = this.pool[this.used];
    if (!img) {
      img = this.scene.add.image(-9999, -9999, TextureKey.TerrainGrass);
      img.setDepth(-10);
      this.pool.push(img);
    }
    this.used += 1;
    img.setVisible(true);
    return img;
  }

  private textureFor(tile: Tile): string {
    if (tile.terrainType === ('farmland' as TerrainType)) {
      return tile.soil.moisture > 0.42 ? this.farmlandWet : this.farmlandDry;
    }
    return TERRAIN_TEXTURE[tile.terrainType] ?? TextureKey.TerrainGrass;
  }

  /** 每帧：按相机可见区域重排池（只在矩形变化或脏块存在时真正写纹理） */
  update(camera: Phaser.Cameras.Scene2D.Camera): void {
    const view = camera.worldView;
    const x0 = Math.max(0, Math.floor(view.x / TILE_SIZE) - 1);
    const y0 = Math.max(0, Math.floor(view.y / TILE_SIZE) - 1);
    const x1 = Math.min(this.world.width - 1, Math.ceil((view.x + view.width) / TILE_SIZE) + 1);
    const y1 = Math.min(this.world.height - 1, Math.ceil((view.y + view.height) / TILE_SIZE) + 1);

    const rectChanged =
      x0 !== this.lastRect.x0 ||
      y0 !== this.lastRect.y0 ||
      x1 !== this.lastRect.x1 ||
      y1 !== this.lastRect.y1;

    this.used = 0;
    if (!rectChanged && this.dirty.size === 0) {
      // 区域未变且无脏块：仍然要把池重新绑定到这批 tile（因为上一帧的 used 被重置）
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const tile = this.world.getTile(tx, ty);
          if (!tile) continue;
          const img = this.takeNext();
          img.setPosition(tx * TILE_SIZE + TILE_SIZE / 2, ty * TILE_SIZE + TILE_SIZE / 2);
        }
      }
    } else {
      this.lastRect = { x0, y0, x1, y1 };
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const tile = this.world.getTile(tx, ty);
          if (!tile) continue;
          const img = this.takeNext();
          const key = this.textureFor(tile);
          if (img.texture.key !== key) img.setTexture(key);
          img.setPosition(tx * TILE_SIZE + TILE_SIZE / 2, ty * TILE_SIZE + TILE_SIZE / 2);
        }
      }
      this.dirty.clear();
    }

    // 隐藏上一帧多余的对象
    for (let i = this.used; i < this.pool.length; i++) {
      const extra = this.pool[i];
      if (extra) extra.setVisible(false);
    }
  }

  destroy(): void {
    for (const img of this.pool) img.destroy();
    this.pool = [];
  }
}
