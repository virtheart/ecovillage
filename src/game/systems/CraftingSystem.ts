import type { BuildingInstance } from '../types';
import { GameEvent, SkillType } from '../types';
import { TILE_SIZE } from '../constants';
import { gameEmit, need, toast, type Definitions, type GameState } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

const STATION_RANGE = 3;

function nearestStation(state: GameState, defs: Definitions, category: string, tx: number, ty: number): BuildingInstance | null {
  let best: BuildingInstance | null = null;
  let bestD = STATION_RANGE + 1;
  for (const b of state.buildings.values()) {
    const def = defs.buildings[b.defId];
    if (!def || def.category !== category) continue;
    const d = Math.max(Math.abs(b.tx - tx), Math.abs(b.ty - ty));
    if (d <= STATION_RANGE && d < bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

export class CraftingSystem {
  canCraft(ctx: DayContext, recipeId: string): { ok: boolean; reason?: string; station?: BuildingInstance | null } {
    const { state, defs } = ctx;
    const recipe = need(defs.recipes, recipeId);
    if (recipe.unlockTechnology && !state.hasTech(recipe.unlockTechnology)) {
      return { ok: false, reason: `需要科技 ${recipe.unlockTechnology}` };
    }
    let station: BuildingInstance | null = null;
    if (recipe.station !== 'hand') {
      const tx = Math.floor(state.player.px / TILE_SIZE);
      const ty = Math.floor(state.player.py / TILE_SIZE);
      station = nearestStation(state, defs, recipe.station, tx, ty);
      if (!station) return { ok: false, reason: `附近缺少「${recipe.station}」类工作台` };
    }
    for (const inp of recipe.input) {
      if (!Inv.has(state, inp.itemId, inp.count)) {
        return { ok: false, reason: `缺少 ${inp.itemId} ×${inp.count}` };
      }
    }
    return { ok: true, station };
  }

  /** 开始制作：立即扣料，进度入工作台队列（hourly 推进，断电不工作） */
  craft(ctx: DayContext, recipeId: string): boolean {
    const { state } = ctx;
    const check = this.canCraft(ctx, recipeId);
    if (!check.ok) {
      toast(`无法制作：${check.reason ?? ''}`, 'bad');
      return false;
    }
    const recipe = need(ctx.defs.recipes, recipeId);
    for (const inp of recipe.input) Inv.removeItem(state, inp.itemId, inp.count);
    const stationId = check.station?.id ?? 'hand';
    state.craftQueue.set(`${stationId}:${recipeId}:${state.clock.totalMinutes}`, {
      recipeId,
      remainingHours: recipe.craftTimeHours,
      stationId,
      deliverTo: check.station?.id ?? ''
    });
    toast(`开始制作 ${recipe.name}`, 'info');
    ctx.player.xp(SkillType.Crafting, 3);
    return true;
  }

  /** 每小时推进制作进度（§37 消耗工时；EnergySystem 已定 powered 的建筑才会干活） */
  hourly(ctx: DayContext): void {
    const { state, defs } = ctx;
    for (const [key, job] of [...state.craftQueue.entries()]) {
      if (job.stationId !== 'hand') {
        const st = state.buildings.get(job.stationId);
        if (!st) {
          state.craftQueue.delete(key);
          continue;
        }
        const stDef = defs.buildings[st.defId];
        if (stDef && stDef.energyConsumption > 0 && !st.powered) continue;
      }
      job.remainingHours -= 1;
      if (job.remainingHours > 0) continue;
      const recipe = need(defs.recipes, job.recipeId);
      const delivered: { itemId: string; count: number }[] = [];
      for (const out of recipe.output) {
        const stack = defs.items[out.itemId]?.stackSize ?? 99;
        let put = 0;
        if (job.deliverTo) {
          const b = state.buildings.get(job.deliverTo);
          if (b) put = B.invAdd(b, out.itemId, out.count);
        }
        if (out.count - put > 0) Inv.addItem(state, out.itemId, out.count - put, stack);
        delivered.push({ itemId: out.itemId, count: out.count });
        state.bump(`produced_${out.itemId}`, out.count);
      }
      state.craftQueue.delete(key);
      gameEmit(GameEvent.ItemCollected, { items: delivered, from: 'craft' });
      toast(`${recipe.name} 制作完成`, 'good');
    }
  }
}
