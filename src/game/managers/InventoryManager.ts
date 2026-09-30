import type { GroundItem, ItemStack } from '../types';
import type { GameState } from '../state/GameState';
import { toast } from '../state/GameState';
import { PLAYER_INVENTORY_SLOTS, TILE_SIZE } from '../constants';
import { uid } from '../../utils/math';

// 待提升到 constants.ts：data/items.ts 的 stackSize 缺省时的通用堆叠上限
const DEFAULT_STACK_SIZE = 99;

/**
 * 装不下的东西落在脚边，走过来能捡回。
 * 原来这里是静默截断（返回值被大部分调用方忽略），玩家表现为"砍了树没拿到木头"
 * "钓上来的鱼凭空消失"——这是最难自查出来的一类丢东西。
 */
function dropAtFeet(state: GameState, itemId: string, amount: number): void {
  if (amount <= 0) return;
  const tx = Math.floor(state.player.px / TILE_SIZE);
  const ty = Math.floor((state.player.py - TILE_SIZE * 0.4) / TILE_SIZE);
  const same = state.groundItemsAt(tx, ty).find((g) => g.itemId === itemId);
  if (same) same.count += amount;
  else {
    const g: GroundItem = { id: uid('ground'), itemId, count: amount, tx, ty, droppedDay: state.clock.day };
    state.addGroundItem(g);
  }
  toast('背包满了，剩下的落在脚边，走过去可捡回', 'warn');
}

export function count(state: GameState, itemId: string): number {
  let total = 0;
  for (const slot of state.player.inventory) {
    if (slot.itemId === itemId) total += slot.count;
  }
  return total;
}

export function has(state: GameState, itemId: string, n: number): boolean {
  return count(state, itemId) >= n;
}

export function slotsUsed(state: GameState): number {
  return state.player.inventory.length;
}

/** 该物品还能放进背包多少（受剩余槽位与已有堆未满部分限制） */
export function canFit(state: GameState, itemId: string, stackSize = DEFAULT_STACK_SIZE): number {
  let fitting = 0;
  for (const slot of state.player.inventory) {
    if (slot.itemId === itemId && slot.count < stackSize) fitting += stackSize - slot.count;
  }
  fitting += Math.max(0, PLAYER_INVENTORY_SLOTS - state.player.inventory.length) * stackSize;
  return fitting;
}

/** 加入物品，返回实际放入数量（背包满则少于请求） */
export function addItem(
  state: GameState,
  itemId: string,
  amount: number,
  stackSize = DEFAULT_STACK_SIZE
): number {
  if (amount <= 0) return 0;
  let remaining = amount;
  for (const slot of state.player.inventory) {
    if (remaining <= 0) break;
    if (slot.itemId !== itemId || slot.count >= stackSize) continue;
    const put = Math.min(stackSize - slot.count, remaining);
    slot.count += put;
    remaining -= put;
  }
  while (remaining > 0 && state.player.inventory.length < PLAYER_INVENTORY_SLOTS) {
    const put = Math.min(stackSize, remaining);
    const slot: ItemStack = { itemId, count: put };
    state.player.inventory.push(slot);
    remaining -= put;
  }
  if (remaining > 0) dropAtFeet(state, itemId, remaining);
  return amount - remaining;
}

/** 一次加入多种；任一放不下部分丢弃，返回每种实收 */
export function addItems(
  state: GameState,
  items: readonly { itemId: string; count: number }[],
  stackSize = DEFAULT_STACK_SIZE
): ItemStack[] {
  return items.map((i) => ({ itemId: i.itemId, count: addItem(state, i.itemId, i.count, stackSize) }));
}

/** 扣除物品，不足时整体失败（all-or-nothing） */
export function removeItem(state: GameState, itemId: string, amount: number): boolean {
  if (amount <= 0) return true;
  if (!has(state, itemId, amount)) return false;
  let remaining = amount;
  for (let i = state.player.inventory.length - 1; i >= 0 && remaining > 0; i--) {
    const slot = state.player.inventory[i];
    if (!slot || slot.itemId !== itemId) continue;
    const take = Math.min(slot.count, remaining);
    slot.count -= take;
    remaining -= take;
    if (slot.count === 0) state.player.inventory.splice(i, 1);
  }
  return remaining === 0;
}

export function clearInventory(state: GameState): void {
  state.player.inventory.length = 0;
}

/** 按 EconomySystem 的实时单价出售，返回金币；实收数量可能少于请求 */
export function sell(
  state: GameState,
  priceOf: (itemId: string) => number,
  itemId: string,
  amount: number
): number {
  const owned = count(state, itemId);
  const sold = Math.min(owned, Math.max(0, Math.floor(amount)));
  if (sold === 0) return 0;
  const gold = Math.round(sold * priceOf(itemId));
  removeItem(state, itemId, sold);
  state.player.gold += gold;
  return gold;
}

/** 出售全部某类物品（category 判断交给调用方，这里按 id 列表） */
export function sellAllOf(
  state: GameState,
  priceOf: (itemId: string) => number,
  itemIds: readonly string[]
): number {
  let gold = 0;
  for (const id of [...new Set(state.player.inventory.map((s) => s.itemId))]) {
    if (itemIds.length > 0 && !itemIds.includes(id)) continue;
    gold += sell(state, priceOf, id, count(state, id));
  }
  return gold;
}
