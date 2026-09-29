import type { BuildingInstance, ItemCost } from '../types';
import { GameEvent, SkillType, TerrainType } from '../types';
import { TILE_SIZE } from '../constants';
import { gameEmit, need, toast, type Definitions, type GameState, type WorldFacade } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { clamp01, uid } from '../../utils/math';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§24 道路 / 区域效果半径）
const ROAD_SPEED_MULT = 1.3;
const DIRT_ROAD_MULT = 1.15;
const BEE_FARM_RADIUS = 8;
const BEE_POLLINATION_PER_BEE = 0.05;
const BEE_POLLINATION_CAP = 1.6;
const GREENHOUSE_RADIUS = 2;
const FOREST_RESERVE_BIODIV = 0.05;
const WETLAND_FILTER_RADIUS = 6;
const TEARDOWN_REFUND = 0.5;
/** 电网/水管连接半径（§22 智能电网之前按半径就近成网） */
export const UTILITY_LINK_RADIUS = 10;

/**
 * §24 道路：place() 改写 tile.terrainType 之前记下原始地形，remove() 时还原。
 * 与 BUILDING_FOOTPRINT_CACHE 一样属于运行态侧表，不进存档
 * （存档的 tiles 本来就带改写后的 terrain，读档后道路仍然正确生效）。
 */
export const ROAD_ORIGINAL_TERRAIN = new Map<string, TerrainType>();

function roadTileKey(tx: number, ty: number): string {
  return `${tx},${ty}`;
}

export function roadAt(world: WorldFacade, tx: number, ty: number): 'none' | 'dirt' | 'stone' {
  const t = world.terrainAt(tx, ty);
  if (t === 'road') return 'dirt';
  if (t === 'village') return 'stone';
  return 'none';
}

/** 移动速度倍率（§24 道路影响移速/运输） */
export function speedMultiplierAt(world: WorldFacade, tx: number, ty: number): number {
  switch (roadAt(world, tx, ty)) {
    case 'stone':
      return ROAD_SPEED_MULT;
    case 'dirt':
      return DIRT_ROAD_MULT;
    default:
      return 1;
  }
}

export class BuildingSystem {
  /** 建造：合法性 → 扣资源 → 写 occupancy → 事件 */
  place(ctx: DayContext, defId: string, tx: number, ty: number): BuildingInstance | null {
    const { world, state, defs } = ctx;
    const def = need(defs.buildings, defId);
    const check = B.canPlace(world, state, defs, defId, tx, ty);
    if (!check.ok) {
      toast(`无法建造：${check.reason}`, 'bad');
      return null;
    }
    B.deductCost(state, def);
    const inst = B.newBuildingInstance(def, uid('bld'), tx, ty, state.clock.day);
    state.addBuilding(inst, def);
    const cells = B.footprintCells(def, tx, ty);
    if (def.roadTerrain) {
      // 道路只改 terrainType，不写 occupancy：occupancy=building 会让
      // World.isWalkable() 判为不可通行，而 §24 的道路必须能走、roadAt() 读的正是 terrainType
      for (const c of cells) {
        const key = roadTileKey(c.x, c.y);
        if (!ROAD_ORIGINAL_TERRAIN.has(key)) {
          const before = world.terrainAt(c.x, c.y);
          if (before) ROAD_ORIGINAL_TERRAIN.set(key, before);
        }
        world.setTerrain(c.x, c.y, def.roadTerrain);
      }
    } else {
      for (const c of cells) world.setOccupancy(c.x, c.y, { kind: 'building', refId: inst.id });
    }
    state.filth.set(inst.id, 0);
    if (def.id === 'forest_reserve') {
      for (const t of world.tilesInRadius(tx, ty, 6)) t.biodiversity = clamp01(t.biodiversity + FOREST_RESERVE_BIODIV);
    }
    gameEmit(GameEvent.BuildingCreated, { id: inst.id, defId, tx, ty });
    toast(`${def.name} 建造完成`, 'good');
    ctx.player.xp(SkillType.Building, 8);
    ctx.achievements.check(ctx);
    return inst;
  }

  /** 拆除：退还原材料 50%，动物转移或流放 */
  remove(ctx: DayContext, id: string): boolean {
    const { world, state, defs } = ctx;
    const inst = state.buildings.get(id);
    if (!inst) return false;
    const def = need(defs.buildings, inst.defId);
    for (const c of B.footprintCells(def, inst.tx, inst.ty)) {
      const occ = world.occupancyAt(c.x, c.y);
      if (occ?.refId === id) world.setOccupancy(c.x, c.y, null);
      if (def.roadTerrain) {
        const key = roadTileKey(c.x, c.y);
        world.setTerrain(c.x, c.y, ROAD_ORIGINAL_TERRAIN.get(key) ?? TerrainType.Grass);
        ROAD_ORIGINAL_TERRAIN.delete(key);
      }
    }
    const refund: ItemCost[] = def.cost.map((c) => ({ itemId: c.itemId, count: Math.floor(c.count * TEARDOWN_REFUND) }));
    for (const r of refund) Inv.addItem(state, r.itemId, r.count);
    if (def.goldCost) state.player.gold += Math.floor(def.goldCost * TEARDOWN_REFUND);
    // 动物：转移到同类畜舍，没有则死亡风险由 AnimalSystem 流浪处理
    for (const animalId of [...inst.animals]) {
      const a = state.animals.get(animalId);
      if (!a) continue;
      const target = this.findCoopFor(state, defs, a.defId, inst);
      if (target) {
        a.homeBuildingId = target.id;
        target.animals.push(a.id);
      } else {
        a.homeBuildingId = null;
      }
    }
    inst.animals.length = 0;
    // 居民搬走
    for (const npcId of inst.residents) {
      const n = state.npcs.get(npcId);
      if (n) n.homeBuildingId = null;
    }
    state.removeBuilding(id);
    world.clearOccupancyRef(id);
    return true;
  }

  /** 升级：等级提升产能/容量（§23） */
  upgrade(ctx: DayContext, id: string): boolean {
    const { state, defs } = ctx;
    const inst = state.buildings.get(id);
    if (!inst) return false;
    const def = need(defs.buildings, inst.defId);
    if (inst.level >= B.maxLevel()) {
      toast('已达最高等级', 'warn');
      return false;
    }
    const cost = B.upgradeCost(def, inst.level);
    const gold = B.upgradeGoldCost(def, inst.level);
    for (const c of cost) {
      if (!Inv.has(state, c.itemId, c.count)) {
        toast(`升级缺少 ${c.itemId} ×${c.count}`, 'bad');
        return false;
      }
    }
    if (state.player.gold < gold) {
      toast(`升级需要 ${gold} 金币`, 'bad');
      return false;
    }
    for (const c of cost) Inv.removeItem(state, c.itemId, c.count);
    state.player.gold -= gold;
    inst.level += 1;
    gameEmit(GameEvent.BuildingUpgraded, { id, level: inst.level });
    ctx.achievements.check(ctx);
    return true;
  }

  /** 找能容纳该动物的畜舍（§14 多物种：逐物种上限 + 总床位双重约束） */
  findCoopFor(state: GameState, defs: Definitions, animalDefId: string, avoid?: BuildingInstance): BuildingInstance | null {
    for (const b of state.buildings.values()) {
      if (b.id === avoid?.id) continue;
      const def = defs.buildings[b.defId];
      if (!def) continue;
      const speciesCap = B.speciesCapacityOf(def, animalDefId, b.level);
      if (speciesCap <= 0) continue;
      if (b.animals.length >= B.totalCapacityOf(def, b.level)) continue;
      if (B.speciesOccupants(b, state, animalDefId) < speciesCap) return b;
    }
    return null;
  }

  addToBuilding(inst: BuildingInstance, itemId: string, amount: number): number {
    return B.invAdd(inst, itemId, amount);
  }

  /** 蜂场授粉（§61）：半径内作物/果树产量乘数，随蜜蜂数量增强 */
  pollinationMultiplier(state: GameState, tx: number, ty: number): number {
    let mult = 1;
    for (const farm of state.buildingsOf('bee_farm')) {
      const dx = Math.abs(farm.tx - tx);
      const dy = Math.abs(farm.ty - ty);
      if (Math.max(dx, dy) > BEE_FARM_RADIUS) continue;
      const bees = farm.animals.filter((id) => state.animals.get(id)?.alive).length;
      mult += Math.min(BEE_POLLINATION_CAP - 1, bees * BEE_POLLINATION_PER_BEE);
    }
    return mult;
  }

  /** 温室保温半径（§8 冬季农业依赖温室） */
  insideGreenhouse(state: GameState, tx: number, ty: number): boolean {
    for (const g of state.buildingsOf('greenhouse')) {
      if (Math.abs(g.tx - tx) <= GREENHOUSE_RADIUS && Math.abs(g.ty - ty) <= GREENHOUSE_RADIUS) return true;
    }
    return false;
  }

  /** 湿地/森林保护区/公园的污染过滤贡献（def.pollutionFilter） */
  pollutionFilterAt(ctx: DayContext, tx: number, ty: number): number {
    let filter = 0;
    for (const b of ctx.state.buildings.values()) {
      const dx = Math.abs(b.tx - tx);
      const dy = Math.abs(b.ty - ty);
      if (dx > WETLAND_FILTER_RADIUS || dy > WETLAND_FILTER_RADIUS) continue;
      const def = ctx.defs.buildings[b.defId];
      if (def?.pollutionFilter) filter += def.pollutionFilter;
      else if (b.defId === 'forest_reserve' || b.defId === 'park') filter += 0.1;
    }
    return clamp01(filter);
  }

  /** 住宅入住：给新 NPC 分配床位（§25 住宅） */
  assignHome(state: GameState, defs: Definitions, npcId: string): BuildingInstance | null {
    for (const b of state.buildings.values()) {
      const def = defs.buildings[b.defId];
      if (!def || !def.residentCapacity) continue;
      if (b.residents.length < B.residentCapacityOf(def, b.level)) {
        b.residents.push(npcId);
        return b;
      }
    }
    return null;
  }

  /** 工作分配：按职业找缺人生产/公共设施 */
  assignWork(state: GameState, defs: Definitions, npcId: string, job: string): BuildingInstance | null {
    let best: BuildingInstance | null = null;
    let bestNeed = 0;
    for (const b of state.buildings.values()) {
      const def = defs.buildings[b.defId];
      if (!def || def.workersRequired <= 0) continue;
      const working = [...state.npcs.values()].filter((n) => n.workBuildingId === b.id).length;
      const needNow = def.workersRequired * b.level - working;
      const jobMatch = jobOfBuilding(def.id) === job ? 2 : 1;
      if (needNow > 0 && needNow * jobMatch > bestNeed) {
        best = b;
        bestNeed = needNow * jobMatch;
      }
    }
    if (best) {
      const n = state.npcs.get(npcId);
      if (n) n.workBuildingId = best.id;
    }
    return best;
  }

  /** 玩家附近可交互建筑（点击面板用） */
  nearestOf(state: GameState, defIds: readonly string[], px: number, py: number, maxTiles: number): BuildingInstance | null {
    const tx = Math.floor(px / TILE_SIZE);
    const ty = Math.floor(py / TILE_SIZE);
    let best: BuildingInstance | null = null;
    let bestD = maxTiles + 1;
    for (const b of state.buildings.values()) {
      if (!defIds.includes(b.defId)) continue;
      const d = Math.max(Math.abs(b.tx - tx), Math.abs(b.ty - ty));
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** 每日：保护区/蜂场对生态的持续贡献 */
  daily(ctx: DayContext): void {
    const { state, world } = ctx;
    for (const b of state.buildings.values()) {
      if (b.defId === 'bee_farm') {
        const bees = b.animals.filter((id) => state.animals.get(id)?.alive).length;
        for (const t of world.tilesInRadius(b.tx, b.ty, 4)) {
          t.biodiversity = clamp01(t.biodiversity + bees * 0.001);
        }
      }
    }
  }
}

function jobOfBuilding(defId: string): string {
  switch (defId) {
    case 'sawmill':
    case 'stamp_mill':
      return '工匠';
    case 'market_stall':
      return '商人';
    case 'fish_pond':
      return '渔夫';
    case 'chicken_coop':
    case 'duck_pond':
    case 'sheep_pen':
    case 'pigsty':
    case 'barn':
    case 'animal_corral':
      return '牧民';
    case 'research_station':
      return '教师';
    case 'greenhouse':
    case 'kitchen':
      return '农民';
    default:
      return '农民';
  }
}
