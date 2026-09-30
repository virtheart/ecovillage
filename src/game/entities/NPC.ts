/**
 * 村民实体与逐人生活结算（AGENTS.md §25 村民 / §26 人口 / §27 幸福度 / §10 技能）。
 *
 * 职责边界：
 *   - 职业、作息、工作地点全部来自 data/npcProfiles.ts（§49 数据驱动，不硬编码）；
 *   - 本文件负责"一个人的一天"：派工是否对口 → 逐人幸福度 → 做工累积技能经验；
 *   - 产能倍率由 systems/VillageJobSystem.ts 读同一张岗位表得出（本文件不算产能）；
 *   - 移动只给出目标 tile（npcTarget），插值渲染由 engine/EntityView 与 core 负责（§51）。
 */

import { GameEvent } from '../types';
import type {
  BuildingDefinition,
  BuildingInstance,
  ClockState,
  HappinessBreakdown,
  NPCInstance,
  SkillType
} from '../types';
import type { GameState, WorldFacade } from '../state/GameState';
import { gameEmit, skillLevel } from '../state/GameState';
import { BUILDINGS } from '../data/buildings';
import { SKILL_NAMES } from '../data/tools';
import { FOOD_PER_VILLAGER } from '../constants';
import { clamp, clamp01, uid } from '../../utils/math';
import {
  activityKindAt,
  activityLabelAt,
  DEFAULT_JOB,
  jobNames,
  jobProfileFor,
  jobsFitForAge,
  postCapacityOf,
  scheduleEntryAt,
  startingSkillXp,
  wakeHour
} from '../data/npcProfiles';
import type { NpcActivityKind } from '../data/npcProfiles';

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
  foodDemandPerNpc: FOOD_PER_VILLAGER,

  // --- §27 逐人幸福度：每一项都能追到一个真实处境，不是噪声 ---
  /** 无家可归：固定扣分 + 按全村住房维度放大（§26 住房不足） */
  homelessPenalty: 10,
  homelessScaled: 18,
  /** 失业（没有对口岗位）：固定扣分 + 按全村收入维度放大（§26 长期失业） */
  joblessPenalty: 8,
  joblessScaled: 16,
  /** 岗位与职业对口（§25 职业认同） */
  matchedJobBonus: 7,
  /** 岗位不对口（被随便派去干别的）：只补一半，另加轻微不满 */
  mismatchedJobBonus: 3,
  mismatchedJobPenalty: 3,
  /** 同事超过岗位上限：每人扣分（§27 workload 拥挤），封顶 crowdCap */
  crowdPenalty: 4,
  crowdCap: 12,
  /** 工作地点断电（§22 出不了活，白跑一趟） */
  brownoutPenalty: 5,
  /** 手艺精进带来的满足感：每级加成，封顶 skillMasteryCap（§10） */
  skillMasteryPerLevel: 0.6,
  skillMasteryCap: 5,
  /** 青年（≤apprenticeAge）精力加成 */
  apprenticeAgeMax: 20,
  apprenticeBonus: 2,
  /** 年长者对"过度劳累"更敏感：按 (1-workload) 放大（§27 workload） */
  seniorAgeMin: 55,
  seniorWorkloadSensitivity: 10,
  /** 老人对"医疗/健康"更敏感：按 (1-health) 放大（§26 疾病） */
  elderAgeMin: 62,
  elderHealthSensitivity: 12,

  // --- §10 技能成长 ---
  /** 满工一天的基础经验 */
  skillXpPerWorkDay: 8,
  /** 断电上工只算半天（§22） */
  brownoutAttendance: 0.5,
  /** 技能经验上限（= 10 级，与 skillLevel() 口径一致） */
  skillXpCap: 1000,
  /** 里程碑等级才飘字，避免刷屏 */
  skillMilestoneLevels: [3, 5, 8, 10] as readonly number[],

  // --- §25 派工就近：从住宅通勤每 tile 扣的分；空岗位权重 ---
  openPostWeight: 10,
  commutePenalty: 0.2,
  /** 断电岗位派工时降权（§22） */
  brownoutPostPenalty: 3,
  /** §26 长期失业：村庄已有 3 人以上却仍大面积无岗位时的离村诱因 */
  unemploymentLeaveRatio: 0.6,
  unemploymentLeaveMinPop: 3
} as const;

const NAMES = [
  '阿禾', '老石', '林婶', '铁生', '阿渔', '小满', '白露', '陈木匠', '苏绣', '玉珍',
  '阿茶', '老周', '春妮', '李猎', '阿蜜', '赵谷', '山杏', '水芹', '阿瓦', '柳叔'
];

let npcSeq = 0;

/**
 * 新村民入村（§25 姓名/职业/年龄/技能）。
 * 职业只从 data/npcProfiles.ts 的档案里选（preferJobs 由调用方按村庄已有岗位给出，
 * 旧职业名如"工匠/渔夫"经别名表归一），年龄决定能否从事该职业，
 * 技能按职业档案落进 NPCInstance.skills（与 PlayerState.skills 同为经验值口径），
 * 初始幸福度取全村 §27 综合值——入村时就有真实出身，之后逐日按个人处境分化。
 */
export function createNpc(state: GameState, preferJobs: readonly string[]): NPCInstance {
  npcSeq += 1;
  const age = 17 + ((npcSeq * 13 + state.dayCounter * 7) % 46);
  const candidates = jobsFitForAge(age, preferJobs.length > 0 ? preferJobs : jobNames());
  const job = candidates[npcSeq % candidates.length] ?? DEFAULT_JOB;
  const profile = jobProfileFor(job);
  const name = NAMES[(npcSeq * 7 + state.dayCounter) % NAMES.length] ?? `村民${npcSeq}`;
  const overall = clamp(overallHappiness(state.village.happiness) * 100, 0, 100);
  return {
    id: uid('npc'),
    name: `${name}·${job}`,
    job,
    age,
    skills: startingSkillXp(profile),
    homeBuildingId: null,
    workBuildingId: null,
    happiness: Math.round(overall),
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

/** §25 通用作息（无职业档案时的回落；有档案的人按 NPC_JOBS.schedule 走） */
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

/** 当前小时应前往的目标 tile（lead 负责移动插值渲染）；作息取自该村民的职业档案 */
export function npcTarget(
  npc: NPCInstance,
  clock: ClockState,
  findBuilding: (id: string) => BuildingInstance | undefined
): { tx: number; ty: number; kind: ScheduleSlot['kind'] } | null {
  const hour = clock.hour;
  const profile = jobProfileFor(npc.job);
  if (!profile) {
    const idx = currentScheduleIndex(hour);
    npc.scheduleIndex = Math.max(0, idx);
    const slot = idx >= 0 ? NPC_SCHEDULE[idx] : undefined;
    if (!slot || hour < NPC_CONST.wakeHour) return atHome(npc, findBuilding);
    return targetForKind(npc, slot.kind, findBuilding);
  }
  const at = scheduleEntryAt(npc.job, hour);
  npc.scheduleIndex = at.index;
  if (hour < wakeHour(npc.job)) return atHome(npc, findBuilding);
  return targetForKind(npc, at.entry.kind, findBuilding);
}

function atHome(
  npc: NPCInstance,
  findBuilding: (id: string) => BuildingInstance | undefined
): { tx: number; ty: number; kind: NpcActivityKind } | null {
  if (!npc.homeBuildingId) return null;
  const c = centerOf(findBuilding(npc.homeBuildingId));
  return { ...(c ?? { tx: npc.tx, ty: npc.ty }), kind: 'home' };
}

function targetForKind(
  npc: NPCInstance,
  kind: NpcActivityKind,
  findBuilding: (id: string) => BuildingInstance | undefined
): { tx: number; ty: number; kind: NpcActivityKind } | null {
  if (kind === 'social') {
    const market = findBuilding('market_stall');
    const c = market ? centerOf(market) : null;
    return c ? { ...c, kind: 'social' } : { tx: npc.tx, ty: npc.ty, kind: 'social' };
  }
  const id = kind === 'work' ? npc.workBuildingId : npc.homeBuildingId;
  if (!id) return null;
  const b = findBuilding(id);
  if (!b) return null;
  return { ...(centerOf(b) ?? { tx: npc.tx, ty: npc.ty }), kind };
}

function centerOf(b: BuildingInstance | null | undefined): { tx: number; ty: number } | null {
  if (!b) return null;
  return { tx: b.tx, ty: b.ty };
}

/** 此刻在做什么（§25 日程文案，面板直接显示"08:00 前往农田"） */
export function npcActivity(npc: NPCInstance, hour: number): { kind: NpcActivityKind; label: string } {
  return { kind: activityKindAt(npc.job, hour), label: activityLabelAt(npc.job, hour) };
}

// ---------------------------------------------------------------------------
// §27 逐人幸福度
// ---------------------------------------------------------------------------

/** 一个人当下的真实处境（每一项都能追溯到村庄状态，不掺随机数） */
export interface NpcCondition {
  /** 有能住的家 */
  hasHome: boolean;
  /** 有还在的工作地点 */
  hasWorkplace: boolean;
  /** 工作地点与其职业档案对口 */
  jobMatched: boolean;
  /** 工作地点通电（不需要电的建筑视为 true） */
  workplacePowered: boolean;
  /** 同地点工友超出岗位上限的人数 */
  crowding: number;
  /** 本行技能等级 1..10 */
  skillLevel: number;
}

/** 逐人处境读数（面板/幸福度/技能成长共用） */
export function npcCondition(
  npc: NPCInstance,
  state: GameState,
  defs?: Record<string, BuildingDefinition>
): NpcCondition {
  const table = defs ?? BUILDINGS;
  const home = npc.homeBuildingId ? state.buildings.get(npc.homeBuildingId) : undefined;
  const work = npc.workBuildingId ? state.buildings.get(npc.workBuildingId) : undefined;
  const def = work ? table[work.defId] : undefined;
  const profile = jobProfileFor(npc.job);
  const capacity = work && def && profile ? postCapacityOf(profile, def, work.level, work.animals.length) : 0;
  const coworkers = work ? countWorkmates(state, work.id) : 0;
  return {
    hasHome: !!home,
    hasWorkplace: !!work && !!def,
    jobMatched: !!work && !!def && !!profile && profile.workBuildingIds.includes(work.defId),
    workplacePowered: !def || def.energyConsumption <= 0 || (work?.powered ?? false),
    crowding: Math.max(0, coworkers - capacity),
    skillLevel: jobSkillLevel(npc)
  };
}

/** 该村民在本行技能上的等级（无档案职业取其最高技能等级，都没有算 1 级） */
export function jobSkillLevel(npc: NPCInstance): number {
  const profile = jobProfileFor(npc.job);
  let best = 0;
  const skills = profile ? profile.workSkills : (Object.keys(npc.skills) as SkillType[]);
  for (const skill of skills) best = Math.max(best, skillLevel(npc.skills[skill] ?? 0));
  return best > 0 ? best : 1;
}

/**
 * 逐人幸福度（§27）：以全村十维综合分为底，再按这个人自己的处境加减。
 * 无家、失业、岗位不对口、同事超编、工地断电、手艺level、年龄，
 * 每一项都对应一个可观察的村庄事实；结果夹到 0..100。
 */
export function npcHappiness(npc: NPCInstance, h: HappinessBreakdown, cond: NpcCondition): number {
  let value = overallHappiness(h) * 100;

  if (!cond.hasHome) value -= NPC_CONST.homelessPenalty + (1 - h.housing) * NPC_CONST.homelessScaled;
  if (!cond.hasWorkplace) value -= NPC_CONST.joblessPenalty + (1 - h.income) * NPC_CONST.joblessScaled;
  else if (cond.jobMatched) value += NPC_CONST.matchedJobBonus;
  else value += NPC_CONST.mismatchedJobBonus - NPC_CONST.mismatchedJobPenalty;

  if (cond.crowding > 0) value -= Math.min(NPC_CONST.crowdCap, NPC_CONST.crowdPenalty * cond.crowding);
  if (cond.hasWorkplace && cond.jobMatched && !cond.workplacePowered) value -= NPC_CONST.brownoutPenalty;
  if (cond.hasWorkplace && cond.jobMatched) {
    value += Math.min(NPC_CONST.skillMasteryCap, NPC_CONST.skillMasteryPerLevel * cond.skillLevel);
  }

  if (npc.age <= NPC_CONST.apprenticeAgeMax) value += NPC_CONST.apprenticeBonus;
  if (npc.age >= NPC_CONST.seniorAgeMin) value -= (1 - h.workload) * NPC_CONST.seniorWorkloadSensitivity;
  if (npc.age >= NPC_CONST.elderAgeMin) value -= (1 - h.health) * NPC_CONST.elderHealthSensitivity;

  return Math.round(clamp(value, 0, 100));
}

// ---------------------------------------------------------------------------
// §10 技能成长（做工才长本事）
// ---------------------------------------------------------------------------

/** 给村民加技能经验（镜像 Player.gainSkill 的经验值口径），返回是否升级 */
export function gainNpcSkill(npc: NPCInstance, skill: SkillType, xp: number): boolean {
  const before = skillLevel(npc.skills[skill] ?? 0);
  const next = Math.min(NPC_CONST.skillXpCap, (npc.skills[skill] ?? 0) + Math.max(0, xp));
  npc.skills[skill] = next;
  const after = skillLevel(next);
  if (after > before && NPC_CONST.skillMilestoneLevels.includes(after)) {
    gameEmit(GameEvent.Toast, { message: `${npc.name} 的${SKILL_NAMES[skill]}升到 ${String(after)} 级`, kind: 'good' });
  }
  return after > before;
}

/**
 * 每天按实际出勤累积本行技能经验（§10）：
 * 失业与外行帮工不涨本行；断电工地只算半天；心情好学得快（§27 幸福度→效率）。
 */
function growJobSkills(npc: NPCInstance, cond: NpcCondition): void {
  if (!cond.hasWorkplace || !cond.jobMatched) return;
  const profile = jobProfileFor(npc.job);
  if (!profile) return;
  const attendance = cond.workplacePowered ? 1 : NPC_CONST.brownoutAttendance;
  const mood = 0.5 + clamp01(npc.happiness / 100);
  const xp = NPC_CONST.skillXpPerWorkDay * attendance * mood;
  for (const skill of profile.workSkills) gainNpcSkill(npc, skill, xp);
}

// ---------------------------------------------------------------------------
// §25 §26 派工：职业档案决定能去哪些工作地点
// ---------------------------------------------------------------------------

/** 在指定地点上班的村民数 */
function countWorkmates(state: GameState, buildingId: string): number {
  let n = 0;
  for (const npc of state.npcs.values()) if (npc.workBuildingId === buildingId) n += 1;
  return n;
}

/**
 * 按职业档案给一位村民找岗位并直接上岗（§49：能用 data/npcProfiles.ts 的
 * workBuildingIds，不再依赖系统里散落的 switch(defId) 映射）。
 * 空岗位多者优先、就近住宅优先、断电工地降权。
 */
export function assignWorkplace(
  state: GameState,
  npc: NPCInstance,
  defs?: Record<string, BuildingDefinition>
): BuildingInstance | null {
  const table = defs ?? BUILDINGS;
  const profile = jobProfileFor(npc.job);
  if (!profile) return null;
  const staffed = new Map<string, number>();
  for (const other of state.npcs.values()) {
    if (other.id === npc.id || !other.workBuildingId) continue;
    staffed.set(other.workBuildingId, (staffed.get(other.workBuildingId) ?? 0) + 1);
  }
  return pickWorkplace(state, table, profile, npc, staffed, null);
}

function pickWorkplace(
  state: GameState,
  table: Record<string, BuildingDefinition>,
  profile: NonNullable<ReturnType<typeof jobProfileFor>>,
  npc: NPCInstance,
  staffed: Map<string, number>,
  avoid: BuildingInstance | null
): BuildingInstance | null {
  const home = npc.homeBuildingId ? state.buildings.get(npc.homeBuildingId) : undefined;
  let best: BuildingInstance | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const b of state.buildings.values()) {
    if (b.id === avoid?.id) continue;
    const def = table[b.defId];
    if (!def || !profile.workBuildingIds.includes(b.defId)) continue;
    const capacity = postCapacityOf(profile, def, b.level, b.animals.length);
    if (capacity <= 0) continue;
    const open = capacity - (staffed.get(b.id) ?? 0);
    if (open <= 0) continue;
    let score = open * NPC_CONST.openPostWeight;
    if (home) score -= Math.max(Math.abs(home.tx - b.tx), Math.abs(home.ty - b.ty)) * NPC_CONST.commutePenalty;
    if (def.energyConsumption > 0 && !b.powered) score -= NPC_CONST.brownoutPostPenalty;
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return best;
}

/**
 * 每日派工对齐（§25 §26）：
 *   1) 已被 BuildingSystem 兜底派到不对口工地、或同工地超编的人 → 优先转岗到对口空位；
 *   2) 没有工作的人 → 按职业档案找岗位；
 *   3) 实在无处可去且原工地超编 → 判定失业（下游 §27 幸福度与 §26 离村会真实反映）。
 */
function reconcileEmployment(state: GameState, table: Record<string, BuildingDefinition>): void {
  const staffed = new Map<string, number>();
  for (const npc of state.npcs.values()) {
    if (npc.workBuildingId && state.buildings.has(npc.workBuildingId)) {
      staffed.set(npc.workBuildingId, (staffed.get(npc.workBuildingId) ?? 0) + 1);
    }
  }
  for (const npc of state.npcs.values()) {
    const profile = jobProfileFor(npc.job);
    if (!profile) continue;
    const current = npc.workBuildingId ? state.buildings.get(npc.workBuildingId) : undefined;
    const def = current ? table[current.defId] : undefined;
    const matched = !!current && !!def && profile.workBuildingIds.includes(current.defId);
    const capacity = current && def ? postCapacityOf(profile, def, current.level, current.animals.length) : 0;
    const overCapacity = !!current && (staffed.get(current.id) ?? 0) > capacity;
    if (matched && !overCapacity) continue;

    const next = pickWorkplace(state, table, profile, npc, staffed, current ?? null);
    if (next) {
      if (current) staffed.set(current.id, Math.max(0, (staffed.get(current.id) ?? 1) - 1));
      staffed.set(next.id, (staffed.get(next.id) ?? 0) + 1);
      npc.workBuildingId = next.id;
    } else if (overCapacity && current) {
      staffed.set(current.id, Math.max(0, (staffed.get(current.id) ?? 1) - 1));
      npc.workBuildingId = null;
    }
  }
}

// ---------------------------------------------------------------------------
// 每日逐人生活结算（lead 在 DayScheduler.npcDaily 里调用；幂等由调用方保证）
// ---------------------------------------------------------------------------

export interface NpcLifeInput {
  state: GameState;
  /** 全村 §27 十维（dailyHappiness 的返回值）：逐人幸福度的底座 */
  breakdown: HappinessBreakdown;
  /** 注入 ctx.defs.buildings；缺省回落 data/buildings.ts，保证旧调用点也能跑 */
  defs?: Record<string, BuildingDefinition>;
}

/**
 * 把"村民"从装饰变成活人：对齐岗位 → 逐人幸福度（不再全员同一个数）→ 做工长技能。
 * 须在住宅/工作分配之后调用，否则第一天会全员无家可归。
 */
export function settleNpcDailyLife({ state, breakdown, defs }: NpcLifeInput): void {
  const table = defs ?? BUILDINGS;
  reconcileEmployment(state, table);
  for (const npc of state.npcs.values()) {
    const cond = npcCondition(npc, state, table);
    npc.happiness = npcHappiness(npc, breakdown, cond);
    growJobSkills(npc, cond);
  }
}

/**
 * §27 幸福度十维每日结算：每维由真实村庄状态折算成 0..1，
 * 等权平均成总体；食物看存粮/需求比，环境看污染与水 waste，工作量看人均耕地与自动化。
 * 注意：这是"全村"的分；逐人差异在 npcHappiness()/settleNpcDailyLife() 里。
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

/** 有工作（在被派往的工作地点）的村民数（§26 就业） */
export function employedCount(state: GameState): number {
  let n = 0;
  for (const npc of state.npcs.values()) {
    if (npc.workBuildingId && state.buildings.has(npc.workBuildingId)) n += 1;
  }
  return n;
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
  // §26 长期失业：村子已经有 3 人以上，却六成以上没有工作地点 → 人会走。
  // 门槛设在这里，是为了不打断 §57/§70 的开局链路（最早来的两三人本来就没有工坊可干）。
  const pop = state.population();
  const jobless = pop - employedCount(state);
  if (pop >= NPC_CONST.unemploymentLeaveMinPop && jobless / pop >= NPC_CONST.unemploymentLeaveRatio) {
    departures += 1;
    reasons.push('长期失业');
  }
  return { arrivals, departures, reasons };
}
