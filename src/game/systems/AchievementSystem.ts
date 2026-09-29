import { toast } from '../state/GameState';
import type { DayContext } from './DayScheduler';

/** 成就定义：条件全部是对 GameState 的真实判定（§65） */
interface AchievementDef {
  id: string;
  name: string;
  check: (ctx: DayContext) => boolean;
}

const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_farm', name: '第一块农田', check: (ctx) => ctx.state.plants.size >= 1 },
  { id: 'first_chicken', name: '第一只鸡', check: (ctx) => ctx.state.animalsOf('chicken').length >= 1 },
  { id: 'first_tree_planted', name: '第一棵树', check: (ctx) => (ctx.state.stats['trees_planted'] ?? 0) >= 1 },
  { id: 'first_house', name: '第一座房子', check: (ctx) => ctx.state.buildingsOf('player_hut').length + ctx.state.buildingsOf('house').length >= 1 },
  { id: 'first_npc', name: '第一位村民', check: (ctx) => ctx.state.population() >= 1 },
  { id: 'first_egg', name: '第一枚蛋', check: (ctx) => (ctx.state.stats['produced_egg'] ?? 0) >= 1 },
  { id: 'first_harvest', name: '第一次收获', check: (ctx) => (ctx.state.stats['harvests'] ?? 0) >= 1 },
  {
    id: 'eco_guardian',
    name: '生态守护者',
    check: (ctx) => ctx.state.eco.score >= 72 && ctx.state.eco.metrics.biodiversity >= 0.6
  },
  { id: 'forest_protector', name: '森林保护者', check: (ctx) => (ctx.state.stats['trees_planted'] ?? 0) >= 20 },
  { id: 'zero_waste', name: '零废弃村庄', check: (ctx) => ctx.state.eco.metrics.wasteRecycling >= 0.85 },
  { id: 'energy_independent', name: '能源独立', check: (ctx) => ctx.state.eco.metrics.renewableShare >= 0.8 && ctx.state.village.energy.produced >= ctx.state.village.energy.consumed },
  { id: 'water_cycle', name: '水循环', check: (ctx) => ctx.state.village.water.clean >= 0.6 && ctx.state.village.water.reservoir >= 0.5 && (ctx.state.stats['auto_irrigated'] ?? 0) >= 30 },
  {
    id: 'automation_master',
    name: '自动化大师',
    check: (ctx) =>
      ctx.state.buildingsOf('water_tower').length + ctx.state.buildingsOf('warehouse').length >= 3 &&
      (ctx.state.stats['auto_harvested'] ?? 0) >= 20
  },
  { id: 'smart_village', name: '智慧村庄', check: (ctx) => ctx.state.unlockedTech.size >= 8 }
];

export class AchievementSystem {
  unlocked(id: string): string | null {
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    return def ? def.name : null;
  }

  /** 每个动作/每日都会调用；条件满足即解锁并广播 */
  check(ctx: DayContext): string[] {
    const fresh: string[] = [];
    for (const def of ACHIEVEMENTS) {
      if (ctx.state.achievements.has(def.id)) continue;
      if (def.check(ctx)) {
        ctx.state.achievements.add(def.id);
        fresh.push(def.id);
        toast(`成就达成：${def.name}`, 'good');
      }
    }
    return fresh;
  }

  list(ctx: DayContext): { id: string; name: string; done: boolean }[] {
    return ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, done: ctx.state.achievements.has(a.id) }));
  }
}
