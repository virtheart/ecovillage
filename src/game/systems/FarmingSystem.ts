import type { CropDefinition, PlantInstance } from '../types';
import { GameEvent, SkillType } from '../types';
import { GrowthStage as GS } from '../types';
import {
  COMPOST_FERTILITY_GAIN,
  MANURE_TO_COMPOST_RATIO,
  TILE_SIZE,
  WATER_CONSUMED_PER_WATERING
} from '../constants';
import { gameEmit, need, toast } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { uid, clamp01 } from '../../utils/math';
import { simulatePlant } from '../entities/Plant';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§11 §13 农耕参数）
const WATERING_MOISTURE_GAIN = 0.25;
const DRY_RATE_PER_DAY = 0.1;
const TILL_STAMINA = 6;
const PLANT_STAMINA = 2;
const WATER_STAMINA = 2;
const HARVEST_STAMINA = 3;
const FERTILIZER_HEALTH_HIT = 0.03; // 化肥长期伤土壤健康（§3 链条 1/3，短窗 10 日内增产为主）
const FERTILIZER_POLLUTION = 0.05; // 化肥入土 → 污染（§3 链条 2/3）
const FERTILIZER_WASTE = 0.04; // 径流入河 → 水质下降 → 鱼类减少（§3 链条 3/3）
const COMPOST_HEALTH_GAIN = 0.08;
const COMPOST_ORGANIC_GAIN = 0.06;
const COMPOST_MICROBE_GAIN = 0.05;
const ROTATION_STRESS_HEALTH_HIT = 0.015;
const CLOVER_HEALTH_GAIN = 0.1;
const WEED_CLEAR = 0.18;
const PEST_CLEAR = 0.25;
const PESTICIDE_BIODIV_HIT = 0.08; // 农药杀昆虫 → 鸟类失去食物 → 生物多样性降（§18 链条）
const COMPOST_BIN_RATE = 4; // 每座堆肥桶每日可处理粪便点
const HARVEST_XP = 6;

function tileKey(tx: number, ty: number): number {
  return ty * 1024 + tx;
}

export class FarmingSystem {
  /** 锄头开荒：翻土变 Farmland，土壤扰动（松土有机质微升、湿度略降） */
  till(ctx: DayContext, tx: number, ty: number): boolean {
    const { world } = ctx;
    const tile = world.getTile(tx, ty);
    if (!tile) return false;
    if (tile.terrainType === 'farmland') return true;
    if (world.isOccupied(tx, ty)) {
      toast('这块地已被占用', 'warn');
      return false;
    }
    if (!['grass', 'dirt', 'forest', 'beach'].includes(tile.terrainType)) {
      toast('只有草地/裸土/林地能开荒', 'warn');
      return false;
    }
    if (!ctx.player.useStaminaOrKick(TILL_STAMINA)) return false;
    world.setTerrain(tx, ty, 'farmland');
    tile.soil.moisture = clamp01(tile.soil.moisture - 0.05);
    tile.soil.organicMatter = clamp01(tile.soil.organicMatter + 0.03);
    ctx.player.xp(SkillType.Farming, 2);
    return true;
  }

  /** 播种：消耗种子，建立 PlantInstance + occupancy */
  plant(ctx: DayContext, tx: number, ty: number, cropId: string): PlantInstance | null {
    const { world, state, defs } = ctx;
    const def = need(defs.crops, cropId);
    const tile = world.getTile(tx, ty);
    if (!tile || tile.terrainType !== 'farmland') {
      toast('先开垦农田再播种', 'warn');
      return null;
    }
    if (world.isOccupied(tx, ty)) {
      toast('该地块已有作物', 'warn');
      return null;
    }
    if (!ctx.player.useStaminaOrKick(PLANT_STAMINA)) return null;
    if (!Inv.removeItem(state, def.seedItemId, 1)) {
      toast(`缺少种子 ${def.seedItemId}`, 'bad');
      return null;
    }
    const prev = state.lastCrop.get(tileKey(tx, ty));
    const plant: PlantInstance = {
      id: uid('plant'),
      cropId: def.id,
      tx,
      ty,
      growth: 0,
      stage: GS.Seed,
      stress: prev === def.id ? 0.15 : 0, // 连作初始压力（§13 轮作）
      watered: tile.soil.moisture > def.waterRequirement * 0.9,
      fertilized: false,
      plantedDay: state.clock.day,
      harvestsLeft: 1
    };
    state.addPlant(plant);
    state.lastCrop.set(tileKey(tx, ty), def.id);
    world.setOccupancy(tx, ty, { kind: 'plant', refId: plant.id });
    gameEmit(GameEvent.CropPlanted, { tx, ty, cropId: def.id });
    ctx.player.xp(SkillType.Farming, 3);
    return plant;
  }

  /** 水壶浇水：moisture↑、水壶余量↓；空壶可在水源/井旁补满 */
  water(ctx: DayContext, tx: number, ty: number): boolean {
    const { world, state } = ctx;
    const tile = world.getTile(tx, ty);
    if (!tile || tile.terrainType !== 'farmland') return false;
    if (state.waterCan <= 0.001 && !this.refillCan(ctx, tx, ty)) {
      toast('水壶空了，走近水源/水井补水', 'warn');
      return false;
    }
    if (!ctx.player.useStaminaOrKick(WATER_STAMINA)) return false;
    const poured = Math.min(state.waterCan, WATERING_MOISTURE_GAIN);
    if (poured <= 0) return false;
    tile.soil.moisture = clamp01(tile.soil.moisture + poured);
    state.waterCan = Math.max(0, state.waterCan - WATER_CONSUMED_PER_WATERING);
    const plant = state.plantAt(tx, ty);
    if (plant && plant.stage !== GS.Withered) plant.watered = true;
    gameEmit(GameEvent.CropWatered, { tx, ty });
    return true;
  }

  /** 水源 2 tile 内或水井/水塔/水库 3 tile 内补满水壶 */
  refillCan(ctx: DayContext, tx: number, ty: number): boolean {
    const { world, state } = ctx;
    for (const t of world.tilesInRadius(tx, ty, 2)) {
      if (t.hasWater) {
        state.waterCan = 1;
        ctx.water.draw(t.x, t.y, 1);
        return true;
      }
    }
    for (const wellId of ['well', 'water_tower', 'reservoir']) {
      for (const b of state.buildingsOf(wellId)) {
        if (Math.abs(b.tx - tx) <= 3 && Math.abs(b.ty - ty) <= 3) {
          state.waterCan = 1;
          return true;
        }
      }
    }
    return false;
  }

  /** 施肥：compost 多维改善；fertilizer 短期促生长但伤健康与水质（§3 化肥链条） */
  fertilize(ctx: DayContext, tx: number, ty: number, itemId: string): boolean {
    const { world, state } = ctx;
    const tile = world.getTile(tx, ty);
    if (!tile || !Inv.removeItem(state, itemId, 1)) return false;
    if (itemId === 'compost') {
      tile.soil.fertility = clamp01(tile.soil.fertility + COMPOST_FERTILITY_GAIN);
      tile.soil.health = clamp01(tile.soil.health + COMPOST_HEALTH_GAIN);
      tile.soil.organicMatter = clamp01(tile.soil.organicMatter + COMPOST_ORGANIC_GAIN);
      tile.soil.microbes = clamp01(tile.soil.microbes + COMPOST_MICROBE_GAIN);
      tile.soil.pollution = clamp01(tile.soil.pollution - 0.02);
    } else if (itemId === 'fertilizer') {
      tile.soil.fertility = clamp01(tile.soil.fertility + 0.1);
      tile.soil.health = clamp01(tile.soil.health - FERTILIZER_HEALTH_HIT);
      tile.soil.pollution = clamp01(tile.soil.pollution + FERTILIZER_POLLUTION);
      // 化肥径流进水体 → 污水负担上升（水质/鱼类由 Water/Ecology 侧联动）
      state.village.water.waste = clamp01(state.village.water.waste + FERTILIZER_WASTE);
      const plant = state.plantAt(tx, ty);
      if (plant) plant.fertilized = true;
      state.bump('fertilizer_used', 1);
    } else {
      return false;
    }
    ctx.player.xp(SkillType.Farming, 2);
    return true;
  }

  weed(ctx: DayContext, tx: number, ty: number): boolean {
    const plant = ctx.state.plantAt(tx, ty);
    if (!plant || plant.stage === GS.Withered) return false;
    if (!ctx.player.useStaminaOrKick(2)) return false;
    plant.stress = Math.max(0, plant.stress - WEED_CLEAR);
    ctx.player.xp(SkillType.Farming, 1);
    return true;
  }

  /** 农药：虫害压力↓，但周边生物多样性下降（§18 链条） */
  pestControl(ctx: DayContext, tx: number, ty: number): boolean {
    const { world, state } = ctx;
    const plant = state.plantAt(tx, ty);
    if (!plant || plant.stage === GS.Withered) return false;
    if (!Inv.removeItem(state, 'pesticide', 1)) {
      toast('缺少农药 pesticide', 'bad');
      return false;
    }
    plant.stress = Math.max(0, plant.stress - PEST_CLEAR);
    for (const t of world.tilesInRadius(tx, ty, 4)) {
      t.biodiversity = clamp01(t.biodiversity - PESTICIDE_BIODIV_HIT);
    }
    state.bump('pesticide_used', 1);
    return true;
  }

  /** 收获：成熟 → 物品入包（受蜂场授粉与土壤健康加成）+ 土壤肥力消耗 */
  harvest(ctx: DayContext, tx: number, ty: number): PlantInstance | null {
    const { world, state, defs } = ctx;
    const plant = state.plantAt(tx, ty);
    if (!plant) return null;
    const def: CropDefinition = need(defs.crops, plant.cropId);
    if (plant.stage === GS.Withered) {
      state.removePlant(plant.id);
      world.clearOccupancyRef(plant.id);
      toast('清除了枯萎的作物', 'warn');
      return null;
    }
    if (plant.stage !== GS.Harvestable) return null;
    if (!ctx.player.useStaminaOrKick(HARVEST_STAMINA)) return null;

    const pollination = ctx.buildings.pollinationMultiplier(state, tx, ty);
    const tile = world.getTile(tx, ty);
    const healthScale = tile ? 0.7 + 0.3 * clamp01(tile.soil.health) : 1;
    const gained: { itemId: string; count: number }[] = [];
    for (const y of def.yields) {
      const n = Math.max(1, Math.round(y.count * pollination * healthScale));
      const put = Inv.addItem(state, y.itemId, n, stackOf(ctx, y.itemId));
      gained.push({ itemId: y.itemId, count: put });
      state.bump(`produced_${y.itemId}`, put);
    }
    if (tile) {
      tile.soil.fertility = clamp01(tile.soil.fertility - def.fertilityDrain);
      if (def.fertilityGain) {
        tile.soil.fertility = clamp01(tile.soil.fertility + def.fertilityGain);
        tile.soil.health = clamp01(tile.soil.health + CLOVER_HEALTH_GAIN); // 固氮绿肥回补（§13 轮作）
      }
    }
    state.removePlant(plant.id);
    world.clearOccupancyRef(plant.id);
    state.bump('harvests', 1);
    gameEmit(GameEvent.ItemCollected, { items: gained, from: 'harvest' });
    gameEmit(GameEvent.CropHarvested, { tx, ty, cropId: def.id, items: gained });
    ctx.player.xp(SkillType.Farming, HARVEST_XP);
    return { ...plant, stage: GS.Harvestable };
  }

  /** §20 粪便 → 堆肥（需堆肥桶；按 MANURE_TO_COMPOST_RATIO 折算） */
  compostDaily(ctx: DayContext): void {
    const { state } = ctx;
    const bins = state.buildingsOf('compost_bin');
    if (bins.length === 0 || state.manurePool <= 0) return;
    let capacity = 0;
    for (const b of bins) capacity += COMPOST_BIN_RATE * b.level;
    const processed = Math.min(state.manurePool, capacity);
    state.manurePool -= processed;
    const compostMade = Math.floor(processed * MANURE_TO_COMPOST_RATIO);
    if (compostMade > 0) {
      const bin = bins[0];
      if (bin) {
        const put = ctx.buildings.addToBuilding(bin, 'compost', compostMade);
        if (put < compostMade) Inv.addItem(state, 'compost', compostMade - put, stackOf(ctx, 'compost'));
      } else {
        Inv.addItem(state, 'compost', compostMade, stackOf(ctx, 'compost'));
      }
      state.bump('compost_made', compostMade);
      state.bump('manure_composted', processed);
    }
  }

  /** 每日推进全部作物（Active 全量、Passive 隔日低频，§52） */
  daily(ctx: DayContext): void {
    const { world, state, defs, weather } = ctx;
    const moistureNet = weather.moistureGainPerDay();
    const playerTx = Math.floor(state.player.px / TILE_SIZE);
    const playerTy = Math.floor(state.player.py / TILE_SIZE);

    for (const plant of [...state.plants.values()]) {
      const def = defs.crops[plant.cropId];
      if (!def) throw new Error('missing def: ' + plant.cropId);
      const tile = world.getTile(plant.tx, plant.ty);
      if (!tile) {
        state.removePlant(plant.id);
        continue;
      }
      const dist = Math.max(Math.abs(plant.tx - playerTx), Math.abs(plant.ty - playerTy));
      if (dist > 40 && (plant.plantedDay + state.dayCounter) % 2 === 1) continue;

      const dry = moistureNet > 0 ? 0 : DRY_RATE_PER_DAY;
      tile.soil.moisture = clamp01(tile.soil.moisture + moistureNet - dry);

      const greenhouse = ctx.buildings.insideGreenhouse(state, plant.tx, plant.ty);
      const sunlight = Math.max(0.15, weather.dailySunlight());
      const before = plant.stage;
      const result = simulatePlant(plant, def, tile, {
        clock: ctx.time.clock,
        moisture: tile.soil.moisture,
        sunlight,
        greenhouse
      });
      if (result.gained > 0) {
        gameEmit(GameEvent.CropGrew, { id: plant.id, gained: result.gained });
      }
      if (before !== GS.Harvestable && plant.stage === GS.Harvestable) {
        toast(`${def.name}可以收获了`, 'good');
      }
      if (plant.stage === GS.Harvestable || plant.stage === GS.Withered) continue;
      // 高压力地块连带土壤健康衰退（§13 压力-土壤反馈）
      if (plant.stress > 0.55 && tile.soil.health > 0.3) {
        tile.soil.health = clamp01(tile.soil.health - ROTATION_STRESS_HEALTH_HIT);
      }
    }
    this.compostDaily(ctx);
  }
}

function stackOf(ctx: DayContext, itemId: string): number {
  const item = ctx.defs.items[itemId];
  return item ? item.stackSize : 99;
}
