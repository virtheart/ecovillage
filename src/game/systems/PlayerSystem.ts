import type { SkillType, ToolType } from '../types';
import { isPlayerFood, ItemCategory } from '../types';
import { clamp, clamp01, uid } from '../../utils/math';
import { toast, type GameState } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { effectiveMaxStamina, gainSkill, movePlayer, regenStamina, useStamina } from '../entities/Player';
import { BUILDINGS } from '../data';
import {
  COLLAPSE_DROP_STACKS,
  COLLAPSE_HEALTH,
  HEALTH_DRAIN_PER_NEED_DAY,
  HEALTH_ON_DRINK,
  HEALTH_ON_MEAL,
  HEALTH_REGEN_PER_DAY,
  PLAYER_MAX_HEALTH,
  TILE_SIZE
} from '../constants';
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
    if (!isPlayerFood(item)) {
      toast(`${item.name}不能直接吃`, 'warn');
      return false;
    }
    if (!Inv.removeItem(state, itemId, 1)) return false;
    state.player.hunger = clamp01(state.player.hunger - EAT_RESTORE);
    // 吃东西同时养回健康：饿只解饿的话，扣掉的健康就没有回头路
    state.player.health = clamp(state.player.health + HEALTH_ON_MEAL, 0, PLAYER_MAX_HEALTH);
    return true;
  }

  /**
   * 移动端不逐件挑食物：按"加工品 > 产出 > 作物"（越加工越顶饿）从背包里挑一个能吃的。
   * 和 pickSeedFor 播种同一条思路——触屏上少一层选择就少一次误操作。
   */
  eatBest(ctx: DayContext): boolean {
    const { state, defs } = ctx;
    const rank: Record<string, number> = {
      [ItemCategory.Processed]: 0,
      [ItemCategory.Produce]: 1,
      [ItemCategory.Crop]: 2
    };
    const edible = state.player.inventory.filter((slot) => isPlayerFood(defs.items[slot.itemId]))
      .sort((a, b) => {
        const ra = rank[defs.items[a.itemId]?.category ?? ''] ?? 9;
        const rb = rank[defs.items[b.itemId]?.category ?? ''] ?? 9;
        return ra - rb || b.count - a.count;
      });
    const pick = edible[0];
    if (!pick) {
      toast('背包里没有能吃的东西，先收点农作物吧', 'warn');
      return false;
    }
    const name = defs.items[pick.itemId]?.name ?? pick.itemId;
    const ok = this.eat(ctx, pick.itemId);
    if (ok) toast(`吃了 1 个${name}`, 'good');
    return ok;
  }

  /** 在水源/井旁喝水；水质差时恢复打折（脏水风险） */
  drink(ctx: DayContext, tx: number, ty: number): boolean {
    const { state, world } = ctx;
    for (const t of world.tilesInRadius(tx, ty, 2)) {
      if (t.hasWater) {
        state.player.thirst = clamp01(state.player.thirst - DRINK_RESTORE * (0.7 + 0.3 * state.village.water.clean));
        // 生水不如净水养人：脏水恢复打折，和喝多少口无关
        state.player.health = clamp(
          state.player.health + HEALTH_ON_DRINK * (0.5 + 0.5 * clamp01(state.village.water.clean)),
          0,
          PLAYER_MAX_HEALTH
        );
        return true;
      }
    }
    for (const wellId of ['well', 'water_tower']) {
      for (const b of state.buildingsOf(wellId)) {
        if (Math.max(Math.abs(b.tx - tx), Math.abs(b.ty - ty)) <= 2) {
          state.player.thirst = clamp01(state.player.thirst - DRINK_RESTORE);
          state.player.health = clamp(state.player.health + HEALTH_ON_DRINK, 0, PLAYER_MAX_HEALTH);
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
    this.settleHealth(ctx);
  }

  /**
   * §10 生存需求与健康的关系：饿或渴到底就每天伤身，两样一起到底伤两份；
   * 吃饱喝足、且有床可睡，才养得回来。健康归零不是死亡，是晕倒（见 collapse）。
   */
  private settleHealth(ctx: DayContext): void {
    const { state } = ctx;
    const p = state.player;
    const NEED_BOTTOM = 0.85; // 与压体力上限同一条阈值，别让玩家对两套数字
    let drain = 0;
    if (p.hunger >= NEED_BOTTOM) drain += HEALTH_DRAIN_PER_NEED_DAY;
    if (p.thirst >= NEED_BOTTOM) drain += HEALTH_DRAIN_PER_NEED_DAY;
    if (drain > 0) {
      p.health = clamp(p.health - drain, 0, PLAYER_MAX_HEALTH);
      toast(
        p.hunger >= NEED_BOTTOM && p.thirst >= NEED_BOTTOM ? '又饿又渴，身体撑不住了' : '一直没人管饭和水，身体撑不住了',
        'bad'
      );
    } else if (p.hunger < 0.5 && p.thirst < 0.5 && this.homeBed(state) !== null) {
      p.health = clamp(p.health + HEALTH_REGEN_PER_DAY, 0, PLAYER_MAX_HEALTH);
    }
    if (p.health <= 0) this.collapse(ctx);
  }

  /** 离玩家最近的一张床位（§23 住宅；没有住宅就回不了家） */
  private homeBed(state: GameState): { tx: number; ty: number } | null {
    const mineTx = Math.floor(state.player.px / TILE_SIZE);
    const mineTy = Math.floor((state.player.py - TILE_SIZE * 0.4) / TILE_SIZE);
    let best: { tx: number; ty: number } | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const b of state.buildings.values()) {
      const def = BUILDINGS[b.defId];
      // 注意别用 isHousingBuilding()——那个词在本项目里指"畜舍"（有动物位），
      // 住人看的是 residentCapacity（与 DayScheduler 排床位同一口径）
      if (!def || !(def.residentCapacity ?? 0)) continue;
      const dist = Math.max(Math.abs(b.tx - mineTx), Math.abs(b.ty - mineTy));
      if (dist < bestDist) {
        bestDist = dist;
        best = { tx: b.tx, ty: b.ty };
      }
    }
    return best;
  }

  /**
   * 晕倒：东西先掉在倒地处（顺序反了就把家当搬回床上了），人回到床边醒来。
   * 醒时饿渴回落到 0.6：不是奖励，是"有人照看了一口"，否则第二天直接再晕一次。
   */
  private collapse(ctx: DayContext): void {
    const { state } = ctx;
    const p = state.player;
    const tx = Math.floor(p.px / TILE_SIZE);
    const ty = Math.floor((p.py - TILE_SIZE * 0.4) / TILE_SIZE);
    const dropped = [...p.inventory]
      .sort((a, b) => b.count - a.count)
      .slice(0, COLLAPSE_DROP_STACKS);
    for (const stack of dropped) {
      const same = state.groundItemsAt(tx, ty).find((g) => g.itemId === stack.itemId);
      if (same) same.count += stack.count;
      else state.addGroundItem({ id: uid('ground'), itemId: stack.itemId, count: stack.count, tx, ty, droppedDay: state.clock.day });
      Inv.removeItem(state, stack.itemId, stack.count);
    }
    const home = this.homeBed(state);
    if (home) {
      p.px = home.tx * TILE_SIZE + TILE_SIZE / 2;
      p.py = home.ty * TILE_SIZE + TILE_SIZE / 2;
    }
    p.health = COLLAPSE_HEALTH;
    p.stamina = 0;
    p.hunger = Math.min(p.hunger, 0.6);
    p.thirst = Math.min(p.thirst, 0.6);
    toast(
      dropped.length > 0
        ? `你晕倒了，被人抬回床边，${dropped.length} 样东西落在了原地`
        : '你晕倒了，被人抬回床边',
      'bad'
    );
  }
}
