// 只从 contract 取类型：src/ui 不 import 游戏内部模块（docs/architecture.md 的边界）
import type { EcoMetrics, HUDStateSnapshot, InventorySlotView, SkillType } from './contract';
import { AUTOSAVE_INTERVAL_MS, ECO_GRADE_THRESHOLDS, PLAYER_INVENTORY_SLOTS } from '../game/constants';
import {
  BRANCH_LABEL,
  BRANCH_ORDER,
  ECO_LABEL,
  ECO_ORDER,
  SEASON_LABEL,
  SKILL_LABEL,
  categoryLabel,
  clockLabel,
  guessBuildCategory,
  h,
  icon,
  idToLabel,
  itemGlyph,
  itemLabel,
  num,
  savedAgoLabel,
  setMeter,
  setText,
  syncKeyed,
  toneForRatio
} from './render';
import {
  type PanelCtx,
  type PanelDef,
  type Refresh,
  empty,
  helpList,
  kvGrid,
  meterBar,
  pushButton,
  section,
  bindMomentary,
  costChips,
  writeCosts
} from './panelKit';
import { SERVICE_HELP, SERVICE_PANELS } from './servicePanels';
import {
  makeEnergySection,
  makeHappinessSection,
  makeRosterSection,
  makeWaterSection
} from './villageSections';

/**
 * 抽屉面板：背包 / 建造 / 制作 / 科技 / 生态 / 村庄 / 订单 / 存档 / 帮助
 * + 第二阶段的 畜牧 / 商店 / 设施详情（见 servicePanels.ts）
 * + 第三阶段的 幸福度十维 / 电网 / 水循环 / 村民名册（见 villageSections.ts，挂在村庄面板里）。
 * 同一时刻只开一个；数据只来自 HUDStateSnapshot 与 host.list*Options()，
 * 点击处理再向 host 取一次最新定义，避免闭包里留着过期的造价/点数。
 */

export type { PanelCtx, PanelDef, Refresh };

// ---------------------------------------------------------------------------
// 复用组件已从本文件抽到 panelKit.ts（新面板与旧面板共用同一套积木）
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 背包 · 技能
// ---------------------------------------------------------------------------

const inventoryPanel: PanelDef = {
  title: '背包 · 技能',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    body.appendChild(section('物品'));
    const grid = h('div', { class: 'grid-cards' });
    body.appendChild(grid);
    const emptyBox = h('div');
    body.appendChild(emptyBox);
    body.appendChild(section('技能'));
    const skillGrid = h('div', { class: 'kvs' });
    body.appendChild(skillGrid);

    foot.appendChild(h('span', { class: 'ds', text: '食物：轻点吃 · 长按卖整组；材料：轻点卖 1 件' }));
    foot.appendChild(
      pushButton('一键全卖', 'danger', () => {
        ctx.host().sellAll();
        ctx.toast('已出售全部物品', 'good');
        ctx.invalidate();
      })
    );

    return (state) => {
      latest = state;
      setText(meta, `${state.inventory.length}/${PLAYER_INVENTORY_SLOTS} 格 · 金币 ${num(state.gold)}`);

      syncKeyed<InventorySlotView>(grid, state.inventory, (item) => item.itemId, (item) => {
        const id = item.itemId;
        const count = h('span', { class: 'ct', text: `×${item.count}` });
        // 能吃的东西：整张卡就是「吃」，卖变成一个小筹码。
        // 反过来（轻点=卖）会让玩家在快饿死时把粮食一件件卖掉，而且没人会想到
        // 要先长按；把"吃"做成整卡可点，才是手机上找得到的操作。
        const eatChip = h('span', { class: 'mini eat', text: '吃', title: `吃掉 ${itemLabel(id)}` });
        const sell = h('span', { class: 'mini', text: '卖 1' });
        // 标着「吃」的那颗必须自己能按：玩家点的是字，不是卡片空白
        eatChip.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          ctx.host().consumeFood(id);
          ctx.invalidate();
        });
        sell.addEventListener('pointerdown', (e) => e.stopPropagation());
        sell.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          ctx.host().sellItem(id, 1);
          ctx.invalidate();
        });
        const card = h(
          'div',
          {
            class: item.edible ? 'card edible' : 'card',
            'data-item': id,
            title: item.edible ? `轻点吃掉 ${itemLabel(id)} · 长按卖整组` : itemLabel(id)
          },
          h('span', { class: 'glyph', text: itemGlyph(id) }),
          h('span', { class: 'nm', text: itemLabel(id) }),
          count,
          item.edible ? eatChip : sell
        );
        bindMomentary(
          card,
          () => {
            if (item.edible) {
              ctx.host().consumeFood(id);
              ctx.invalidate();
              return;
            }
            ctx.host().sellItem(id, 1);
            ctx.invalidate();
          },
          () => {
            const held = latest?.inventory.find((it) => it.itemId === id);
            ctx.host().sellItem(id, held ? Math.max(1, held.count) : 1);
            ctx.toast(`已出售 ${itemLabel(id)} ×${held?.count ?? 1}`, 'good');
            ctx.invalidate();
          }
        );
        return { el: card, update: (next) => setText(count, `×${next.count}`) };
      });

      if (state.inventory.length === 0 && emptyBox.childElementCount === 0) {
        emptyBox.appendChild(empty('背包是空的。砍树、挖石、收获作物都会往这里放东西。'));
      } else if (state.inventory.length > 0 && emptyBox.childElementCount > 0) {
        emptyBox.replaceChildren();
      }

      const skillKeys = Object.keys(state.skills) as SkillType[];
      kvGrid(
        skillGrid,
        skillKeys,
        (key) => SKILL_LABEL[key] ?? idToLabel(key),
        (key) => `Lv.${skillLevel(latest?.skills[key] ?? 0)}`
      );
    };
  }
};

/** 经验 → 等级（§10 的展示换算，效率加成在系统侧） */
function skillLevel(experience: number): number {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, experience) / 12)) + 1);
}

// ---------------------------------------------------------------------------
// 建造
// ---------------------------------------------------------------------------

const CATEGORY_RANK = ['residential', 'farm', 'production', 'energy', 'tech', 'public', 'ecology', 'logistics', 'other'];

function categoryRank(category: string): number {
  const at = CATEGORY_RANK.indexOf(category);
  return at < 0 ? 99 : at;
}

const buildPanel: PanelDef = {
  title: '建造',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    const list = h('div', { class: 'sect' });
    body.appendChild(list);
    const emptyBox = h('div');
    body.appendChild(emptyBox);
    foot.appendChild(h('span', { class: 'ds', text: '选设施 → 点地面放置' }));
    const exit = pushButton('退出建造', 'ghost', () => {
      ctx.host().cancelBuild();
      ctx.invalidate();
    });
    foot.appendChild(exit);

    const pick = (buildingId: string): void => {
      const option = ctx.host().listBuildOptions().find((o) => o.buildingId === buildingId);
      if (!option) return;
      if (option.lockedReason) {
        ctx.toast(option.lockedReason, 'warn');
        return;
      }
      if (!option.affordable) {
        ctx.toast(`${option.name}：材料不足`, 'bad');
        return;
      }
      ctx.host().setBuildMode(buildingId);
      ctx.toast(`已选择 ${option.name}，点地面放置`, 'info');
      ctx.invalidate();
    };

    return (state) => {
      latest = state;
      const options = ctx.host().listBuildOptions();
      const ready = options.filter((o) => o.affordable && !o.lockedReason).length;
      const active = options.find((o) => o.buildingId === state.buildMode);
      setText(meta, active ? `建造中：${active.name}` : `可建造 ${ready}/${options.length}`);
      exit.disabled = state.buildMode === null;

      if (options.length === 0) {
        if (emptyBox.childElementCount === 0) emptyBox.appendChild(empty('暂时没有可建造的设施。'));
        return;
      }
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      const groups = new Map<string, typeof options>();
      for (const option of options) {
        const key = guessBuildCategory(option.buildingId, option.name);
        const bucket = groups.get(key);
        if (bucket) bucket.push(option);
        else groups.set(key, [option]);
      }
      const ordered = [...groups.entries()].sort((a, b) => categoryRank(a[0]) - categoryRank(b[0]));

      syncKeyed<[string, typeof options]>(list, ordered, (entry) => entry[0], (entry) => {
        const wrap = h('div', { class: 'sect' });
        const count = h('span', { class: 'num', text: `${entry[1].length}` });
        const head = h('div', { class: 'sect-title' }, h('span', { text: categoryLabel(entry[0]) }), count);
        const rows = h('div', { class: 'sect' });
        wrap.appendChild(head);
        wrap.appendChild(rows);
        fillBuildRows(rows, entry[1], pick, latest?.buildMode ?? null);
        return {
          el: wrap,
          update: (next) => {
            setText(count, `${next[1].length}`);
            fillBuildRows(rows, next[1], pick, latest?.buildMode ?? null);
          }
        };
      });
    };
  }
};

type BuildOptionLite = {
  buildingId: string;
  name: string;
  description: string;
  affordable: boolean;
  cost: { label: string; have: number; need: number }[];
  lockedReason?: string;
};

function fillBuildRows(
  host: HTMLElement,
  options: BuildOptionLite[],
  pick: (id: string) => void,
  buildMode: string | null
): void {
  syncKeyed<BuildOptionLite>(host, options, (o) => o.buildingId, (option) => {
    const id = option.buildingId;
    const stage = h('span', { class: 'stage' });
    const costs = costChips(option.cost);
    const lockNote = h('span', { class: 'lock' }, icon('lock', 13), h('span', { text: option.lockedReason ?? '' }));
    const tail = h('div', { class: 'tail' }, stage, costs);
    const row = h(
      'div',
      { class: 'row', 'data-build': id },
      h('div', { class: 'main' }, h('span', { class: 'nm', text: option.name }), h('span', { class: 'ds', text: option.description })),
      tail
    );
    bindMomentary(row, () => pick(id));
    const refresh = (next: BuildOptionLite): void => {
      const locked = Boolean(next.lockedReason);
      setText(stage, locked ? '未解锁' : next.affordable ? '可建造' : '缺材料');
      stage.className = locked ? 'stage' : next.affordable ? 'stage avail' : 'stage';
      row.classList.toggle('poor', !next.affordable);
      row.classList.toggle('pick', buildMode === next.buildingId);
      writeCosts(costs, next.cost);
      const shown = lockNote.parentNode !== null;
      const label = lockNote.lastElementChild;
      if (label) setText(label as HTMLElement, next.lockedReason ?? '');
      if (locked && !shown) tail.appendChild(lockNote);
      else if (!locked && shown) lockNote.remove();
    };
    refresh(option);
    return { el: row, update: refresh };
  });
}

// ---------------------------------------------------------------------------
// 制作
// ---------------------------------------------------------------------------

const craftPanel: PanelDef = {
  title: '制作',
  build(body, foot, meta, ctx) {
    const list = h('div', { class: 'sect' });
    body.appendChild(list);
    const emptyBox = h('div');
    body.appendChild(emptyBox);
    foot.appendChild(h('span', { class: 'ds', text: '制作消耗背包材料，成品回到背包或仓库。' }));

    return () => {
      const recipes = ctx.host().listCraftOptions();
      setText(meta, `可制作 ${recipes.filter((r) => r.affordable).length}/${recipes.length}`);
      if (recipes.length === 0) {
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(empty('当前没有可制作的配方：需要靠近工作台 / 厨房 / 木工坊，或先研究对应科技。'));
        }
        return;
      }
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      syncKeyed(list, recipes, (r) => r.recipeId, (recipe) => {
        const id = recipe.recipeId;
        const stage = h('span', { class: 'stage' });
        const costs = costChips(recipe.inputs);
        const row = h(
          'div',
          { class: 'row' },
          h(
            'div',
            { class: 'main' },
            h('span', { class: 'nm', text: recipe.name }),
            h('span', { class: 'ds', text: recipe.inputs.map((i) => `${itemLabel(i.itemId)} ×${i.need}`).join(' + ') })
          ),
          h('div', { class: 'tail' }, stage, costs)
        );
        bindMomentary(row, () => {
          const fresh = ctx.host().listCraftOptions().find((r) => r.recipeId === id);
          if (!fresh) return;
          if (!fresh.affordable) {
            ctx.toast(`${fresh.name}：材料不足`, 'bad');
            return;
          }
          ctx.host().craft(id);
          ctx.toast(`开始制作 ${fresh.name}`, 'good');
          ctx.invalidate();
        });
        const refresh = (next: typeof recipe): void => {
          setText(stage, next.affordable ? '可制作' : '缺材料');
          stage.className = next.affordable ? 'stage avail' : 'stage';
          row.classList.toggle('poor', !next.affordable);
          writeCosts(costs, next.inputs);
        };
        refresh(recipe);
        return { el: row, update: refresh };
      });
    };
  }
};

// ---------------------------------------------------------------------------
// 科技树
// ---------------------------------------------------------------------------

const BRANCH_ICONS: Record<string, string> = {
  agriculture: 'sickle',
  husbandry: 'people',
  forestry: 'eco',
  energy: 'energy',
  industry: 'craft',
  ai: 'tech'
};

function branchIcon(branch: string): string {
  return BRANCH_ICONS[branch] ?? 'tech';
}

type TechOptionLite = {
  techId: string;
  name: string;
  branch: string;
  tier: number;
  cost: number;
  affordable: boolean;
  researched: boolean;
  requires: string[];
  description: string;
};

const techPanel: PanelDef = {
  title: '科技树',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    const columns = h('div', { class: 'two-col' });
    body.appendChild(columns);
    const emptyBox = h('div');
    body.appendChild(emptyBox);
    foot.appendChild(h('span', { class: 'ds', text: '科技点来自订单、研究站与生态建设（§35）。' }));

    const nameOf = (id: string): string => {
      const found = ctx.host().listTechOptions().find((t) => t.techId === id);
      return found ? found.name : idToLabel(id);
    };

    const go = (techId: string): void => {
      const tech = ctx.host().listTechOptions().find((t) => t.techId === techId);
      if (!tech) return;
      if (tech.researched) {
        ctx.toast(`${tech.name} 已完成`, 'info');
        return;
      }
      if (tech.requires.length > 0) {
        ctx.toast(`需先研究：${tech.requires.map(nameOf).join('、')}`, 'warn');
        return;
      }
      if (!tech.affordable) {
        ctx.toast(`科技点不足：需要 ${tech.cost}，当前 ${num(latest?.techPoints ?? 0)}`, 'bad');
        return;
      }
      ctx.host().research(techId);
      ctx.toast(`已研究：${tech.name}`, 'good');
      ctx.invalidate();
    };

    return (state) => {
      latest = state;
      const techs = ctx.host().listTechOptions();
      setText(meta, `科技点 ${num(state.techPoints)} · 已完成 ${state.unlockedTech.length}/${techs.length}`);

      if (techs.length === 0) {
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(empty('还没有可研究的科技：建造研究站，开始 农业 → 先进农业 → 智能农业 的长线（§30）。'));
        }
        return;
      }
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      const branches: string[] = [...BRANCH_ORDER];
      for (const tech of techs) {
        if (!branches.includes(tech.branch)) branches.push(tech.branch);
      }
      const grouped: [string, TechOptionLite[]][] = [];
      for (const branch of branches) {
        const list = techs
          .filter((t) => t.branch === branch)
          .sort((a, b) => a.tier - b.tier || a.cost - b.cost);
        if (list.length > 0) grouped.push([branch, list]);
      }

      syncKeyed<[string, TechOptionLite[]]>(columns, grouped, (entry) => entry[0], (entry) => {
        const wrap = h('div', { class: 'branch' });
        const count = h('span', { class: 'num' });
        const head = h(
          'div',
          { class: 'branch-head' },
          icon(branchIcon(entry[0]), 16),
          h('span', { text: BRANCH_LABEL[entry[0]] ?? idToLabel(entry[0]) }),
          count,
          h('i', { class: 'ln' })
        );
        const nodes = h('div', { class: 'branch' });
        wrap.appendChild(head);
        wrap.appendChild(nodes);
        const paint = (list: TechOptionLite[]): void => fillTechNodes(nodes, list, go, nameOf);
        paint(entry[1]);
        return {
          el: wrap,
          update: (next) => {
            setText(count, `${next[1].filter((t) => t.researched).length}/${next[1].length}`);
            paint(next[1]);
          }
        };
      });
    };
  }
};

function fillTechNodes(
  host: HTMLElement,
  techs: TechOptionLite[],
  go: (id: string) => void,
  nameOf: (id: string) => string
): void {
  syncKeyed<TechOptionLite>(host, techs, (t) => t.techId, (tech) => {
    const id = tech.techId;
    const node = h('div', { class: 'node' });
    const stage = h('span', { class: 'stage' });
    const price = h('span', { class: 'cost' });
    const req = h('span', { class: 'ds' });
    const row = h(
      'div',
      { class: 'row' },
      h(
        'div',
        { class: 'main' },
        h('span', { class: 'nm', text: `T${tech.tier} · ${tech.name}` }),
        h('span', { class: 'ds', text: tech.description }),
        req
      ),
      h('div', { class: 'tail' }, stage, price)
    );
    node.appendChild(row);
    bindMomentary(row, () => go(id));
    const refresh = (next: TechOptionLite): void => {
      const ready = !next.researched && next.requires.length === 0 && next.affordable;
      setText(
        stage,
        next.researched ? '已完成' : ready ? '可研究' : next.requires.length > 0 ? '缺前置' : '点数不足'
      );
      stage.className = next.researched ? 'stage done' : ready ? 'stage avail' : 'stage';
      node.classList.toggle('done', next.researched);
      row.classList.toggle('poor', !ready && !next.researched);
      setText(price, `${next.cost} 点`);
      setText(req, next.requires.length > 0 ? `前置：${next.requires.map(nameOf).join('、')}` : '无前置科技');
    };
    refresh(tech);
    return { el: node, update: refresh };
  });
}

// ---------------------------------------------------------------------------
// 生态
// ---------------------------------------------------------------------------

const ECO_SUMMARY_LABEL: Record<string, string> = {
  population: '人口',
  animals: '动物',
  buildings: '建筑',
  forestTiles: '林地块数',
  renewable: '可再生能源',
  cycle: '资源循环'
};

const ecoPanel: PanelDef = {
  title: '生态评分',
  build(body, foot, meta) {
    let latest: HUDStateSnapshot | null = null;
    const summary = h('div', { class: 'kvs' });
    body.appendChild(section('总览'));
    body.appendChild(summary);
    body.appendChild(section('十项指标'));
    const metrics = h('div', { class: 'two-col' });
    body.appendChild(metrics);

    const legend = h('div', { class: 'chips' });
    for (const item of ECO_GRADE_THRESHOLDS) {
      legend.appendChild(h('span', { class: 'chip', text: `${item.grade} 级 ≥ ${item.min}` }));
    }
    foot.appendChild(legend);

    const hosts = new Map<keyof EcoMetrics, { vl: HTMLElement; bar: HTMLElement }>();
    syncKeyed<keyof EcoMetrics>(metrics, ECO_ORDER, (key) => key, (key) => {
      const vl = h('span', { class: 'vl', text: '0' });
      const bar = meterBar(0);
      const el = h('div', { class: 'metric' }, h('div', { class: 'line' }, h('span', { class: 'nm', text: ECO_LABEL[key] }), vl), bar);
      hosts.set(key, { vl, bar });
      return { el };
    });

    const KEYS = ['population', 'animals', 'buildings', 'forestTiles', 'renewable', 'cycle'] as const;
    type SummaryKey = (typeof KEYS)[number];
    kvGrid<SummaryKey>(
      summary,
      KEYS,
      (key) => ECO_SUMMARY_LABEL[key] ?? key,
      (key) => ecoSummaryValue(key, latest)
    );

    return (state) => {
      latest = state;
      setText(meta, `${state.eco.grade} 级 · 总分 ${num(state.eco.score)}`);
      kvGrid<SummaryKey>(summary, KEYS, (key) => ECO_SUMMARY_LABEL[key] ?? key, (key) => ecoSummaryValue(key, latest));
      for (const key of ECO_ORDER) {
        const entry = hosts.get(key);
        if (!entry) continue;
        const ratio = state.eco.metrics[key] ?? 0;
        setMeter(entry.bar, ratio, toneForRatio(ratio));
        setText(entry.vl, String(Math.round(ratio * 100)));
      }
    };
  }
};

function ecoSummaryValue(
  key: 'population' | 'animals' | 'buildings' | 'forestTiles' | 'renewable' | 'cycle',
  state: HUDStateSnapshot | null
): string {
  if (!state) return '0';
  switch (key) {
    case 'population':
      return String(state.eco.population);
    case 'animals':
      return String(state.eco.animals);
    case 'buildings':
      return String(state.eco.buildings);
    case 'forestTiles':
      return num(state.eco.forestTiles);
    case 'renewable':
      return `${Math.round((state.eco.metrics.renewableShare || 0) * 100)}%`;
    default:
      return `${Math.round((state.eco.metrics.resourceCycle || 0) * 100)}%`;
  }
}

// ---------------------------------------------------------------------------
// 村庄
// ---------------------------------------------------------------------------

const VILLAGE_LABEL: Record<string, string> = {
  population: '人口',
  gold: '金币',
  tech: '科技点',
  clock: '游戏时间',
  animals: '动物',
  buildings: '建筑',
  forest: '林地',
  eco: '生态分'
};

const villagePanel: PanelDef = {
  title: '村庄',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    const stats = h('div', { class: 'kvs' });

    // §27 / §22 / §19 / §25 的四块明细（实现在 villageSections.ts，与村庄状态同一个入口）
    const happinessSection = makeHappinessSection();
    const energySection = makeEnergySection();
    const waterSection = makeWaterSection();
    const rosterSection = makeRosterSection(ctx);

    body.appendChild(stats);
    body.appendChild(happinessSection.el);
    body.appendChild(energySection.el);
    body.appendChild(waterSection.el);
    body.appendChild(rosterSection.el);
    body.appendChild(section('生态循环'));
    const loop = h('div', { class: 'kvs' });
    body.appendChild(loop);
    body.appendChild(section('进行中的订单'));
    const orders = h('div', { class: 'sect' });
    body.appendChild(orders);
    const ordersEmpty = h('div');
    body.appendChild(ordersEmpty);

    foot.appendChild(pushButton('生态面板', 'ghost', () => ctx.openPanel('eco')));
    foot.appendChild(pushButton('订单', '', () => ctx.openPanel('orders')));

    // 能源与水不再只有一行摘要：结余/蓄水由下面的电网与水循环区块逐项展开（§22 §19）
    const STAT_KEYS = ['population', 'gold', 'tech', 'clock'] as const;
    type StatKey = (typeof STAT_KEYS)[number];
    const LOOP_KEYS = ['animals', 'buildings', 'forest', 'eco'] as const;
    type LoopKey = (typeof LOOP_KEYS)[number];

    return (state) => {
      latest = state;
      setText(meta, `人口 ${state.population} · ${state.eco.buildings} 座建筑`);
      happinessSection.paint(state);
      energySection.paint(state);
      waterSection.paint(state);
      rosterSection.paint(state);

      kvGrid<StatKey>(stats, STAT_KEYS, (key) => VILLAGE_LABEL[key] ?? key, (key) => villageValue(key, latest));
      kvGrid<LoopKey>(loop, LOOP_KEYS, (key) => VILLAGE_LABEL[key] ?? key, (key) => loopValue(key, latest));

      syncKeyed(orders, state.orders, (order) => order.orderId, (order) => {
        const left = Math.max(0, order.dueDay - (latest?.clock.day ?? order.dueDay));
        return {
          el: h(
            'div',
            { class: 'row poor' },
            h(
              'div',
              { class: 'main' },
              h('span', { class: 'nm', text: idToLabel(order.orderId) }),
              h('span', { class: 'ds', text: orderSummary(order.delivered) })
            ),
            h('div', { class: 'tail' }, h('span', { class: 'stage', text: left > 0 ? `剩 ${left} 天` : '已到期' }))
          )
        };
      });
      if (state.orders.length === 0 && ordersEmpty.childElementCount === 0) {
        ordersEmpty.appendChild(empty('暂无进行中订单，接单请到市场或村委会。'));
      } else if (state.orders.length > 0) {
        ordersEmpty.replaceChildren();
      }
    };
  }
};

function orderSummary(delivered: Record<string, number>): string {
  const entries = Object.entries(delivered);
  if (entries.length === 0) return '尚未交付物品';
  return entries.map(([id, count]) => `${itemLabel(id)} ×${count}`).join('、');
}

function villageValue(
  key: 'population' | 'gold' | 'tech' | 'clock',
  state: HUDStateSnapshot | null
): string {
  if (!state) return '0';
  switch (key) {
    case 'population':
      return String(state.population);
    case 'gold':
      return num(state.gold);
    case 'tech':
      return num(state.techPoints);
    default:
      return `${SEASON_LABEL[state.clock.season]} ${clockLabel(state.clock.hour, state.clock.minute)}`;
  }
}

function loopValue(key: 'animals' | 'buildings' | 'forest' | 'eco', state: HUDStateSnapshot | null): string {
  if (!state) return '0';
  switch (key) {
    case 'animals':
      return String(state.eco.animals);
    case 'buildings':
      return String(state.eco.buildings);
    case 'forest':
      return num(state.eco.forestTiles);
    default:
      return `${state.eco.score} (${state.eco.grade})`;
  }
}

// ---------------------------------------------------------------------------
// 订单
// ---------------------------------------------------------------------------

const ordersPanel: PanelDef = {
  title: '订单',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    const list = h('div', { class: 'sect' });
    body.appendChild(list);
    const emptyBox = h('div');
    body.appendChild(emptyBox);
    foot.appendChild(
      h('span', { class: 'ds', text: '期限按游戏日计算，逾期失败；完成订单会带来金币与科技点（§29）。' })
    );

    return (state) => {
      latest = state;
      setText(meta, `进行中 ${state.orders.length}`);
      if (state.orders.length === 0) {
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(
            empty('暂无订单。建造商店 / 市场 / 餐厅后村庄会主动发来批量订单，高级订单需要自动化产能（§31）。')
          );
        }
        return;
      }
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      syncKeyed(list, state.orders, (order) => order.orderId, (order) => {
        const id = order.orderId;
        const status = h('span', { class: 'stage' });
        const progress = h('span', { class: 'ds' });
        const accept = pushButton('接单', 'sm ghost', () => {
          ctx.host().acceptOrder(id);
          ctx.toast(`已接下订单 ${idToLabel(id)}`, 'info');
          ctx.invalidate();
        });
        const deliver = pushButton('交付', 'sm', () => {
          ctx.host().deliverOrder(id);
          ctx.toast(`已提交 ${idToLabel(id)} 的交付`, 'good');
          ctx.invalidate();
        });
        const row = h(
          'div',
          { class: 'row' },
          h('div', { class: 'main' }, h('span', { class: 'nm', text: idToLabel(id) }), progress),
          h('div', { class: 'tail' }, status, h('div', { class: 'chips' }, accept, deliver))
        );
        const refresh = (next: typeof order): void => {
          const day = latest?.clock.day ?? next.dueDay;
          const left = next.dueDay - day;
          const accepted = next.acceptedDay > 0;
          accept.hidden = !accepted;
          deliver.hidden = !accepted;
          setText(status, accepted ? (left > 0 ? `剩 ${left} 天` : '今天到期') : '待接取');
          status.className = accepted ? (left <= 2 ? 'stage' : 'stage avail') : 'stage';
          row.classList.toggle('poor', !accepted);
          row.classList.toggle('pick', accepted && left <= 1);
          setText(progress, orderSummary(next.delivered));
        };
        refresh(order);
        return { el: row, update: refresh };
      });
    };
  }
};

// ---------------------------------------------------------------------------
// 存档
// ---------------------------------------------------------------------------

const SAVE_LABEL: Record<string, string> = {
  saved: '上次保存',
  season: '季节',
  day: '日期',
  time: '游戏时间',
  autosave: '自动存档'
};

const savePanel: PanelDef = {
  title: '存档',
  build(body, foot, meta, ctx) {
    let paused = false;
    let latest: HUDStateSnapshot | null = null;
    const info = h('div', { class: 'kvs' });
    body.appendChild(info);
    body.appendChild(
      h('span', {
        class: 'ds',
        text: '存档内容：地块与世界状态、时间季节、建筑、动植物、NPC、库存、金币、科技、生态指标与订单（§39）。'
      })
    );
    const actions = h('div', { class: 'chips' });
    body.appendChild(actions);

    actions.appendChild(
      pushButton('保存进度', '', () => {
        ctx.host().save();
        ctx.toast('已保存进度', 'good');
        ctx.invalidate();
      })
    );
    actions.appendChild(
      pushButton('读取存档', 'ghost', () => {
        ctx.host().load();
        ctx.toast('已读取存档', 'info');
        ctx.invalidate();
      })
    );
    actions.appendChild(
      pushButton('开始新游戏', 'danger', () => {
        ctx.host().newGame();
        ctx.toast('新的荒地已准备就绪', 'warn');
        ctx.invalidate();
      })
    );
    actions.appendChild(pushButton('全屏', 'ghost', () => ctx.host().toggleFullscreen()));

    const pauseBtn = pushButton('暂停游戏', 'ghost', () => {
      paused = !paused;
      ctx.host().setPaused(paused);
      setText(pauseBtn, paused ? '继续游戏' : '暂停游戏');
      ctx.invalidate();
    });
    foot.appendChild(pauseBtn);
    foot.appendChild(h('span', { class: 'ds', text: `自动存档每 ${Math.round(AUTOSAVE_INTERVAL_MS / 1000)} 秒` }));

    const KEYS = ['saved', 'season', 'day', 'time', 'autosave'] as const;
    type SaveKey = (typeof KEYS)[number];

    return (state) => {
      latest = state;
      paused = state.paused;
      setText(pauseBtn, paused ? '继续游戏' : '暂停游戏');
      setText(meta, savedAgoLabel(state.lastSavedAt));
      kvGrid<SaveKey>(info, KEYS, (key) => SAVE_LABEL[key] ?? key, (key) => saveValue(key, latest));
    };
  }
};

function saveValue(
  key: 'saved' | 'season' | 'day' | 'time' | 'autosave',
  state: HUDStateSnapshot | null
): string {
  if (key === 'autosave') return `${Math.round(AUTOSAVE_INTERVAL_MS / 1000)} 秒`;
  if (!state) return '—';
  switch (key) {
    case 'saved':
      return savedAgoLabel(state.lastSavedAt);
    case 'season':
      return SEASON_LABEL[state.clock.season];
    case 'day':
      return `第 ${state.clock.year} 年 ${state.clock.day} 日`;
    default:
      return clockLabel(state.clock.hour, state.clock.minute);
  }
}

// ---------------------------------------------------------------------------
// 帮助
// ---------------------------------------------------------------------------

const helpPanel: PanelDef = {
  title: '操作说明',
  build(body) {
    const touch = h('div', { class: 'sect' });
    touch.appendChild(section('移动端（主形态）'));
    touch.appendChild(
      helpList([
        ['左下热区按住拖动', '虚拟摇杆移动；推到外圈虚线即奔跑'],
        ['右下大圆按钮', '对当前目标使用工具（砍树 / 翻土 / 浇水 / 收获…）'],
        ['按住右下按钮', '连续执行主动作，适合成排作物与树林'],
        ['点击世界地面', '走到该处并交互；建造模式下为放置设施'],
        ['按住右下按钮', '连续执行主动作，适合成排作物与树林'],
        ['建造时左侧 ✕', '退出建造模式'],
        ['右缘图标竖条', '背包 / 建造 / 制作 / 畜牧 / 商店 / 设施 / 科技 / 生态 / 村庄 / 订单 / 存档 / 帮助'],
        ['动作键旁 ⓘ 按钮', '站在建筑旁时出现，直接打开设施详情'],
        ['面板内上下滑动', '浏览列表；背包中长按物品 = 出售整组']
      ])
    );

    const pc = h('div', { class: 'sect' });
    pc.appendChild(section('PC 键鼠'));
    pc.appendChild(
      helpList([
        ['W A S D / 方向键', '移动，Shift 奔跑'],
        ['空格 / 鼠标左键', '使用当前工具'],
        ['1 - 8', '直接选择工具；Q / E 循环切换'],
        ['I 背包 · B 建造 · P 制作 · T 科技', '打开对应面板'],
        ['L 畜牧 · O 商店 · K 设施详情', '买动物 / 买东西 / 升级拆除'],
        ['G 生态 · V 村庄 · N 订单 · M 存档 · H 帮助', '打开对应面板'],
        ['Esc', '关闭面板 / 取消建造 / 暂停'],
        ['F', '全屏切换']
      ])
    );

    const chain = h('div', { class: 'sect' });
    chain.appendChild(section('第二阶段新增入口'));
    chain.appendChild(helpList(SERVICE_HELP));
    body.appendChild(chain);

    const loop = h('div', { class: 'sect' });
    loop.appendChild(section('核心循环（§57 验收链路）'));
    loop.appendChild(
      empty(
        '砍树采石 → 开荒翻土 → 播种浇水 → 等待成长 → 收获 → 建鸡舍买鸡 → 鸡吃谷产蛋 → 收集出售 → 金币换扩建 → 造住宅吸引村民 → 研究科技 → 自动灌溉 / 自动喂食 / 传送带物流 → 堆肥与水质循环 → 生态评分升到 A / S。'
      )
    );

    const status = h('div', { class: 'sect' });
    status.appendChild(section('系统状态'));
    status.appendChild(
      helpList([
        ['已可玩', '移动采集、农业、畜牧全链路（买动物 → 喂食 → 清理 → 收蛋 → 出售）、建造 / 升级 / 拆除、背包出售与商店采购、昼夜 / 季节 / 天气、生态评分、存档读写；村庄面板列出十维幸福度、电网供需与停电名单、蓄水对日用量的缺口、村民名册（§27 §22 §19 §25）'],
        ['正在接入', '传送带与自动物流、灾害（干旱 / 洪水 / 火灾）、探索遗迹与洞穴；电力与水的具体数值要等 core 把 sources / brownout / demand / treatCapacity 填进快照，界面在此之前按"还没有"如实显示'],
        ['已知限制', '村民日程目前只到时段粒度（在家 / 上工 / 串门），同一时刻所有村民显示的是同一句话，看不到每个人各自走了哪条路（§25 个体行程待接入）'],
        ['设计原则', '每个系统都有数据 / 状态 / 交互 / 反馈，不做纯装饰 UI（§69）']
      ])
    );

    body.appendChild(touch);
    body.appendChild(pc);
    body.appendChild(loop);
    body.appendChild(status);
    return () => undefined;
  }
};

// ---------------------------------------------------------------------------

const PANEL_DEFS: Record<string, PanelDef> = {
  inventory: inventoryPanel,
  build: buildPanel,
  craft: craftPanel,
  // 畜牧 / 商店 / 设施详情（第二阶段，实现在 servicePanels.ts）
  ...SERVICE_PANELS,
  tech: techPanel,
  eco: ecoPanel,
  village: villagePanel,
  orders: ordersPanel,
  save: savePanel,
  help: helpPanel
};

export const PANEL_NAMES: string[] = Object.keys(PANEL_DEFS);

export interface PanelSystem {
  open(name: string): boolean;
  close(): void;
  current(): string | null;
  refresh(state: HUDStateSnapshot): void;
  destroy(): void;
}

export function createPanels(modalRoot: HTMLElement, ctx: PanelCtx): PanelSystem {
  const scrim = h('div', { class: 'scrim' });
  const title = h('span', { class: 'sheet-title' });
  const meta = h('span', { class: 'sheet-meta' });
  const closeBtn = h('button', { class: 'sheet-close', type: 'button', 'aria-label': '关闭面板' }) as HTMLButtonElement;
  closeBtn.appendChild(icon('close', 20));
  const bodyEl = h('div', { class: 'sheet-body scrollable' });
  const footEl = h('div', { class: 'sheet-foot' });
  const sheet = h(
    'div',
    { class: 'sheet', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'sheet-grab' }),
    h('div', { class: 'sheet-head' }, title, meta, closeBtn),
    bodyEl,
    footEl
  );

  modalRoot.appendChild(scrim);
  modalRoot.appendChild(sheet);

  let name: string | null = null;
  let refresh: Refresh | null = null;

  const system: PanelSystem = {
    open(target: string): boolean {
      const def = PANEL_DEFS[target];
      if (!def) return false;
      if (name === target) return true;
      name = target;
      setText(title, def.title);
      bodyEl.replaceChildren();
      footEl.replaceChildren();
      meta.textContent = '';
      refresh = def.build(bodyEl, footEl, meta, ctx);
      sheet.classList.add('open');
      scrim.classList.add('show');
      bodyEl.scrollTop = 0;
      return true;
    },
    close(): void {
      if (name === null) return;
      name = null;
      refresh = null;
      sheet.classList.remove('open');
      scrim.classList.remove('show');
    },
    current(): string | null {
      return name;
    },
    refresh(state: HUDStateSnapshot): void {
      if (name === null || refresh === null) return;
      refresh(state);
    },
    destroy(): void {
      scrim.removeEventListener('click', onScrim);
      closeBtn.removeEventListener('click', onClose);
      scrim.remove();
      sheet.remove();
      name = null;
      refresh = null;
    }
  };

  const onScrim = (event: Event): void => {
    event.preventDefault();
    system.close();
  };
  const onClose = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    system.close();
  };
  scrim.addEventListener('click', onScrim);
  closeBtn.addEventListener('click', onClose);

  return system;
}
