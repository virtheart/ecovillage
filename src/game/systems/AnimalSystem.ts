import type { AnimalDefinition, AnimalInstance, BuildingInstance, ItemCost } from '../types';
import { GameEvent, SkillType, WeatherType } from '../types';
import { TILE_SIZE } from '../constants';
import { gameEmit, need, toast, type Definitions } from '../state/GameState';
import * as Inv from '../managers/InventoryManager';
import { clamp01, uid } from '../../utils/math';
import { canBreed, newAnimalInstance, sexOf, simulateAnimal } from '../entities/Animal';
import * as B from '../entities/Building';
import type { DayContext } from './DayScheduler';

// 待提升到 constants.ts（§14-§16 §20 畜牧/渔业参数）
const CLEAN_PER_SHOVEL = 0.5;
const MANURE_TO_FILTH = 0.1;
const AUTO_CLEAN_RATE = 0.25; // 有 NPC 照料时每日自动清理
const BREED_COOLDOWN_DAYS = 2;
const FISH_CATCH_PER_ROD = 2;
const FISH_OVERCATCH_FACTOR = 0.6; // 过量捕捞后鱼群恢复速度惩罚（§16）
const FISH_REGROW_PER_DAY = 0.08;
const STARVE_DEATH_HEALTH = 0.05;

function feedValue(defs: Definitions, itemId: string): number {
  const item = defs.items[itemId];
  return item?.feedValue ?? 0;
}

export class AnimalSystem {
  /** 购买动物：金币扣 basePrice，安排进畜舍 */
  buy(ctx: DayContext, animalDefId: string, homeBuildingId: string | null): AnimalInstance | null {
    const { state, defs, world } = ctx;
    const def = need(defs.animals, animalDefId);
    if (state.player.gold < def.basePrice) {
      toast(`金币不足，${def.name} 需要 ${def.basePrice}`, 'bad');
      return null;
    }
    let home: BuildingInstance | null = null;
    if (homeBuildingId) {
      home = state.buildings.get(homeBuildingId) ?? null;
    } else {
      home = ctx.buildings.findCoopFor(state, defs, def.id);
    }
    if (home) {
      const hdef = defs.buildings[home.defId];
      // §14 多物种畜舍：逐物种上限 + 畜舍总床位，两道约束都要过（housingSlots 是唯一读取入口）
      const speciesCap = hdef ? B.speciesCapacityOf(hdef, def.id, home.level) : 0;
      if (!hdef || speciesCap <= 0) {
        toast(`${hdef?.name ?? '该建筑'}不能饲养${def.name}`, 'warn');
        return null;
      }
      if (B.speciesOccupants(home, state, def.id) >= speciesCap) {
        toast(`${hdef.name}的${def.name}已满（${speciesCap}）`, 'warn');
        return null;
      }
      if (home.animals.length >= B.totalCapacityOf(hdef, home.level)) {
        toast(`${hdef.name}已满`, 'warn');
        return null;
      }
    }
    state.player.gold -= def.basePrice;
    const inst = newAnimalInstance(def, uid('ani'), home ? home.tx : 0, home ? home.ty : 0, home?.id ?? null, 0);
    if (!home) {
      // 无舍散养需要临水草地，否则拒绝（§15 空间限制）
      const tx = Math.floor(state.player.px / TILE_SIZE);
      const ty = Math.floor(state.player.py / TILE_SIZE);
      const near = world.tilesInRadius(tx, ty, 4).some((t) => t.hasWater);
      if (!near) {
        state.player.gold += def.basePrice;
        toast('散养需要附近有水源的草地', 'warn');
        return null;
      }
      inst.tx = tx;
      inst.ty = ty;
      inst.px = tx;
      inst.py = ty;
    } else {
      home.animals.push(inst.id);
      const hdef2 = defs.buildings[home.defId];
      inst.px = home.tx + Math.random() * (hdef2?.width ?? 1);
      inst.py = home.ty + Math.random() * (hdef2?.height ?? 1);
    }
    state.addAnimal(inst);
    gameEmit(GameEvent.AnimalBorn, { id: inst.id, defId: def.id, bought: true });
    toast(`购入了 ${def.name}`, 'good');
    ctx.player.xp(SkillType.AnimalHusbandry, 4);
    ctx.achievements.check(ctx);
    return inst;
  }

  /** 出售活体动物 */
  sell(ctx: DayContext, animalId: string): number {
    const { state, defs } = ctx;
    const a = state.animals.get(animalId);
    if (!a || !a.alive) return 0;
    const def = need(defs.animals, a.defId);
    const price = Math.round(def.basePrice * (0.4 + 0.6 * a.health) * (a.stage === 'juvenile' ? 0.6 : 1));
    a.alive = false;
    state.removeAnimal(animalId);
    state.player.gold += price;
    gameEmit(GameEvent.AnimalDied, { id: animalId, reason: 'sold' });
    return price;
  }

  /** 清理畜舍（铲子） */
  cleanCoop(ctx: DayContext, buildingId: string): boolean {
    const { state } = ctx;
    if (!state.buildings.has(buildingId)) return false;
    if (!ctx.player.useStaminaOrKick(8)) return false;
    const cur = state.filth.get(buildingId) ?? 0;
    state.filth.set(buildingId, Math.max(0, cur - CLEAN_PER_SHOVEL));
    ctx.player.xp(SkillType.AnimalHusbandry, 2);
    return true;
  }

  /** 每日畜群结算：供料→状态机→产出→粪便→繁殖→生死（Active 逐只；Passive 批量 days 步） */
  daily(ctx: DayContext): void {
    const { state, defs } = ctx;
    const isSnow = state.clock.weather === WeatherType.Snow;

    // 1) 畜舍供料与清洁度
    const feedSupply = new Map<string, number>(); // buildingId -> feedRatio
    const coops = new Set<string>();
    for (const a of state.animals.values()) {
      if (a.alive && a.homeBuildingId) coops.add(a.homeBuildingId);
    }
    for (const coopId of coops) {
      const coop = state.buildings.get(coopId);
      if (!coop) continue;
      const occupants = coop.animals
        .map((id) => state.animals.get(id))
        .filter((a): a is AnimalInstance => !!a && a.alive);
      let needFeed = 0;
      for (const a of occupants) {
        const def = defs.animals[a.defId];
        if (def) needFeed += def.dailyFeed * (a.stage === 'juvenile' ? 0.5 : 1);
      }
      const supplied = this.drawFeed(ctx, coop, occupants[0]?.defId ?? '');
      feedSupply.set(coopId, needFeed <= 0 ? 1 : clamp01(supplied / needFeed));
      // 粪便堆积 → filth；NPC 照料/自动喂食科技加速清理
      const filthGain = occupants.length * MANURE_TO_FILTH * (isSnow ? 0.5 : 1);
      const autoClean = ctx.automation.autoFeedingActive(state, coop) ? AUTO_CLEAN_RATE * 2 : AUTO_CLEAN_RATE;
      const hasWorker = [...state.npcs.values()].some((n) => n.workBuildingId === coopId);
      const decay = (hasWorker ? 2 : 1) * autoClean + ctx.buildings.pollutionFilterAt(ctx, coop.tx, coop.ty);
      state.filth.set(coopId, clamp01((state.filth.get(coopId) ?? 0) + filthGain / Math.max(1, occupants.length) - decay / 10));
    }

    // 2) 逐只结算
    const newborns: { parent: AnimalInstance; def: AnimalDefinition }[] = [];
    for (const a of [...state.animals.values()]) {
      if (!a.alive) {
        state.removeAnimal(a.id);
        continue;
      }
      const def = defs.animals[a.defId];
      if (!def) throw new Error('missing def: ' + a.defId);
      const coop = a.homeBuildingId ? state.buildings.get(a.homeBuildingId) : undefined;
      const housed = coop ? (feedSupply.get(coop.id) ?? 0) : 0;
      // 舍内没有对口饲料时，蜂类仍可出门采蜜（§14 特殊动物）
      const feedRatio = Math.max(housed, this.grazeFeedRatio(ctx, a, def));
      const cleanliness = 1 - clamp01(coop ? (state.filth.get(coop.id) ?? 0) : 0.1);
      const crowding = coop
        ? clamp01((coop.animals.length * def.spacePerAnimal) / Math.max(4, coopArea(coop, defs)))
        : 0.3;
      const result = simulateAnimal(a, def, {
        days: 1,
        feedRatio,
        cleanliness,
        crowding
      });

      // 产出优先入畜舍/塘仓，满则进玩家背包（§14 鸡产蛋→收集）
      for (const p of result.products) {
        if (coop) {
          const put = B.invAdd(coop, p.itemId, p.count);
          if (put < p.count) Inv.addItem(state, p.itemId, p.count - put, stackOf(ctx, p.itemId));
        } else {
          Inv.addItem(state, p.itemId, p.count, stackOf(ctx, p.itemId));
        }
        gameEmit(GameEvent.AnimalProduced, { id: a.id, item: p.itemId, count: p.count });
        state.bump(`produced_${p.itemId}`, p.count);
      }
      state.manurePool += result.manure;
      state.bump('manure_produced', result.manure);

      if (result.died || a.health <= STARVE_DEATH_HEALTH && a.hunger > 0.9) {
        if (a.alive) {
          a.alive = false;
          gameEmit(GameEvent.AnimalDied, { id: a.id, reason: a.hunger > 0.9 ? 'starved' : 'old_age' });
          toast(`${a.name}死了`, 'bad');
        }
        state.removeAnimal(a.id);
        continue;
      }

      // 3) 繁殖：成年 × 异性 × 妊娠空闲，且空间与饲料允许（§15 限制）
      if (result.birth) newborns.push({ parent: a, def });
      else if (
        feedRatio > 0.8 &&
        crowding < 0.85 &&
        cleanliness > 0.4 &&
        canBreed(a, def) &&
        sexOf(a.id) === 'F' &&
        state.dayCounter % (BREED_COOLDOWN_DAYS + (a.ageDays % 3)) === 0
      ) {
        const mate = state.animalsOf(a.defId).find(
          (m) => m.id !== a.id && m.alive && sexOf(m.id) === 'M' && canBreed(m, def) && m.homeBuildingId === a.homeBuildingId
        );
        if (mate && (def.breedGestationDays ?? 0) > 0) {
          a.gestation = def.breedGestationDays ?? 0;
        }
      }
    }

    // 4) 幼崽出生，受畜舍容量限制（§15 空间/饲料约束）
    for (const { parent, def } of newborns) {
      const coop = parent.homeBuildingId ? state.buildings.get(parent.homeBuildingId) : undefined;
      if (coop) {
        const hdef = defs.buildings[coop.defId];
        // 幼崽同样受"该物种上限 + 总床位"约束（§15 空间/饲料限制）
        const speciesCap = hdef ? B.speciesCapacityOf(hdef, def.id, coop.level) : 0;
        const totalCap = hdef ? B.totalCapacityOf(hdef, coop.level) : 0;
        if (speciesCap <= 0 || B.speciesOccupants(coop, state, def.id) >= speciesCap || coop.animals.length >= totalCap) {
          toast(`${hdef?.name ?? '畜舍'}拥挤，${def.name}幼崽无法出生`, 'warn');
          continue;
        }
      }
      const baby = newAnimalInstance(def, uid('ani'), parent.tx, parent.ty, coop?.id ?? null, 0);
      baby.health = 0.85;
      if (coop) coop.animals.push(baby.id);
      state.addAnimal(baby);
      gameEmit(GameEvent.AnimalBorn, { id: baby.id, defId: def.id, parent: parent.id });
      toast(`${def.name}诞下幼崽`, 'good');
      ctx.player.xp(SkillType.AnimalHusbandry, 6);
    }

    // 5) 鱼塘 / 野生渔业（§16）
    this.fishDaily(ctx);

    ctx.achievements.check(ctx);
  }

  /** 从畜舍仓 → 玩家背包 → 谷仓/仓库 依次取料；返回供料点数 */
  private drawFeed(ctx: DayContext, coop: BuildingInstance, _animalDefId: string): number {
    const { state, defs } = ctx;
    let totalNeed = 0;
    for (const id of coop.animals) {
      const a = state.animals.get(id);
      const def = a ? defs.animals[a.defId] : undefined;
      if (a && def && a.alive) totalNeed += def.dailyFeed * (a.stage === 'juvenile' ? 0.5 : 1);
    }
    let got = 0;
    const consumeFrom = (take: (itemId: string, n: number) => number): void => {
      for (const itemId of Object.keys(defs.items)) {
        if (got >= totalNeed) break;
        const fv = feedValue(defs, itemId);
        if (fv <= 0) continue;
        const wantUnits = Math.ceil((totalNeed - got) / fv);
        const took = take(itemId, wantUnits);
        if (took > 0) got += took * fv;
      }
    };
    // 畜舍自带库存先吃
    consumeFrom((itemId, n) => {
      const have = B.invCount(coop, itemId);
      const use = Math.min(have, n);
      if (use > 0) B.invRemove(coop, itemId, use);
      return use;
    });
    // 自动喂食：从谷仓/仓库远程取
    if (got < totalNeed && ctx.automation.autoFeedingActive(state, coop)) {
      for (const storageId of [...state.buildings.keys()]) {
        const b = state.buildings.get(storageId);
        if (!b || b.id === coop.id) continue;
        if (b.defId !== 'barn' && b.defId !== 'warehouse') continue;
        consumeFrom((itemId, n) => {
          const have = B.invCount(b, itemId);
          const use = Math.min(have, n);
          if (use > 0) B.invRemove(b, itemId, use);
          return use;
        });
        if (got >= totalNeed) break;
      }
    }
    // 玩家背包兜底（手动喂食）
    if (got < totalNeed) {
      consumeFrom((itemId, n) => {
        const have = Inv.count(state, itemId);
        const use = Math.min(have, n);
        if (use > 0) Inv.removeItem(state, itemId, use);
        return use;
      });
    }
    return got;
  }

  /** 散养/畜舍觅食：蜂类采花蜜（周边生物多样性），普通动物啃草且必须临水 */
  private grazeFeedRatio(ctx: DayContext, a: AnimalInstance, def: AnimalDefinition): number {
    const { world } = ctx;
    if (!world.inBounds(a.tx, a.ty)) return 0;
    const seasonWinter = ctx.time.clock.season === 'winter';
    if (def.class === 'special') {
      // 蜜蜂：花/生态蜜源
      let bio = 0;
      let n = 0;
      for (const t of world.tilesInRadius(a.tx, a.ty, 3)) {
        bio += t.biodiversity;
        n++;
      }
      const avgBio = n > 0 ? bio / n : 0;
      return clamp01((avgBio * 8 * (seasonWinter ? 0.2 : 1)) / Math.max(0.2, def.dailyFeed));
    }
    let grass = 0;
    let water = 0;
    for (const t of world.tilesInRadius(a.tx, a.ty, 2)) {
      if (t.terrainType === 'grass' || t.terrainType === 'wetland') grass += 1;
      if (t.hasWater) water += 1;
    }
    const supply = grass * (seasonWinter ? 0.15 : 0.25);
    return water >= 1 ? clamp01(supply / Math.max(0.2, def.dailyFeed)) : 0;
  }

  // ------------------------------------------------------------- 渔业（§16）

  private fishDaily(ctx: DayContext): void {
    const { state } = ctx;
    const quality = ctx.water.quality();
    for (const [region, stock] of [...state.fishStock.entries()]) {
      // 水质好自然增长；overfished（存量<0.2）恢复减速 —— 过度捕捞 → 鱼群衰退
      const grow = FISH_REGROW_PER_DAY * quality * (stock < 0.2 ? FISH_OVERCATCH_FACTOR : 1);
      state.fishStock.set(region, clamp01(stock + grow));
    }
    for (const pond of state.buildingsOf('fish_pond')) {
      const occupants = pond.animals
        .map((id) => state.animals.get(id))
        .filter((x): x is AnimalInstance => !!x && x.alive);
      if (occupants.length === 0) continue;
      // 人工养鱼场：增氧与水质联动，过度养殖 → 拥挤死亡风险由 simulateAnimal 处理
      if (pond.powered && ctx.automation.autoFeedingActive(state, pond)) {
        this.drawFeed(ctx, pond, occupants[0]?.defId ?? '');
      }
    }
  }

  /** 玩家钓鱼：返回收获；野生鱼群按区域存量衰减（§16 捕捞量反馈） */
  catchWildFish(ctx: DayContext, tx: number, ty: number): ItemCost[] {
    const { world, state } = ctx;
    const tile = world.getTile(tx, ty);
    if (!tile || (!tile.hasWater && tile.terrainType !== 'river' && tile.terrainType !== 'lake')) {
      toast('必须在水边钓鱼', 'warn');
      return [];
    }
    if (!ctx.player.useStaminaOrKick(6)) return [];
    const region = tile.region;
    const stock = state.fishStock.get(region) ?? 0.6;
    const quality = ctx.water.quality();
    const catchChance = clamp01(stock * quality);
    const caught = Math.max(0, Math.round(FISH_CATCH_PER_ROD * catchChance));
    if (caught > 0) {
      state.fishStock.set(region, clamp01(stock - caught * 0.04)); // 捕捞压降存量
      Inv.addItem(state, 'fish', caught, stackOf(ctx, 'fish'));
      gameEmit(GameEvent.ItemCollected, { items: [{ itemId: 'fish', count: caught }], from: 'fishing' });
      ctx.player.xp(SkillType.Fishing, caught * 4);
    }
    return caught > 0 ? [{ itemId: 'fish', count: caught }] : [];
  }
}

function coopArea(coop: BuildingInstance, defs: Definitions): number {
  const def = defs.buildings[coop.defId];
  return def ? def.width * def.height * 4 : 8;
}

function stackOf(ctx: DayContext, itemId: string): number {
  const item = ctx.defs.items[itemId];
  return item ? item.stackSize : 99;
}
