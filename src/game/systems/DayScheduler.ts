import { GameEvent } from '../types';
import { FOOD_PER_VILLAGER, TILE_SIZE } from '../constants';
import {
  gameEmit,
  gradeFor,
  registerBuildingFootprint,
  scoreFromMetrics,
  type Definitions,
  type EcologyFacade,
  type EcoInputs,
  type GameState,
  type TimeFacade,
  type WaterFacade,
  type WeatherFacade,
  type WorldFacade
} from '../state/GameState';
import { FarmingSystem } from './FarmingSystem';
import { ForestrySystem } from './ForestrySystem';
import { MiningSystem } from './MiningSystem';
import { AnimalSystem } from './AnimalSystem';
import { workerProductionMultiplier } from './VillageJobSystem';
import { BuildingSystem } from './BuildingSystem';
import { EnergySystem } from './EnergySystem';
import { EconomySystem } from './EconomySystem';
import { CraftingSystem } from './CraftingSystem';
import { OrderSystem } from './OrderSystem';
import { ResearchSystem } from './ResearchSystem';
import { AutomationSystem } from './AutomationSystem';
import { AchievementSystem } from './AchievementSystem';
import { PlayerSystem } from './PlayerSystem';
import {
  createNpc,
  dailyHappiness,
  npcTarget,
  populationDecision,
  settleNpcDailyLife
} from '../entities/NPC';
import * as B from '../entities/Building';

export interface DayContext {
  world: WorldFacade;
  state: GameState;
  defs: Definitions;
  time: TimeFacade;
  weather: WeatherFacade;
  water: WaterFacade;
  ecology: EcologyFacade;
  farming: FarmingSystem;
  forestry: ForestrySystem;
  mining: MiningSystem;
  animals: AnimalSystem;
  buildings: BuildingSystem;
  energy: EnergySystem;
  economy: EconomySystem;
  crafting: CraftingSystem;
  orders: OrderSystem;
  research: ResearchSystem;
  automation: AutomationSystem;
  achievements: AchievementSystem;
  player: PlayerSystem;
  /** 自动存档钩子（lead 注入 SaveSystem.save） */
  onDailyEnd?: (ctx: DayContext) => void;
}

export interface DayContextDeps {
  world: WorldFacade;
  state: GameState;
  defs: Definitions;
  time: TimeFacade;
  weather: WeatherFacade;
  water: WaterFacade;
  ecology: EcologyFacade;
  onDailyEnd?: (ctx: DayContext) => void;
}

/** lead 装配入口：注入世界/时间/天气/水利/生态 facade，返回接线完成的 ctx */
export function createDayContext(deps: DayContextDeps): DayContext {
  for (const def of Object.values(deps.defs.buildings)) {
    if (def) registerBuildingFootprint(def);
  }
  const player = new PlayerSystem();
  player.bind(deps.state);
  const ctx: DayContext = {
    ...deps,
    player,
    farming: new FarmingSystem(),
    forestry: new ForestrySystem(),
    mining: new MiningSystem(),
    animals: new AnimalSystem(),
    buildings: new BuildingSystem(),
    energy: new EnergySystem(),
    economy: new EconomySystem(),
    crafting: new CraftingSystem(),
    orders: new OrderSystem(),
    research: new ResearchSystem(),
    automation: new AutomationSystem(),
    achievements: new AchievementSystem()
  };
  return ctx;
}

export class DayScheduler {
  /** 每个游戏小时：能源分配 → 生产建筑推进 → 制作队列（断电建筑本小时无产出） */
  runHourly(ctx: DayContext): void {
    ctx.energy.hourly(ctx);
    this.buildingsProductionHourly(ctx);
    ctx.crafting.hourly(ctx);
  }

  private buildingsProductionHourly(ctx: DayContext): void {
    const { state, defs } = ctx;
    for (const b of state.buildings.values()) {
      const def = defs.buildings[b.defId];
      if (!def?.production) continue;
      if (def.production.output.some((o) => o.itemId === 'energy')) continue; // 能源建筑由 EnergySystem 结算
      if (def.energyConsumption > 0 && !b.powered) continue; // 断电：本小时不推进（真实后果）
      b.progress += 1;
      if (b.progress < def.production.everyHours) continue;
      let missing = false;
      for (const inp of def.production.input) {
        if (B.invCount(b, inp.itemId) < inp.count) {
          missing = true;
          break;
        }
      }
      if (missing) {
        b.progress = def.production.everyHours; // 等料：进度顶格不后退
        continue;
      }
      for (const inp of def.production.input) B.invRemove(b, inp.itemId, inp.count);
      const levelMult = B.productionOutputMult(b.level);
      // §25 §26 有人当班才转得快：技能与是否在岗都算进来，缺人就是慢，不是照转不误
      const staffMult = workerProductionMultiplier(b, def, state.npcs.values(), state.clock.hour);
      for (const out of def.production.output) {
        const n = Math.max(1, Math.round(out.count * levelMult * staffMult));
        B.invAdd(b, out.itemId, n);
        state.bump(`produced_${out.itemId}`, n);
        state.bump('factory_output', n);
      }
      b.progress = 0;
      gameEmit(GameEvent.ItemCollected, { from: 'production', buildingId: b.id });
    }
  }

  /**
   * 每日结算编排（§51 tick 顺序）：
   * 时间→玩家需求→水循环→作物→林→牧→建筑区域→能源汇总→自动化→经济→NPC→生态→订单→科技点→成就→自动存档
   */
  run(ctx: DayContext): void {
    const { state } = ctx;
    gameEmit(GameEvent.DayStarted, { day: state.clock.day });
    state.dayCounter += 1;

    ctx.player.daily(ctx);
    // §22 建筑日耗水与 §19 污水净化要先跑：adaptWater 在 dailyCycle 里才把 water.state
    // 拷进 village.water，顺序反了 HUD 的耗水/净化额度永远显示昨天的。
    const waterUse = ctx.water.buildingCycle(
      [...state.buildings.values()].map((b) => {
        const def = ctx.defs.buildings[b.defId];
        return {
          waterConsumption: def?.waterConsumption ?? 0,
          treatsWastePerDay: def?.treatsWastePerDay,
          level: b.level,
          needsPower: (def?.energyConsumption ?? 0) > 0,
          powered: b.powered
        };
      })
    );
    if (waterUse.shortage > 0) {
      gameEmit(GameEvent.Toast, {
        message: `蓄水不够用，${Math.round(waterUse.satisfaction * 100)}% 的用水供上了——该修蓄水池或污水处理厂`,
        kind: 'warn'
      });
    }
    ctx.water.dailyCycle(state, ctx.weather, 1);
    ctx.farming.daily(ctx);
    ctx.forestry.daily(ctx);
    ctx.animals.daily(ctx);
    ctx.buildings.daily(ctx);
    ctx.energy.daily(ctx);
    ctx.automation.daily(ctx);
    ctx.economy.daily(ctx);
    this.npcDaily(ctx);

    const inputs = this.ecoInputs(ctx);
    const report = ctx.ecology.recompute(inputs);
    if (report) {
      state.eco = report;
    } else {
      state.eco.score = scoreFromMetrics(state.eco.metrics);
      state.eco.grade = gradeFor(state.eco.score);
    }
    this.syncEcoStats(ctx);

    ctx.orders.daily(ctx);
    ctx.research.daily(ctx);
    ctx.achievements.check(ctx);

    gameEmit(GameEvent.EcologyChanged, { score: state.eco.score, grade: state.eco.grade });
    ctx.onDailyEnd?.(ctx);
  }

  /** 把玩法侧统计折算为生态输入（与 EcologySystem.EcoInputs 对齐，§33）；公开以便核心在非日结算时刷新 */
  ecoInputs(ctx: DayContext): EcoInputs {
    const { state, world } = ctx;
    const harvested = Object.keys(state.stats)
      .filter((k) => k.startsWith('produced_'))
      .reduce((sum, k) => sum + (state.stats[k] ?? 0), 0);
    const composted = state.stats['manure_composted'] ?? 0;
    const pollution = (state.stats['pesticide_used'] ?? 0) * 0.5 + (state.stats['fertilizer_used'] ?? 0) * 0.3;
    let pollination = 0;
    for (const farm of state.buildingsOf('bee_farm')) {
      const bees = farm.animals.filter((id) => state.animals.get(id)?.alive).length;
      pollination += bees * 0.02;
    }
    return {
      world,
      animalTotal: state.animalTotal(),
      buildingDefs: [...state.buildings.values()].map((b) => b.defId),
      pollutionSources: pollution + state.village.water.waste * 2,
      renewableEnergy: state.village.energy.produced,
      totalEnergy: Math.max(0.001, state.village.energy.consumed),
      recycledWaste: composted,
      totalWaste: composted + (state.stats['waste'] ?? 0) + state.manurePool,
      harvestedYield: harvested,
      farmedTiles: state.plants.size,
      fishStock: [...state.fishStock.values()].reduce((a, b) => a + b, 0),
      carbonAbsorbed: state.stats['carbon_absorbed'] ?? 0,
      pollination: Math.min(1, pollination)
    };
  }

  /** 生态报告中的派生统计同步 */
  syncEcoStats(ctx: DayContext): void {
    const { state, world } = ctx;
    state.eco.population = state.population();
    state.eco.animals = state.animalTotal();
    state.eco.buildings = state.buildings.size;
    state.eco.forestTiles = world.countTerrain('forest') + world.countTerrain('deepForest');
  }

  /** NPC 日程推进、幸福度十维、入住与增减（§25 §26 §27） */
  private npcDaily(ctx: DayContext): void {
    const { state, world, defs } = ctx;

    const h = dailyHappiness(state, world, { automationCount: ctx.automation.automationCount(state) });
    state.village.happiness = h;
    for (const n of state.npcs.values()) {
      const target = npcTarget(n, state.clock, (id) => state.buildings.get(id));
      if (target) {
        // 简单位移：NPC 每日向目标靠近几步（渲染插值由 lead 接管）
        n.tx += Math.sign(target.tx - n.tx);
        n.ty += Math.sign(target.ty - n.ty);
        n.px = n.tx * TILE_SIZE;
        n.py = n.ty * TILE_SIZE;
      }
    }

    // 无家可归的先入住
    let freeBeds = 0;
    for (const b of state.buildings.values()) {
      const def = defs.buildings[b.defId];
      if (def?.residentCapacity) {
        freeBeds += Math.max(0, B.residentCapacityOf(def, b.level) - b.residents.length);
      }
    }
    for (const n of state.npcs.values()) {
      if (n.homeBuildingId && state.buildings.has(n.homeBuildingId)) continue;
      if (freeBeds <= 0) break;
      const home = ctx.buildings.assignHome(state, defs, n.id);
      if (home) {
        n.homeBuildingId = home.id;
        freeBeds -= 1;
        gameEmit(GameEvent.NPCMovedIn, { id: n.id, buildingId: home.id });
      }
    }
    for (const n of state.npcs.values()) {
      if (!n.workBuildingId || !state.buildings.has(n.workBuildingId)) {
        ctx.buildings.assignWork(state, defs, n.id, n.job);
      }
    }

    // §25 §27 逐人结算：岗位是否对口、有没有家、同岗挤不挤、断电与否，都会体现在他
    // 自己的幸福度上（此前全村套同一个平均值）。放在离村判定之前，
    // 因为 populationDecision 要按"这个人过得好不好"决定走不走。非幂等，一天只此一次。
    settleNpcDailyLife({ state, breakdown: h, defs: defs.buildings });

    // 村民吃饭：从公共仓储取粮，取不到则食物维度崩（下轮幸福度反馈）
    let needFood = state.population() * FOOD_PER_VILLAGER;
    for (const b of state.buildings.values()) {
      if (needFood <= 0) break;
      if (b.inventory.length === 0) continue;
      for (const slot of [...b.inventory]) {
        if (needFood <= 0) break;
        const item = defs.items[slot.itemId];
        if (!item) continue;
        if (item.category !== 'crop' && item.category !== 'produce' && item.category !== 'processed') continue;
        const use = Math.min(slot.count, Math.ceil(needFood));
        B.invRemove(b, slot.itemId, use);
        needFood -= use;
      }
    }

    // 粮食存量（天）与决策
    let stock = 0;
    for (const b of state.buildings.values()) {
      for (const slot of b.inventory) {
        const item = defs.items[slot.itemId];
        if (item && (item.category === 'crop' || item.category === 'produce')) stock += slot.count;
      }
    }
    // 拓荒期还没有仓库（仓库要铁与仓储科技），但先驱背包里的粮食同样是村庄的存粮；
    // 只统计建筑库存会让 §70 的"建房→NPC 入住"链路在 MVP 阶段彻底断掉。
    for (const slot of state.player.inventory) {
      const item = defs.items[slot.itemId];
      if (item && (item.category === 'crop' || item.category === 'produce')) stock += slot.count;
    }
    const dailyNeed = Math.max(0.1, state.population() * FOOD_PER_VILLAGER);
    const decision = populationDecision(state, h, freeBeds, stock / dailyNeed);

    for (let i = 0; i < decision.arrivals; i++) {
      const jobs = preferredJobs(ctx);
      const npc = createNpc(state, jobs);
      npc.tx = Math.floor(state.player.px / TILE_SIZE) + 2;
      npc.ty = Math.floor(state.player.py / TILE_SIZE);
      npc.px = npc.tx * TILE_SIZE;
      npc.py = npc.ty * TILE_SIZE;
      state.addNpc(npc);
      const home = ctx.buildings.assignHome(state, defs, npc.id);
      if (home) npc.homeBuildingId = home.id;
      ctx.buildings.assignWork(state, defs, npc.id, npc.job);
      state.village.population = state.population();
      gameEmit(GameEvent.NPCMovedIn, { id: npc.id, job: npc.job });
    }
    for (let i = 0; i < decision.departures; i++) {
      const leaving = [...state.npcs.values()].sort((a, z) => a.happiness - z.happiness)[0];
      if (!leaving || leaving.happiness > 35) continue;
      if (leaving.homeBuildingId) {
        const home = state.buildings.get(leaving.homeBuildingId);
        if (home) home.residents = home.residents.filter((r) => r !== leaving.id);
      }
      state.npcs.delete(leaving.id);
      gameEmit(GameEvent.Toast, { message: `${leaving.name} 离开了村庄（${decision.reasons[0] ?? '原因不明'}）`, kind: 'bad' });
    }
    state.village.population = state.population();
    state.bump('npc_arrivals', decision.arrivals);
    state.bump('npc_departures', decision.departures);
  }
}

function preferredJobs(ctx: DayContext): string[] {
  const { state, defs } = ctx;
  const jobs: string[] = [];
  for (const b of state.buildings.values()) {
    const def = defs.buildings[b.defId];
    if (def && def.workersRequired > 0) jobs.push(jobFor(def.id));
  }
  if (state.buildingsOf('market_stall').length > 0) jobs.push('商人');
  if (state.buildingsOf('research_station').length > 0) jobs.push('教师');
  return jobs.length > 0 ? jobs : ['农民'];
}

function jobFor(defId: string): string {
  switch (defId) {
    case 'sawmill':
    case 'stamp_mill':
    case 'workbench':
    case 'kitchen':
      return '工匠';
    case 'fish_pond':
      return '渔夫';
    case 'chicken_coop':
    case 'duck_pond':
    case 'sheep_pen':
    case 'pigsty':
    case 'barn':
    case 'animal_corral':
      return '牧民';
    default:
      return '农民';
  }
}
