import Phaser from 'phaser';
import { SceneKey } from './SceneKeys';
import { bakeTextures } from '../art/TextureFactory';
import { allRequiredKeys } from '../art/TextureKeys';
import { reportProgress } from '../managers/AssetManager';

/**
 * Boot：MVP 全部视觉素材由 art 模块在运行时画到 Canvas 再注册为纹理（零外部依赖、零生图额度，
 * 符合 AGENTS.md §42/§43「优先使用可编程/已有素材，避免消耗额度」）。
 * 真实 AI 素材后续由 PreloadScene 按同名 key 覆盖，业务代码不需要改。
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SceneKey.Boot);
  }

  create(): void {
    reportProgress(0.1, '绘制世界素材…');

    let result = { produced: 0, errors: ['bakeTextures 未就绪'] };
    try {
      result = bakeTextures(this);
    } catch (error) {
      console.error('[BootScene] 程序化美术异常：', error);
      result.errors = [String(error)];
    }

    const missing = allRequiredKeys().filter((key) => !this.textures.exists(key));
    for (const key of missing) {
      const g = this.add.graphics();
      g.fillStyle(0x51604f, 1);
      g.fillRect(0, 0, 32, 32);
      g.fillStyle(0x94a58c, 1);
      g.fillRect(3, 3, 26, 26);
      g.fillStyle(0x3a4638, 1);
      g.fillRect(13, 13, 6, 6);
      g.generateTexture(key, 32, 32);
      g.destroy();
    }

    if (missing.length > 0) console.warn('[BootScene] 缺失纹理，已占位：', missing.slice(0, 24));
    if (result.errors.length > 0) console.error('[BootScene] 纹理生成报错：', result.errors.slice(0, 12));

    reportProgress(0.85, `素材就绪 ${result.produced} 项${missing.length ? ` · 占位 ${missing.length}` : ''}`);
    this.scene.start(SceneKey.Preload);
  }
}
