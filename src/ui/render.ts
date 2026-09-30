import type {
  BuildingCategory,
  EcoMetrics,
  Season,
  SkillType,
  TimeOfDay,
  ToolType,
  WeatherType
} from '../game/types';

/**
 * HUD 共享工具层：DOM 构造 + 事件登记（可整体解绑）+ 内联 SVG 图标 + 中文文案表
 * + 只在"值真的变了"才写 DOM 的 setter。
 *
 * 移动端性能约束（§51）：Phaser 每帧都会调 HUD.render()，但 DOM 写入由这些 setter
 * 做等值短路，配合 HUD.ts 里的节流，实际每秒 DOM 写入次数 < 10。
 */

// ---------------------------------------------------------------------------
// DOM 构造
// ---------------------------------------------------------------------------

type AttrValue = string | number | boolean | null | undefined;
type Child = Node | string | null | undefined;

export function h(tag: string, attrs?: Record<string, AttrValue>, ...kids: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === false || value === null || value === undefined) continue;
      if (key === 'class') el.className = String(value);
      else if (key === 'text') el.textContent = String(value);
      else el.setAttribute(key, String(value));
    }
  }
  for (const kid of kids) {
    if (kid === null || kid === undefined) continue;
    el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return el;
}

export function svgEl(inner: string, size = 20): HTMLElement {
  const wrap = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  wrap.setAttribute('viewBox', '0 0 24 24');
  wrap.setAttribute('width', String(size));
  wrap.setAttribute('height', String(size));
  wrap.setAttribute('fill', 'none');
  wrap.setAttribute('stroke', 'currentColor');
  wrap.setAttribute('stroke-width', '1.7');
  wrap.setAttribute('stroke-linecap', 'round');
  wrap.setAttribute('stroke-linejoin', 'round');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = inner;
  return wrap as unknown as HTMLElement;
}

/** 图标：内联 SVG path（不引图标字体，§"不要引入 UI 框架/图标字体"） */
export const ICONS: Record<string, string> = {
  // 时段
  dawn: '<path d="M7 15a5 5 0 0 1 10 0"/><path d="M2.5 19h19M12 3.6v3M4.8 9.4 6 10.6M19.2 9.4 18 10.6"/><path d="M10.2 5.6 12 3.6l1.8 2"/>',
  morning: '<circle cx="12" cy="10.4" r="3.6"/><path d="M12 3.6v1.8M4.6 10.4H2.8M21.2 10.4h-1.8M6.6 5.2 5.4 4M17.4 5.2 18.6 4M3.4 17h17.2M7 20.4h10"/>',
  noon: '<circle cx="12" cy="12" r="4.4"/><path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.6 5.6 7.2 7.2M16.8 16.8l1.6 1.6M18.4 5.6 16.8 7.2M7.2 16.8l-1.6 1.6"/>',
  afternoon: '<circle cx="12" cy="10.6" r="3.6"/><path d="M12 3.8v1.6M4.8 10.6H3M21 10.6h-1.8M6.6 5.4 5.6 4.4M17.4 5.4l1-1M3.4 16.4h17.2"/><path d="M12 19v2.6M10 20.4l2 2 2-2"/>',
  evening: '<path d="M6.6 16a5.4 5.4 0 0 1 10.8 0"/><path d="M2.6 19.4h18.8"/><path d="M12 4v4.4M9.6 6.4 12 8.8l2.4-2.4"/>',
  night: '<path d="M20 14.8A8.4 8.4 0 0 1 9.2 4 8.6 8.6 0 1 0 20 14.8z"/><path d="M17 4.4h.01M13.6 3h.01"/>',
  // 天气
  sunny: '<circle cx="12" cy="12" r="4.4"/><path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.6 5.6 7.2 7.2M16.8 16.8l1.6 1.6M18.4 5.6 16.8 7.2M7.2 16.8l-1.6 1.6"/>',
  cloudy: '<path d="M7.4 18.4h9.2a3.8 3.8 0 0 0 .5-7.6 5.4 5.4 0 0 0-10.3-1.2 3.9 3.9 0 0 0 .6 8.8z"/>',
  lightRain:
    '<path d="M7.6 14.2h8.6a3.6 3.6 0 0 0 .4-7 5.2 5.2 0 0 0-9.8-1.2 3.7 3.7 0 0 0 .8 8.2z"/><path d="M9 17.4 8.2 19.8M12.6 17.4 11.8 19.8M16.2 17.4l-.8 2.4"/>',
  storm:
    '<path d="M7.6 13.4h8.6a3.6 3.6 0 0 0 .4-7 5.2 5.2 0 0 0-9.8-1.2 3.7 3.7 0 0 0 .8 8.2z"/><path d="M7.4 16.2 6 21M11.4 16.2l-1.6 4.8M15.4 16.2l-1.6 4.8M19 16.2l-1.4 4.4"/>',
  thunderstorm:
    '<path d="M7.6 13h8.6a3.6 3.6 0 0 0 .4-7 5.2 5.2 0 0 0-9.8-1.2A3.7 3.7 0 0 0 7.6 13z"/><path d="M13 14.6l-3.4 4h2.8l-1.2 4"/><path d="M7.4 16.6 6.4 20M17.6 16l-1 3.4"/>',
  windy: '<path d="M3 8.4h11a3 3 0 1 0-3-3"/><path d="M3 13.4h14.4a3 3 0 1 1-3 3"/><path d="M3 18.4h7"/>',
  drought:
    '<circle cx="12" cy="8.4" r="3.2"/><path d="M12 3.2v1.6M6.4 8.4H4.8M19.2 8.4h-1.6M8 4.4 6.9 3.3M16 4.4l1.1-1.1"/><path d="M3.4 15h17.2"/><path d="M7 15l-1.6 4M12.4 15l1 3.4M18 15l1.6 4"/><path d="M5.4 20.6h5M13.6 20.6h5"/>',
  coldSnap:
    '<path d="M12 3.4v17.2M4.6 7.6l14.8 8.8M19.4 7.6 4.6 16.4"/><path d="M12 6.8 9.8 4.6M12 6.8l2.2-2.2M12 17.2l-2.2 2.2M12 17.2l2.2 2.2"/>',
  snow: '<path d="M7.6 13h8.6a3.6 3.6 0 0 0 .4-7 5.2 5.2 0 0 0-9.8-1.2A3.7 3.7 0 0 0 7.6 13z"/><path d="M8 17.4h.01M12 19.6h.01M16 17.4h.01M12 16h.01"/>',
  // 工具
  axe: '<path d="M11.4 4.6 20.6 7.4 17.6 11.8 12.6 8.6z"/><path d="M12.6 8.6 5.4 20.4"/>',
  hoe: '<path d="M5 20.4 16.4 6.2"/><path d="M13.4 4.2h7.4v3.6h-4.4z"/><path d="M16.4 6.2 14 7.8"/>',
  pickaxe: '<path d="M3.4 10.6c4.8-6.4 12.4-6.4 17.2 0"/><path d="M12 7.6 6.4 20.6"/><path d="M10.2 11h3.6"/>',
  wateringCan:
    '<path d="M4.8 11.8h8.2v7.2H4.8z"/><path d="M13 14.6 19.8 9.8"/><path d="M6.6 11.8V10a2.4 2.4 0 0 1 4.8 0v1.8"/><path d="M18.4 6.4h.01M21 8.2h.01M19.2 4.6h.01"/>',
  fishingRod: '<path d="M4 20.4 16.8 5.2"/><path d="M16.8 5.2 20.6 3.6"/><path d="M20.6 3.6c0 4.8-2.8 6.4-2.8 9.8"/><circle cx="17.8" cy="15.6" r="1.6"/>',
  sickle: '<path d="M5.4 18.6a9.4 9.4 0 0 1 13.8-13.8"/><path d="M9.6 15.8a5.6 5.6 0 0 0 5.8-5.8"/><path d="M5.4 18.6 9 21.6"/>',
  shovel: '<path d="M12 3.6v8.8"/><path d="M9 3.6h6"/><path d="M9 12.4h6l-1.2 7.2h-3.6z"/>',
  hands:
    '<path d="M8.8 12.4V6.6a1.6 1.6 0 0 1 3.2 0v5.4"/><path d="M12 11.6V5.4a1.6 1.6 0 0 1 3.2 0v6.2"/><path d="M15.2 11.6V7.6a1.6 1.6 0 0 1 3.2 0v6.6a7 7 0 0 1-7 7 6.2 6.2 0 0 1-6.2-6.2v-2.8l-1-1.2a1.6 1.6 0 0 1 2.3-2.2l1.7 1.6"/>',
  // 面板入口
  bag: '<path d="M5 8h14l-1.2 12.4H6.2z"/><path d="M9 8.4a3 3 0 0 1 6 0"/>',
  build: '<path d="M3.8 8h16.4v4.2H3.8z"/><path d="M3.8 12.2h16.4v4.2H3.8z"/><path d="M12 8v4.2M7 12.2v4.2M17 12.2v4.2"/><path d="M3.8 16.4h16.4V20H3.8z"/>',
  craft: '<path d="M3.6 10.8h16.8v3H3.6z"/><path d="M6.4 13.8v6M17.6 13.8v6"/><path d="M6.8 10.8 8.8 4.8h6.4l2 6"/>',
  tech: '<path d="M9 3.6h6M10.4 3.6v5.2l-4.8 8.4a2 2 0 0 0 1.8 3h9.2a2 2 0 0 0 1.8-3l-4.8-8.4V3.6"/><path d="M7.4 15.4h9.2"/>',
  eco: '<path d="M5 19.4C3.8 11.6 8.6 5 19.2 4.2 20 13 15.4 19.4 5.6 19.4z"/><path d="M5.6 18.6C9 15 12 13 15.8 11.6"/>',
  village: '<path d="M3.6 20.4h16.8"/><path d="M6 20.4V9.2l6-5 6 5v11.2"/><path d="M10 20.4v-6h4v6"/>',
  orders: '<rect x="5" y="3.8" width="14" height="16.8" rx="2.4"/><path d="M9 4.2h6V7H9z"/><path d="M8.6 11.4h6.8M8.6 15.4h4.6"/>',
  save: '<path d="M6 4h9l3.6 3.6V20H6z"/><path d="M9.4 4v5h5.6"/><path d="M9.4 13.6h5.2V20H9.4z"/>',
  help: '<circle cx="12" cy="12" r="8.6"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.3 1.1-1.3 2"/><path d="M12 17.4h.01"/>',
  // 资源
  coin: '<circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="4"/><path d="M12 7.4v9.2"/>',
  energy: '<path d="M13.6 3 6.4 13.6H11l-1.2 7.4L17.6 10H13z"/>',
  water: '<path d="M12 3.4c3.8 4.6 5.8 7.2 5.8 9.8a5.8 5.8 0 0 1-11.6 0c0-2.6 2-5.2 5.8-9.8z"/><path d="M9.6 14.4a2.6 2.6 0 0 0 2.2 2.4"/>',
  leaf: '<path d="M5 19.4C3.8 11.6 8.6 5 19.2 4.2 20 13 15.4 19.4 5.6 19.4z"/><path d="M5.6 18.6C9 15 12 13 15.8 11.6"/>',
  people:
    '<circle cx="9" cy="8.4" r="3"/><path d="M3.4 20c0-3.2 2.6-5.4 5.6-5.4S14.6 16.8 14.6 20"/><circle cx="17.4" cy="9.4" r="2.2"/><path d="M15.8 14.6c2.9-.4 4.9 1.6 4.9 4.6"/>',
  smile: '<circle cx="12" cy="12" r="8.6"/><path d="M8.4 14c.9 1.6 2.1 2.4 3.6 2.4s2.7-.8 3.6-2.4"/><path d="M9.2 10h.01M14.8 10h.01"/>',
  stamina: '<path d="M12 20.2s-7.2-4.4-7.2-9.6A3.9 3.9 0 0 1 12 8.2a3.9 3.9 0 0 1 7.2 2.4c0 5.2-7.2 9.6-7.2 9.6z"/>',
  /** 健康：心形 + 心电线，与"体力"那颗实心心区分开（饿渴是缺口、健康是余额，色调正好相反） */
  health: '<path d="M12 20.2s-7.2-4.4-7.2-9.6A3.9 3.9 0 0 1 12 8.2a3.9 3.9 0 0 1 7.2 2.4c0 5.2-7.2 9.6-7.2 9.6z"/><path d="M5.4 12.4h2.8l1.3-2.2 1.9 4 1.3-1.8h4"/>',
  hunger: '<path d="M12 7.4c-3-2.2-7.4-.2-7.4 4.4S8 20.6 12 20.6s7.4-4.6 7.4-8.8-4.4-6.6-7.4-4.4z"/><path d="M12 7.4c0-2 1.2-3.2 3.4-4"/>',
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.2V12l3.6 2.2"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2.4"/><path d="M4 10.4h16M9 4v4M15 4v4"/>',
  pause: '<path d="M9.4 5.4v13.2M14.6 5.4v13.2"/>',
  play: '<path d="M8 5.4 18 12 8 18.6z"/>',
  close: '<path d="M6.4 6.4 17.6 17.6M17.6 6.4 6.4 17.6"/>',
  check: '<path d="M4.8 12.6 9.6 17.4 19.2 6.8"/>',
  lock: '<rect x="5.4" y="10.4" width="13.2" height="9.2" rx="2.2"/><path d="M8.6 10.4V8a3.4 3.4 0 0 1 6.8 0v2.4"/><path d="M12 14v2.4"/>',
  plus: '<path d="M12 6.4v11.2M6.4 12h11.2"/>',
  minus: '<path d="M6.4 12h11.2"/>',
  trash: '<path d="M4.6 7h14.8M9.6 7V4.6h4.8V7"/><path d="M6.8 7l1 13h8.4l1-13"/>',
  sell: '<path d="M4.6 12.4 11.6 5.4h7v7l-7 7z"/><circle cx="15" cy="9" r="1.3"/>',
  tap: '<path d="M9 12.4V7a1.7 1.7 0 0 1 3.4 0v5.2"/><path d="M12.4 12.2V9.6a1.6 1.6 0 0 1 3.2 0v4.2"/><path d="M15.6 13.4a1.6 1.6 0 0 1 3.2 0v2.6a5.4 5.4 0 0 1-5.4 5.4h-1.2a5 5 0 0 1-3.6-1.6L5 15.6a1.7 1.7 0 0 1 2.4-2.4L9 14.6"/>',
  arrow: '<path d="M12 4.4v15.2M6 13.6l6 6 6-6"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 10.8v5.6M12 7.8h.01"/>',
  // 第二阶段入口（§14 畜牧 / §28 商店 / §23 设施详情 / §16 钓鱼）
  chicken:
    '<path d="M8.8 19.8c-2.7 0-4.6-1.9-4.6-4.4 0-2.5 2-4.2 4.9-4.2h3.3"/><circle cx="15.4" cy="8.6" r="3"/><path d="M18.4 8h2.4l-2.4 1.9"/><path d="M14.6 5.7 13.4 3.6l2.5.8"/><path d="M9.4 19.8v1.7M13.6 19.8v1.7"/>',
  shop:
    '<path d="M4 9.4h16v3.1H4z"/><path d="M5.8 9.4 7.2 4.6h9.6l1.4 4.8"/><path d="M6.2 12.5v7.9h11.6v-7.9"/><path d="M10.2 20.4v-4.3h3.6v4.3"/>',
  feed:
    '<path d="M12 20.6v-6.4"/><path d="M12 14.2c-3.1 0-5.2-2.1-5.2-5 3.1 0 5.2 2.1 5.2 5z"/><path d="M12 14.2c3.1 0 5.2-2.1 5.2-5-3.1 0-5.2 2.1-5.2 5z"/><path d="M12 8.6C9.9 8.6 8.4 7 8.4 4.8 10.5 4.8 12 6.4 12 8.6z"/><path d="M12 8.6c2.1 0 3.6-1.6 3.6-3.8-2.1 0-3.6 1.6-3.6 3.8z"/>',
  up: '<path d="M12 19.8V5.4"/><path d="M6.2 11.2 12 5.4l5.8 5.8"/><path d="M7.4 4.4h9.2"/>',
  fish:
    '<path d="M3.6 12c3-4 7.2-5.9 11-5.9 3.3 0 5.6 2.5 5.6 5.9s-2.3 5.9-5.6 5.9c-3.8 0-8-1.9-11-5.9z"/><path d="M3.6 12 1.4 9.6v4.8z"/><path d="M16.2 9.4h.01"/><path d="M9.8 8.4c1.8 4.6 1.8 6.8 0 9"/>',
  egg: '<path d="M12 3.6c3.2 2.6 5 6 5 8.9a5 5 0 0 1-10 0c0-2.9 1.8-6.3 5-8.9z"/>'
};

export function icon(name: string, size = 20): HTMLElement {
  const inner = ICONS[name] ?? ICONS['info']!;
  return svgEl(inner, size);
}

export function iconSpan(name: string, size = 20, cls = 'ico'): HTMLElement {
  const span = h('span', { class: cls });
  span.appendChild(icon(name, size));
  return span;
}

// ---------------------------------------------------------------------------
// 等值短路的 DOM 写入
// ---------------------------------------------------------------------------

export function setText(node: Node, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

export function setAttr(node: Element, key: string, value: string | null): void {
  if (value === null) {
    if (node.hasAttribute(key)) node.removeAttribute(key);
    return;
  }
  if (node.getAttribute(key) !== value) node.setAttribute(key, value);
}

export function setVar(node: HTMLElement, key: string, value: string): void {
  const style = node.style as CSSStyleDeclaration;
  if (style.getPropertyValue(key) !== value) style.setProperty(key, value);
}

export function toggleCls(node: Element, cls: string, on: boolean): void {
  if (node.classList.contains(cls) !== on) node.classList.toggle(cls, on);
}

/** 0..1 进度条：只改 CSS 变量（transform:scaleX），不触发 layout */
export function setMeter(node: HTMLElement, ratio: number, tone?: string): void {
  const v = ratio < 0 ? '0' : ratio > 1 ? '1' : ratio.toFixed(3);
  setVar(node, '--v', v);
  if (tone !== undefined) setAttr(node, 'data-tone', tone);
}

/**
 * 按 key 复用子节点：列表内容变化时只创建/删除差异部分，避免整块 innerHTML 重建。
 * 约定：host 内的子节点全部由本函数管理。
 */
export interface KeyedRecord<T> {
  el: HTMLElement;
  update?: (item: T) => void;
}

const keyedStore = new WeakMap<HTMLElement, Map<string, KeyedRecord<unknown>>>();

export function syncKeyed<T>(
  host: HTMLElement,
  list: readonly T[],
  keyOf: (item: T, index: number) => string,
  create: (item: T, index: number) => KeyedRecord<T>
): void {
  let map = keyedStore.get(host) as Map<string, KeyedRecord<T>> | undefined;
  if (!map) {
    map = new Map<string, KeyedRecord<T>>();
    keyedStore.set(host, map as unknown as Map<string, KeyedRecord<unknown>>);
  }
  const alive = new Set<string>();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i]!;
    const key = keyOf(item, i);
    alive.add(key);
    let rec = map.get(key);
    if (!rec) {
      rec = create(item, i);
      map.set(key, rec as unknown as KeyedRecord<unknown>);
    } else if (rec.update) {
      rec.update(item);
    }
    const expected = host.children[i] ?? null;
    if (rec.el !== expected) host.insertBefore(rec.el, expected);
  }
  for (const [key, rec] of [...map.entries()]) {
    if (!alive.has(key)) {
      rec.el.remove();
      map.delete(key);
    }
  }
  while (host.children.length > list.length) {
    host.lastElementChild?.remove();
  }
}

/** 绑定 window/document 级监听并返回解绑函数（destroy 时统一调用） */
export function bindGlobal(
  target: EventTarget,
  type: string,
  handler: (event: Event) => void,
  options?: AddEventListenerOptions
): () => void {
  target.addEventListener(type, handler, options);
  return () => target.removeEventListener(type, handler, options);
}

// ---------------------------------------------------------------------------
// 数值 / 时间格式
// ---------------------------------------------------------------------------

export function num(value: number): string {
  const n = Math.round(value);
  const body = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '-' : '') + body;
}

export function one(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

export function pad2(v: number): string {
  return v < 10 ? `0${v}` : String(v);
}

export function clockLabel(hour: number, minute: number): string {
  return `${pad2(((hour % 24) + 24) % 24)}:${pad2(Math.max(0, Math.min(59, Math.floor(minute))))}`;
}

/** 天气剩余之类的短文案：1时36分 / 46分 */
export function durationShortLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}分`;
  return `${Math.floor(m / 60)}时${m % 60}分`;
}

export function savedAgoLabel(ts: number, now = Date.now()): string {
  if (ts <= 0) return '尚未存档';
  const diff = Math.max(0, now - ts);
  if (diff < 45_000) return '刚刚保存';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} 分钟前保存`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前保存`;
  return `${Math.floor(hours / 24)} 天前保存`;
}

// ---------------------------------------------------------------------------
// 文案表（数据驱动：真正的内容定义在 src/game/data/*，这里只做 UI 展示映射）
// ---------------------------------------------------------------------------

export const SEASON_LABEL: Record<Season, string> = {
  spring: '春季',
  summer: '夏季',
  autumn: '秋季',
  winter: '冬季'
};

export const TIME_OF_DAY_LABEL: Record<TimeOfDay, string> = {
  dawn: '清晨',
  morning: '上午',
  noon: '正午',
  afternoon: '下午',
  evening: '傍晚',
  night: '夜晚'
};

export const WEATHER_LABEL: Record<WeatherType, string> = {
  sunny: '晴天',
  cloudy: '多云',
  lightRain: '小雨',
  storm: '暴雨',
  thunderstorm: '雷雨',
  windy: '大风',
  drought: '干旱',
  coldSnap: '寒潮',
  snow: '降雪'
};

export const TOOL_LABEL: Record<ToolType, string> = {
  axe: '斧头',
  hoe: '锄头',
  pickaxe: '镐',
  wateringCan: '水壶',
  fishingRod: '鱼竿',
  sickle: '镰刀',
  shovel: '铲子',
  hands: '双手'
};

/** 工具对应的主动作动词（§57 玩法链路的反馈文案） */
export const TOOL_VERB: Record<ToolType, string> = {
  axe: '砍树',
  hoe: '翻土',
  pickaxe: '挖矿',
  wateringCan: '浇水',
  fishingRod: '钓鱼',
  sickle: '收割',
  shovel: '铲起',
  hands: '采集'
};

export const SKILL_LABEL: Record<SkillType, string> = {
  farming: '农业',
  gathering: '采集',
  woodcutting: '伐木',
  mining: '挖矿',
  fishing: '钓鱼',
  husbandry: '畜牧',
  building: '建筑',
  crafting: '制作',
  machinery: '机械',
  ecology: '生态',
  technology: '科技'
};

export const BRANCH_LABEL: Record<string, string> = {
  agriculture: '农业科技',
  husbandry: '畜牧科技',
  forestry: '林业科技',
  energy: '能源科技',
  industry: '工业科技',
  ai: 'AI 科技'
};

export const BRANCH_ORDER = ['agriculture', 'husbandry', 'forestry', 'energy', 'industry', 'ai'] as const;

export const CATEGORY_LABEL: Record<BuildingCategory, string> = {
  residential: '住宅',
  farm: '农业设施',
  production: '生产加工',
  tech: '科研',
  public: '公共设施',
  ecology: '生态',
  energy: '能源',
  logistics: '道路物流'
};

export const ECO_LABEL: Record<keyof EcoMetrics, string> = {
  airQuality: '空气质量',
  waterQuality: '水质',
  soilHealth: '土壤健康',
  forestCover: '森林覆盖',
  biodiversity: '生物多样性',
  renewableShare: '可再生能源占比',
  wasteRecycling: '废物回收率',
  carbon: '碳排放控制',
  farmEfficiency: '农业效率',
  resourceCycle: '资源循环率'
};

export const ECO_ORDER: (keyof EcoMetrics)[] = [
  'airQuality',
  'waterQuality',
  'soilHealth',
  'forestCover',
  'biodiversity',
  'renewableShare',
  'wasteRecycling',
  'carbon',
  'farmEfficiency',
  'resourceCycle'
];

/**
 * 常见物品 id → 中文名。UI 不 import data 模块（解耦契约），因此维护一份展示别名；
 * 未收录的 id 走 idToLabel 兜底，保证任何新物品都有干净的文字。
 */
const ITEM_ALIAS: Record<string, string> = {
  wood: '木材',
  stone: '石块',
  plank: '木板',
  stick: '树枝',
  fiber: '纤维',
  weed: '杂草',
  grass: '干草',
  hay: '干草',
  thatch: '茅草',
  reed_dried: '干芦苇',
  green_manure: '绿肥',
  barley: '大麦',
  oats: '燕麦',
  bran: '麸皮',
  clay: '黏土',
  ore: '矿石',
  iron: '铁锭',
  coal: '煤炭',
  charcoal: '木炭',
  firewood: '柴火',
  diesel: '柴油',
  wheat: '小麦',
  corn: '玉米',
  rice: '水稻',
  carrot: '胡萝卜',
  potato: '土豆',
  tomato: '番茄',
  cabbage: '白菜',
  pumpkin: '南瓜',
  onion: '洋葱',
  apple: '苹果',
  pear: '梨',
  strawberry: '草莓',
  grape: '葡萄',
  cotton: '棉花',
  tea: '茶叶',
  herb: '药草',
  flower: '花卉',
  vanilla: '香草',
  flour: '面粉',
  bread: '面包',
  rice_ball: '饭团',
  jam: '果酱',
  cloth: '布料',
  thread: '线',
  sugar: '糖',
  oil: '油',
  cheese: '奶酪',
  butter: '黄油',
  yarn: '毛线',
  egg: '鸡蛋',
  milk: '牛奶',
  wool: '羊毛',
  meat: '肉',
  honey: '蜂蜜',
  feather: '羽毛',
  manure: '粪便',
  compost: '堆肥',
  fertilizer: '有机肥',
  chemical_fertilizer: '化肥',
  pesticide: '农药',
  fish: '鱼',
  carp: '鲤鱼',
  crucian: '鲫鱼',
  trout: '鳟鱼',
  bass: '鲈鱼',
  shrimp: '虾',
  crab: '螃蟹',
  fish_fry: '鱼苗',
  fish_feed: '鱼饲料',
  seed_wheat: '小麦种子',
  seed_corn: '玉米种子',
  seed_rice: '水稻种子',
  seed_carrot: '胡萝卜种子',
  seed_potato: '土豆种子',
  seed_tomato: '番茄种子',
  seed_cabbage: '白菜种子',
  seed_pumpkin: '南瓜种子',
  seed_onion: '洋葱种子',
  seed_cotton: '棉花种子',
  seed_herb: '药草种子',
  seed_flower: '花种',
  seed_green_manure: '绿肥种子',
  sapling: '树苗',
  fruit_sapling: '果树苗',
  solar_panel: '太阳能板',
  wind_turbine: '风机',
  water_turbine: '水轮机',
  battery: '储能电池',
  generator: '发电机',
  pump: '水泵',
  pipe: '管道',
  conveyor: '传送带',
  gear: '齿轮',
  machine_part: '机械零件',
  irrigation: '灌溉设备',
  sensor: '水质传感器',
  auto_feeder: '自动喂食器',
  robot: '物流机器人',
  circuit: '电路板',
  research_note: '科技资料',
  blueprint: '图纸',
  fence: '围栏',
  crate: '箱子',
  bait: '鱼饵',
  water: '水'
};

export function itemLabel(itemId: string): string {
  const alias = ITEM_ALIAS[itemId];
  if (alias) return alias;
  return idToLabel(itemId);
}

/** 'seed_wheat' → 'seed wheat'（保留可读性，不出现下划线） */
export function idToLabel(id: string): string {
  const parts = id.split(/[_\-\s]+/).filter(Boolean);
  if (parts.length === 0) return id;
  return parts
    .map((part) => (/^[a-z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}

/** 首字母/首个汉字作为物品占位图形（无位图素材时仍保持网格整齐） */
export function itemGlyph(itemId: string): string {
  const label = itemLabel(itemId);
  const ch = label.trim().charAt(0);
  return ch === '' ? '·' : ch;
}

/**
 * 建造分类（BuildOption 契约里没有 category 字段，按名称/id 关键词做 UI 侧归组，
 * 保证分组稳定；未命中归入"其他"）
 */
const CATEGORY_KEYWORDS: [BuildingCategory, string[]][] = [
  ['residential', ['house', 'home', 'cabin', 'hut', 'apartment', '住', '屋', '宅']],
  ['farm', ['farm', 'field', 'greenhouse', 'barn', 'coop', 'shed', 'stable', 'pen', 'pond', '农田', '温室', '棚', '舍', '圈', '塘', '仓']],
  ['production', ['workbench', 'kitchen', 'mill', 'factory', 'weaver', 'smith', 'compost', '工作', '厨房', '坊', '厂', '堆肥']],
  ['tech', ['lab', 'research', 'automation', 'ai', 'center', '实验', '研究', '自动化', '控制']],
  ['public', ['well', 'tower', 'school', 'clinic', 'hospital', 'shop', 'market', 'park', '水井', '水塔', '学校', '医疗', '商店', '市场', '公园']],
  ['ecology', ['forest', 'wetland', 'garden', 'apiary', 'reserve', 'apiarium', '森', '湿地', '花园', '蜂']],
  ['energy', ['solar', 'wind', 'hydro', 'generator', 'battery', 'grid', '太阳能', '风', '水力', '发电', '储能', '电网']],
  ['logistics', ['road', 'path', 'belt', 'conveyor', 'pipe', 'warehouse', 'storage', 'road_', '路', '传送', '管道', '仓库']]
];

export function guessBuildCategory(buildingId: string, name: string): BuildingCategory | 'other' {
  const haystack = `${buildingId} ${name}`.toLowerCase();
  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    for (const keyword of keywords) {
      if (haystack.includes(keyword.toLowerCase())) return category;
    }
  }
  return 'other';
}

export function categoryLabel(category: string): string {
  if (category === 'other') return '其他设施';
  return CATEGORY_LABEL[category as BuildingCategory] ?? idToLabel(category);
}

export function toneForRatio(ratio: number): 'good' | 'warn' | 'bad' {
  if (ratio >= 0.66) return 'good';
  if (ratio >= 0.33) return 'warn';
  return 'bad';
}

/** 反过来用：数值越大越糟的指标（饥饿） */
export function toneForInverse(ratio: number): 'good' | 'warn' | 'bad' {
  return toneForRatio(1 - ratio);
}

// ---------------------------------------------------------------------------
// 第二阶段：畜牧 / 商店 / 设施详情的展示映射（真数据仍来自 host.list*()）
// ---------------------------------------------------------------------------

/** AnimalStage 的中文（core 若直接给中文标签也原样显示） */
const ANIMAL_STAGE_LABEL: Record<string, string> = {
  juvenile: '幼崽',
  baby: '幼崽',
  adult: '成年',
  old: '老迈',
  breeding: '妊娠期'
};

export function animalStageLabel(stage: string): string {
  return ANIMAL_STAGE_LABEL[stage.toLowerCase()] ?? (/[一-龥]/.test(stage) ? stage : idToLabel(stage));
}

/** ItemCategory（§49 数据驱动的 category 字段）→ 中文 + 面板分组顺序 */
const ITEM_CATEGORY_LABEL: Record<string, string> = {
  seed: '种子',
  tool: '工具',
  material: '材料',
  crop: '农产品',
  produce: '果蔬',
  processed: '加工品',
  animalProduct: '畜产品',
  animal: '活畜',
  feed: '饲料',
  other: '其他'
};

const ITEM_CATEGORY_RANK = ['seed', 'tool', 'feed', 'material', 'crop', 'produce', 'processed', 'animalProduct', 'animal', 'other'];

export function itemCategoryLabel(category: string): string {
  return ITEM_CATEGORY_LABEL[category] ?? idToLabel(category);
}

export function itemCategoryRank(category: string): number {
  const at = ITEM_CATEGORY_RANK.indexOf(category);
  return at < 0 ? 99 : at;
}

/**
 * 饲料候选的展示优先级。真正的"能不能吃"由 core 的 feedValue 判定，
 * UI 只负责把最像饲料的物品排在前面（§14 谷物→鸡→蛋→堆肥 的常见链路）。
 */
const FEED_RANK = [
  'wheat',
  'corn',
  'rice',
  'barley',
  'oats',
  'bran',
  'hay',
  'grass',
  'alfalfa',
  'thatch',
  'reed_dried',
  'green_manure',
  'weed',
  'fish_feed',
  'carrot',
  'cabbage',
  'potato',
  'onion',
  'soybean',
  'meal',
  'flour'
];

export function feedRank(itemId: string): number {
  const at = FEED_RANK.indexOf(itemId);
  if (at >= 0) return at;
  const scored = FEED_RANK.findIndex((key) => itemId.includes(key));
  return scored < 0 ? 99 : scored;
}

export function looksLikeFeed(itemId: string): boolean {
  return feedRank(itemId) < 99;
}

/**
 * 设施详情面板的跳转目标（§23）：按建筑定义 id / 名称关键词判断，
 * 与 guessBuildCategory 同一套 UI 侧映射，契约里没有 jump 字段。
 */
export interface BuildingJump {
  panel: string;
  label: string;
  icon: string;
}

const BUILDING_JUMPS: [BuildingJump, string[]][] = [
  [{ panel: 'livestock', label: '管理畜群', icon: 'chicken' }, ['coop', 'corral', 'barn', 'stable', 'pen', 'pond', 'apiary', '舍', '圈', '棚', '塘', '蜂']],
  [{ panel: 'inventory', label: '出售库存', icon: 'sell' }, ['market', 'shop', 'store', '市场', '商店', '摊位']],
  [{ panel: 'craft', label: '开始制作', icon: 'craft' }, ['workbench', 'sawmill', 'mill', 'kitchen', 'factory', 'weaver', 'smith', 'compost', '工作', '坊', '厨房', '厂']],
  [{ panel: 'tech', label: '研究与科技', icon: 'tech' }, ['lab', 'research', 'automation', 'center', '实验', '研究', '自动化']],
  [{ panel: 'eco', label: '生态指标', icon: 'eco' }, ['forest', 'wetland', 'garden', 'reserve', '森', '湿地', '花园']],
  [{ panel: 'village', label: '村庄状况', icon: 'village' }, ['house', 'home', 'school', 'clinic', 'hospital', 'park', '住', '学校', '医疗', '公园']],
  [{ panel: 'build', label: '更多设施', icon: 'build' }, ['road', 'well', 'tower', 'reservoir', 'grid', 'solar', 'wind', '水', '塔', '电网', '太阳', '风']]
];

export function buildingJumps(defId: string, name: string): BuildingJump[] {
  const haystack = `${defId} ${name}`.toLowerCase();
  const found: BuildingJump[] = [];
  for (const [jump, keywords] of BUILDING_JUMPS) {
    for (const keyword of keywords) {
      if (haystack.includes(keyword.toLowerCase())) {
        if (!found.some((entry) => entry.panel === jump.panel)) found.push(jump);
        break;
      }
    }
  }
  if (found.length === 0) {
    found.push({ panel: 'build', label: '更多设施', icon: 'build' });
    found.push({ panel: 'inventory', label: '查看背包', icon: 'bag' });
  }
  return found.slice(0, 3);
}
