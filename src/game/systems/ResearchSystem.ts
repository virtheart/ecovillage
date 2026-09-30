import { GameEvent } from '../types';
import { capabilityForTech, CAPABILITY_NAME, hasTech } from '../core/TechGate';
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
    if (hasTech(state, techId)) return { ok: false, reason: '已研究' };
    for (const req of tech.requires) {
      if (!hasTech(state, req)) return { ok: false, reason: `前置未完成：${req}` };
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
    this.announceAutomation(ctx, tech.id);
    ctx.achievements.check(ctx);
    return true;
  }

  /**
   * 科技落地时，如果它门控的自动化能力已经有设施在等（§31 自动化），当场说清楚。
   * 只报事实，不做第二套锁：能不能建仍由建筑的 unlockTechnology 决定
   * （entities/Building.ts:59、engine/SnapshotProjector.ts:131），这里只回答"建好的设施现在真的开始干活了"。
   */
  private announceAutomation(ctx: DayContext, techId: string): void {
    const capability = capabilityForTech(techId);
    if (!capability) return;
    const serving = ctx.automation.servingFacilities(ctx.state, capability);
    if (serving > 0) {
      toast(`${CAPABILITY_NAME[capability]}已接通：${serving} 处已建成的设施今日开始运转`, 'good');
    }
  }

  /**
   * 研究侧科技点的唯一入账口：加值 + 分来源记账（state.bump）。
   *
   * 接线现状（§35 科技点来源）：
   * - 研究站 / 实验室 / 村学、生态良好加成、耕作观察 → 由本系统 daily() 逐条调用；
   * - 订单奖励 → OrderSystem.deliver 自己 `state.techPoints += rewardTech`（OrderSystem.ts:87），
   *   **不要再走 grantPoints**，否则同一张订单会从两条路径重复发放；
   * - §36 探索（洞穴/遗迹的科技资料）目前没有实现，没有调用点就是没有来源，
   *   真接上探索时在这里入账即可，不要另写 `techPoints +=`。
   */
  grantPoints(state: GameState, points: number, source: string): void {
    if (!Number.isFinite(points) || points <= 0) return;
    state.techPoints += points;
    state.bump(`tech_points_${source}`, points);
  }

  /**
   * 每日科技点收入：研究站/实验室/村学三处设施 + 生态良好加成 + 耕作观察。
   * 三处设施都要 `powered`：§22 断电的设施不产出，研究类也不例外
   * （lab 耗电 5、school 耗电 2，此前这两条循环因为建筑表里没有对应定义而从没执行过，
   * 现在 lead 已把 lab/school 补进 data/buildings.ts，不设电力门槛就会白送点）。
   */
  daily(ctx: DayContext): void {
    const { state } = ctx;
    for (const b of state.buildingsOf('research_station')) {
      if (b.powered) this.grantPoints(state, POINTS_PER_RESEARCH_STATION_PER_DAY * b.level, 'research_station');
    }
    for (const b of state.buildingsOf('lab')) {
      if (b.powered) this.grantPoints(state, POINTS_PER_LAB_PER_DAY * b.level, 'lab');
    }
    for (const b of state.buildingsOf('school')) {
      if (b.powered) this.grantPoints(state, POINTS_PER_SCHOOL_PER_DAY * b.level, 'school');
    }
    if (state.eco.score >= 55 && state.dayCounter % ECO_TECH_BONUS_DAYS === 0) this.grantPoints(state, 1, 'eco');
    // 开局没有研究站也要有科技点来源：只要玩家已经在种地，"观察与试种"就缓慢产出点数。
    // 否则 tier-1 家禽饲养（§57 鸡舍链路的入口）永远凑不齐点数，进度会死锁。
    if (state.plants.size > 0 && state.dayCounter % OBSERVE_TECH_DAYS === 0) this.grantPoints(state, 1, 'observe');
  }
}
