import type Phaser from 'phaser';
import { SPECS, frameKey, missingKeys, type ArtSpec } from './specs';
import type { DrawFn } from './draw/common';
import { drawTerrain } from './draw/terrain';
import { drawResource } from './draw/trees';
import { drawCrop } from './draw/crops';
import { drawAnimal } from './draw/animals';
import { drawCharacter } from './draw/characters';
import { drawBuilding } from './draw/buildings';
import { drawEffect } from './draw/effects';
import { drawIcon } from './draw/icons';

export type { ArtSpec } from './specs';
export { SPECS, frameKey, missingKeys } from './specs';

const DRAWERS: Record<string, DrawFn> = {
  terrain: drawTerrain,
  resource: drawResource,
  crop: drawCrop,
  animal: drawAnimal,
  character: drawCharacter,
  building: drawBuilding,
  fx: drawEffect,
  icon: drawIcon
};

export interface BakeResult {
  produced: number;
  errors: string[];
  missing: string[];
}

function createContext(width: number, height: number): CanvasRenderingContext2D | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas.getContext('2d');
}

/**
 * addCanvas 在 key 已存在时返回 null，而 scene.restart / Vite HMR 会重复烘焙，
 * 因此先移除旧贴图再注册，保证第二次进入 BootScene 拿到的仍是最新绘制。
 */
function register(
  scene: Phaser.Scene,
  key: string,
  spec: ArtSpec,
  frame: number,
  draw: DrawFn
): void {
  const ctx = createContext(spec.width, spec.height);
  if (!ctx) {
    throw new Error(`2D context unavailable for ${key}`);
  }
  ctx.clearRect(0, 0, spec.width, spec.height);
  draw(ctx, spec.width, spec.height, frame, spec.variant);
  if (scene.textures.exists(key)) {
    scene.textures.remove(key);
  }
  const texture = scene.textures.addCanvas(key, ctx.canvas);
  if (!texture) {
    throw new Error(`addCanvas rejected ${key}`);
  }
}

export function bakeTextures(scene: Phaser.Scene): BakeResult {
  const errors: string[] = [];
  const producedKeys: string[] = [];
  let produced = 0;

  for (const spec of Object.values(SPECS)) {
    const draw = DRAWERS[spec.kind];
    if (!draw) {
      errors.push(`${spec.key}: no drawer for kind ${spec.kind}`);
      continue;
    }
    const targets: Array<[string, number]> = [[spec.key, 0]];
    for (let frame = 0; frame < spec.frames; frame++) {
      targets.push([frameKey(spec.key, frame), frame]);
    }
    for (const [key, frame] of targets) {
      try {
        register(scene, key, spec, frame, draw);
        produced += 1;
        producedKeys.push(key);
      } catch (error) {
        errors.push(`${key}#${frame}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return { produced, errors, missing: missingKeys(Object.keys(SPECS), producedKeys) };
}

export function keyExists(scene: Phaser.Scene, key: string): boolean {
  return scene.textures.exists(key);
}

/** 占位：接入真实地形图集（AI 生图 / 网络素材）后由此覆盖程序化地形 */
export function bakeTileAtlasFallback(scene: Phaser.Scene): void {
  void scene;
}
