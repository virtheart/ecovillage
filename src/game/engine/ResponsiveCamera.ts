import Phaser from 'phaser';
import {
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  TARGET_VISIBLE_TILES_LANDSCAPE,
  TARGET_VISIBLE_TILES_PORTRAIT,
  TILE_SIZE,
  WORLD_PIXEL_H,
  WORLD_PIXEL_W
} from '../constants';

/**
 * 自适应相机（移动端优先的核心）。
 * RESIZE 模式下画布 1:1 铺满视口，本模块反过来用 zoom 保证：
 * 手机上无论横竖屏，逻辑可视 tile 数落在可读范围内（tile 不会小到点不准，也不会大到看不见细节）。
 */
export class ResponsiveCamera {
  landscape = true;
  zoom = 2;

  constructor(
    private camera: Phaser.Cameras.Scene2D.Camera,
    follow: Phaser.GameObjects.Sprite | Phaser.GameObjects.Image
  ) {
    camera.setBounds(0, 0, WORLD_PIXEL_W, WORLD_PIXEL_H);
    camera.startFollow(follow, false, 0.12, 0.12);
  }

  apply(width: number, height: number): void {
    this.landscape = width >= height;
    const targetTiles = this.landscape
      ? TARGET_VISIBLE_TILES_LANDSCAPE
      : TARGET_VISIBLE_TILES_PORTRAIT;

    // 以短边决定 zoom：短边要容纳 targetTiles 个 tile
    const shortEdge = Math.min(width, height);
    const raw = shortEdge / (targetTiles * TILE_SIZE);
    this.zoom = Phaser.Math.Clamp(raw, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);

    this.camera.setZoom(this.zoom);

    // 竖屏时把 HUD 遮挡的顶部/底部留白发回来：相机跟随偏移
    const topInsetPx = this.landscape ? 56 : 76;
    const bottomInsetPx = this.landscape ? 96 : 148;
    this.camera.setDeadzone(1, 1);
    this.camera.followOffset.set(0, (bottomInsetPx - topInsetPx) / 2 / this.zoom);
  }

  /** 屏幕坐标 -> 世界坐标（点击寻路、建造落点用） */
  private readonly scratch = new Phaser.Math.Vector2();

  screenToWorld(x: number, y: number): Phaser.Math.Vector2 {
    // Phaser 4 的签名是 getWorldPoint(x, y, out?)，不是 v3 的 (point)
    return this.camera.getWorldPoint(x, y, this.scratch);
  }

  centerOn(tx: number, ty: number): void {
    this.camera.centerOn(tx, ty);
  }

  /** 一屏能覆盖多少个 tile，供渲染裁剪与低频模拟用 */
  visibleTileSpan(): { w: number; h: number } {
    return {
      w: Math.ceil(this.camera.width / this.camera.zoom / TILE_SIZE) + 2,
      h: Math.ceil(this.camera.height / this.camera.zoom / TILE_SIZE) + 2
    };
  }
}
