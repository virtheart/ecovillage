import Phaser from 'phaser';
import { TILE_SIZE } from '../constants';
import { TextureKey } from '../art/TextureKeys';
import { frameKey, playerFrame } from '../art/specs';
import type { PlayerState } from '../types';

/**
 * 玩家视图：16 帧（4 方向 × 4 步）按 art 层的 frameKey/playerFrame 规则取图，
 * 保证帧命名只在一处定义（§47 动画帧约定）。
 */
export class PlayerView {
  private image: Phaser.GameObjects.Image;
  private shadow: Phaser.GameObjects.Image;
  private step = 0;
  private acc = 0;

  /** 供相机 startFollow 使用 */
  get sprite(): Phaser.GameObjects.Image {
    return this.image;
  }

  constructor(private scene: Phaser.Scene) {
    this.shadow = scene.add.image(0, 0, TextureKey.Shadow);
    this.shadow.setDisplaySize(TILE_SIZE * 0.7, TILE_SIZE * 0.3);
    this.shadow.setAlpha(0.34);

    this.image = scene.add.image(0, 0, TextureKey.PlayerIdle);
    this.image.setOrigin(0.5, 1);
  }

  private apply(key: string, frame: number): void {
    const want = frameKey(key, frame);
    const chosen = this.scene.textures.exists(want) ? want : key;
    if (this.image.texture.key !== chosen) this.image.setTexture(chosen);
  }

  update(player: PlayerState, moving: boolean, deltaMs: number): void {
    const px = player.px;
    const py = player.py;
    this.image.setPosition(px, py);
    this.image.setDepth(py / TILE_SIZE);
    this.shadow.setPosition(px, py - 3);
    this.shadow.setDepth(py / TILE_SIZE - 0.1);

    if (moving) {
      this.acc += deltaMs;
      const stride = player.facing === 'right' || player.facing === 'left' ? 130 : 150;
      if (this.acc > stride) {
        this.acc = 0;
        this.step = (this.step + 1) % 4;
      }
      this.apply(TextureKey.PlayerWalk, playerFrame(player.facing, this.step));
    } else {
      this.step = 0;
      this.acc = 0;
      this.apply(TextureKey.PlayerIdle, playerFrame(player.facing, 0));
    }
  }

  /** 交互时压一下身子，给触屏操作即时反馈（移动端没有鼠标悬停可依赖） */
  nudge(): void {
    this.scene.tweens.add({
      targets: this.image,
      scaleX: 1.12,
      scaleY: 0.9,
      duration: 80,
      yoyo: true,
      ease: 'Quad.Out'
    });
  }

  destroy(): void {
    this.image.destroy();
    this.shadow.destroy();
  }
}
