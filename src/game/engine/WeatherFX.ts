import Phaser from 'phaser';
import { TextureKey } from '../art/TextureKeys';
import { WeatherType } from '../types';

/**
 * 天气视觉反馈（§9）：手动池化雨/雪对象，而不是 Phaser 粒子发射器 ——
 * 在 Canvas fallback 与低端手机上开销更可控，切换天气时也不用重建 emitter。
 */
export class WeatherFX {
  private drops: Phaser.GameObjects.Image[] = [];
  private wind = 0;
  private active = false;
  private kind: WeatherType | null = null;
  private readonly depth = 950_000;

  constructor(private scene: Phaser.Scene) {}

  private ensure(count: number, key: string): void {
    while (this.drops.length < count) {
      const img = this.scene.add.image(0, 0, key);
      img.setScrollFactor(0);
      img.setDepth(this.depth);
      img.setVisible(false);
      this.drops.push(img);
    }
  }

  setWeather(kind: WeatherType, intensity: number): void {
    this.kind = kind;
    const raining = kind === WeatherType.LightRain || kind === WeatherType.Storm || kind === WeatherType.Thunderstorm;
    const snowing = kind === WeatherType.Snow;
    if (!raining && !snowing) {
      this.active = false;
      for (const d of this.drops) d.setVisible(false);
      return;
    }
    this.active = true;
    const count = Math.round(Phaser.Math.Clamp(intensity * (snowing ? 60 : 110), 12, 150));
    const key = snowing ? TextureKey.SnowFlake : TextureKey.RainDrop;
    this.ensure(count, key);
    const cam = this.scene.cameras.main;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (!d) continue;
      if (i >= count) {
        d.setVisible(false);
        continue;
      }
      d.setTexture(key);
      d.setVisible(true);
      d.setPosition(Phaser.Math.Between(0, Math.ceil(cam.width)), Phaser.Math.Between(-40, Math.ceil(cam.height)));
      d.setDisplaySize(snowing ? 6 : 3, snowing ? 6 : 14);
      d.setAlpha(snowing ? 0.85 : 0.5);
    }
    this.wind = kind === WeatherType.Storm || kind === WeatherType.Thunderstorm ? 1 : 0.25;
  }

  update(deltaMs: number): void {
    if (!this.active) return;
    const cam = this.scene.cameras.main;
    const width = Math.ceil(cam.width);
    const height = Math.ceil(cam.height);
    const dt = deltaMs / 1000;
    const snowing = this.kind === WeatherType.Snow;
    for (const d of this.drops) {
      if (!d.visible) continue;
      d.y += (snowing ? 34 : 620) * dt;
      d.x += (snowing ? Math.sin(d.y / 40) * 14 : 90 * this.wind) * dt;
      if (d.y > height) {
        d.y = -20;
        d.x = Phaser.Math.Between(0, width);
      }
      if (d.x > width) d.x = 0;
      else if (d.x < 0) d.x = width;
    }
  }

  /** 雷暴闪光：MainScene 在雷暴天气里按概率触发 */
  flash(): void {
    if (this.kind !== WeatherType.Thunderstorm) return;
    this.scene.cameras.main.flash(90, 255, 255, 255);
  }

  destroy(): void {
    for (const d of this.drops) d.destroy();
    this.drops = [];
  }
}
