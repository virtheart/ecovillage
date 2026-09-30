import type {
  AnimalOption,
  BuildingInfoView,
  HUDHost,
  HUDStateSnapshot,
  ItemStack,
  OwnedAnimalView,
  ShopItemOption
} from './contract';
import {
  animalStageLabel,
  buildingJumps,
  feedRank,
  h,
  itemCategoryLabel,
  itemCategoryRank,
  itemGlyph,
  itemLabel,
  looksLikeFeed,
  num,
  one,
  setText,
  syncKeyed,
  toneForInverse,
  toneForRatio
} from './render';
import {
  type PanelCtx,
  type PanelDef,
  empty,
  groupHead,
  iconButton,
  kvGrid,
  makeArmButton,
  makeStatBar,
  makeStepper,
  pushButton,
  section,
  softButton,
  tag,
  writeCosts
} from './panelKit';

/**
 * 第二阶段新增面板：畜牧（§14-§15）/ 商店（§28）/ 设施详情（§23）。
 *
 * 只做"把已有系统接到界面"这一件事：
 *   畜牧 → host.listAnimalOptions / buyAnimal / sellAnimal / feedCoop / cleanCoop
 *   商店 → host.listShopOptions / buyItem
 *   设施 → host.nearbyBuildingInfo / upgradeBuilding / removeBuilding
 * 所有条目都来自 host.list*() 与 HUDStateSnapshot，UI 不写任何假数据。
 */

// ---------------------------------------------------------------------------
// 契约缺口的前向兼容读取（已写进交接报告，等 lead 在 core 侧补齐；缺失时按钮
// 只给出真实原因，不伪造结果）
//   1. 畜舍清单：契约只有 nearbyBuildingInfo()（单栋），所以畜牧面板一次只能管理
//      玩家脚下的那栋。lead 补 listLivestockBuildings() 后本面板自动变成多分组。
//   2. 从建筑取出产出：契约里只有 storeItem()（背包 → 建筑），没有反向接口。
//      lead 补 collectOutput(buildingId) 或 takeItem(...) 后即可在面板里收蛋。
//   3. 畜舍清洁度：BuildingInfoView 没有 filth/cleanliness 字段，缺失时不显示，
//      有就显示（§14 清洁度影响心情与产蛋）。
// ---------------------------------------------------------------------------

interface HostExtras {
  listLivestockBuildings?(): BuildingInfoView[];
  listBuildingInfos?(): BuildingInfoView[];
  collectOutput?(buildingId: string): void;
  takeItem?(buildingId: string, itemId: string, count: number): void;
  /** 畜舍常驻饲料槽（lead 本轮新增；契约落地后 UI 自动切到这里） */
  setFeedSlot?(buildingId: string, itemId: string): void;
}

interface CleanlinessHint {
  cleanliness?: number;
  filth?: number;
}

function extras(host: HUDHost): HostExtras {
  return host as HUDHost & HostExtras;
}

function isLivestockBuilding(info: BuildingInfoView): boolean {
  if (info.animals.length > 0) return true;
  if (typeof info.capacityLabel === 'string' && info.capacityLabel !== '') return true;
  return buildingJumps(info.defId, info.name).some((jump) => jump.panel === 'livestock');
}

/** 畜舍 0-1 清洁度：契约没有该字段时返回 null（宁可少显示，也不猜） */
function cleanlinessOf(info: BuildingInfoView): number | null {
  const hint = info as BuildingInfoView & CleanlinessHint;
  if (typeof hint.cleanliness === 'number') return asRatio(hint.cleanliness);
  if (typeof hint.filth === 'number') return asRatio(1 - asRatio(hint.filth));
  return null;
}

/**
 * core 的 OwnedAnimalView 用 0-100 表达健康/饥饿/心情（Math.round(x*100)），
 * 但契约注释写的是 0..1；这里两种都吃，避免 UI 因单位差出一条假红线。
 */
function asRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value > 1 ? value / 100 : value;
}

function percentText(value: number): string {
  return String(Math.round(asRatio(value) * 100));
}

function livestockBuildings(ctx: PanelCtx): { list: BuildingInfoView[]; multiSource: boolean } {
  const host = extras(ctx.host());
  try {
    const all = host.listLivestockBuildings?.() ?? host.listBuildingInfos?.();
    if (all && all.length > 0) return { list: all.filter(isLivestockBuilding), multiSource: true };
    if (all) return { list: [], multiSource: true };
  } catch {
    /* 尚未实现：退回脚下建筑 */
  }
  try {
    const near = ctx.host().nearbyBuildingInfo();
    return { list: near && isLivestockBuilding(near) ? [near] : [], multiSource: false };
  } catch {
    return { list: [], multiSource: false };
  }
}

function buyReason(option: AnimalOption, gold: number): string {
  if (typeof option.reason === 'string' && option.reason.trim() !== '') return option.reason;
  if (!option.affordable) return `金币不足：${option.name} 要 ${num(option.price)} 金，当前 ${num(gold)}`;
  return `${option.name}：没有可入住的畜舍，先造一间（§23 农业设施）`;
}

/**
 * core 的 capacityLabel 形如 "鸡 2/8" / "库存槽 3/20" / "床位 4/6"，
 * 已经把数量算进去了；带斜杠就原样显示，不要再拼一次数字。
 */
function occupancyLabel(info: BuildingInfoView): string {
  const label = info.capacityLabel;
  if (!label) return `${info.animals.length} 只`;
  if (label.includes('/')) return label;
  return `${info.animals.length}/${label}`;
}

// ---------------------------------------------------------------------------
// 共用小组件
// ---------------------------------------------------------------------------

function fillChips(host: HTMLElement, entries: { itemId: string; label: string; count: number }[]): void {
  const parts: Node[] = [];
  for (const entry of entries) {
    parts.push(h('span', { class: 'cost', text: `${entry.label || itemLabel(entry.itemId)} ×${entry.count}` }));
  }
  host.replaceChildren(...parts);
}

function feedCandidates(inventory: ItemStack[]): ItemStack[] {
  const usable = inventory.filter((stack) => stack.count > 0);
  const feed = usable.filter((stack) => looksLikeFeed(stack.itemId)).sort((a, b) => feedRank(a.itemId) - feedRank(b.itemId));
  const rest = usable.filter((stack) => !looksLikeFeed(stack.itemId));
  return [...feed, ...rest].slice(0, 10);
}

/** 一只动物的真实状态行（§69：必须看得到阶段/健康/饥饿/心情/产出倒计时） */
function makeAnimalRow(animal: OwnedAnimalView, ctx: PanelCtx, buildingName: string): {
  el: HTMLElement;
  update: (next: OwnedAnimalView) => void;
} {
  const nm = h('span', { class: 'nm', text: animal.name });
  const stage = tag(animalStageLabel(animal.stage), 'tag--stage');
  const produce = h('span', { class: 'ds' });
  const health = makeStatBar('健康');
  const hunger = makeStatBar('饥饿');
  const mood = makeStatBar('心情');
  const bars = h('div', { class: 'bars' }, health.el, hunger.el, mood.el);
  const sell = makeArmButton('出售', '再点确认', () => {
    ctx.host().sellAnimal(animal.id);
    ctx.toast(`已出售 ${animal.name}（活畜按健康度折价，不可撤销）`, 'warn');
    ctx.invalidate();
  });
  const el = h(
    'div',
    { class: 'row animal', 'data-animal-inst': animal.id },
    h('div', { class: 'a-head' }, h('div', { class: 'main' }, nm, h('div', { class: 'tagline' }, stage, produce)), sell.el),
    bars
  );

  const paint = (a: OwnedAnimalView): void => {
    setText(nm, a.name);
    setText(stage, animalStageLabel(a.stage));
    setText(produce, !a.alive ? '已离开畜群' : a.produceIn <= 0 ? '现在可产出' : `${Math.max(0, Math.ceil(a.produceIn))} 天后产出`);
    health.set(asRatio(a.health), percentText(a.health), toneForRatio(asRatio(a.health)));
    hunger.set(asRatio(a.hunger), percentText(a.hunger), toneForInverse(asRatio(a.hunger)));
    mood.set(asRatio(a.mood), percentText(a.mood), toneForRatio(asRatio(a.mood)));
    sell.setEnabled(a.alive);
    el.classList.toggle('poor', !a.alive);
    el.setAttribute('title', `${buildingName} · ${a.name}`);
  };
  paint(animal);
  return { el, update: paint };
}

// ---------------------------------------------------------------------------
// 畜牧
// ---------------------------------------------------------------------------

const livestockPanel: PanelDef = {
  title: '畜牧',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;

    body.appendChild(section('可购买的动物'));
    const market = h('div', { class: 'sect' });
    const marketEmpty = h('div');
    body.appendChild(market);
    body.appendChild(marketEmpty);

    body.appendChild(section('畜舍与畜群'));
    const scopeNote = h('div', { class: 'ds' });
    const coops = h('div', { class: 'sect' });
    const coopEmpty = h('div');
    body.appendChild(scopeNote);
    body.appendChild(coops);
    body.appendChild(coopEmpty);

    foot.appendChild(h('span', { class: 'ds', text: '喂食→产蛋→粪便→堆肥→农田，是同一循环（§20）。' }));
    foot.appendChild(pushButton('建造畜舍', 'ghost sm', () => ctx.openPanel('build')));
    foot.appendChild(pushButton('买饲料', 'sm', () => ctx.openPanel('shop')));

    const purchase = (animalId: string): void => {
      let option: AnimalOption | undefined;
      try {
        option = ctx.host().listAnimalOptions().find((o) => o.animalId === animalId);
      } catch {
        option = undefined;
      }
      if (!option) {
        ctx.toast('这条活畜报价已经下架，重新打开面板刷新', 'warn');
        return;
      }
      if (!option.canBuy) {
        ctx.toast(buyReason(option, latest?.gold ?? 0), 'warn');
        return;
      }
      ctx.host().buyAnimal(option.animalId, option.homeBuildingId);
      ctx.toast(`已购入 ${option.name}${option.homeLabel ? ` · 入住${option.homeLabel}` : ' · 就近散养'}`, 'good');
      ctx.invalidate();
    };

    return (state) => {
      latest = state;

      let options: AnimalOption[] = [];
      try {
        options = ctx.host().listAnimalOptions();
      } catch {
        options = [];
      }
      const buyable = options.filter((o) => o.canBuy).length;
      setText(meta, `在售物种 ${options.length} · 现在可买 ${buyable} · 金币 ${num(state.gold)}`);

      if (options.length === 0) {
        syncKeyed<AnimalOption>(market, [], () => 'none', () => ({ el: h('div') }));
        if (marketEmpty.childElementCount === 0) {
          marketEmpty.appendChild(empty('暂时没有活畜货源：商店补货与畜群繁殖（§15）都会让这里出现新的物种。'));
        }
      } else if (marketEmpty.childElementCount > 0) {
        marketEmpty.replaceChildren();
      }

      syncKeyed<AnimalOption>(market, options, (o) => o.animalId, (option) => {
        const id = option.animalId;
        const nm = h('span', { class: 'nm', text: option.name });
        const ds = h('span', { class: 'ds', text: option.description });
        const productTag = tag(option.productLabel, 'tag--product');
        const homeTag = tag('');
        const stage = h('span', { class: 'stage' });
        const price = h('span', { class: 'cost' });
        const buy = softButton('买入', 'sm', () => purchase(id));
        const el = h(
          'div',
          { class: 'row', 'data-animal': id },
          h('div', { class: 'main' }, nm, ds, h('div', { class: 'tagline' }, productTag, homeTag)),
          h('div', { class: 'tail' }, stage, price, buy)
        );

        const paint = (next: AnimalOption): void => {
          setText(nm, next.name);
          setText(ds, next.description);
          setText(productTag, next.productLabel);
          setText(homeTag, next.homeLabel ? `入住：${next.homeLabel}` : '需要畜舍');
          homeTag.classList.toggle('tag--off', next.homeBuildingId === null);
          setText(stage, next.canBuy ? '可买入' : '暂不可买');
          stage.className = next.canBuy ? 'stage avail' : 'stage';
          setText(price, `${num(next.price)} 金`);
          price.classList.toggle('miss', !next.affordable);
          buy.classList.toggle('dim', !next.canBuy);
          // 灰掉但还能点：点它会 toast 出真实原因（移动端不能出现无声禁用）
          setText(buy, next.canBuy ? '买入' : '为何不能买');
        };
        paint(option);
        return { el, update: paint };
      });

      const { list: groups, multiSource } = livestockBuildings(ctx);
      setText(
        scopeNote,
        multiSource
          ? '下面是村里所有能养动物的设施。'
          : '站在畜舍旁边即可管理这一栋（契约目前只提供脚下建筑，见交接报告）。'
      );
      scopeNote.hidden = groups.length > 0;

      if (groups.length === 0) {
        if (coopEmpty.childElementCount === 0) {
          coopEmpty.appendChild(
            empty('还没有畜舍：造好鸡舍 / 畜栏 / 鱼塘后，从上面买入动物，蛋奶羊毛会堆进设施库存（§14）。')
          );
        }
      } else if (coopEmpty.childElementCount > 0) {
        coopEmpty.replaceChildren();
      }

      syncKeyed<BuildingInfoView>(coops, groups, (info) => info.id, (info) => {
        const id = info.id;
        const head = groupHead(info.name, 'chicken');
        let snapshot: BuildingInfoView = info;
        const selection: { feed: string | null } = { feed: null };

        const animals = h('div', { class: 'sect' });
        const animalsEmpty = h('div');
        const cleanliness = makeStatBar('清洁度');
        cleanliness.el.hidden = true;

        const stockLabel = h('span', { class: 'ds' });
        const stockChips = h('div', { class: 'costs' });
        const feedHost = h('div', { class: 'chips chip-scroll scrollable' });
        const feedHint = h('span', { class: 'ds' });
        const stepper = makeStepper(10, 1, 99);

        const collect = (): void => {
          const host = extras(ctx.host());
          if (typeof host.collectOutput === 'function') {
            host.collectOutput(id);
            ctx.toast(`已收取 ${snapshot.name} 的产出`, 'good');
            ctx.invalidate();
            return;
          }
          if (typeof host.takeItem === 'function') {
            if (snapshot.stock.length === 0) {
              ctx.toast(`${snapshot.name} 的库存是空的`, 'info');
              return;
            }
            for (const entry of snapshot.stock) host.takeItem(id, entry.itemId, entry.count);
            ctx.toast(`已取出 ${snapshot.name} 的库存`, 'good');
            ctx.invalidate();
            return;
          }
          ctx.toast(`走到 ${snapshot.name} 旁边按动作键收取产出（面板收取接口待接入）`, 'warn');
        };

        const feed = (): void => {
          const itemId = selection.feed;
          if (!itemId) {
            ctx.toast('先点选一种饲料', 'warn');
            return;
          }
          const stack = latest?.inventory.find((s) => s.itemId === itemId);
          if (!stack || stack.count <= 0) {
            ctx.toast(`${itemLabel(itemId)}：背包里没有，去商店补货或先收获`, 'bad');
            return;
          }
          const count = Math.min(stepper.value(), stack.count);
          ctx.host().feedCoop(id, itemId, count);
          ctx.toast(`已投喂 ${itemLabel(itemId)} ×${count}`, 'good');
          ctx.invalidate();
        };

        const cleanBtn = iconButton('清理', 'shovel', 'sm ghost', () => {
          ctx.host().cleanCoop(id);
          ctx.toast(`正在清理 ${snapshot.name}：粪便进堆肥池（§20）`, 'info');
          ctx.invalidate();
        });
        const collectBtn = iconButton('收取产出', 'egg', 'sm', collect);
        const feedBtn = pushButton('投喂', 'sm', feed);
        const feedTitle = h('span', { class: 'ds', text: '饲料' });

        const el = h(
          'div',
          { class: 'group', 'data-building': id },
          head.el,
          cleanliness.el,
          animals,
          animalsEmpty,
          h('div', { class: 'tagline' }, stockLabel, stockChips),
          h('div', { class: 'chips' }, cleanBtn, collectBtn),
          h(
            'div',
            { class: 'feed-row' },
            feedTitle,
            feedHost,
            feedHint,
            h('div', { class: 'feed-go' }, stepper.el, feedBtn)
          )
        );

        const paint = (next: BuildingInfoView): void => {
          snapshot = next;
          setText(head.label, next.name);
          setText(head.count, occupancyLabel(next));

          const clean = cleanlinessOf(next);
          cleanliness.el.hidden = clean === null;
          if (clean !== null) {
            cleanliness.set(clean, `${Math.round(clean * 100)}`, toneForRatio(clean));
          }

          syncKeyed<OwnedAnimalView>(animals, next.animals, (a) => a.id, (a) => makeAnimalRow(a, ctx, next.name));
          animals.hidden = next.animals.length === 0;
          if (next.animals.length === 0) {
            if (animalsEmpty.childElementCount === 0) {
              animalsEmpty.appendChild(empty(`空舍：从上面买入动物，${next.name} 才会开始产蛋/产奶/产毛。`));
            }
          } else if (animalsEmpty.childElementCount > 0) {
            animalsEmpty.replaceChildren();
          }

          setText(stockLabel, next.stock.length > 0 ? '舍内库存' : '舍内暂无库存');
          fillChips(stockChips, next.stock);

          const candidates = feedCandidates(latest?.inventory ?? []);
          const slotCapable = typeof extras(ctx.host()).setFeedSlot === 'function';
          setText(feedTitle, slotCapable ? '饲料槽（点一种即设定，每日自动从仓库/背包取）' : '饲料（点选一种，再步进数量存入）');
          setText(feedBtn, slotCapable ? `存入 ${stepper.value()} 份` : '投喂');
          if (selection.feed !== null && !candidates.some((s) => s.itemId === selection.feed)) selection.feed = null;
          if (selection.feed === null) selection.feed = candidates[0]?.itemId ?? null;
          syncKeyed<ItemStack>(feedHost, candidates, (s) => s.itemId, (stack) => {
            const itemId = stack.itemId;
            const count = h('span', { class: 'chip-ct' });
            const chip = h(
              'button',
              { class: 'chip chip-feed', type: 'button', 'data-item': itemId },
              h('span', { class: 'glyph', text: itemGlyph(itemId) }),
              h('span', { class: 'chip-nm', text: itemLabel(itemId) }),
              count
            );
            chip.addEventListener('click', (event: Event) => {
              event.preventDefault();
              event.stopPropagation();
              selection.feed = itemId;
              // lead 已把"常驻饲料槽"做成 setFeedSlot：点选即设定，每日自动从仓库/背包取料
              const host = extras(ctx.host());
              if (typeof host.setFeedSlot === 'function') {
                host.setFeedSlot(id, itemId);
                ctx.toast(`已把 ${itemLabel(itemId)} 设为 ${snapshot.name} 的饲料`, 'good');
              }
              ctx.invalidate();
            });
            return {
              el: chip,
              update: (item) => {
                setText(count, `×${item.count}`);
                chip.classList.toggle('on', selection.feed === item.itemId);
              }
            };
          });
          // 提示词放在 feedHost 之外（syncKeyed 独占它管理的子节点）
          feedHint.hidden = candidates.length > 0;
          if (candidates.length === 0) {
            setText(feedHint, '背包里没有可喂的东西：去商店买玉米、小麦，或先收获谷物（§14 鸡吃谷物才产蛋）。');
          }

          const held = selection.feed ? (latest?.inventory.find((s) => s.itemId === selection.feed)?.count ?? 0) : 0;
          stepper.setMax(Math.max(1, held));
          feedBtn.classList.toggle('dim', selection.feed === null || held <= 0);
          collectBtn.classList.toggle('dim', next.stock.length === 0);
        };
        paint(info);
        return { el, update: paint };
      });
    };
  }
};

// ---------------------------------------------------------------------------
// 商店（§28）
// ---------------------------------------------------------------------------

const shopPanel: PanelDef = {
  title: '商店',
  build(body, foot, meta, ctx) {
    let latest: HUDStateSnapshot | null = null;
    const list = h('div', { class: 'sect' });
    const emptyBox = h('div');
    body.appendChild(list);
    body.appendChild(emptyBox);
    foot.appendChild(h('span', { class: 'ds', text: '价格随供给浮动（§28）：村里缺货就涨，滞销就跌。' }));
    foot.appendChild(pushButton('背包出售', 'ghost sm', () => ctx.openPanel('inventory')));

    const buy = (itemId: string, count: number): void => {
      let option: ShopItemOption | undefined;
      try {
        option = ctx.host().listShopOptions().find((s) => s.itemId === itemId);
      } catch {
        option = undefined;
      }
      if (!option) {
        ctx.toast('货架上已经没有这件商品', 'warn');
        return;
      }
      const total = option.price * count;
      const gold = latest?.gold ?? 0;
      if (!option.affordable || gold < total) {
        ctx.toast(`金币不足：${option.name} ×${count} 要 ${num(total)} 金，当前 ${num(gold)}`, 'bad');
        return;
      }
      ctx.host().buyItem(itemId, count);
      ctx.toast(`已买入 ${option.name} ×${count}，花费 ${num(total)} 金`, 'good');
      ctx.invalidate();
    };

    return (state) => {
      latest = state;
      let options: ShopItemOption[] = [];
      try {
        options = ctx.host().listShopOptions();
      } catch {
        options = [];
      }
      setText(meta, `货架 ${options.length} 件 · 单件买得起 ${options.filter((s) => s.affordable).length} · 金币 ${num(state.gold)}`);

      if (options.length === 0) {
        syncKeyed<[string, ShopItemOption[]]>(list, [], () => 'none', () => ({ el: h('div') }));
        if (emptyBox.childElementCount === 0) {
          emptyBox.appendChild(empty('商店还没有货架：建造商店 / 市场摊位后才会出售种子、工具与材料（§23 公共设施）。'));
        }
        return;
      }
      if (emptyBox.childElementCount > 0) emptyBox.replaceChildren();

      const groups = new Map<string, ShopItemOption[]>();
      for (const option of options) {
        const bucket = groups.get(option.category);
        if (bucket) bucket.push(option);
        else groups.set(option.category, [option]);
      }
      const ordered = [...groups.entries()].sort((a, b) => {
        const rank = itemCategoryRank(a[0]) - itemCategoryRank(b[0]);
        return rank !== 0 ? rank : a[0].localeCompare(b[0]);
      });

      syncKeyed<[string, ShopItemOption[]]>(list, ordered, (entry) => entry[0], (entry) => {
        const head = groupHead(itemCategoryLabel(entry[0]), 'shop');
        const rows = h('div', { class: 'sect' });
        const el = h('div', { class: 'sect' }, head.el, rows);
        const paint = (items: ShopItemOption[]): void => {
          setText(head.count, `${items.length}`);
          syncKeyed<ShopItemOption>(rows, items, (s) => s.itemId, (item) => {
            const id = item.itemId;
            const nm = h('span', { class: 'nm', text: item.name });
            const owned = h('span', { class: 'ds' });
            const stage = h('span', { class: 'stage' });
            const price = h('span', { class: 'cost' });
            const one1 = pushButton('买 1', 'sm', () => buy(id, 1));
            const ten = pushButton('买 10', 'sm ghost', () => buy(id, 10));
            const row = h(
              'div',
              { class: 'row shop', 'data-item': id },
              h('span', { class: 'glyph', text: itemGlyph(id) }),
              h('div', { class: 'main' }, nm, owned),
              h('div', { class: 'tail' }, stage, price),
              h('div', { class: 'chips' }, one1, ten)
            );
            const refresh = (next: ShopItemOption): void => {
              setText(nm, next.name);
              setText(owned, `持有 ${num(next.owned)} · ${itemCategoryLabel(next.category)}`);
              setText(stage, next.affordable ? '有货' : '钱不够');
              stage.className = next.affordable ? 'stage avail' : 'stage';
              setText(price, `${num(next.price)} 金/件`);
              price.classList.toggle('miss', !next.affordable);
              one1.classList.toggle('dim', !next.affordable);
              ten.classList.toggle('dim', !next.affordable || (latest?.gold ?? 0) < next.price * 10);
            };
            refresh(item);
            return { el: row, update: refresh };
          });
        };
        paint(entry[1]);
        return { el, update: (next) => paint(next[1]) };
      });
    };
  }
};

// ---------------------------------------------------------------------------
// 设施详情（§23）
// ---------------------------------------------------------------------------

const BUILD_KEYS = ['level', 'energy', 'water', 'workers', 'capacity', 'power'] as const;
type BuildKey = (typeof BUILD_KEYS)[number];
const BUILD_LABEL: Record<BuildKey, string> = {
  level: '等级',
  energy: '耗电',
  water: '耗水',
  workers: '雇员',
  capacity: '容量',
  power: '通电'
};

function buildValue(key: BuildKey, info: BuildingInfoView): string {
  switch (key) {
    case 'level':
      return `Lv.${info.level}`;
    case 'energy':
      return info.needsPower ? `${one(info.energyUse)} 单位` : '不用电';
    case 'water':
      return info.waterUse > 0 ? `${one(info.waterUse)} /日` : '不用水';
    case 'workers':
      return info.workers > 0 ? `${info.workers} 人` : '无需雇员';
    case 'capacity':
      return info.capacityLabel ?? '不存货';
    default:
      return info.needsPower ? (info.powered ? '通电中' : '缺电停摆') : '免电';
  }
}

const buildingPanel: PanelDef = {
  title: '设施详情',
  build(body, foot, meta, ctx) {
    const lvTag = tag('');
    const powerTag = tag('');
    // §22 电网：这栋的电到底是哪座电源给的；core 给不出（null）时整颗标签不占位
    const sourceTag = tag('', 'tag--stage');
    sourceTag.hidden = true;
    const capTag = tag('');
    const card = h(
      'div',
      { class: 'b-card' },
      h('div', { class: 'b-head' }, h('span', { class: 'nm' }), h('div', { class: 'tagline' }, lvTag, powerTag, sourceTag, capTag)),
      h('span', { class: 'ds b-desc' })
    );
    const nameEl = card.querySelector<HTMLElement>('.nm')!;
    const descEl = card.querySelector<HTMLElement>('.b-desc')!;
    const stats = h('div', { class: 'kvs' });

    const stockBlock = h('div', { class: 'sect' }, section('库存'), h('div', { class: 'costs' }), h('span', { class: 'ds', text: '仓库是空的。' }));
    const stockChips = stockBlock.querySelector<HTMLElement>('.costs')!;
    const stockEmpty = stockBlock.querySelector<HTMLElement>('.ds')!;

    const animalBlock = h('div', { class: 'sect' }, section('舍内动物'), h('div', { class: 'sect' }));
    const animalHost = animalBlock.querySelector<HTMLElement>('.sect:last-child')!;

    const upgradeStage = h('span', { class: 'stage' });
    const upgradeCosts = h('div', { class: 'costs' });
    const upgradeBtn = pushButton('升级设施', '', () => upgrade());
    const upgradeBlock = h(
      'div',
      { class: 'sect' },
      section('升级'),
      h('div', { class: 'tagline' }, upgradeStage, upgradeCosts),
      upgradeBtn
    );

    const refundLine = h('span', { class: 'ds' });
    const removeBtn = makeArmButton('拆除设施', '确认拆除？不可撤销', () => remove(), 'danger').el;
    const removeBlock = h('div', { class: 'sect' }, section('拆除'), refundLine, removeBtn);

    const jumpBlock = h('div', { class: 'sect' }, section('相关操作'), h('div', { class: 'chips' }));
    const jumpHost = jumpBlock.querySelector<HTMLElement>('.chips')!;
    const hint = h('div');

    body.appendChild(card);
    body.appendChild(stats);
    body.appendChild(stockBlock);
    body.appendChild(animalBlock);
    body.appendChild(upgradeBlock);
    body.appendChild(removeBlock);
    body.appendChild(jumpBlock);
    body.appendChild(hint);

    foot.appendChild(h('span', { class: 'ds', text: '站在建筑旁就能看详情；升级与拆除都会立刻结算。' }));
    foot.appendChild(pushButton('建造菜单', 'ghost sm', () => ctx.openPanel('build')));

    let current: BuildingInfoView | null = null;

    const upgrade = (): void => {
      const info = current;
      if (!info) return;
      if (!info.canUpgrade) {
        const missing = info.upgradeCost.filter((cost) => cost.have < cost.need);
        ctx.toast(
          missing.length > 0
            ? `材料不足：${missing.map((cost) => `${cost.label} ${cost.have}/${cost.need}`).join('、')}`
            : `${info.name} 现在不能升级（已到最后一级，或前置科技/等级不够）`,
          'bad'
        );
        return;
      }
      ctx.host().upgradeBuilding(info.id);
      ctx.toast(`${info.name} 升级完成`, 'good');
      ctx.invalidate();
    };

    const remove = (): void => {
      const info = current;
      if (!info) return;
      ctx.host().removeBuilding(info.id);
      ctx.toast(`已拆除 ${info.name}`, 'warn');
      ctx.invalidate();
    };

    const setHidden = (node: HTMLElement, hidden: boolean): void => {
      node.hidden = hidden;
      Array.from(node.querySelectorAll<HTMLElement>('.sect-title')).forEach((title) => (title.hidden = hidden));
    };

    return () => {
      let info: BuildingInfoView | null = null;
      try {
        info = ctx.host().nearbyBuildingInfo();
      } catch {
        info = null;
      }

      if (!info) {
        current = null;
        setText(meta, '附近没有设施');
        setHidden(card, true);
        setHidden(stats, true);
        setHidden(stockBlock, true);
        setHidden(animalBlock, true);
        setHidden(upgradeBlock, true);
        setHidden(removeBlock, true);
        setHidden(jumpBlock, true);
        if (hint.childElementCount === 0) {
          hint.appendChild(empty('走到任意设施旁边（鸡舍、水井、工作台、市场…）再打开这里：等级、耗电耗水、库存、升级造价与拆除退款都会显示。'));
        }
        return;
      }
      if (hint.childElementCount > 0) hint.replaceChildren();
      setHidden(card, false);
      setHidden(stats, false);
      setHidden(stockBlock, false);
      setHidden(upgradeBlock, false);
      setHidden(removeBlock, false);
      setHidden(jumpBlock, false);
      const view = info;
      current = view;

      setText(meta, `${view.name} · Lv.${view.level}`);
      setText(nameEl, view.name);
      setText(descEl, view.description);
      setText(lvTag, `Lv.${view.level}`);
      setText(powerTag, view.needsPower ? (view.powered ? '已通电' : '未通电') : '无需电力');
      powerTag.className = `tag ${view.needsPower ? (view.powered ? 'tag--ok' : 'tag--off') : ''}`.trim();
      sourceTag.hidden = view.powerSourceLabel === null;
      if (view.powerSourceLabel !== null) setText(sourceTag, `电来自 ${view.powerSourceLabel}`);
      setText(capTag, view.capacityLabel ?? '无容量上限');

      kvGrid<BuildKey>(stats, BUILD_KEYS, (key) => BUILD_LABEL[key] ?? key, (key) => buildValue(key, view));

      stockEmpty.hidden = view.stock.length > 0;
      if (view.stock.length > 0) fillChips(stockChips, view.stock);
      else stockChips.replaceChildren();

      setHidden(animalBlock, view.animals.length === 0);
      if (view.animals.length > 0) {
        syncKeyed<OwnedAnimalView>(animalHost, view.animals, (a) => a.id, (a) => makeAnimalRow(a, ctx, view.name));
      }

      setText(upgradeStage, view.canUpgrade ? '可升级' : '暂不可升级');
      upgradeStage.className = view.canUpgrade ? 'stage avail' : 'stage';
      writeCosts(upgradeCosts, view.upgradeCost);
      upgradeBtn.classList.toggle('dim', !view.canUpgrade);

      setText(
        refundLine,
        view.refund.length > 0
          ? `拆除退回：${view.refund.map((entry) => `${entry.label}×${entry.count}`).join('、')}。动物会迁往同类畜舍，无处可去则就地散养；拆除不可撤销。`
          : '拆除几乎拿不回材料，且不可撤销。'
      );

      syncKeyed(jumpHost, buildingJumps(view.defId, view.name), (jump) => jump.panel, (jump) => {
        const button = pushButton(jump.label, 'sm ghost', () => ctx.openPanel(jump.panel));
        return { el: button };
      });
    };
  }
};

// ---------------------------------------------------------------------------

export const SERVICE_PANELS: Record<string, PanelDef> = {
  livestock: livestockPanel,
  shop: shopPanel,
  building: buildingPanel
};

/** 帮助面板要补的两段说明 */
export const SERVICE_HELP: [string, string][] = [
  ['畜牧（L）', '买活畜 → 入住畜舍 → 投喂 → 清理 → 收取产出；每只动物的阶段/健康/饥饿/心情都看得到'],
  ['商店（O）', '买种子、工具与材料；支持买 1 / 买 10，钱不够时按钮会说明差多少'],
  ['设施（K）', '站在建筑旁看等级、耗电耗水、雇员、库存、升级造价；拆除需要二次确认'],
  ['钓鱼（鱼竿 + 水域）', '选中鱼竿对着水面时动作键变成"钓鱼"，也可以直接点水面下竿（§16 过度捕捞鱼群会变少）']
];
