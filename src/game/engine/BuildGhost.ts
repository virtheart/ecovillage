import Phaser from 'phaser';
import { TILE_SIZE } from '../constants';
import { TextureKey } from '../art/TextureKeys';
import type { BuildingDefinition } from '../types';

/** 建造预览：跟随目标的半透明轮廓 + 合法性着色（§23 / §40） */
export class BuildGhost {
  private image: Phaser.GameObjects.Image;
  private outline: Phaser.GameObjects.Rectangle;
  private def: BuildingDefinition | null = null;
  private valid = false;
  visible = false;

  constructor(
    scene: Phaser.Scene,
    /** 合法性判定必须与真正下单的 place() 同源，否则预览会骗人 */
    private validate: (defId: string, tx: number, ty: number) => boolean
  ) {
    this.image = scene.add.image(-9999, -9999, TextureKey.GhostValid);
    this.image.setDepth(2_000_000);
    this.image.setAlpha(0.62);
    this.image.setVisible(false);

    this.outline = scene.add.rectangle(-9999, -9999, 1, 1, 0x000000, 0);
    this.outline.setStrokeStyle(2, 0xffffff, 0.7);
    this.outline.setDepth(2_000_001);
    this.outline.setVisible(false);
  }

  begin(def: BuildingDefinition): void {
    this.def = def;
    this.visible = true;
    this.image.setVisible(true);
    this.outline.setVisible(true);
    const w = def.width * TILE_SIZE;
    const h = def.height * TILE_SIZE;
    this.image.setDisplaySize(w, h);
    this.image.setOrigin(0.5, 1);
    this.outline.setSize(w, h);
  }

  end(): void {
    this.def = null;
    this.visible = false;
    this.image.setVisible(false);
    this.outline.setVisible(false);
  }

  moveToTile(tx: number, ty: number): boolean {
    const def = this.def;
    if (!def) return false;
    this.valid = this.validate(def.id, tx, ty);
    const px = tx * TILE_SIZE + (def.width * TILE_SIZE) / 2;
    const py = (ty + def.height) * TILE_SIZE;
    this.image.setPosition(px, py);
    this.image.setTint(this.valid ? 0x7fe0a0 : 0xe4695f);
    this.outline.setPosition(tx * TILE_SIZE + (def.width * TILE_SIZE) / 2, ty * TILE_SIZE + (def.height * TILE_SIZE) / 2);
    this.outline.setStrokeStyle(2, this.valid ? 0x8ce7ad : 0xef7a70, 0.85);
    return this.valid;
  }

  isValid(): boolean {
    return this.valid;
  }

  destroy(): void {
    this.image.destroy();
    this.outline.destroy();
  }
}
