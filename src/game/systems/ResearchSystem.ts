import { GameEvent } from '../types';
import { gameEmit, need, toast, type GameState } from '../state/GameState';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§30 §35 科技点来源速率）
const POINTS_PER_RESEARCH_STATION_PER_DAY = 1;
const POINTS_PER_LAB_PER_DAY = 2;
const POINTS_PER_SCHOOL_PER_DAY = 1;
const ECO_TECH_BONUS_DAYS = 10; // 每 10 天生态良好额外 +1 点
const OBSERVE_TECH_DAYS = 4; // 有耕地时的"观察与试种"科技点间隔

export class ResearchSystem {
  /** 是否已达前置层级：requires 全部解锁（逐层解锁，不一次全放，§35） */
  canResearch(ctx: DayContext, techId: string): { ok: boolean; reason?: string } {
    const { state, defs } = ctx;
    const tech = need(defs.technologies, techId);
    if (state.unlockedTech.has(techId)) return { ok: false, reason: '已研究' };
    for (const req of tech.requires) {
      if (!state.unlockedTech.has(req)) return { ok: false, reason: `前置未完成：${req}` };
    }
    if (state.techPoints < tech.cost) return { ok: false, reason: `科技点不足（${state.techPoints}/${tech.cost}）` };
    return { ok: true };
  }

  research(ctx: DayContext, techId: string): boolean {
    const { state, defs } = ctx;
    const check = this.canResearch(ctx, techId);
    if (!check.ok) {
      toast(`无法研究：${check.reason ?? ''}`, 'bad');
      return false;
    }
    const tech = need(defs.technologies, techId);
    state.techPoints -= tech.cost;
    state.unlockedTech.add(tech.id);
    state.player.techLevel = state.unlockedTech.size;
    gameEmit(GameEvent.TechnologyUnlocked, { id: tech.id, unlocks: tech.unlocksBuildings });
    toast(`科技解锁：${tech.name}`, 'good');
    ctx.achievements.check(ctx);
    return true;
  }

  /** 探索获得科技资料（§36，lead 在探索点调用） */
  grantPoints(state: GameState, points: number, source: string): void {
    state.techPoints += points;
    state.bump(`tech_points_${source}`, points);
  }

  /** 每日科技点收入：研究站/实验室/学校 + 生态良好加成 + 幸福度溢出 */
  daily(ctx: DayContext): void {
    const { state } = ctx;
    let income = 0;
    for (const b of state.buildingsOf('research_station')) {
      if (b.powered) income += POINTS_PER_RESEARCH_STATION_PER_DAY * b.level; // 断电的研究站停产（§22）
    }
    for (const b of state.buildingsOf('lab')) {
      income += POINTS_PER_LAB_PER_DAY * b.level;
    }
    for (const b of state.buildingsOf('school')) {
      income += POINTS_PER_SCHOOL_PER_DAY * b.level;
    }
    if (state.eco.score >= 55 && state.dayCounter % ECO_TECH_BONUS_DAYS === 0) income += 1;
    // 开局没有研究站也要有科技点来源：只要玩家已经在种地，"观察与试种"就缓慢产出点数。
    // 否则 tier-1 家禽饲养（§57 鸡舍链路的入口）永远凑不齐点数，进度会死锁。
    if (state.plants.size > 0 && state.dayCounter % OBSERVE_TECH_DAYS === 0) income += 1;
    if (income > 0) {
      state.techPoints += income;
      state.bump('tech_points_research', income);
    }
  }
}
