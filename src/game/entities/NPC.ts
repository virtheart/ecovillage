import type { BuildingInstance, ClockState, HappinessBreakdown, NPCInstance } from '../types';
import type { GameState } from '../state/GameState';
import type { WorldFacade } from '../state/GameState';
import { FOOD_PER_VILLAGER } from '../constants';
import { clamp01 } from '../../utils/math';
import { uid } from '../../utils/math';

// 待提升到 constants.ts（§25 §26 §27 参数）
export const NPC_CONST = {
  wakeHour: 7,
  workStartHour: 8,
  lunchHour: 12,
  afternoonStartHour: 13,
  goHomeHour: 18,
  socialHour: 20,
  sleepHour: 23,
  /** 幸福度各维等权 */
  weight: 0.1,
  /** 新村民到来的最低综合幸福度 */
  immigrationHappinessMin: 0.55,
  /** 每单位蓄水/清洁水支撑人口 */
  waterPerPop: 0.15,
  /** 环境压力（污染/垃圾）导致离村的阈值 */
  environmentLeaveThreshold: 0.25,
  /** 离村幸福度阈值 */
  emigrationHappinessMax: 0.3,
  /** 每 NPC 每日食物消耗（进经济需求） */
  foodDemandPerNpc: FOOD_PER_VILLAGER
} as const;

const NAMES = [
  '阿禾', '老石', '林婶', '铁生', '阿渔', '小满', '白露', '陈木匠', '苏绣', '玉珍',
  '阿茶', '老周', '春妮', '李猎', '阿蜜', '赵谷', '山杏', '水芹', '阿瓦', '柳叔'
];

const JOBS = ['农民', '牧民', '工匠', '商人', '渔夫', '教师', '医生', '工程师'];

let npcSeq = 0;
export function createNpc(state: GameState, preferJobs: readonly string[]): NPCInstance {
  npcSeq += 1;
  const job = preferJobs.length > 0 ? preferJobs[npcSeq % preferJobs.length] ?? '农民' : JOBS[npcSeq % JOBS.length] ?? '农民';
  const name = NAMES[(npcSeq * 7 + state.dayCounter) % NAMES.length] ?? `村民${npcSeq}`;
  return {
    id: uid('npc'),
    name: `${name}·${job}`,
    job,
    age: 18 + ((npcSeq * 13) % 40),
    skills: {},
    homeBuildingId: null,
    workBuildingId: null,
    happiness: 60,
    scheduleIndex: 0,
    tx: 0,
    ty: 0,
    px: 0,
    py: 0
  };
}

export interface ScheduleSlot {
  hour: number;
  kind: 'home' | 'work' | 'social';
}

export const NPC_SCHEDULE: readonly ScheduleSlot[] = [
  { hour: NPC_CONST.wakeHour, kind: 'home' },
  { hour: NPC_CONST.workStartHour, kind: 'work' },
  { hour: NPC_CONST.lunchHour, kind: 'home' },
  { hour: NPC_CONST.afternoonStartHour, kind: 'work' },
  { hour: NPC_CONST.goHomeHour, kind: 'home' },
  { hour: NPC_CONST.socialHour, kind: 'social' },
  { hour: NPC_CONST.sleepHour, kind: 'home' }
];

export function currentScheduleIndex(hour: number): number {
  let idx = -1;
  for (let i = 0; i < NPC_SCHEDULE.length; i++) {
    const slot = NPC_SCHEDULE[i];
    if (slot && hour >= slot.hour) idx = i;
  }
  return idx;
}

/** 当前小时应前往的目标 tile（lead 负责移动插值渲染） */
export function npcTarget(
  npc: NPCInstance,
  clock: ClockState,
  findBuilding: (id: string) => BuildingInstance | undefined
): { tx: number; ty: number; kind: ScheduleSlot['kind'] } | null {
  const idx = currentScheduleIndex(clock.hour);
  npc.scheduleIndex = Math.max(0, idx);
  const slot = idx >= 0 ? NPC_SCHEDULE[idx] : undefined;
  if (!slot || clock.hour < NPC_CONST.wakeHour) {
    return npc.homeBuildingId
      ? { ...(centerOf(findBuilding(npc.homeBuildingId) ?? null) ?? { tx: npc.tx, ty: npc.ty }), kind: 'home' }
      : null;
  }
  if (slot.kind === 'social') {
    const market = findBuilding('market_stall');
    const c = market ? centerOf(market) : null;
    return c ? { ...c, kind: 'social' } : { tx: npc.tx, ty: npc.ty, kind: 'social' };
  }
  const id = slot.kind === 'work' ? npc.workBuildingId : npc.homeBuildingId;
  if (!id) return null;
  const b = findBuilding(id);
  if (!b) return null;
  return { ...(centerOf(b) ?? { tx: npc.tx, ty: npc.ty }), kind: slot.kind };
}

function centerOf(b: BuildingInstance | null): { tx: number; ty: number } | null {
  if (!b) return null;
  return { tx: b.tx, ty: b.ty };
}

/**
 * §27 幸福度十维每日结算：每维由真实村庄状态折算成 0..1，
 * 等权平均成总体；食物看存粮/需求比，环境看污染与水 waste，工作量看人均耕地与自动化。
 */
export function dailyHappiness(
  state: GameState,
  world: WorldFacade,
  options: { automationCount: number }
): HappinessBreakdown {
  const pop = Math.max(1, state.population());
  const h = state.village.happiness;

  // food：所有仓储 + 玩家背包的可食（crop/produce）折算
  let foodUnits = 0;
  for (const b of state.buildings.values()) {
    for (const s of b.inventory) {
      if (isFood(s.itemId)) foodUnits += s.count;
    }
  }
  for (const s of state.player.inventory) if (isFood(s.itemId)) foodUnits += s.count;
  const foodNeed = pop * NPC_CONST.foodDemandPerNpc * 4; // 4 天缓冲
  h.food = clamp01(foodUnits / Math.max(1, foodNeed));

  // housing：住宅床位 vs 人口（玩家占 1 床）
  let beds = 1;
  for (const b of state.buildings.values()) {
    if (b.residents.length > 0 || isResidential(b)) beds += Math.max(b.residents.length, capacityBeds(b));
  }
  h.housing = clamp01(beds / (pop + 1));

  const avgPollution = world.averageSoil('pollution');
  h.health = clamp01(0.4 * state.village.water.clean + 0.3 * (1 - avgPollution) + 0.3 * averageAnimalHealth(state));
  h.safety = clamp01(0.3 + (state.buildings.size > 0 ? 0.25 : 0) + (hasAny(state, 'park') || hasAny(state, 'well') ? 0.25 : 0) + (pop > 2 ? 0.2 : 0));
  h.nature = clamp01(state.eco.metrics.biodiversity);
  h.social = clamp01((pop > 1 ? 0.4 : 0.1) + (hasAny(state, 'market_stall') ? 0.3 : 0) + (hasAny(state, 'park') ? 0.3 : 0));
  h.entertainment = clamp01((hasAny(state, 'park') ? 0.5 : 0.1) + (hasAny(state, 'market_stall') ? 0.3 : 0) + (state.animalTotal() > 0 ? 0.2 : 0));
  h.income = clamp01(state.player.gold / (200 + pop * 120));
  h.environment = clamp01(1 - avgPollution - state.village.water.waste);
  const farmTiles = state.plants.size;
  const perCap = (pop + 1) * 18;
  h.workload = clamp01(1.1 - farmTiles / perCap - options.automationCount * 0.08);

  return { ...h };
}

export function overallHappiness(h: HappinessBreakdown): number {
  const values = Object.values(h) as number[];
  return clamp01(values.reduce((s, v) => s + v, 0) / values.length);
}

function isFood(itemId: string): boolean {
  return (
    !itemId.startsWith('seed_') &&
    !['wood', 'stone', 'compost', 'fertilizer', 'manure', 'plank', 'coal', 'iron_ore', 'fiber', 'pesticide'].includes(itemId)
  );
}

function isResidential(b: BuildingInstance): boolean {
  return ['player_hut', 'house', 'stone_house'].includes(b.defId);
}

function capacityBeds(b: BuildingInstance): number {
  switch (b.defId) {
    case 'player_hut':
      return 1;
    case 'house':
      return 2 * b.level;
    case 'stone_house':
      return 3 * b.level;
    default:
      return 0;
  }
}

function averageAnimalHealth(state: GameState): number {
  let n = 0;
  let sum = 0;
  for (const a of state.animals.values()) {
    if (!a.alive) continue;
    n += 1;
    sum += a.health;
  }
  return n === 0 ? 0.6 : sum / n;
}

function hasAny(state: GameState, defId: string): boolean {
  return state.buildingsOf(defId).length > 0;
}

/** §26 人口增减：返回今日新来与离村人数（调用方负责实际实体操作） */
export function populationDecision(
  state: GameState,
  h: HappinessBreakdown,
  freeHousing: number,
  foodStockDays: number
): { arrivals: number; departures: number; reasons: string[] } {
  const overall = overallHappiness(h);
  const reasons: string[] = [];
  let arrivals = 0;
  let departures = 0;

  if (freeHousing > 0 && foodStockDays >= 2 && overall >= NPC_CONST.immigrationHappinessMin) {
    arrivals = Math.min(freeHousing, state.population() + 1 >= 6 ? 2 : 1);
  }
  if (foodStockDays < 1) {
    departures += 1;
    reasons.push('食物不足');
  }
  if (h.environment < NPC_CONST.environmentLeaveThreshold) {
    departures += 1;
    reasons.push('环境污染');
  }
  if (overall < NPC_CONST.emigrationHappinessMax) {
    departures += 1;
    reasons.push('幸福度过低');
  }
  return { arrivals, departures, reasons };
}

