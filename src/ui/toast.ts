import type { ToastKind } from './contract';
import { h, setText } from './render';

/**
 * 轻量提示队列：同屏最多 3 条，2.2s 自动消失；连续重复消息合并成 ×N，
 * 避免移动端砍树/收获这类高频操作把屏幕刷满。
 */

const MAX_VISIBLE = 3;
const LIFETIME_MS = 2200;
const EXIT_MS = 280;

interface ToastEntry {
  el: HTMLElement;
  text: HTMLElement;
  kind: ToastKind;
  message: string;
  repeat: number;
  timer: number;
  removed: boolean;
}

export interface ToastLayer {
  push(message: string, kind?: ToastKind): void;
  clear(): void;
  destroy(): void;
}

export function createToastLayer(root: HTMLElement): ToastLayer {
  const entries: ToastEntry[] = [];
  let destroyed = false;

  const drop = (entry: ToastEntry): void => {
    if (entry.removed) return;
    entry.removed = true;
    window.clearTimeout(entry.timer);
    const index = entries.indexOf(entry);
    if (index >= 0) entries.splice(index, 1);
    entry.el.classList.add('out');
    window.setTimeout(() => entry.el.remove(), EXIT_MS);
  };

  const schedule = (entry: ToastEntry): void => {
    window.clearTimeout(entry.timer);
    entry.timer = window.setTimeout(() => drop(entry), LIFETIME_MS);
  };

  const push = (message: string, kind: ToastKind = 'info'): void => {
    if (destroyed) return;
    const clean = message.trim();
    if (clean === '') return;

    const last = entries[entries.length - 1];
    if (last && last.kind === kind && last.message === clean && last.repeat < 99) {
      last.repeat += 1;
      setText(last.text, `${clean} ×${last.repeat}`);
      schedule(last);
      return;
    }

    const text = h('span', { text: clean });
    const el = h('div', { class: 'toast', 'data-kind': kind }, text);
    const entry: ToastEntry = {
      el,
      text,
      kind,
      message: clean,
      repeat: 1,
      timer: 0,
      removed: false
    };
    entries.push(entry);
    root.appendChild(el);
    schedule(entry);

    while (entries.length > MAX_VISIBLE) {
      drop(entries[0]!);
    }
  };

  const clear = (): void => {
    for (const entry of [...entries]) drop(entry);
  };

  const destroy = (): void => {
    destroyed = true;
    for (const entry of [...entries]) {
      window.clearTimeout(entry.timer);
      entry.el.remove();
    }
    entries.length = 0;
    while (root.lastElementChild) root.lastElementChild.remove();
  };

  return { push, clear, destroy };
}
