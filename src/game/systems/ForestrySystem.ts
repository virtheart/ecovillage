import type { ItemCost, ResourceNode, ResourceNodeDefinition } from '../types';
import { GameEvent, SkillType } from '../types';
import { gameEmit, need, toast } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { uid, clamp01 } from '../../utils/math';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§17 林业生命周期）
const TREE_STAGES: { stage: ResourceNode['stage']; maxAge: number }[] = [
  { stage: 'sapling', maxAge: 25 },
  { stage: 'young', maxAge: 90 },
  { stage: 'mature', maxAge: 300 },
  { stage: 'old', maxAge: 700 }
];
const TREE_SKILL_XP = 4;
const SAPLING_COST: ItemCost[] = [{ itemId: 'wood', count: 2 }]; // 树苗以 2 木料培育
const SAPLING_REGROW_DAYS = 6; // 砍伐桩萌新所需天数（可自然再生节点）
const FRUIT_REGROW_DAYS = 5;
const FRUIT_HARVESTS = 4; // 成年果树结果次数（§17 多次收获）
const FRUIT_YIELD_BASE = 3;
const STUMP_KEY_PREFIX = 'stump:';

/**
 * 只有乔木按树龄换阶段。石头/草丛的 `stage` 是外观常量（生成时就是 'mature'），
 * 让它们跟树龄走会在第一个日结把整张图 2000 来个节点全部改写一遍——
 * 既是一包 ~130 KB 的全量差量（实测），也是"开局第一天森林集体变老/枯死"这个真 bug。
 * 判据沿用生成侧的同一约定（`createCore.spawnResources` 里 `defId.startsWith('tree')`）。
 */
export function isAgingTree(defId: string): boolean {
  return defId.startsWith('tree');
}

/** 树龄 → 阶段。生成与日结共用这一份，别各写一套（两套一不一致就会在第一天大改） */
export function stageForAge(ageDays: number): ResourceNode['stage'] {
  for (const s of TREE_STAGES) {
    if (ageDays < s.maxAge) return s.stage;
  }
  return 'dead';
}

export class ForestrySystem {
  /** 斧头砍伐：按 damagePerHit × 技能加成削减耐久；归零给 yields（§17） */
  chop(ctx: DayContext, tx: number, ty: number): boolean {
    const { world, state, defs } = ctx;
    const node = state.resourceAt(tx, ty);
    if (!node) {
      toast('这里没有可砍伐的对象', 'warn');
      return false;
    }
    const def = need(defs.resources, node.defId);
    if (node.stage === 'sapling') {
      toast('树苗太幼嫩，等它长大些', 'warn');
      return false;
    }
    if (!ctx.player.useStaminaOrKick(8)) return false;
    const woodcutLevel = ctx.player.levelOf(SkillType.Woodcutting);
    const damage = def.damagePerHit * (1 + 0.1 * (woodcutLevel - 1));
    node.hp -= damage;
    gameEmit(GameEvent.TreeChopped, { id: node.id, tx, ty, hp: node.hp });
    ctx.player.xp(SkillType.Woodcutting, TREE_SKILL_XP);
    if (node.hp > 0) return true;

    const ageMult = node.stage === 'mature' ? 1 : node.stage === 'young' ? 0.6 : node.stage === 'old' ? 0.8 : 0.2;
    const collected: ItemCost[] = [];
    for (const y of def.yields) {
      const n = Math.max(1, Math.round(y.count * ageMult));
      const put = Inv.addItem(state, y.itemId, n, stackOf(ctx, y.itemId));
      collected.push({ itemId: y.itemId, count: put });
      state.bump(`produced_${y.itemId}`, put);
    }
    gameEmit(GameEvent.ItemCollected, { items: collected, from: 'chop' });
    // 自然再生：留下树桩，若干天后萌发新苗（§17 分解→土壤→新生命周期）
    if (def.regenerates) {
      state.stumps.set(`${STUMP_KEY_PREFIX}${tx}:${ty}:${def.id}`, state.clock.day + SAPLING_REGROW_DAYS);
    }
    state.removeResource(node.id);
    world.clearOccupancyRef(node.id);
    const tile = world.getTile(tx, ty);
    if (tile) tile.soil.organicMatter = clamp01(tile.soil.organicMatter + 0.02);
    return true;
  }

  /** 人工种植树苗（§17 人工林） */
  plantTree(ctx: DayContext, tx: number, ty: number, defId = 'tree_oak'): boolean {
    const { world, state, defs } = ctx;
    const def = need(defs.resources, defId);
    if (world.isOccupied(tx, ty)) {
      toast('这里已被占用', 'warn');
      return false;
    }
    const terrain = world.terrainAt(tx, ty);
    if (terrain !== 'grass' && terrain !== 'dirt' && terrain !== 'forest') {
      toast('只能种在草地/裸土/林地', 'warn');
      return false;
    }
    if (!ctx.player.useStaminaOrKick(5)) return false;
    for (const c of SAPLING_COST) {
      if (!Inv.removeItem(state, c.itemId, c.count)) return false;
    }
    spawnResource(ctx, def, tx, ty);
    state.bump('trees_planted', 1);
    ctx.player.xp(SkillType.Woodcutting, 3);
    ctx.player.xp(SkillType.Ecology, 2);
    toast(`种下了一株${def.name}`, 'good');
    ctx.achievements.check(ctx);
    return true;
  }

  /** 果树收获（ResourceNode 路线，多次收获，§17） */
  harvestFruit(ctx: DayContext, tx: number, ty: number): ItemCost[] {
    const { state, defs } = ctx;
    const node = state.resourceAt(tx, ty);
    if (!node) return [];
    const def = defs.resources[node.defId];
    if (!def || !node.defId.startsWith('tree_') || !(node.defId === 'tree_apple' || node.defId === 'tree_pear')) {
      return [];
    }
    if (node.stage !== 'mature' && node.stage !== 'old') {
      toast('果树还未成年', 'warn');
      return [];
    }
    const fruit = state.fruitTrees.get(node.id);
    if (!fruit || fruit.harvestsLeft <= 0) {
      toast('今年已经没有果子了', 'warn');
      return [];
    }
    if (state.clock.day < fruit.readyDay) {
      toast(`果实还需 ${fruit.readyDay - state.clock.day} 天成熟`, 'warn');
      return [];
    }
    const pollination = ctx.buildings.pollinationMultiplier(state, tx, ty);
    const n = Math.max(1, Math.round(FRUIT_YIELD_BASE * pollination * (node.stage === 'old' ? 0.7 : 1)));
    const itemId = node.defId === 'tree_apple' ? 'apple' : 'pear';
    const put = Inv.addItem(state, itemId, n, stackOf(ctx, itemId));
    state.bump(`produced_${itemId}`, put);
    fruit.harvestsLeft -= 1;
    fruit.readyDay = state.clock.day + FRUIT_REGROW_DAYS;
    gameEmit(GameEvent.ItemCollected, { items: [{ itemId, count: put }], from: 'fruit' });
    return [{ itemId, count: put }];
  }

  /** 每日：树龄推进、萌发新苗、枯木清理、碳吸收统计（§17） */
  daily(ctx: DayContext): void {
    const { state, defs } = ctx;
    let carbon = 0;
    for (const node of state.resources.values()) {
      const tree = isAgingTree(node.defId);
      if (tree) {
        node.ageDays += 1;
        node.stage = stageForAge(node.ageDays);
      }
      const def = defs.resources[node.defId];
      if (def) {
        const scale = node.stage === 'mature' ? 1 : node.stage === 'young' ? 0.5 : node.stage === 'old' ? 0.7 : node.stage === 'sapling' ? 0.15 : 0;
        carbon += (def.carbonAbsorb ?? 0.02) * scale;
        if (!tree) continue;
        // 树的健康随年龄缓降；过老或旱涝致死
        const weather = ctx.weather.rain();
        const stress = weather < 0.02 && ctx.time.clock.season === 'summer' ? 0.01 : 0;
        node.health = clamp01(node.health - stress - (node.stage === 'dead' ? 0.05 : 0));
        if (node.health <= 0.05 && node.stage !== 'dead' && state.clock.day % 30 === 0) node.stage = 'dead';
      }
    }
    state.bump('carbon_absorbed', carbon);
    // 果树挂果周期初始化：成年树若没记录则给一轮果
    for (const node of state.resources.values()) {
      if ((node.defId === 'tree_apple' || node.defId === 'tree_pear') && (node.stage === 'mature' || node.stage === 'old')) {
        if (!state.fruitTrees.has(node.id)) {
          state.fruitTrees.set(node.id, { readyDay: state.clock.day + 2, harvestsLeft: FRUIT_HARVESTS });
        }
      }
    }
    this.regrowStumps(ctx);
  }

  /** 树桩萌生：从 stats 里读 stump 到期表 */
  private regrowStumps(ctx: DayContext): void {
    const { state, defs } = ctx;
    for (const [key, untilDay] of [...state.stumps.entries()]) {
      if (state.clock.day < untilDay) continue;
      const [, txStr, tyStr, defId] = parseStumpKey(key);
      if (!defId) {
        state.stumps.delete(key);
        continue;
      }
      const tx = Number(txStr);
      const ty = Number(tyStr);
      const def: ResourceNodeDefinition | undefined = defs.resources[defId];
      if (def && !state.resourceAt(tx, ty) && !ctx.world.isOccupied(tx, ty)) {
        spawnResource(ctx, def, tx, ty);
      }
      state.stumps.delete(key);
    }
  }
}

function spawnResource(ctx: DayContext, def: ResourceNodeDefinition, tx: number, ty: number): ResourceNode {
  const node: ResourceNode = {
    id: uid('res'),
    defId: def.id,
    tx,
    ty,
    hp: def.hits * def.damagePerHit,
    ageDays: 0,
    health: 1,
    stage: 'sapling'
  };
  ctx.state.addResource(node);
  ctx.world.setOccupancy(tx, ty, { kind: 'resource', refId: node.id });
  const tile = ctx.world.getTile(tx, ty);
  if (tile) tile.biodiversity = clamp01(tile.biodiversity + def.biodiversity * 0.1);
  return node;
}

function parseStumpKey(key: string): (string | undefined)[] {
  const parts = key.split(':');
  return [parts[0], parts[1], parts[2], parts.slice(3).join(':')];
}

function stackOf(ctx: DayContext, itemId: string): number {
  const item = ctx.defs.items[itemId];
  return item ? item.stackSize : 99;
}

export { spawnResource };
