import type { HUDHost, HUDStateSnapshot, ToastKind } from './contract';
import { h, icon, num, setMeter, setText, syncKeyed } from './render';

/**
 * 面板共用积木（从 panels.ts 抽出，供第二阶段新增的 畜牧 / 商店 / 设施详情 复用）。
 * 这一层只造 DOM 与做等值短路的更新，不碰游戏数据：数据一律由面板从
 * HUDStateSnapshot 或 host.list*() 取得（§69 禁止无逻辑的假 UI）。
 */

export interface PanelCtx {
  host(): HUDHost;
  toast(message: string, kind?: ToastKind): void;
  openPanel(name: string): void;
  invalidate(): void;
}

export type Refresh = (state: HUDStateSnapshot) => void;

export interface PanelDef {
  title: string;
  build(body: HTMLElement, foot: HTMLElement, meta: HTMLElement, ctx: PanelCtx): Refresh;
}

// ---------------------------------------------------------------------------
// 既有积木（行为与第一版完全一致，只是挪了位置）
// ---------------------------------------------------------------------------

export function meterBar(ratio: number, tone?: string): HTMLElement {
  const bar = h('div', { class: 'meter' }, h('i'));
  setMeter(bar, ratio, tone);
  return bar;
}

export function costChips(costs: { label: string; have: number; need: number }[]): HTMLElement {
  const wrap = h('div', { class: 'costs' });
  writeCosts(wrap, costs);
  return wrap;
}

export function writeCosts(host: HTMLElement, costs: { label: string; have: number; need: number }[]): void {
  const parts: Node[] = [];
  if (costs.length === 0) {
    parts.push(document.createTextNode('无需材料'));
  } else {
    for (const cost of costs) {
      parts.push(
        h('span', {
          class: cost.have >= cost.need ? 'cost' : 'cost miss',
          text: `${cost.label} ${cost.have}/${cost.need}`
        })
      );
    }
  }
  host.replaceChildren(...parts);
}

export function section(title: string, count?: string): HTMLElement {
  const head = h('div', { class: 'sect-title' }, h('span', { text: title }));
  if (count) head.appendChild(h('span', { class: 'num', text: count }));
  return head;
}

export function empty(text: string): HTMLElement {
  return h('div', { class: 'empty', text });
}

export function pushButton(label: string, variant: string, onClick: () => void): HTMLButtonElement {
  const el = h('button', { class: `btn ${variant}`.trim(), type: 'button' }, label) as HTMLButtonElement;
  el.addEventListener('click', (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return el;
}

/** 轻点 + 长按（长按后抑制随后的 click） */
export function bindMomentary(el: HTMLElement, onTap: () => void, onLong?: () => void): void {
  let timer = 0;
  let longFired = false;
  const start = (): void => {
    if (!onLong) return;
    longFired = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      longFired = true;
      onLong();
    }, 480);
  };
  const stop = (): void => window.clearTimeout(timer);
  const click = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    if (longFired) {
      longFired = false;
      return;
    }
    onTap();
  };
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointerleave', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('click', click);
}

export function helpList(pairs: [string, string][]): HTMLElement {
  const wrap = h('div', { class: 'sect' });
  for (const [left, right] of pairs) {
    wrap.appendChild(
      h(
        'div',
        { class: 'row poor' },
        h('div', { class: 'main' }, h('span', { class: 'nm', text: left }), h('span', { class: 'ds', text: right }))
      )
    );
  }
  return wrap;
}

/** 把 key 列表渲染成 kv 卡片（值由 value() 现算，永远读最新快照） */
export function kvGrid<K extends string>(
  host: HTMLElement,
  keys: readonly K[],
  label: (key: K) => string,
  value: (key: K) => string
): void {
  syncKeyed<K>(host, keys, (key) => key, (key) => {
    const v = h('span', { class: 'v', text: value(key) });
    const el = h('div', { class: 'kv' }, h('span', { class: 'k', text: label(key) }), v);
    return {
      el,
      update: (next) => {
        const text = value(next);
        if (v.textContent !== text) v.textContent = text;
      }
    };
  });
}

// ---------------------------------------------------------------------------
// 第二阶段新增积木
// ---------------------------------------------------------------------------

/**
 * 看起来"禁用"但依然可点的按钮：移动端不能出现无声灰掉，
 * 点它必须 toast 出真实原因（由调用方负责解释）。
 */
export function softButton(label: string, variant: string, onClick: () => void): HTMLButtonElement {
  return pushButton(label, variant, onClick);
}

/** 带图标的行内小按钮 */
export function iconButton(label: string, glyph: string, variant: string, onClick: () => void): HTMLButtonElement {
  const el = h('button', { class: `btn btn--icon ${variant}`.trim(), type: 'button' }) as HTMLButtonElement;
  el.appendChild(icon(glyph, 15));
  el.appendChild(h('span', { text: label }));
  el.addEventListener('click', (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return el;
}

export interface ArmButton {
  el: HTMLButtonElement;
  /** 列表刷新时同步按钮文字（例如目标已消失 → 自动解除武装） */
  setEnabled(enabled: boolean): void;
  reset(): void;
}

/**
 * 不可逆操作的二次确认（§69 反馈 + 防误触）：
 * 第一次点 → 变成"再点确认"并进入倒计时；第二次点才真的执行。
 * 用两段式内联确认而不是 window.confirm，移动端才点得动。
 */
export function makeArmButton(
  label: string,
  confirmLabel: string,
  onConfirm: () => void,
  variant = 'sm danger',
  holdMs = 4000
): ArmButton {
  const el = h('button', { class: `btn ${variant}`.trim(), type: 'button' }, label) as HTMLButtonElement;
  let armed = false;
  let timer = 0;
  const disarm = (): void => {
    armed = false;
    window.clearTimeout(timer);
    timer = 0;
    el.classList.remove('armed');
    setText(el, label);
  };
  el.addEventListener('click', (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!armed) {
      armed = true;
      el.classList.add('armed');
      setText(el, confirmLabel);
      window.clearTimeout(timer);
      timer = window.setTimeout(disarm, holdMs);
      return;
    }
    disarm();
    onConfirm();
  });
  return {
    el,
    setEnabled(enabled: boolean): void {
      if (enabled) return;
      if (timer !== 0 || armed) disarm();
    },
    reset(): void {
      disarm();
    }
  };
}

export interface Stepper {
  el: HTMLElement;
  value(): number;
  set(next: number): void;
  /** 库存变了要收紧上限 */
  setMax(next: number): void;
}

/**
 * 移动端数量步进器：− / 数字 / + / +10，三颗按钮都 ≥44px（--tap）。
 * value 变化通过回调通知宿主，方便同步"共 N 金"这类派生文案。
 */
export function makeStepper(initial = 1, min = 1, max = 99, onChange?: (value: number) => void): Stepper {
  let current = clampInt(initial, min, max);
  let lo = min;
  let hi = max;
  const readout = h('span', { class: 'step-v', text: String(current) });
  const minus = h('button', { class: 'step-btn', type: 'button', 'aria-label': '减少数量' }, icon('minus', 18));
  const plus = h('button', { class: 'step-btn', type: 'button', 'aria-label': '增加数量' }, icon('plus', 18));
  const bulk = h('button', { class: 'step-btn step-btn--wide', type: 'button', 'aria-label': '每次加十' }, '+10');
  const el = h('div', { class: 'stepper' }, minus, readout, plus, bulk);

  const paint = (): void => {
    setText(readout, num(current));
    minus.classList.toggle('off', current <= lo);
    plus.classList.toggle('off', current >= hi);
    onChange?.(current);
  };
  const bump = (delta: number): void => {
    const next = clampInt(current + delta, lo, hi);
    if (next === current) return;
    current = next;
    paint();
  };
  const step = (event: Event, delta: number): void => {
    event.preventDefault();
    event.stopPropagation();
    bump(delta);
  };
  minus.addEventListener('click', (event: Event) => step(event, -1));
  plus.addEventListener('click', (event: Event) => step(event, 1));
  bulk.addEventListener('click', (event: Event) => step(event, 10));
  paint();

  return {
    el,
    value: () => current,
    set(next: number): void {
      current = clampInt(next, lo, hi);
      paint();
    },
    setMax(next: number): void {
      hi = Math.max(lo, Math.floor(next));
      if (current > hi) current = hi;
      paint();
    }
  };
}

function clampInt(value: number, min: number, max: number): number {
  const lo = Math.max(0, Math.floor(min));
  const hi = Math.max(lo, Math.floor(max));
  return Math.min(hi, Math.max(lo, Math.floor(value)));
}

/** 一行"标签 + 进度条 + 数值"（§14 动物状态、§27 幸福度都用它） */
export interface StatBar {
  el: HTMLElement;
  set(ratio: number, text: string, tone: string): void;
}

export function makeStatBar(label: string): StatBar {
  const vl = h('span', { class: 'sb-v', text: '0' });
  const bar = meterBar(0);
  const el = h(
    'div',
    { class: 'stat-bar' },
    h('span', { class: 'sb-k', text: label }),
    bar,
    vl
  );
  return {
    el,
    set(ratio: number, text: string, tone: string): void {
      setMeter(bar, ratio, tone);
      setText(vl, text);
    }
  };
}

/** 小圆角标签（价格 / 产物 / 住所这类短事实） */
export function tag(text: string, variant = ''): HTMLElement {
  return h('span', { class: `tag ${variant}`.trim(), text });
}

/** 组标题 + 说明行，畜舍/商店分组都用它 */
export function groupHead(title: string, glyph: string): { el: HTMLElement; label: HTMLElement; count: HTMLElement } {
  const label = h('span', { text: title });
  const count = h('span', { class: 'num', text: '' });
  const el = h('div', { class: 'group-head' }, icon(glyph, 15), label, count);
  return { el, label, count };
}
