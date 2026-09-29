/**
 * NPC 职业与作息（AGENTS.md §25 村民系统 / §26 人口与就业 / §27 幸福度）。
 *
 * workBuildingIds 全部引用 data/buildings.ts 中真实存在的建筑 id；
 * skills 的 key 为 SkillType（§10 的 11 项技能）。
 * 作息遵循 §25 示例：07:00 起床 → 08:00 前往工作地点 → 12:00 午餐 →
 * 13:00 工作 → 18:00 回家 → 20:00 社交 → 23:00 睡觉；
 * 渔民/商人按行业特性提前或推后关键时段。
 */

import type { SkillType } from '../types';

export interface NpcJobProfile {
  job: string;
  workBuildingIds: string[];
  skills: Partial<Record<SkillType, number>>;
  schedule: { hour: number; label: string }[];
}

export const NPC_JOBS: NpcJobProfile[] = [
  {
    job: '农民',
    workBuildingIds: ['greenhouse', 'barn'],
    skills: { farming: 4, gathering: 2, husbandry: 2 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '前往农田' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '耕作与灌溉' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '村口社交' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '木匠',
    workBuildingIds: ['sawmill', 'workbench'],
    skills: { crafting: 4, woodcutting: 3, building: 2 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '前往木工厂' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '加工板材' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '工具维护' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '铁匠',
    workBuildingIds: ['stamp_mill', 'workbench'],
    skills: { crafting: 3, mining: 3, machinery: 2 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '前往锻打坊' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '冶炼与打造' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '村口社交' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '商人',
    workBuildingIds: ['market_stall', 'warehouse'],
    skills: { gathering: 2, crafting: 1 },
    schedule: [
      { hour: 6, label: '起床' },
      { hour: 7, label: '清点货物' },
      { hour: 9, label: '出摊营业' },
      { hour: 12, label: '午餐' },
      { hour: 14, label: '交易与议价' },
      { hour: 18, label: '收摊回家' },
      { hour: 20, label: '酒馆社交' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '渔民',
    workBuildingIds: ['fish_pond', 'reservoir'],
    skills: { fishing: 4, gathering: 2 },
    schedule: [
      { hour: 5, label: '起床' },
      { hour: 6, label: '巡塘与投喂' },
      { hour: 10, label: '捕捞' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '整理渔获' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '晒网社交' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '科学家',
    workBuildingIds: ['research_station'],
    skills: { technology: 5, ecology: 3, machinery: 2 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '前往研究站' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '实验与数据分析' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '学术讨论' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '医生',
    workBuildingIds: ['house', 'park'],
    skills: { ecology: 3 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '巡诊' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '问诊与配药' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '健康宣讲' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '教师',
    workBuildingIds: ['house', 'research_station'],
    skills: { technology: 3 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '授课' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '田间教学' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '村口社交' },
      { hour: 23, label: '睡觉' }
    ]
  },
  {
    job: '工程师',
    workBuildingIds: ['water_tower', 'solar_panel', 'wind_turbine'],
    skills: { machinery: 4, building: 3, technology: 2 },
    schedule: [
      { hour: 7, label: '起床' },
      { hour: 8, label: '巡检能源设施' },
      { hour: 12, label: '午餐' },
      { hour: 13, label: '设备维修与改造' },
      { hour: 18, label: '回家' },
      { hour: 20, label: '图纸研究' },
      { hour: 23, label: '睡觉' }
    ]
  }
];
