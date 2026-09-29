import Phaser from 'phaser';
import { gameConfig } from './game/GameConfig';
import { createHUD } from './ui/HUD';
import { installViewportLocks } from './utils/viewport';

/**
 * 入口：先做浏览器级别的移动端适配（禁用橡皮筋滚动、双击缩放、地址栏高度
 * 用 --app-h 变量固化），再启动 Phaser，最后挂载 DOM HUD。
 */
installViewportLocks();

const game = new Phaser.Game(gameConfig);

// HUD 单例：MainScene 通过 window 上的注册表拿到，避免全局变量污染模块作用域
const hud = createHUD();

export const gameRoot = { game, hud };

declare global {
  interface Window {
    __ecovillage?: { game: Phaser.Game; hud: typeof hud };
  }
}

window.__ecovillage = { game, hud };
