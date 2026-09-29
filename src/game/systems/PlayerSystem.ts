import type { SkillType, ToolType } from '../types';
import { ItemCategory } from '../types';
import { clamp01 } from '../../utils/math';
import { toast, type GameState } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { effectiveMaxStamina, gainSkill, movePlayer, regenStamina, useStamina } from '../entities/Player';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§10 玩家日常需求速率）
const HUNGER_PER_DAY = 0.34;
const THIRST_PER_DAY = 0.46;
const EAT_RESTORE = 0.4;
const DRINK_RESTORE = 0.9;

export class PlayerSystem {
  private state!: GameState;

  /** DayScheduler 装配时绑定，供免 ctx 的快捷动作（体力/经验） */
  bind(state: GameState): void {
    this.state = state;
  }

  /** lead 每帧调用：把 input 向量搬成世界位移（含道路倍率） */
  move(ctx: DayContext, dx: number, dy: number, dtSeconds: number, running: boolean, roadMultiplier = 1): boolean {
    return movePlayer(ctx.state, ctx.world, dx, dy, dtSeconds, running, roadMultiplier);
  }

  useStaminaOrKick(amount: number): boolean {
    if (useStamina(this.state, amount)) return true;
    toast('体力不支，吃点东西或休息吧', 'warn');
    return false;
  }

  xp(skill: SkillType, amount: number): void {
    gainSkill(this.state, skill, amount);
  }

  levelOf(skill: SkillType): number {
    return Math.min(10, 1 + Math.floor((this.state.player.skills[skill] ?? 0) / 100));
  }

  eat(ctx: DayContext, itemId: string): boolean {
    const { state, defs } = ctx;
    const item = defs.items[itemId];
    if (!item) throw new Error('missing def: ' + itemId);
    if (
      item.category !== ItemCategory.Crop &&
      item.category !== ItemCategory.Produce &&
      item.category !== ItemCategory.Processed
    ) {
      toast(`${item.name}不能直接吃`, 'warn');
      return false;
    }
    if (!Inv.removeItem(state, itemId, 1)) return false;
    state.player.hunger = clamp01(state.player.hunger - EAT_RESTORE);
    return true;
  }

  /** 在水源/井旁喝水；水质差时恢复打折（脏水风险） */
  drink(ctx: DayContext, tx: number, ty: number): boolean {
    const { state, world } = ctx;
    for (const t of world.tilesInRadius(tx, ty, 2)) {
      if (t.hasWater) {
        state.player.thirst = clamp01(state.player.thirst - DRINK_RESTORE * (0.7 + 0.3 * state.village.water.clean));
        return true;
      }
    }
    for (const wellId of ['well', 'water_tower']) {
      for (const b of state.buildingsOf(wellId)) {
        if (Math.max(Math.abs(b.tx - tx), Math.abs(b.ty - ty)) <= 2) {
          state.player.thirst = clamp01(state.player.thirst - DRINK_RESTORE);
          return true;
        }
      }
    }
    toast('附近没有可饮用的水', 'warn');
    return false;
  }

  selectTool(tool: ToolType): void {
    if (!this.state.player.tools.includes(tool)) return;
    this.state.player.selectedTool = tool;
  }

  /** 每日结算：饥饿口渴上涨；睡眠把体力回满到当前上限（§7 作息） */
  daily(ctx: DayContext): void {
    const { state } = ctx;
    state.player.hunger = clamp01(state.player.hunger + HUNGER_PER_DAY);
    state.player.thirst = clamp01(state.player.thirst + THIRST_PER_DAY);
    if (state.player.hunger > 0.85 || state.player.thirst > 0.85) {
      state.player.stamina = effectiveMaxStamina(state) * 0.5; // 饿昏/渴昏削减次日行动力
    } else {
      state.player.stamina = effectiveMaxStamina(state);
    }
    // 晨起被动恢复（若 lead 未在 tick 里调用 regen，这里兜底当日基础恢复）
    regenStamina(state, 60);
  }
}
