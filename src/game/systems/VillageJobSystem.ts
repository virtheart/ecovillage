/**
 * 村庄岗位系统（AGENTS.md §25 村民有职业与日程 / §26 就业 / §10 技能 / §23 建筑需要工人 / §22 电力）。
 *
 * 存在意义：把 NPC 从"名册上的装饰"变成生产力的真实来源。
 * 接线前除了 AnimalSystem 让工人加速铲粪，作物/工厂/锯木坊/厨房/研究站与村民毫无关系。
 *
 * 对外只有两个纯函数（lead 在生产循环里调用；只读、不写状态、不依赖 GameState）：
 *   workerProductionMultiplier(building, def, npcs, hour)  —— 逐小时结算（DayScheduler.runHourly）
 *   dailyProductionMultiplier(building, def, npcs)         —— 每日结算（Farming/Research/Forestry 的 daily）
 * 倍率由"此刻真正在岗的人数 + 在岗者对口技能等级 + 超编拥挤度 + 是否断电"折算：
 *   - def.workersRequired === 0 的建筑（水井/道路/畜舍/太阳能板/住宅…）**精确返回 1**，绝不无脑加成；
 *   - 08:00 的锻打坊（工匠都在岗，≈1.12）与 22:00 的锻打坊（无人上岗，0.7）必然不同；
 *   - 上限 1.5、下限 0.6：人手是效率来源，不是无脑倍增；缺人靠 §31 自动化解决。
 *
 * 在岗判定读 data/npcProfiles.ts 的职业作息（渔民 06:00 巡塘、商人 22:00 收摊），
 * 与 entities/NPC.ts 的派工/日程同一张表，不存在两套口径。
 */

import { SkillType } from '../types';
import type { BuildingCategory, BuildingDefinition, BuildingInstance, NPCInstance } from '../types';
import { DAY_SHIFT_HOURS, isWorkHour, jobProfileFor, postCapacityOf } from '../data/npcProfiles';
import type { NpcJobProfile } from '../data/npcProfiles';
import { skillLevel } from '../state/GameState';
import { clamp } from '../../utils/math';

// 待提升到 constants.ts（§10 §22 §25 §27 参数）
export const JOB_CONST = {
  /** 无人在岗/断电时的产能底线：机器仍在转，但没人上料（§25） */
  floorNoWorker: 0.7,
  /** 倍率下限 */
  floor: 0.6,
  /** 倍率上限（§25 人手带来效率，不是倍增魔法） */
  ceiling: 1.5,
  /** 每位在岗工人每级对口技能的加成（§10 技能越高产出越多） */
  skillPerLevel: 0.03,
  /** 超编每位工人的摊薄（§27 workload：三人挤一台锻打坊反而打架） */
  crowdPerExtra: 0.05,
  /** 超编摊薄上限 */
  crowdPenaltyCap: 0.2,
  /** 非本行工人按此折扣计入技能贡献（§10 一专多能：木匠能替铁匠帮工） */
  mismatchedSkillFactor: 0.4
} as const;

/** §23 建筑分类 → §10 中最影响该分类产出的技能 */
const CATEGORY_SKILLS: Record<BuildingCategory, readonly SkillType[]> = {
  residential: [SkillType.Building],
  farm: [SkillType.Farming, SkillType.AnimalHusbandry],
  production: [SkillType.Crafting, SkillType.Woodcutting, SkillType.Mining, SkillType.Machinery],
  tech: [SkillType.Technology, SkillType.Machinery],
  public: [SkillType.Gathering, SkillType.Ecology],
  ecology: [SkillType.Ecology, SkillType.Farming],
  energy: [SkillType.Machinery, SkillType.Building],
  logistics: [SkillType.Building, SkillType.Gathering]
};

/** 该工作地点总共提供多少岗位（对可胜任职业取最大，§26 就业口径） */
export function postsOfBuilding(
  building: BuildingInstance,
  def: BuildingDefinition,
  livestock: number = building.animals.length
): number {
  let best = 0;
  for (const profile of jobProfilesForWorkplace(def.id)) {
    const posts = postCapacityOf(profile, def, building.level, livestock);
    if (posts > best) best = posts;
  }
  return best;
}

function jobProfilesForWorkplace(defId: string): NpcJobProfile[] {
  const out: NpcJobProfile[] = [];
  for (const name of ['农民', '牧民', '木匠', '铁匠', '商人', '渔民', '科学家', '医生', '教师', '工程师']) {
    const profile = jobProfileFor(name);
    if (profile && profile.workBuildingIds.includes(defId)) out.push(profile);
  }
  return out;
}

/** 这名村民被派到这栋建筑属于本行（职业档案里列了它，且它确实需要工人/提供岗位） */
export function jobMatchesBuilding(npc: NPCInstance, def: BuildingDefinition): boolean {
  const profile = jobProfileFor(npc.job);
  return profile ? profile.workBuildingIds.includes(def.id) : false;
}

/** 此刻是否在上班（职业作息的 work 时段，覆盖到下一条日程为止） */
export function isOnShift(npc: NPCInstance, hour: number): boolean {
  return isWorkHour(npc.job, hour);
}

/**
 * 工人对这栋建筑的技能等级贡献（§10）：本行全额，外行按 mismatchedSkillFactor 折扣。
 * 无档案职业（旧存档未知职业）贡献 0，不产生任何加成。
 */
export function workerSkillRating(npc: NPCInstance, def: BuildingDefinition): number {
  const wanted = CATEGORY_SKILLS[def.category];
  if (!wanted) return 0;
  let best = 0;
  for (const skill of wanted) {
    const level = skillLevel(npc.skills[skill] ?? 0);
    if (level > best) best = level;
  }
  if (best <= 0) return 0;
  return jobMatchesBuilding(npc, def) ? best : best * JOB_CONST.mismatchedSkillFactor;
}

/** 一栋建筑的用工读数（生产循环 / 建筑面板 / 订单校验共用同一份，避免 UI 自己再算） */
export interface WorkforceReport {
  /** 需要工人数量；0 = 不靠人手的建筑，倍率恒为 1 */
  required: number;
  /** 该等级下的岗位上限（required × level，与 BuildingSystem.assignWork 同口径） */
  capacity: number;
  /** 被派到这里的村民 */
  roster: NPCInstance[];
  /** 此刻在岗的村民 */
  onShift: NPCInstance[];
  /** 在岗人数 / required，可 > 1（超编） */
  coverage: number;
  /** 在岗者技能等级合计（外行已折扣） */
  skillRating: number;
  /** 超编人数 max(0, onShift - capacity) */
  crowdedBy: number;
  /** 不需要电的建筑视为 true */
  powered: boolean;
  /** 最终倍率 */
  multiplier: number;
  /** 面板文案，例如 "在岗 1/1 · 本行 4 级 · 产出 ×1.12" */
  note: string;
}

/** 谁在这栋建筑上班（不判时段） */
export function buildingWorkforce(building: BuildingInstance, npcs: Iterable<NPCInstance>): NPCInstance[] {
  const roster: NPCInstance[] = [];
  for (const npc of npcs) if (npc.workBuildingId === building.id) roster.push(npc);
  return roster;
}

/**
 * 生产倍率读数（纯函数）。
 * @param hour 游戏小时 0..23，用于按职业作息判定是否在岗
 */
export function workforceReport(
  building: BuildingInstance,
  def: BuildingDefinition,
  npcs: Iterable<NPCInstance>,
  hour: number
): WorkforceReport {
  const roster = buildingWorkforce(building, npcs);
  const required = Math.max(0, def.workersRequired);
  const capacity = required * Math.max(1, building.level);
  const powered = def.energyConsumption <= 0 || building.powered;
  if (required === 0) {
    return {
      required: 0,
      capacity: 0,
      roster,
      onShift: [],
      coverage: 1,
      skillRating: 0,
      crowdedBy: 0,
      powered,
      multiplier: 1,
      note: '无需人手 · 产出不受村民影响'
    };
  }
  const onShift = roster.filter((n) => isOnShift(n, hour));
  let skillRating = 0;
  for (const n of onShift) skillRating += workerSkillRating(n, def);
  const coverage = onShift.length / required;
  const crowdedBy = Math.max(0, onShift.length - capacity);
  return {
    required,
    capacity,
    roster,
    onShift,
    coverage,
    skillRating,
    crowdedBy,
    powered,
    multiplier: multiplierFrom({ required, onShiftCount: onShift.length, coverage, skillRating, crowdedBy, powered }),
    note: workforceNote(required, onShift.length, skillRating, powered)
  };
}

function workforceNote(required: number, onShift: number, skillRating: number, powered: boolean): string {
  if (!powered) return '断电 · 无人在岗也出不了活';
  if (onShift === 0) return `${String(required)} 个岗位无人上工（夜班或无村民）`;
  const avg = Math.round((skillRating / Math.max(1, onShift)) * 10) / 10;
  return `在岗 ${String(onShift)}/${String(required)} · 本行 ${String(avg)} 级`;
}

/** 倍率核心（§25 在岗 + §10 技能 + §27 拥挤 + §22 电力）；单独导出便于无头回归 */
export function multiplierFrom(input: {
  required: number;
  onShiftCount: number;
  coverage: number;
  skillRating: number;
  crowdedBy: number;
  powered: boolean;
}): number {
  if (input.required <= 0) return 1;
  if (!input.powered) return JOB_CONST.floorNoWorker;
  // 在岗率：0 人 = 底线；满编 = 1.0；超编不再涨 staffing，改吃拥挤惩罚
  const staffing = input.onShiftCount <= 0 ? JOB_CONST.floorNoWorker : clamp(input.coverage, 0, 1);
  const skill = 1 + JOB_CONST.skillPerLevel * input.skillRating;
  const crowd = 1 - Math.min(JOB_CONST.crowdPenaltyCap, JOB_CONST.crowdPerExtra * input.crowdedBy);
  return clamp(staffing * skill * crowd, JOB_CONST.floor, JOB_CONST.ceiling);
}

/**
 * lead 要在逐小时生产循环里接的唯一函数。
 * workersRequired === 0 时精确返回 1。
 */
export function workerProductionMultiplier(
  building: BuildingInstance,
  def: BuildingDefinition,
  npcs: Iterable<NPCInstance>,
  hour: number
): number {
  return workforceReport(building, def, npcs, hour).multiplier;
}

/**
 * 每日结算口径：对白班工时（§25 的 08/10/14/16 点）取平均在岗倍率。
 * FarmingSystem/ForestrySystem/ResearchSystem 这些"每天一次"的产出循环用它，
 * 否则用单一时刻会把"夜里没有工人"错误地乘进日结算。
 */
export function dailyProductionMultiplier(
  building: BuildingInstance,
  def: BuildingDefinition,
  npcs: Iterable<NPCInstance>
): number {
  if (def.workersRequired <= 0) return 1;
  const roster = buildingWorkforce(building, npcs);
  let sum = 0;
  for (const hour of DAY_SHIFT_HOURS) sum += workerProductionMultiplier(building, def, roster, hour);
  return sum / Math.max(1, DAY_SHIFT_HOURS.length);
}

/** §26 就业读数：岗位总数/已填/空缺（人口增长与面板用） */
export function employmentReport(
  buildings: Iterable<BuildingInstance>,
  defOf: (defId: string) => BuildingDefinition | undefined,
  npcs: Iterable<NPCInstance>
): { posts: number; filled: number; vacant: number; employed: number; unemployed: number } {
  const roster = [...npcs];
  const assigned = new Set<string>();
  let posts = 0;
  let filled = 0;
  for (const b of buildings) {
    const def = defOf(b.defId);
    if (!def) continue;
    const capacity = postsOfBuilding(b, def);
    if (capacity <= 0) continue;
    const workers = buildingWorkforce(b, roster);
    posts += capacity;
    filled += Math.min(capacity, workers.length);
    for (const w of workers) assigned.add(w.id);
  }
  return {
    posts,
    filled,
    vacant: Math.max(0, posts - filled),
    employed: assigned.size,
    unemployed: Math.max(0, roster.length - assigned.size)
  };
}

/**
 * 面向 ctx 的 System 薄封装（与 FarmingSystem 等一致：lead 在 DayContext 上挂一个实例）。
 * 只做读数与转发，不写状态；派工/逐人幸福度/技能成长在 entities/NPC.ts 的每日结算里。
 */
export class VillageJobSystem {
  /** 逐小时生产循环（DayScheduler.buildingsProductionHourly） */
  multiplier(
    building: BuildingInstance,
    def: BuildingDefinition,
    npcs: Iterable<NPCInstance>,
    hour: number
  ): number {
    return workerProductionMultiplier(building, def, npcs, hour);
  }

  /** 每日生产循环（Farming/Forestry/Research 的 daily） */
  dailyMultiplier(building: BuildingInstance, def: BuildingDefinition, npcs: Iterable<NPCInstance>): number {
    return dailyProductionMultiplier(building, def, npcs);
  }

  /** 建筑面板/订单校验用：完整用工读数 */
  report(
    building: BuildingInstance,
    def: BuildingDefinition,
    npcs: Iterable<NPCInstance>,
    hour: number
  ): WorkforceReport {
    return workforceReport(building, def, npcs, hour);
  }

  /** §26 岗位缺口 */
  employment(
    buildings: Iterable<BuildingInstance>,
    defOf: (defId: string) => BuildingDefinition | undefined,
    npcs: Iterable<NPCInstance>
  ): ReturnType<typeof employmentReport> {
    return employmentReport(buildings, defOf, npcs);
  }

  /** 此刻在岗村民数（HUD"村里有多少人在干活"；§51 低频模拟休眠判定也可用） */
  onShiftCount(npcs: Iterable<NPCInstance>, hour: number): number {
    let n = 0;
    for (const npc of npcs) if (npc.workBuildingId && isOnShift(npc, hour)) n += 1;
    return n;
  }

  /** 某职业此刻是否上工（面板："铁匠 08:00 在锻打坊"） */
  isWorkingNow(job: string, hour: number): boolean {
    return isWorkHour(job, hour);
  }
}
