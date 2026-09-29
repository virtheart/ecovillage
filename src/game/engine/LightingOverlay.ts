import Phaser from 'phaser';
import type { TimeOfDay } from '../types';
import { TimeOfDay as TOD } from '../types';

/** 一天六段的覆盖色与不透明度：夜晚压暗、黄昏暖、清晨清亮（§7 时间影响观感与玩法） */
const GRADE: Record<TimeOfDay, { color: number; alpha: number }> = {
  dawn: { color: 0x3b4b6b, alpha: 0.24 },
  morning: { color: 0xf3e2b6, alpha: 0.05 },
  noon: { color: 0xffffff, alpha: 0.0 },
  afternoon: { color: 0xffe8bf, alpha: 0.06 },
  evening: { color: 0xd66a3c, alpha: 0.2 },
  night: { color: 0x101c3a, alpha: 0.56 }
};

function channel(color: number, shift: number): number {
  return (color >> shift) & 0xff;
}

/**
 * 昼夜/天气压暗层。用 scrollFactor 0 的整屏色块，而不是 v4 的光照系统：
 * 在 WebGL 与 Canvas fallback 下表现一致，且不会打断渲染 batch（手机友好）。
 */
export class LightingOverlay {
  private rect: Phaser.GameObjects.Rectangle;
  private targetAlpha = 0;
  private targetColor = 0x101c3a;
  private liveColor = 0x101c3a;

  constructor(private scene: Phaser.Scene) {
    this.rect = scene.add.rectangle(0, 0, 1, 1, this.liveColor, 0);
    this.rect.setOrigin(0, 0);
    this.rect.setScrollFactor(0);
    this.rect.setDepth(900_000);
  }

  setGrade(timeOfDay: TimeOfDay, weatherDarkness = 0): void {
    const grade = GRADE[timeOfDay] ?? GRADE[TOD.Noon];
    this.targetColor = grade.color;
    const nightBoost = timeOfDay === TOD.Night ? 0.2 : 0.45;
    this.targetAlpha = Phaser.Math.Clamp(grade.alpha + weatherDarkness * nightBoost, 0, 0.78);
  }

  update(deltaMs: number): void {
    const cam = this.scene.cameras.main;
    const width = Math.ceil(cam.width);
    const height = Math.ceil(cam.height);
    if (this.rect.width !== width || this.rect.height !== height) {
      this.rect.setSize(width, height);
    }

    const t = Math.min(1, deltaMs / 1000 * 1.8);
    this.rect.alpha = Phaser.Math.Linear(this.rect.alpha, this.targetAlpha, t);

    const k = Math.min(1, deltaMs / 1000 * 1.2);
    const r = Math.round(Phaser.Math.Linear(channel(this.liveColor, 16), channel(this.targetColor, 16), k));
    const g = Math.round(Phaser.Math.Linear(channel(this.liveColor, 8), channel(this.targetColor, 8), k));
    const b = Math.round(Phaser.Math.Linear(channel(this.liveColor, 0), channel(this.targetColor, 0), k));
    this.liveColor = Phaser.Display.Color.GetColor(r, g, b);
    this.rect.setFillStyle(this.liveColor, 1);
  }

  destroy(): void {
    this.rect.destroy();
  }
}
