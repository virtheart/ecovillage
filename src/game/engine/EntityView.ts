import Phaser from 'phaser';
import { TILE_SIZE } from '../constants';
import type { GameState } from '../state/GameState';
import {
  ANIMAL_TEXTURE,
  BUILDING_TEXTURE,
  CROP_TEXTURE,
  RESOURCE_TEXTURE,
  TextureKey
} from '../art/TextureKeys';
import type {
  AnimalInstance,
  BuildingDefinition,
  CropDefinition,
  GrowthStage,
  ResourceNodeDefinition
} from '../types';

/** 作物 6 帧约定：播种/出芽/幼苗/拔节/现蕾/成熟，withered 复用最后一帧并染色 */
const STAGE_FRAME: Record<GrowthStage, number> = {
  seed: 0,
  sprout: 1,
  growing: 2,
  mature: 3,
  harvestable: 4,
  withered: 4
};

export interface EntityViewDefs {
  crops: Record<string, CropDefinition>;
  buildings: Record<string, BuildingDefinition>;
  resources: Record<string, ResourceNodeDefinition>;
}

interface Slot {
  image: Phaser.GameObjects.Image;
  boundId: string | null;
}

/**
 * 实体视图池：把 GameState 的逻辑实体投影为 Image，按 y 做 3/4 视角遮挡排序，
 * 只渲染相机可见对象并复用 Image（§51 性能：9200+ tile 世界不产生等量显示对象）。
 */
export class EntityView {
  private slots: Slot[] = [];
  private byId = new Map<string, Slot>();
  private active = new Set<string>();
  private sway = 0;

  constructor(
    private scene: Phaser.Scene,
    private state: GameState,
    private defs: EntityViewDefs
  ) {}

  private acquire(id: string): Slot {
    const existing = this.byId.get(id);
    if (existing) {
      existing.image.setVisible(true);
      return existing;
    }
    let slot = this.slots.find((s) => s.boundId === null);
    if (!slot) {
      const image = this.scene.add.image(-9999, -9999, TextureKey.TerrainGrass);
      slot = { image, boundId: null };
      this.slots.push(slot);
    }
    slot.boundId = id;
    slot.image.setVisible(true);
    this.byId.set(id, slot);
    return slot;
  }

  private place(slot: Slot, px: number, py: number, anchorY: number): void {
    slot.image.setPosition(px, py);
    slot.image.setOrigin(0.5, anchorY);
    slot.image.setDepth(py / TILE_SIZE);
  }

  private setFrame(slot: Slot, base: string, frame: number): void {
    const key = frame === 0 ? base : `${base}_${frame}`;
    const chosen = this.scene.textures.exists(key) ? key : base;
    if (slot.image.texture.key !== chosen) slot.image.setTexture(chosen);
  }

  private visible(px: number, py: number): boolean {
    const v = this.scene.cameras.main.worldView;
    return (
      px > v.x - TILE_SIZE * 2 &&
      px < v.right + TILE_SIZE * 2 &&
      py > v.y - TILE_SIZE * 4 &&
      py < v.bottom + TILE_SIZE * 4
    );
  }

  private syncPlants(): void {
    for (const plant of this.state.plants.values()) {
      const px = plant.tx * TILE_SIZE + TILE_SIZE / 2;
      const py = plant.ty * TILE_SIZE + TILE_SIZE * 0.95;
      if (!this.visible(px, py)) continue;
      const slot = this.acquire(`plant_${plant.id}`);
      this.active.add(`plant_${plant.id}`);
      const base = CROP_TEXTURE[plant.cropId] ?? TextureKey.CropWheat;
      const withered = plant.stage === ('withered' as GrowthStage);
      this.setFrame(slot, base, STAGE_FRAME[plant.stage] ?? 0);
      this.place(slot, px, py, 1);
      slot.image.setDisplaySize(TILE_SIZE, TILE_SIZE);
      slot.image.setTint(withered ? 0x9a8a6a : plant.watered ? 0xffffff : 0xd8dcc8);
    }
  }

  private syncResources(): void {
    for (const res of this.state.resources.values()) {
      const px = res.tx * TILE_SIZE + TILE_SIZE / 2;
      const py = res.ty * TILE_SIZE + TILE_SIZE;
      if (!this.visible(px, py)) continue;
      const slot = this.acquire(`res_${res.id}`);
      this.active.add(`res_${res.id}`);
      const def = this.defs.resources[res.defId];
      const base = RESOURCE_TEXTURE[res.defId] ?? TextureKey.RockNode;
      const frames = Math.max(1, def?.frames ?? 1);
      const frame = res.stage === 'sapling' ? 0 : this.sway % frames;
      this.setFrame(slot, base, frame);
      this.place(slot, px, py, 1);
      const scale = res.stage === 'sapling' ? 0.55 : res.stage === 'young' ? 0.78 : 1;
      slot.image.setDisplaySize(TILE_SIZE * scale, TILE_SIZE * scale);
      const maxHp = Math.max(1, def?.hits ?? 1);
      slot.image.setTint(res.health < 0.4 ? 0xa88f74 : 0xffffff);
      slot.image.setAlpha(0.7 + 0.3 * Math.min(1, res.hp / maxHp));
    }
  }

  private syncBuildings(): void {
    for (const b of this.state.buildings.values()) {
      const def = this.defs.buildings[b.defId];
      const w = (def?.width ?? 2) * TILE_SIZE;
      const h = (def?.height ?? 2) * TILE_SIZE;
      const px = b.tx * TILE_SIZE + w / 2;
      const py = (b.ty + (def?.height ?? 2)) * TILE_SIZE;
      if (!this.visible(px, py)) continue;
      const slot = this.acquire(`bld_${b.id}`);
      this.active.add(`bld_${b.id}`);
      this.setFrame(slot, BUILDING_TEXTURE[b.defId] ?? TextureKey.BuildingHut, 0);
      slot.image.setDisplaySize(w, h);
      this.place(slot, px, py, 1);
      const needsPower = (def?.energyConsumption ?? 0) > 0;
      slot.image.setTint(needsPower && !b.powered ? 0x6f7f8c : 0xffffff);
    }
  }

  private syncAnimals(): void {
    for (const a of this.state.animals.values()) {
      if (!a.alive || !this.visible(a.px, a.py)) continue;
      const id = `ani_${a.id}`;
      const slot = this.acquire(id);
      this.active.add(id);
      const base = ANIMAL_TEXTURE[a.defId] ?? TextureKey.AnimalChicken;
      this.setFrame(slot, base, this.animalFrame(a));
      this.place(slot, a.px, a.py, 1);
      const size = a.stage === 'juvenile' ? TILE_SIZE * 0.62 : TILE_SIZE * 0.92;
      slot.image.setDisplaySize(size, size);
      slot.image.setTint(a.health < 0.4 ? 0xc09a9a : 0xffffff);
    }
  }

  /** 4 帧约定：idle_a / idle_b / walk / eat */
  private animalFrame(a: AnimalInstance): number {
    if (a.hunger > 0.6) return 3;
    const moving = Math.abs((a.px + a.py) % (TILE_SIZE / 2)) > 0.5;
    if (moving) return 2;
    return (this.sway + Math.floor(a.px)) % 2;
  }

  private syncNpcs(): void {
    for (const n of this.state.npcs.values()) {
      if (!this.visible(n.px, n.py)) continue;
      const id = `npc_${n.id}`;
      const slot = this.acquire(id);
      this.active.add(id);
      this.setFrame(slot, TextureKey.NpcFarmer, Math.floor(n.px / TILE_SIZE) % 2);
      this.place(slot, n.px, n.py, 1);
      slot.image.setDisplaySize(TILE_SIZE, TILE_SIZE * 1.15);
    }
  }

  update(timeMs: number): void {
    this.sway = Math.floor(timeMs / 520) % 4;
    this.active.clear();
    this.syncPlants();
    this.syncResources();
    this.syncBuildings();
    this.syncAnimals();
    this.syncNpcs();
    for (const [id, slot] of this.byId) {
      if (this.active.has(id)) continue;
      slot.boundId = null;
      slot.image.setVisible(false);
      this.byId.delete(id);
    }
  }

  /** 目标实体当前是否已有视图对象（供选中高亮判断） */
  has(id: string): boolean {
    return this.byId.has(id);
  }

  destroy(): void {
    for (const slot of this.slots) slot.image.destroy();
    this.byId.clear();
    this.slots = [];
  }
}
