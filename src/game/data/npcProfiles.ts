/**
 * NPC 职业与作息（AGENTS.md §25 村民系统 / §26 人口与就业 / §27 幸福度 / §10 技能）。
 *
 * 本表是"职业"的唯一数据源，被两处消费：
 *   - `entities/NPC.ts`：派工（workBuildingIds）、逐人作息（schedule.kind）、入村技能与经验方向（skills/workSkills）；
 *   - `systems/VillageJobSystem.ts`：按"此刻是否在岗 + 对口技能等级"折算建筑产能倍率。
 *
 * 字段口径：
 *   - workBuildingIds 全部引用 data/buildings.ts 中真实存在的建筑 id，职业只能被派往这些工作地点；
 *   - schedule 用 kind 标注时段语义（home/work/social），"上工"覆盖从该小时到下一条日程为止，
 *     所以渔民 06:00 已在巡塘、商人 22:00 绝不在岗；
 *   - skills 为入村时的**技能等级**（§10 的 11 项技能，1..5），由 entities/NPC.ts 折算成经验值写入
 *     NPCInstance.skills（与 PlayerState.skills 同为"经验值"口径，配 skillLevel() 使用）；
 *   - workSkills 为上工时累积经验的技能；
 *   - postSource 决定"什么算一个岗位"（§26 就业）：
 *       staffed   = 只认 def.workersRequired > 0 的岗位（工厂/农场/市场/研究站…）
 *       service   = 公益服务岗位，住宅/公园/学校即工作地（医生巡诊、教师授课）
 *       livestock = 有牲畜的畜舍即需人照料（§14 §15 空间/饲料/照护约束）
 *
 * 作息遵循 §25 示例：07:00 起床 → 08:00 前往工作地点 → 12:00 午餐 →
 * 13:00 工作 → 18:00 回家 → 20:00 社交 → 23:00 睡觉；
 * 渔民/商人按行业特性提前或推后关键时段。
 * 注意：20:00 一律记为 social（§25 的"20:00 社交"），任何职业 18:00 之后都不在生产岗位上，
 * 所以 22:00 的车间必然比 08:00 的车间产得少——这是 §25 作息的真实后果，不要改回 work。
 */

import { SkillType } from '../types';
import type { BuildingDefinition, SkillType as SkillTypeName } from '../types';

export type NpcActivityKind = 'home' | 'work' | 'social';

export interface NpcScheduleEntry {
  hour: number;
  label: string;
  kind: NpcActivityKind;
}

export type NpcPostSource = 'staffed' | 'service' | 'livestock';

export interface NpcJobProfile {
  job: string;
  workBuildingIds: string[];
  /** 入村初始技能等级（1..5，§10） */
  skills: Partial<Record<SkillTypeName, number>>;
  schedule: NpcScheduleEntry[];
  /** 上工累积经验的技能（§10） */
  workSkills: SkillTypeName[];
  postSource: NpcPostSource;
  /** 年龄与职业约束（§25：孩童不能当科学家，老人不当铁匠） */
  minAge: number;
  maxAge: number;
}

/** 技能等级 → 经验值（与 state/GameState.ts 的 skillLevel() 同口径：100 xp/级，上限 10 级） */
export const NPC_SKILL_XP_PER_LEVEL = 100;

/** 一名牧人可照看的牲畜数（§15 畜群规模受空间/饲料/照护限制） */
export const LIVESTOCK_PER_HERDER = 6;

/** 无对口职业档案时的通用作息（§25，与 entities/NPC.ts 的 NPC_SCHEDULE 同一时刻表） */
export const FALLBACK_SCHEDULE: readonly NpcScheduleEntry[] = [
  { hour: 7, label: '起床', kind: 'home' },
  { hour: 8, label: '上工', kind: 'work' },
  { hour: 12, label: '午餐', kind: 'home' },
  { hour: 13, label: '继续做工', kind: 'work' },
  { hour: 18, label: '回家', kind: 'home' },
  { hour: 20, label: '村口社交', kind: 'social' },
  { hour: 23, label: '睡觉', kind: 'home' }
];

/** 日结算取样工时（白班在岗判定用；每个职业在这些小时都处于 work 时段） */
export const DAY_SHIFT_HOURS: readonly number[] = [8, 10, 14, 16];

export const DEFAULT_JOB = '农民';

/** 旧存档/旧系统里的职业别名 → 本表规范职业名（§25 职业统一口径） */
export const NPC_JOB_ALIASES: Readonly<Record<string, string>> = {
  工匠: '木匠',
  匠人: '木匠',
  渔夫: '渔民',
  牧人: '牧民',
  学者: '科学家',
  医师: '医生',
  教书先生: '教师'
};

export const NPC_JOBS: NpcJobProfile[] = [
  {
    job: '农民',
    workBuildingIds: ['greenhouse', 'barn', 'kitchen'],
    skills: { farming: 4, gathering: 2, husbandry: 2 },
    workSkills: [SkillType.Farming, SkillType.Gathering, SkillType.Ecology],
    postSource: 'staffed',
    minAge: 17,
    maxAge: 60,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '前往农田', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '耕作与灌溉', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '村口社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '牧民',
    workBuildingIds: ['chicken_coop', 'duck_pond', 'sheep_pen', 'pigsty', 'animal_corral', 'barn', 'bee_farm'],
    skills: { husbandry: 4, gathering: 2 },
    workSkills: [SkillType.AnimalHusbandry, SkillType.Gathering, SkillType.Ecology],
    postSource: 'livestock',
    minAge: 17,
    maxAge: 60,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '饲喂与清扫', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '收蛋剪毛与巡栏', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '村口社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '木匠',
    workBuildingIds: ['sawmill', 'workbench', 'warehouse'],
    skills: { crafting: 4, woodcutting: 3, building: 2 },
    workSkills: [SkillType.Crafting, SkillType.Woodcutting, SkillType.Building],
    postSource: 'staffed',
    minAge: 20,
    maxAge: 60,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '前往木工厂', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '加工板材', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '工具维护', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '铁匠',
    workBuildingIds: ['stamp_mill', 'workbench', 'smithy', 'generator'],
    skills: { crafting: 3, mining: 3, machinery: 2 },
    workSkills: [SkillType.Crafting, SkillType.Mining, SkillType.Machinery],
    postSource: 'staffed',
    minAge: 20,
    maxAge: 55,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '前往锻打坊', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '冶炼与打造', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '村口社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '商人',
    workBuildingIds: ['market_stall', 'warehouse'],
    skills: { gathering: 2, crafting: 1 },
    workSkills: [SkillType.Gathering, SkillType.Crafting],
    postSource: 'staffed',
    minAge: 22,
    maxAge: 62,
    schedule: [
      { hour: 6, label: '起床', kind: 'home' },
      { hour: 7, label: '清点货物', kind: 'work' },
      { hour: 9, label: '出摊营业', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 14, label: '交易与议价', kind: 'work' },
      { hour: 18, label: '收摊回家', kind: 'home' },
      { hour: 20, label: '酒馆社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '渔民',
    workBuildingIds: ['fish_pond', 'reservoir'],
    skills: { fishing: 4, gathering: 2 },
    workSkills: [SkillType.Fishing, SkillType.Gathering, SkillType.Ecology],
    postSource: 'staffed',
    minAge: 18,
    maxAge: 58,
    schedule: [
      { hour: 5, label: '起床', kind: 'home' },
      { hour: 6, label: '巡塘与投喂', kind: 'work' },
      { hour: 10, label: '捕捞', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '整理渔获', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '晒网社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '科学家',
    workBuildingIds: ['research_station', 'lab'],
    skills: { technology: 5, ecology: 3, machinery: 2 },
    workSkills: [SkillType.Technology, SkillType.Ecology, SkillType.Machinery],
    postSource: 'staffed',
    minAge: 25,
    maxAge: 62,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '前往研究站', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '实验与数据分析', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '学术讨论', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '医生',
    workBuildingIds: ['house', 'stone_house', 'park'],
    skills: { ecology: 3 },
    workSkills: [SkillType.Ecology, SkillType.AnimalHusbandry],
    postSource: 'service',
    minAge: 25,
    maxAge: 62,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '巡诊', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '问诊与配药', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '健康宣讲', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '教师',
    workBuildingIds: ['school', 'research_station'],
    skills: { technology: 3 },
    workSkills: [SkillType.Technology, SkillType.Ecology],
    postSource: 'staffed',
    minAge: 22,
    maxAge: 62,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '授课', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '田间教学', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '村口社交', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  },
  {
    job: '工程师',
    workBuildingIds: ['water_tower', 'solar_panel', 'wind_turbine', 'generator', 'biomass_plant', 'sewage_plant'],
    skills: { machinery: 4, building: 3, technology: 2 },
    workSkills: [SkillType.Machinery, SkillType.Building, SkillType.Technology],
    postSource: 'staffed',
    minAge: 24,
    maxAge: 58,
    schedule: [
      { hour: 7, label: '起床', kind: 'home' },
      { hour: 8, label: '巡检能源设施', kind: 'work' },
      { hour: 12, label: '午餐', kind: 'home' },
      { hour: 13, label: '设备维修与改造', kind: 'work' },
      { hour: 18, label: '回家', kind: 'home' },
      { hour: 20, label: '图纸研究', kind: 'social' },
      { hour: 23, label: '睡觉', kind: 'home' }
    ]
  }
];

/** 全部职业档案（§49 数据驱动：派工/幸福度/产能只读这张表） */
export function jobProfiles(): readonly NpcJobProfile[] {
  return NPC_JOBS;
}

/** 旧职业名 → 规范职业名；无法识别时返回原值 */
export function canonicalJob(job: string | null | undefined): string {
  if (!job) return DEFAULT_JOB;
  const direct = NPC_JOBS.find((p) => p.job === job);
  if (direct) return direct.job;
  return NPC_JOB_ALIASES[job] ?? job;
}

/** 取职业档案（含别名解析）；未知职业返回 undefined */
export function jobProfileFor(job: string | null | undefined): NpcJobProfile | undefined {
  const canonical = canonicalJob(job);
  return NPC_JOBS.find((p) => p.job === canonical);
}

/** 规范职业名列表；可用 buildings 过滤出"村里已有对应工作地点"的职业 */
export function jobNames(): string[] {
  return NPC_JOBS.map((p) => p.job);
}

/** 该职业能上岗的工作地点建筑 id */
export function workBuildingIdsFor(job: string | null | undefined): readonly string[] {
  return jobProfileFor(job)?.workBuildingIds ?? [];
}

/** 反向查询：这栋建筑由哪些职业负责（面板/派工用） */
export function jobsForWorkplace(defId: string): string[] {
  return NPC_JOBS.filter((p) => p.workBuildingIds.includes(defId)).map((p) => p.job);
}

/**
 * 年龄能从事的职业（§25 年龄与职业）；prefer 为候选职业名（可含别名），为空表示全部。
 * prefer 里没有一个职业吃得消这个年龄时，退回 prefer 全集——宁可让村庄缺员，
 * 也不要 createNpc 拿不到职业而退化成默认"农民"。
 */
export function jobsFitForAge(age: number, prefer?: readonly string[]): string[] {
  const pool: NpcJobProfile[] = [];
  for (const raw of prefer && prefer.length > 0 ? prefer : jobNames()) {
    const profile = jobProfileFor(raw);
    if (profile && !pool.includes(profile)) pool.push(profile);
  }
  const eligible = pool.filter((p) => age >= p.minAge && age <= p.maxAge);
  return (eligible.length > 0 ? eligible : pool).map((p) => p.job);
}

/** 职业入村时的技能经验（把表里的"等级"折算成与 PlayerState.skills 相同的经验值口径） */
export function startingSkillXp(profile: NpcJobProfile | undefined): Partial<Record<SkillTypeName, number>> {
  const out: Partial<Record<SkillTypeName, number>> = {};
  if (!profile) return out;
  for (const [skill, level] of Object.entries(profile.skills)) {
    if (typeof level !== 'number') continue;
    out[skill as SkillTypeName] = Math.max(0, (level - 1) * NPC_SKILL_XP_PER_LEVEL);
  }
  return out;
}

/** 起床时刻（该职业作息的第一条）；无档案时用 §25 通用 07:00 */
export function wakeHour(job: string | null | undefined): number {
  const schedule = scheduleOf(job);
  const first = schedule.reduce<NpcScheduleEntry | undefined>(
    (min, entry) => (min === undefined || entry.hour < min.hour ? entry : min),
    undefined
  );
  return first?.hour ?? 7;
}

/** 该职业作息（无档案时回落通用时刻表） */
export function scheduleOf(job: string | null | undefined): readonly NpcScheduleEntry[] {
  return jobProfileFor(job)?.schedule ?? FALLBACK_SCHEDULE;
}

/** 此刻的日程项与其下标（凌晨归到前一日最后一条：睡觉） */
export function scheduleEntryAt(job: string | null | undefined, hour: number): { entry: NpcScheduleEntry; index: number } {
  const schedule = scheduleOf(job);
  let index = -1;
  for (let i = 0; i < schedule.length; i++) {
    const entry = schedule[i];
    if (entry && hour >= entry.hour) index = i;
  }
  const chosen = index >= 0 ? index : schedule.length - 1;
  const entry = schedule[chosen] ?? FALLBACK_SCHEDULE[FALLBACK_SCHEDULE.length - 1]!;
  return { entry, index: Math.max(0, chosen) };
}

/** 此刻在做什么（home/work/social） */
export function activityKindAt(job: string | null | undefined, hour: number): NpcActivityKind {
  return scheduleEntryAt(job, hour).entry.kind;
}

/** 此刻是否在上班（覆盖从该日程项到下一条为止的整段小时） */
export function isWorkHour(job: string | null | undefined, hour: number): boolean {
  return activityKindAt(job, hour) === 'work';
}

/** 此刻的日程文案（§25 日程；面板直接显示"08:00 前往农田"） */
export function activityLabelAt(job: string | null | undefined, hour: number): string {
  return scheduleEntryAt(job, hour).entry.label;
}

/**
 * 该建筑在这种职业下提供多少岗位（§26 就业）。
 * workersRequired > 0 时与 BuildingSystem.assignWork 同口径（岗位 = 需求 × 等级）；
 * 服务岗固定 1 人；畜舍按存栏数折算照护人数。
 */
export function postCapacityOf(
  profile: NpcJobProfile,
  def: BuildingDefinition,
  level: number,
  livestock: number
): number {
  if (def.workersRequired > 0) return def.workersRequired * Math.max(1, level);
  if (profile.postSource === 'service') return 1;
  if (profile.postSource === 'livestock') return livestock > 0 ? Math.max(1, Math.ceil(livestock / LIVESTOCK_PER_HERDER)) : 0;
  return 0;
}

/** 职业所需最低年龄（面板/招募校验） */
export function minAgeFor(job: string | null | undefined): number {
  return jobProfileFor(job)?.minAge ?? 17;
}
