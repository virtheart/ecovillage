import { GameEvent, SkillType } from '../types';
import { gameEmit, need, toast } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts
const MINE_STAMINA = 9;
const ROCK_YIELD: { itemId: string; count: number }[] = [
  { itemId: 'stone', count: 3 },
  { itemId: 'coal', count: 1 }
];
const MOUNTAIN_NOTE = '山体过于坚硬，镐子只能敲落松石（MVP 边界：不可挖山）';

export class MiningSystem {
  /** 镐敲 resource 节点（rock/stone）或 Rock 地形碎石 */
  mine(ctx: DayContext, tx: number, ty: number): boolean {
    const { world, state, defs } = ctx;
    const node = state.resourceAt(tx, ty);
    if (!ctx.player.useStaminaOrKick(MINE_STAMINA)) return false;

    const miningLevel = ctx.player.levelOf(SkillType.Mining);
    const bonus = 1 + 0.1 * (miningLevel - 1);

    if (node) {
      const def = need(defs.resources, node.defId);
      if (def.tool !== 'pickaxe') {
        toast(`${def.name}不该用镐敲`, 'warn');
        return false;
      }
      node.hp -= def.damagePerHit * bonus;
      gameEmit(GameEvent.StoneMined, { id: node.id, tx, ty, hp: node.hp });
      ctx.player.xp(SkillType.Mining, 4);
      if (node.hp > 0) return true;
      const collected: { itemId: string; count: number }[] = [];
      for (const y of def.yields) {
        const put = Inv.addItem(state, y.itemId, Math.max(1, Math.round(y.count * bonus)), stackOf(ctx, y.itemId));
        collected.push({ itemId: y.itemId, count: put });
        state.bump(`produced_${y.itemId}`, put);
      }
      gameEmit(GameEvent.ItemCollected, { items: collected, from: 'mine' });
      state.removeResource(node.id);
      world.clearOccupancyRef(node.id);
      return true;
    }

    const terrain = world.terrainAt(tx, ty);
    if (terrain === 'mountain') {
      toast(MOUNTAIN_NOTE, 'warn');
      return false;
    }
    if (terrain === 'rock') {
      const collected: { itemId: string; count: number }[] = [];
      for (const y of ROCK_YIELD) {
        const n = Math.max(1, Math.round(y.count * bonus * (y.itemId === 'coal' ? (Math.abs(tx * 31 + ty * 17) % 5 === 0 ? 1 : 0) : 1)));
        if (n <= 0) continue;
        const put = Inv.addItem(state, y.itemId, n, stackOf(ctx, y.itemId));
        collected.push({ itemId: y.itemId, count: put });
      }
      if (collected.length > 0) {
        gameEmit(GameEvent.ItemCollected, { items: collected, from: 'rock' });
        ctx.player.xp(SkillType.Mining, 5);
      }
      // 碎石被采完变裸土（世界视觉与可行走性反馈）
      world.setTerrain(tx, ty, 'dirt');
      return collected.length > 0;
    }
    toast('这里没有可开采的石头', 'warn');
    return false;
  }
}

function stackOf(ctx: DayContext, itemId: string): number {
  const item = ctx.defs.items[itemId];
  return item ? item.stackSize : 99;
}
