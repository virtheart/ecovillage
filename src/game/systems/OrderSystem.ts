import type { ActiveOrder } from '../types';
import { GameEvent } from '../types';
import { TECH_POINT_PER_ORDER } from '../constants';
import { gameEmit, toast } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§29 订单参数）
const MAX_ACTIVE_ORDERS = 3;
const OFFER_CHANCE = 0.35;
const OFFER_REWARD_MULT = 1.0;

export class OrderSystem {
  /** 按天数与村庄规模挑选可用订单；已有席位才生成 */
  daily(ctx: DayContext): void {
    const { state, defs } = ctx;
    this.expire(ctx);

    if (state.activeOrders.length >= MAX_ACTIVE_ORDERS) return;
    if (Math.random() > OFFER_CHANCE) return;

    const offered = new Set(state.activeOrders.map((o) => o.orderId));
    const candidates = Object.values(defs.orders).filter(
      (od) => od && !offered.has(od.id) && !state.completedOrders.has(od.id) && od.minDay <= state.clock.day
    );
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (!pick) return;
    state.activeOrders.push({
      orderId: pick.id,
      acceptedDay: state.clock.day,
      dueDay: state.clock.day + pick.deadlineDays,
      delivered: {}
    });
    gameEmit(GameEvent.Toast, { message: `新订单：${pick.title}（${pick.client}）`, kind: 'info' });
  }

  accept(ctx: DayContext, orderId: string): boolean {
    const { state, defs } = ctx;
    if (state.activeOrders.some((o) => o.orderId === orderId)) return false;
    const def = defs.orders[orderId];
    if (!def || def.minDay > state.clock.day) return false;
    if (state.activeOrders.length >= MAX_ACTIVE_ORDERS) {
      toast('订单栏已满', 'warn');
      return false;
    }
    state.activeOrders.push({
      orderId,
      acceptedDay: state.clock.day,
      dueDay: state.clock.day + def.deadlineDays,
      delivered: {}
    });
    return true;
  }

  /** 交付：逐项核对背包数量，凑齐整单才结算 */
  deliver(ctx: DayContext, orderId: string): boolean {
    const { state, defs } = ctx;
    const active = state.activeOrders.find((o) => o.orderId === orderId);
    const def = defs.orders[orderId];
    if (!active || !def) {
      toast('没有这张订单', 'bad');
      return false;
    }
    for (const req of def.requires) {
      const already = active.delivered[req.itemId] ?? 0;
      if (already >= req.count) continue;
      const owned = Inv.count(state, req.itemId);
      if (owned < req.count - already) {
        toast(`${req.itemId} 还差 ${req.count - already - owned}（背包只有 ${owned}）`, 'warn');
        return false;
      }
    }
    // 扣除并记账
    for (const req of def.requires) {
      const already = active.delivered[req.itemId] ?? 0;
      const missing = req.count - already;
      if (missing <= 0) continue;
      Inv.removeItem(state, req.itemId, missing);
      active.delivered[req.itemId] = req.count;
      state.village.supply[req.itemId] = (state.village.supply[req.itemId] ?? 0) + missing * 0.5; // 交付即投放市场
    }
    const complete = def.requires.every((r) => (active.delivered[r.itemId] ?? 0) >= r.count);
    if (!complete) return false;

    const reward = Math.round(def.rewardGold * OFFER_REWARD_MULT);
    state.player.gold += reward;
    state.techPoints += def.rewardTech + TECH_POINT_PER_ORDER;
    state.completedOrders.add(orderId);
    state.activeOrders = state.activeOrders.filter((o) => o.orderId !== orderId);
    state.bump('orders_completed', 1);
    gameEmit(GameEvent.OrderCompleted, { orderId, rewardGold: reward, rewardTech: def.rewardTech });
    toast(`订单完成 +${reward}金币`, 'good');
    return true;
  }

  private expire(ctx: DayContext): void {
    const { state, defs } = ctx;
    const keep: ActiveOrder[] = [];
    for (const o of state.activeOrders) {
      if (state.clock.day <= o.dueDay) {
        keep.push(o);
        continue;
      }
      const def = defs.orders[o.orderId];
      toast(`订单过期：${def?.title ?? o.orderId}`, 'bad');
      state.bump('orders_expired', 1);
    }
    state.activeOrders = keep;
  }
}
