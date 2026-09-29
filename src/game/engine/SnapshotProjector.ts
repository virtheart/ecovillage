import type {
  BuildOption,
  CraftOption,
  HUDStateSnapshot,
  TechOption
} from '../../ui/contract';
import type {
  BuildingDefinition,
  ClockState,
  EcoReport,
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
  energy: () => { produced: number; consumed: number; stored: number };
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
      happiness: Math.round(
        (Object.values(state.village.happiness).reduce((sum, v) => sum + v, 0) / 10) * 100
      ),
      stamina: Math.round(p.stamina),
      maxStamina: Math.round(p.maxStamina),
      hunger: Math.round(p.hunger),
      thirst: Math.round(p.thirst),
      selectedTool: p.selectedTool,
      tools: p.tools,
      inventory: p.inventory,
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
