import { GameEvent } from '../types';
import { PRICE_ELASTICITY, PRICE_MAX_MULTIPLIER, PRICE_MIN_MULTIPLIER } from '../constants';
import { gameEmit, toast } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { clamp } from '../../utils/math';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§28 经济参数）
const SUPPLY_DECAY_PER_DAY = 0.75; // 需求记忆衰减：停售后供给虚高快速回落 → 价格回升
const SELL_MARKET_BONUS = 1.15; // 在市场建筑旁出售的溢价
const BUY_MARKUP = 1.3; // 商店购入比市价贵
const DEMAND_BASE_PER_POP = 0.6;
const NEAR_MARKET_TILES = 4;

function priceKey(itemId: string): string {
  return itemId;
}

export class EconomySystem {
  /** 实时单价：base × clamp(1 + (demand-supply)×弹性, min, max)（§28 动态价格） */
  priceOf(ctx: DayContext, itemId: string): number {
    const { state, defs } = ctx;
    const base = defs.items[itemId]?.basePrice;
    if (base === undefined) throw new Error('missing def: ' + itemId);
    const supply = state.village.supply[priceKey(itemId)] ?? 0;
    const demand = state.village.demand[priceKey(itemId)] ?? 0;
    const mult = clamp(1 + (demand - supply) * PRICE_ELASTICITY, PRICE_MIN_MULTIPLIER, PRICE_MAX_MULTIPLIER);
    const price = Math.max(1, Math.round(base * mult));
    state.village.prices[itemId] = price;
    return price;
  }

  /** 市场出售：卖得越多 supply 越大 → 价格下降；停售后 supply 衰减 → 回升 */
  sell(ctx: DayContext, itemId: string, count: number): number {
    const { state } = ctx;
    const owned = Inv.count(state, itemId);
    if (owned === 0) return 0;
    const sold = Math.min(owned, Math.max(1, Math.floor(count)));
    if (ctx.defs.items[itemId] === undefined) throw new Error('missing def: ' + itemId);
    let gold = 0;
    // 逐段计价：每卖出 5 件更新一次供给，体现边际降价
    let remaining = sold;
    while (remaining > 0) {
      const batch = Math.min(5, remaining);
      const unit = this.priceOf(ctx, itemId) * (this.nearMarket(ctx) ? SELL_MARKET_BONUS : 1);
      gold += Math.round(batch * unit);
      state.village.supply[itemId] = (state.village.supply[itemId] ?? 0) + batch;
      remaining -= batch;
    }
    Inv.removeItem(state, itemId, sold);
    state.player.gold += gold;
    state.bump(`sold_${itemId}`, sold);
    state.soldToday += sold;
    gameEmit(GameEvent.ItemSold, { itemId, count: sold, gold });
    return gold;
  }

  /** 一键全卖（可卖品类由调用方给 id 列表） */
  sellAll(ctx: DayContext, itemIds?: readonly string[]): number {
    const { state } = ctx;
    let gold = 0;
    const ids = itemIds ?? [...new Set(state.player.inventory.map((s) => s.itemId))];
    for (const id of ids) {
      const n = Inv.count(state, id);
      if (n > 0 && ctx.defs.items[id]) gold += this.sell(ctx, id, n);
    }
    if (gold > 0) toast(`出售所得 ${gold} 金币`, 'good');
    return gold;
  }

  /** 商店购买（种子/材料/工具补给）：付金币，BUY_MARKUP 溢价 */
  buy(ctx: DayContext, itemId: string, count: number): boolean {
    const { state } = ctx;
    if (!ctx.defs.items[itemId]) throw new Error('missing def: ' + itemId);
    const unit = Math.round(this.priceOf(ctx, itemId) * BUY_MARKUP);
    const total = unit * count;
    if (state.player.gold < total) {
      toast(`金币不足（需 ${total}）`, 'bad');
      return false;
    }
    const fitted = Inv.canFit(state, itemId, ctx.defs.items[itemId]?.stackSize);
    if (fitted < count) {
      toast('背包放不下更多了', 'warn');
      return false;
    }
    state.player.gold -= total;
    Inv.addItem(state, itemId, count, ctx.defs.items[itemId]?.stackSize);
    state.village.demand[itemId] = (state.village.demand[itemId] ?? 0) + count * 0.5; // 买入推高本地需求
    return true;
  }

  /** NPC 商人交易：以物易物差价折金币（§28 与 NPC 交易） */
  tradeWithMerchant(ctx: DayContext, giveItemId: string, giveCount: number, wantItemId: string, wantCount: number): boolean {
    const { state } = ctx;
    const giveValue = this.priceOf(ctx, giveItemId) * giveCount;
    const wantValue = this.priceOf(ctx, wantItemId) * wantCount;
    const diff = wantValue - giveValue;
    if (diff > 0 && state.player.gold < diff) return false;
    if (!Inv.removeItem(state, giveItemId, giveCount)) return false;
    Inv.addItem(state, wantItemId, wantCount);
    if (diff > 0) state.player.gold -= diff;
    else state.player.gold += -diff;
    state.bump('trades', 1);
    return true;
  }

  private nearMarket(ctx: DayContext): boolean {
    const { state } = ctx;
    for (const b of state.buildingsOf('market_stall')) {
      const dx = Math.abs(b.tx * 32 + 16 - state.player.px);
      const dy = Math.abs(b.ty * 32 + 16 - state.player.py);
      if (Math.max(dx, dy) <= NEAR_MARKET_TILES * 32) return true;
    }
    return false;
  }

  /** 每日：供给衰减 + 需求生成（人口吃粮）→ 重算价格表 */
  daily(ctx: DayContext): void {
    const { state, defs } = ctx;
    for (const itemId of Object.keys(state.village.supply)) {
      const v = (state.village.supply[itemId] ?? 0) * SUPPLY_DECAY_PER_DAY;
      if (v < 0.01) delete state.village.supply[itemId];
      else state.village.supply[itemId] = v;
    }
    const pop = state.population() + 1;
    for (const [id, item] of Object.entries(defs.items)) {
      if (!item) continue;
      if (item.category === 'crop' || item.category === 'produce') {
        state.village.demand[id] = (state.village.demand[id] ?? 0) * 0.8 + DEMAND_BASE_PER_POP * pop * 0.05;
      }
    }
    for (const itemId of Object.keys(defs.items)) {
      this.priceOf(ctx, itemId);
    }
    state.soldToday = 0;
  }
}
