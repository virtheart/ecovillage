import type {
  BuildOption,
  CraftOption,
  EnergyView,
  HappinessView,
  HUDStateSnapshot,
  TechOption
} from '../../ui/contract';
import { isPlayerFood } from '../types';
import type {
  BuildingDefinition,
  ClockState,
  EcoReport,
  HappinessBreakdown,
  ItemDefinition,
  RecipeDefinition,
  TechnologyDefinition
} from '../types';
import { DAYS_PER_SEASON, SEASONS_PER_YEAR } from '../constants';
import type { GameState } from '../state/GameState';

export interface ProjectorDeps {
  state: GameState;
  clock: () => ClockState;
  eco: () => EcoReport;
  /** 水壶余量 0..1，由玩法侧给出 */
  wateringCan: () => number;
  energy: () => EnergyView;
  items: Record<string, ItemDefinition>;
  buildings: Record<string, BuildingDefinition>;
  recipes: Record<string, RecipeDefinition>;
  technologies: Record<string, TechnologyDefinition>;
  /** 当前站点的上下文提示文本（"橡树 · 需要斧头"） */
  contextHint: () => string | null;
  /** 当前目标地块：UI 需要坐标才能直接调用 fishAt / 建造确认 */
  target: () => HUDStateSnapshot['target'];
  /** 主动作键按下会执行什么，由核心决定，UI 只显示 */
  action: () => HUDStateSnapshot['action'];
  paused: () => boolean;
  buildMode: () => string | null;
  lastSavedAt: () => number;
}

function itemName(items: Record<string, ItemDefinition>, id: string): string {
  return items[id]?.name ?? id;
}

/**
 * §27 十维幸福度的中文名与"低了该怎么办"。
 * 这些数字一直在算（NPC.computeHappiness），但只以一个平均分露出，
 * 玩家看不出是被房子拖的还是被伙食拖的，等于没有反馈。
 */
const HAPPINESS_DIMENSIONS: { key: keyof HappinessBreakdown; label: string; hint: string }[] = [
  { key: 'food', label: '吃饭', hint: '粮仓存粮与每日产出要够所有人吃' },
  { key: 'housing', label: '住房', hint: '再盖一间住宅，床位要跟得上人口' },
  { key: 'health', label: '健康', hint: '净水、污水处理与医疗站' },
  { key: 'safety', label: '安全', hint: '防灾设施：蓄水池、防洪堤、防火带' },
  { key: 'nature', label: '亲近自然', hint: '森林保护区、花田与生态公园' },
  { key: 'social', label: '社交', hint: '集市与公园给出聚会的去处' },
  { key: 'entertainment', label: '休闲', hint: '生态公园与集市是村民的活动场所' },
  { key: 'income', label: '收入', hint: '订单与加工厂让村庄挣得到钱' },
  { key: 'environment', label: '环境', hint: '污染与垃圾会直接把这项压下去' },
  { key: 'workload', label: '劳作强度', hint: '自动化（灌溉/喂食/传送带）替人减负' }
];

export function projectHappiness(breakdown: HappinessBreakdown): HappinessView {
  const dimensions = HAPPINESS_DIMENSIONS.map((d) => ({
    key: d.key,
    label: d.label,
    value: breakdown[d.key],
    hint: d.hint
  }));
  const weakest = dimensions.reduce<{ label: string; value: number } | null>(
    (worst, d) => (worst === null || d.value < worst.value ? { label: d.label, value: d.value } : worst),
    null
  );
  return {
    overall: Math.round((dimensions.reduce((sum, d) => sum + d.value, 0) / dimensions.length) * 100),
    weakest: weakest ? { label: weakest.label, value: Math.round(weakest.value * 100) } : null,
    dimensions
  };
}

/**
 * 把游戏逻辑状态投影成 HUD 需要的快照，并派生建造/制作/科技三类可选项。
 * DOM 层只消费这里的输出，因此界面永远不直接读系统内部结构。
 */
export class SnapshotProjector {
  constructor(private deps: ProjectorDeps) {}

  /** 已建造数量（造价对比用） */
  private have(itemId: string): number {
    if (itemId === 'gold') return Math.floor(this.deps.state.player.gold);
    const stack = this.deps.state.player.inventory.find((s) => s.itemId === itemId);
    return stack?.count ?? 0;
  }

  snapshot(): HUDStateSnapshot {
    const { state, clock, eco } = this.deps;
    const p = state.player;
    return {
      clock: clock(),
      gold: Math.floor(p.gold),
      energy: this.deps.energy(),
      water: { ...state.village.water, can: this.deps.wateringCan() },
      eco: eco(),
      population: state.population(),
      happiness: projectHappiness(state.village.happiness),
      stamina: Math.round(p.stamina),
      maxStamina: Math.round(p.maxStamina),
      health: Math.round(p.health),
      hunger: Math.round(p.hunger * 100),
      thirst: Math.round(p.thirst * 100),
      selectedTool: p.selectedTool,
      tools: p.tools,
      inventory: p.inventory.map((slot) => ({
        ...slot,
        edible: isPlayerFood(this.deps.items[slot.itemId])
      })),
      skills: p.skills,
      techPoints: state.techPoints,
      unlockedTech: [...state.unlockedTech],
      orders: state.activeOrders,
      contextHint: this.deps.contextHint(),
      target: this.deps.target(),
      action: this.deps.action(),
      buildMode: this.deps.buildMode(),
      paused: this.deps.paused(),
      lastSavedAt: this.deps.lastSavedAt()
    };
  }

  buildOptions(): BuildOption[] {
    const out: BuildOption[] = [];
    for (const def of Object.values(this.deps.buildings)) {
      const locked = Boolean(def.unlockTechnology) && !this.deps.state.hasTech(def.unlockTechnology ?? '');
      const cost = def.cost.map((c) => ({
        label: itemName(this.deps.items, c.itemId),
        have: this.have(c.itemId),
        need: c.count
      }));
      if (def.goldCost) {
        cost.push({ label: '金币', have: this.have('gold'), need: def.goldCost });
      }
      const affordable = !locked && cost.every((c) => c.have >= c.need);
      out.push({
        buildingId: def.id,
        name: def.name,
        description: def.description,
        affordable,
        cost,
        lockedReason: locked ? `需要研究「${this.deps.technologies[def.unlockTechnology ?? '']?.name ?? def.unlockTechnology}」` : undefined
      });
    }
    return out;
  }

  craftOptions(): CraftOption[] {
    const out: CraftOption[] = [];
    for (const recipe of Object.values(this.deps.recipes)) {
      if (recipe.unlockTechnology && !this.deps.state.hasTech(recipe.unlockTechnology)) continue;
      const inputs = recipe.input.map((c) => ({
        itemId: c.itemId,
        label: itemName(this.deps.items, c.itemId),
        have: this.have(c.itemId),
        need: c.count
      }));
      out.push({
        recipeId: recipe.id,
        name: recipe.name,
        affordable: inputs.every((i) => i.have >= i.need),
        inputs
      });
    }
    return out;
  }

  techOptions(): TechOption[] {
    return Object.values(this.deps.technologies).map((tech) => ({
      techId: tech.id,
      name: tech.name,
      branch: tech.branch,
      tier: tech.tier,
      cost: tech.cost,
      affordable: this.deps.state.techPoints >= tech.cost,
      researched: this.deps.state.hasTech(tech.id),
      requires: tech.requires,
      description: tech.description
    }));
  }

  /** 供 HUD 显示"本季第几天"与季节倒计时 */
  seasonProgress(): number {
    const clock = this.deps.clock();
    const dayInSeason =
      ((clock.day - 1) % (DAYS_PER_SEASON * SEASONS_PER_YEAR)) % DAYS_PER_SEASON;
    return (dayInSeason + 1) / DAYS_PER_SEASON;
  }
}
