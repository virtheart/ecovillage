import Phaser from 'phaser';
import { SceneKey } from './scenes/SceneKeys';
import { BootScene } from './scenes/BootScene';
import { PreloadScene } from './scenes/PreloadScene';
import { MainScene } from './scenes/MainScene';
import { UIScene } from './scenes/UIScene';
import { WORLD_PIXEL_H, WORLD_PIXEL_W } from './constants';

/**
 * WebGL 优先，Phaser.AUTO 在不支持时自动回落 Canvas（§1）。
 * 自适应策略：RESIZE 让画布 1:1 铺满容器（不产生手机上的黑边），
 * 世界视野大小由 MainScene 依据视口动态计算相机 zoom（见 ResponsiveCamera）。
 */
export const gameConfig: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  backgroundColor: '#16241a',
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: '100%',
    height: '100%',
    resizeInterval: 250
  },
  render: {
    antialias: true,
    antialiasGL: true,
    powerPreference: 'high-performance',
    autoMobileTextures: true,
    batchSize: 8192
  },
  fps: { target: 60, limit: 0, smoothStep: true },
  input: {
    keyboard: true,
    mouse: true,
    touch: true,
    gamepad: false,
    activePointers: 3
  },
  physics: {
    default: 'arcade',
    arcade: { gravity: { x: 0, y: 0 }, debug: false }
  },
  disableContextMenu: true,
  scene: [BootScene, PreloadScene, MainScene, UIScene],
  banner: false,
  title: 'EcoVillage',
  callbacks: {
    postBoot(game: Phaser.Game): void {
      // 世界尺寸固定，相机边界随之约束
      game.events.once('ready', () => undefined);
    }
  }
};

export const WORLD_BOUNDS = { width: WORLD_PIXEL_W, height: WORLD_PIXEL_H };
export { SceneKey };
