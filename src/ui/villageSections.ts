import type { EnergyView, HUDStateSnapshot, VillagerView } from './contract';
import type { PanelCtx } from './panelKit';
import { h, icon, num, one, setMeter, setText, syncKeyed, toneForRatio } from './render';
import { empty, kvGrid, section, tag } from './panelKit';

/**
 * 第三阶段新增的面册积木（§27 幸福度十维 / §22 电网 / §19 水循环 / §25 村民名册）。
 *
 * 四个区块都挂在「村庄」面板里：它们回答的是同一个问题——"我的村庄运转得怎么样"。
 * 不另开面板入口，是因为右缘竖条在横屏已经排到 68vw 上限，再加一颗会溢出（§40 入口数量克制）。
 *
 * 数据来源只有两处，全部真实：
 *   1. HUDStateSnapshot 的 happiness / energy / water（core 侧 SnapshotProjector 投影）
 *   2. host.listVillagers()（on-demand 接口，缓存策略见 makeRosterSection）
 * UI 不编默认值：数组为空 / 数值为 0 时按"新村庄"渲染诚实的空状态并说明怎样才能填满。
 */

export interface VillageSection {
  readonly el: HTMLElement;
  paint(state: HUDStateSnapshot): void;
}

/**
 * 契约注释把 dimensions.value 写成 0..1，而 weakest.value 是 core 里 Math.round(x*100)
 * 出来的 0..100 —— 同一个对象里两种单位。这里两种都吃，避免 UI 因单位差出一条假红线
 * （与 servicePanels.ts 的 asRatio 同一手法）。
 */
function asRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const v = value > 1 ? value / 100 : value;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 百分比文字：避免出现 "0.7" 这种系统味数字 */
function pctText(ratio: number): string {
  return String(Math.round(ratio * 100));
}

/** section() 造标题，再把 .num 的引用取出来，供每次刷新计数 */
function countedSection(title: string): { el: HTMLElement; count: HTMLElement } {
  const el = section(title, '—');
  const found = el.querySelector<HTMLElement>('.num');
  if (found) return { el, count: found };
  const made = h('span', { class: 'num', text: '—' });
  el.appendChild(made);
  return { el, count: made };
}

// ---------------------------------------------------------------------------
// §27 幸福度十维
// ---------------------------------------------------------------------------

interface DimItem {
  key: string;
  label: string;
  value: number;
  hint: string;
  /** 最弱的一维：排到队首 + 单独着色 + 一定带解释 */
  lead: boolean;
}

/** 低分项必须自己解释"为什么低、该去建什么"，否则玩家看完数字仍不知道动手方向（§69 反馈） */
const HINT_THRESHOLD = 0.6;

interface DimCard {
  el: HTMLElement;
  paint(item: DimItem): void;
}

function makeDimCard(): DimCard {
  const nm = h('span', { class: 'nm' });
  const badge = tag('最该动手', 'tag--off');
  const vl = h('span', { class: 'vl' });
  const meter = h('div', { class: 'meter' }, h('i'));
  const hint = h('span', { class: 'ds' });
  const el = h('div', { class: 'metric dim' }, h('div', { class: 'line' }, nm, badge, vl), meter, hint);

  return {
    el,
    paint(item) {
      const ratio = asRatio(item.value);
      setText(nm, item.label);
      setText(vl, pctText(ratio));
      setMeter(meter, ratio, toneForRatio(ratio));
      badge.hidden = !item.lead;
      const showHint = item.lead || ratio < HINT_THRESHOLD;
      hint.hidden = !showHint;
      if (showHint) setText(hint, item.hint);
      el.classList.toggle('dim--lead', item.lead);
    }
  };
}

/**
 * 十维排序后交给 syncKeyed：lead 标记写在数据里而不是靠 DOM 位置猜，
 * 因此"哪一维最弱"变化时只是同一个节点改了样式，不会整块重建。
 */
function dimItems(state: HUDStateSnapshot): DimItem[] {
  const dims = state.happiness.dimensions
    .map((d) => ({ key: d.key, label: d.label, value: asRatio(d.value), hint: d.hint }))
    .sort((a, b) => a.value - b.value);
  return dims.map((d, index) => ({ ...d, lead: index === 0 }));
}

export function makeHappinessSection(): VillageSection {
  const head = countedSection('幸福度 · 十维（§27）');
  const overallVl = h('span', { class: 'vl', text: '0/100' });
  const overallMeter = h('div', { class: 'meter' }, h('i'));
  const aggregate = h(
    'div',
    { class: 'metric' },
    h('div', { class: 'line' }, h('span', { class: 'nm', text: '全村综合幸福度' }), overallVl),
    overallMeter
  );
  const list = h('div', { class: 'sect two-col dim-grid' });
  const emptyBox = h('div');
  const el = h('div', { class: 'sect' }, head.el, aggregate, list, emptyBox);

  return {
    el,
    paint(state) {
      const overall = asRatio(state.happiness.overall);
      const weakest = state.happiness.weakest;
      setText(head.count, weakest ? `最拖后腿：${weakest.label}` : `${pctText(overall)} 分`);
      setText(overallVl, `${Math.round(state.happiness.overall)}/100`);
      setMeter(overallMeter, overall, toneForRatio(overall));

      const dims = dimItems(state);
      if (dims.length === 0) {
        syncKeyed<DimItem>(list, [], (item) => item.key, (item) => ({ el: h('div', { text: item.label }) }));
        aggregate.hidden = true;
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(
            empty('还没有幸福度明细：等村民住进来，村庄会按吃饭、住房、健康、安全等十项分别打分（§27）。')
          );
        }
        return;
      }
      aggregate.hidden = false;
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      syncKeyed<DimItem>(
        list,
        dims,
        (item) => item.key,
        (item) => {
          const card = makeDimCard();
          card.paint(item);
          return { el: card.el, update: (next) => card.paint(next) };
        }
      );
    }
  };
}

// ---------------------------------------------------------------------------
// §22 电网
// ---------------------------------------------------------------------------

const ENERGY_KEYS = ['produced', 'consumed', 'balance', 'renewable', 'storage'] as const;
type EnergyKey = (typeof ENERGY_KEYS)[number];
const ENERGY_LABEL: Record<EnergyKey, string> = {
  produced: '发电',
  consumed: '用电',
  balance: '结余',
  renewable: '可再生占比',
  storage: '储能'
};

function energyValue(key: EnergyKey, view: EnergyView | null): string {
  if (!view) return '—';
  const balance = view.produced - view.consumed;
  switch (key) {
    case 'produced':
      return `${one(view.produced)}/时`;
    case 'consumed':
      return `${one(view.consumed)}/时`;
    case 'balance':
      return `${balance >= 0 ? '+' : ''}${one(balance)}/时`;
    case 'renewable':
      return view.produced + view.consumed > 0 ? `${pctText(asRatio(view.renewableShare))}%` : '尚无电力';
    default:
      return view.capacity > 0 ? `${one(view.stored)}/${one(view.capacity)}` : `${one(view.stored)} · 无电池`;
  }
}

/** 同名电源（三块太阳能板）并成一行：村庄后期几十栋楼会把列表拉成一堵墙（§51 移动端） */
interface SourceAgg {
  name: string;
  count: number;
  rate: number;
  renewable: boolean;
  starving: number;
}

function aggregateSources(sources: EnergyView['sources']): SourceAgg[] {
  const out: SourceAgg[] = [];
  for (const source of sources) {
    const found = out.find((agg) => agg.name === source.name && agg.renewable === source.renewable);
    if (found) {
      found.count += 1;
      found.rate += source.rate;
      if (source.starving) found.starving += 1;
      continue;
    }
    out.push({
      name: source.name,
      count: 1,
      rate: source.rate,
      renewable: source.renewable,
      starving: source.starving ? 1 : 0
    });
  }
  return out.sort((a, b) => b.rate - a.rate || b.count - a.count);
}

/** "缺燃料"和"此刻没出力"对玩家是两件事：前者要马上补料，后者是自然规律（§21） */
function sourceStatus(agg: SourceAgg): { text: string; tone: string } {
  if (agg.starving > 0) {
    return { text: `燃料断供：${agg.starving}/${agg.count} 台要补燃料才会出力`, tone: 'tone-bad' };
  }
  if (agg.rate <= 0) {
    return agg.renewable
      ? { text: '此刻出力 0：可再生源要等太阳、风或水位到位', tone: 'tone-warn' }
      : { text: '此刻出力 0：这台机器现在没有被调度去发电', tone: 'tone-warn' };
  }
  return { text: `正在发电，每小时 ${one(agg.rate)} 单位`, tone: 'tone-good' };
}

function makeSourceRow(): { el: HTMLElement; paint(agg: SourceAgg): void } {
  const nm = h('span', { class: 'nm' });
  const status = h('span', { class: 'ds' });
  const kind = tag('');
  const rate = h('span', { class: 'cost' });
  const el = h(
    'div',
    { class: 'row row--static src' },
    h('div', { class: 'main' }, nm, status),
    h('div', { class: 'tail' }, kind, rate)
  );
  return {
    el,
    paint(agg) {
      setText(nm, agg.count > 1 ? `${agg.name} ×${agg.count}` : agg.name);
      const info = sourceStatus(agg);
      setText(status, info.text);
      status.className = `ds ${info.tone}`;
      setText(kind, agg.renewable ? '可再生' : '烧料');
      kind.className = `tag ${agg.renewable ? 'tag--product' : 'tag--stage'}`;
      setText(rate, `${one(agg.rate)} /时`);
      rate.classList.toggle('miss', agg.rate <= 0);
    }
  };
}

export function makeEnergySection(): VillageSection {
  const head = countedSection('电网 · 供需（§22）');
  const cards = h('div', { class: 'kvs' });
  const storeVl = h('span', { class: 'vl', text: '0' });
  const storeMeter = h('div', { class: 'meter' }, h('i'));
  const storeNote = h('span', { class: 'ds' });
  const storage = h(
    'div',
    { class: 'metric' },
    h('div', { class: 'line' }, h('span', { class: 'nm', text: '电池储能' }), storeVl),
    storeMeter,
    storeNote
  );

  const srcHead = countedSection('在网电源');
  const sources = h('div', { class: 'sect' });
  const srcEmpty = h('div');

  const outHead = countedSection('停电中的建筑');
  const brownout = h('div', { class: 'tagline brownout' });
  const outNote = h('span', { class: 'ds' });

  const el = h(
    'div',
    { class: 'sect' },
    head.el,
    cards,
    storage,
    srcHead.el,
    sources,
    srcEmpty,
    outHead.el,
    brownout,
    outNote
  );

  /**
   * kvGrid 复用节点时跑的是"第一次创建时登记的 update 闭包"，所以取值函数必须读
   * 一个跨帧可变的引用（与 ecoPanel 的 latest 同一写法），不能闭包捕获当帧快照，
   * 否则面板开着不动，五张卡会永远停在打开那一刻的数字。
   */
  let latest: HUDStateSnapshot | null = null;

  return {
    el,
    paint(state) {
      latest = state;
      const view = state.energy;
      const balance = view.produced - view.consumed;
      const noGrid = view.produced <= 0 && view.consumed <= 0;
      setText(head.count, noGrid ? '还没通电' : balance < -0.05 ? `缺 ${one(-balance)}/时` : '供得上');
      head.el.classList.toggle('is-tight', !noGrid && (balance < -0.05 || view.brownout.length > 0));

      kvGrid<EnergyKey>(
        cards,
        ENERGY_KEYS,
        (key) => ENERGY_LABEL[key] ?? key,
        (key) => energyValue(key, latest ? latest.energy : null)
      );

      const fill = view.capacity > 0 ? view.stored / view.capacity : 0;
      setMeter(storeMeter, asRatio(fill), 'energy');
      setText(storeVl, view.capacity > 0 ? `${one(view.stored)} / ${one(view.capacity)}` : one(view.stored));
      setText(
        storeNote,
        view.capacity > 0
          ? '发电盈余进电池，夜里与无风时段由它顶住（§21 储能）。'
          : noGrid
            ? '还没有储能：等装上电池组，白天多发的电才会留到夜里用（§21 储能电池）。'
            : '还没有电池组：发出来的电存不住，一到夜里就只能现用现发（§21 储能电池）。'
      );

      const list = aggregateSources(view.sources);
      setText(srcHead.count, list.length > 0 ? `${list.length} 类` : '无');
      syncKeyed<SourceAgg>(
        sources,
        list,
        (agg) => agg.name,
        (agg) => {
          const row = makeSourceRow();
          row.paint(agg);
          return { el: row.el, update: (next) => row.paint(next) };
        }
      );
      sources.hidden = list.length === 0;
      if (list.length === 0) {
        if (srcEmpty.childElementCount === 0) {
          srcEmpty.appendChild(
            empty(
              view.consumed > 0
                ? '有建筑在用电，但村里还没有任何发电设施：先建风机 / 太阳能板 / 生物质电厂，否则耗电设施会整小时停产（§21）。'
                : '还没有发电设施，也没有建筑在耗电：装上水塔、温室、畜舍自动设备或加工厂之后，这里会逐类显示电源的实时出力（§21）。'
            )
          );
        }
      } else if (srcEmpty.childElementCount > 0) {
        srcEmpty.replaceChildren();
      }

      const names = view.brownout;
      setText(outHead.count, `${names.length} 座`);
      // 同名建筑（两间一样的鸡舍）会重复出现在名单里，所以键必须带序号：
      // 只按名字做键的话 syncKeyed 会把第二座复用成第一颗标签，名单看起来比真实数少
      syncKeyed<string>(
        brownout,
        names,
        (name, index) => `${index}:${name}`,
        (name) => ({ el: tag(name, 'tag--off') })
      );
      brownout.hidden = names.length === 0;
      setText(
        outNote,
        names.length > 0
          ? '这些建筑此刻没有电，这一小时不会有产出（§22 限电优先保生活与生态）：补燃料，或减少同时开工的耗电设施。'
          : view.produced + view.consumed > 0
            ? '在网建筑都有电。'
            : '还没有建筑断电：等耗电设施多起来而电力供不上时，名单会出现在这里。'
      );
    }
  };
}

// ---------------------------------------------------------------------------
// §19 水循环
// ---------------------------------------------------------------------------

const WATER_KEYS = ['reservoir', 'clean', 'waste', 'demand', 'treat', 'can'] as const;
type WaterKey = (typeof WATER_KEYS)[number];
const WATER_LABEL: Record<WaterKey, string> = {
  reservoir: '蓄水库',
  clean: '净水',
  waste: '污水',
  demand: '每日计划用水',
  treat: '每日可净化',
  can: '水壶'
};

function waterValue(key: WaterKey, state: HUDStateSnapshot | null): string {
  if (!state) return '—';
  const view = state.water;
  switch (key) {
    case 'reservoir':
      return num(view.reservoir);
    case 'clean':
      return num(view.clean);
    case 'waste':
      return num(view.waste);
    case 'demand':
      return view.demand > 0 ? `${one(view.demand)}/日` : '暂无固定用水';
    case 'treat':
      return view.treatCapacity > 0 ? `${one(view.treatCapacity)}/日` : '还没有';
    default:
      return `${Math.round(asRatio(view.can) * 100)}%`;
  }
}

export function makeWaterSection(): VillageSection {
  const head = countedSection('水循环 · 供需（§19）');
  const cards = h('div', { class: 'kvs' });
  const coverVl = h('span', { class: 'vl', text: '—' });
  const coverMeter = h('div', { class: 'meter' }, h('i'));
  const coverNote = h('span', { class: 'ds' });
  const cover = h(
    'div',
    { class: 'metric' },
    h('div', { class: 'line' }, h('span', { class: 'nm', text: '蓄水还能顶几天用量' }), coverVl),
    coverMeter,
    coverNote
  );

  const treatVl = h('span', { class: 'vl', text: '0' });
  const treatMeter = h('div', { class: 'meter' }, h('i'));
  const treatNote = h('span', { class: 'ds' });
  const treat = h(
    'div',
    { class: 'metric' },
    h('div', { class: 'line' }, h('span', { class: 'nm', text: '污水净化回路' }), treatVl),
    treatMeter,
    treatNote
  );

  const el = h('div', { class: 'sect' }, head.el, cards, cover, treat);

  let latest: HUDStateSnapshot | null = null;

  return {
    el,
    paint(state) {
      latest = state;
      const view = state.water;
      kvGrid<WaterKey>(
        cards,
        WATER_KEYS,
        (key) => WATER_LABEL[key] ?? key,
        (key) => waterValue(key, latest)
      );

      if (view.demand <= 0) {
        setText(head.count, '无固定用水');
        head.el.classList.remove('is-tight');
        setText(coverVl, '—');
        setMeter(coverMeter, 1, 'water');
        setText(
          coverNote,
          '眼下没有建筑每天抽水：装好水塔、温室、畜舍自动设备或加工厂后，这里会按日用量倒推蓄水还能撑几天。'
        );
      } else {
        const days = view.reservoir / view.demand;
        const ratio = days > 3 ? 1 : days / 3;
        setText(head.count, `日耗 ${one(view.demand)}`);
        head.el.classList.toggle('is-tight', days < 1);
        setText(coverVl, days < 1 ? '撑不过明天' : `约 ${one(days)} 天`);
        setMeter(coverMeter, ratio, toneForRatio(ratio));
        setText(
          coverNote,
          days < 1
            ? `蓄水库已经低于明天的用量（蓄 ${one(view.reservoir)} · 日用 ${one(view.demand)}）：等雨、扩容，或先停掉一部分灌溉（§19）。`
            : days < 3
              ? `按现在的用水只够 ${one(days)} 天：趁雨季把蓄水池和雨水收集补上（§19 降雨 → 蓄水 → 灌溉）。`
              : `蓄水足够 ${one(days)} 天用量，短期没有断供风险（§19）。`
        );
      }

      const share = view.waste > 0 ? view.treatCapacity / view.waste : view.treatCapacity > 0 ? 1 : 0;
      setText(treatVl, view.treatCapacity > 0 ? `${one(view.treatCapacity)} / 日` : '0');
      setMeter(treatMeter, asRatio(share), 'water');
      setText(
        treatNote,
        view.treatCapacity <= 0
          ? view.waste > 0
            ? `村里积了 ${num(view.waste)} 污水却没人处理：建污水处理厂或人工湿地，才能把它变回灌溉用水（§19）。`
            : '还没有污水处理能力：目前也没积累污水，一旦畜舍与加工厂开始排水，这里会先提示缺口（§19）。'
          : view.waste > 0
            ? `每天可回收 ${one(view.treatCapacity)}，当前污水 ${num(view.waste)}：净化后的水回到蓄水库再用（§20 水循环）。`
            : `每天可回收 ${one(view.treatCapacity)}，眼下污水池是空的（§19 污水 → 净化 → 灌溉）。`
      );
    }
  };
}

// ---------------------------------------------------------------------------
// §25 村民名册
// ---------------------------------------------------------------------------

function makeVillagerRow(): { el: HTMLElement; paint(v: VillagerView): void } {
  const nm = h('span', { class: 'nm' });
  const activity = h('span', { class: 'ds' });
  const home = tag('');
  const work = tag('');
  const shift = tag('');
  const meter = h('div', { class: 'meter' }, h('i'));
  const vl = h('span', { class: 'sb-v' });
  const tail = h('div', { class: 'v-happy' }, icon('smile', 14), meter, vl);
  const el = h(
    'div',
    { class: 'row row--static villager' },
    h('div', { class: 'main' }, nm, activity, h('div', { class: 'tagline' }, home, work, shift)),
    tail
  );

  return {
    el,
    paint(v) {
      const ratio = asRatio(v.happiness);
      setText(nm, `${v.name} · ${v.job}`);
      setText(activity, v.activity);
      setText(home, v.homeName ? `家住 ${v.homeName}` : '还没有床位');
      home.className = `tag ${v.homeName ? '' : 'tag--off'}`.trim();
      setText(work, v.workName ? `在 ${v.workName} 做工` : '待业');
      work.className = `tag ${v.workName ? '' : 'tag--off'}`.trim();
      setText(shift, v.onShift ? '此刻在岗' : '此刻不在岗');
      shift.className = `tag ${v.onShift ? 'tag--ok' : ''}`.trim();
      setMeter(meter, ratio, toneForRatio(ratio));
      setText(vl, pctText(ratio));
    }
  };
}

export function makeRosterSection(ctx: PanelCtx): VillageSection {
  const head = countedSection('村民名册（§25）');
  const list = h('div', { class: 'sect' });
  const emptyBox = h('div');
  const el = h('div', { class: 'sect' }, head.el, list, emptyBox);

  /**
   * listVillagers() 是 on-demand 的 host 调用，不在每帧快照里。名册只可能因为这四种
   * 情况改变，所以按它们做缓存键，其余刷新一律复用缓存：
   *   population 变（新村民/离开）· clock.hour 变（日程换时段）
   *   clock.day 变（个人幸福度按日结算）· buildings 变（住所/工作地的名字）
   * 面板每次打开都重新 build()，缓存随之作废，因此不存在"开着面板看不到新人"。
   */
  let cache: VillagerView[] | null = null;
  let cacheKey = '';

  const fetch = (state: HUDStateSnapshot): VillagerView[] => {
    const key = `${state.population}|${state.clock.day}|${state.clock.hour}|${state.eco.buildings}`;
    if (cache !== null && key === cacheKey) return cache;
    cacheKey = key;
    try {
      cache = ctx.host().listVillagers();
    } catch {
      cache = [];
    }
    return cache;
  };

  return {
    el,
    paint(state) {
      const roster = fetch(state);
      const onShift = roster.filter((v) => v.onShift).length;
      setText(head.count, roster.length > 0 ? `${onShift}/${roster.length} 在岗` : '无人');

      syncKeyed<VillagerView>(
        list,
        roster,
        (v) => v.id,
        (v) => {
          const row = makeVillagerRow();
          row.paint(v);
          return { el: row.el, update: (next) => row.paint(next) };
        }
      );
      list.hidden = roster.length === 0;

      if (roster.length === 0) {
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(
            empty(
              state.population > 0
                ? `村庄记着 ${state.population} 人口，但名册一个名字都列不出来：姓名/职业/日程没有同步进 listVillagers()，这是数据缺口，不等于村里没人。`
                : '还没有村民：先造住宅给出床位，再保证吃饭、饮水、能源与幸福度，人才会迁进来（§26 人口）。'
            )
          );
        }
      } else if (emptyBox.childElementCount > 0) {
        emptyBox.replaceChildren();
      }
    }
  };
}
