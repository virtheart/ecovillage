import Phaser from 'phaser';
import { TILE_SIZE } from '../constants';
import { SceneKey } from './SceneKeys';
import { TextureKey } from '../art/TextureKeys';
import { bus } from '../events/EventBus';
import { GameEvent } from '../types';

interface PopupPayload {
  tx: number;
  ty: number;
  text: string;
  color?: number;
}

interface HighlightPayload {
  tx: number;
  ty: number;
  w?: number;
  h?: number;
  color?: number;
}

/**
 * 世界空间 UI 层（§48 的 UIScene）：目标地块高亮 + 飘字反馈。
 * HUD 面板/摇杆等在 DOM 层（src/ui），这里只放必须跟随世界的东西。
 * 相机每帧镜像 MainScene，保证缩放/滚动一致。
 */
export class UIScene extends Phaser.Scene {
  private highlight!: Phaser.GameObjects.Image;
  private popups: Phaser.GameObjects.Text[] = [];

  constructor() {
    super(SceneKey.UI);
  }

  create(): void {
    this.highlight = this.add.image(-9999, -9999, TextureKey.Highlight);
    this.highlight.setAlpha(0.75);
    this.highlight.setVisible(false);

    bus.on(GameEvent.WorldPopup, (raw: unknown) => {
      const payload = raw as PopupPayload | undefined;
      if (!payload || typeof payload.tx !== 'number') return;
      this.spawnPopup(payload);
    });

    bus.on(GameEvent.UiHighlight, (raw: unknown) => {
      const payload = raw as HighlightPayload | null;
      if (!payload) {
        this.highlight.setVisible(false);
        return;
      }
      this.showHighlight(payload);
    });
  }

  private get mainCamera(): Phaser.Cameras.Scene2D.Camera | null {
    const main = this.scene.get(SceneKey.Main) as Phaser.Scene | undefined;
    return main?.cameras.main ?? null;
  }

  private showHighlight(payload: HighlightPayload): void {
    const w = payload.w ?? 1;
    const h = payload.h ?? 1;
    this.highlight.setVisible(true);
    this.highlight.setDisplaySize(w * TILE_SIZE, h * TILE_SIZE);
    this.highlight.setPosition(
      payload.tx * TILE_SIZE + (w * TILE_SIZE) / 2,
      payload.ty * TILE_SIZE + (h * TILE_SIZE) / 2
    );
    this.highlight.setTint(payload.color ?? 0xffffff);
  }

  private spawnPopup(payload: PopupPayload): void {
    const text = this.add
      .text(
        payload.tx * TILE_SIZE + TILE_SIZE / 2,
        payload.ty * TILE_SIZE,
        payload.text,
        {
          fontFamily: 'system-ui, -apple-system, "PingFang SC", sans-serif',
          fontSize: '13px',
          fontStyle: 'bold',
          color: `#${(payload.color ?? 0xffffff).toString(16).padStart(6, '0')}`,
          stroke: '#1b2a1f',
          strokeThickness: 3
        }
      )
      .setOrigin(0.5, 1)
      .setDepth(500_000);
    this.popups.push(text);
    this.tweens.add({
      targets: text,
      y: text.y - 26,
      alpha: 0,
      duration: 900,
      ease: 'Cubic.Out',
      onComplete: () => {
        text.destroy();
        const i = this.popups.indexOf(text);
        if (i >= 0) this.popups.splice(i, 1);
      }
    });
  }

  override update(): void {
    const cam = this.mainCamera;
    if (!cam) return;
    this.cameras.main.scrollX = cam.scrollX;
    this.cameras.main.scrollY = cam.scrollY;
    this.cameras.main.setZoom(cam.zoom);
  }

  shutdown(): void {
    for (const p of this.popups) p.destroy();
    this.popups = [];
    bus.removeAllListeners(GameEvent.WorldPopup);
    bus.removeAllListeners(GameEvent.UiHighlight);
  }
}
