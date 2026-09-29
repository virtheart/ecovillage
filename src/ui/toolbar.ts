import type { ToolType } from '../game/types';
import { TOOL_LABEL, h, icon, setAttr, toggleCls } from './render';

/**
 * 底部工具条（#toolbar）+ 面板入口竖条（#cluster-panels）。
 * 工具槽固定 8 个（ToolType 全集，未解锁灰显），建造入口紧随其后；
 * 系统面板入口放在右侧竖条，竖屏时位于右下拇指热区内、横屏时由 CSS 重排到右上。
 */

const TOOL_ORDER: ToolType[] = [
  'axe',
  'hoe',
  'pickaxe',
  'shovel',
  'sickle',
  'wateringCan',
  'fishingRod',
  'hands'
];

export interface PanelEntry {
  name: string;
  icon: string;
  title: string;
}

const PANEL_ENTRIES: PanelEntry[] = [
  { name: 'inventory', icon: 'bag', title: '背包' },
  { name: 'build', icon: 'build', title: '建造' },
  { name: 'craft', icon: 'craft', title: '制作' },
  { name: 'livestock', icon: 'chicken', title: '畜牧' },
  { name: 'shop', icon: 'shop', title: '商店' },
  { name: 'building', icon: 'info', title: '设施' },
  { name: 'tech', icon: 'tech', title: '科技' },
  { name: 'eco', icon: 'eco', title: '生态' },
  { name: 'village', icon: 'village', title: '村庄' },
  { name: 'orders', icon: 'orders', title: '订单' },
  { name: 'save', icon: 'save', title: '存档' },
  { name: 'help', icon: 'help', title: '帮助' }
];

export interface ToolbarState {
  selectedTool: ToolType;
  tools: ToolType[];
  buildMode: string | null;
  activePanel: string | null;
  badges: Partial<Record<string, number>>;
}

export interface ToolbarDeps {
  onSelectTool(tool: ToolType): void;
  onPanel(name: string): void;
}

export interface ToolbarApi {
  update(state: ToolbarState): void;
  /** 竖屏 <-> 横屏：入口顺序与快捷键提示需要变化 */
  setCompact(landscape: boolean): void;
  destroy(): void;
}

export function createToolbar(bar: HTMLElement, rail: HTMLElement, deps: ToolbarDeps): ToolbarApi {
  const unbound: (() => void)[] = [];

  const build = h('button', { class: 'tool tool--build', type: 'button', 'aria-label': '建造菜单' });
  build.appendChild(icon('build', 22));
  build.appendChild(h('span', { class: 'tname', text: '建造' }));
  const buildTick = h('i', { class: 'tick' });
  build.appendChild(buildTick);
  const onBuild = (): void => deps.onPanel('build');
  build.addEventListener('click', onBuild);
  unbound.push(() => build.removeEventListener('click', onBuild));

  const toolButtons = new Map<ToolType, HTMLButtonElement>();
  const toolHandler = (tool: ToolType): (() => void) => (() => deps.onSelectTool(tool));
  TOOL_ORDER.forEach((tool, index) => {
    const button = h('button', {
      class: 'tool',
      type: 'button',
      'aria-label': TOOL_LABEL[tool],
      'data-tool': tool
    }) as HTMLButtonElement;
    button.appendChild(icon(tool, 22));
    button.appendChild(h('span', { class: 'tname', text: TOOL_LABEL[tool] }));
    // PC 数字键提示（触控模式下由 CSS 隐藏，避免手机上出现无意义的键盘符号）
    button.appendChild(h('span', { class: 'key', text: String(index + 1) }));
    const handler = toolHandler(tool);
    button.addEventListener('click', handler);
    unbound.push(() => button.removeEventListener('click', handler));
    toolButtons.set(tool, button);
    bar.appendChild(button);
  });

  bar.appendChild(h('i', { class: 'tool-sep', 'aria-hidden': 'true' }));
  bar.appendChild(build);

  const railButtons = new Map<string, HTMLButtonElement>();
  for (const entry of PANEL_ENTRIES) {
    const button = h('button', {
      class: 'rail-btn',
      type: 'button',
      'aria-label': entry.title,
      'data-panel': entry.name
    }) as HTMLButtonElement;
    button.appendChild(icon(entry.icon, 20));
    button.appendChild(h('span', { class: 'rname', text: entry.title }));
    const badge = h('span', { class: 'badge' });
    badge.hidden = true;
    button.appendChild(badge);
    const handler = (): void => deps.onPanel(entry.name);
    button.addEventListener('click', handler);
    unbound.push(() => button.removeEventListener('click', handler));
    railButtons.set(entry.name, button);
    rail.appendChild(button);
  }

  let lastBuildMode: string | null | undefined = undefined;
  let lastPanel: string | null = null;

  const update = (state: ToolbarState): void => {
    const unlocked = new Set(state.tools);
    for (const [tool, button] of toolButtons) {
      const isCurrent = tool === state.selectedTool;
      toggleCls(button, 'on', isCurrent);
      toggleCls(button, 'locked', !unlocked.has(tool));
      setAttr(button, 'aria-pressed', isCurrent ? 'true' : 'false');
    }

    if (lastBuildMode !== state.buildMode) {
      lastBuildMode = state.buildMode;
      toggleCls(build, 'on', state.buildMode !== null);
      buildTick.style.opacity = state.buildMode ? '0.9' : '0';
    }

    if (lastPanel !== state.activePanel) {
      lastPanel = state.activePanel;
      for (const [name, button] of railButtons) {
        toggleCls(button, 'on', name === state.activePanel);
      }
    }

    for (const [name, button] of railButtons) {
      const badge = button.querySelector<HTMLElement>('.badge');
      if (!badge) continue;
      const value = state.badges[name] ?? 0;
      if (value > 0) {
        badge.hidden = false;
        const text = value > 99 ? '99+' : String(value);
        if (badge.textContent !== text) badge.textContent = text;
      } else if (!badge.hidden) {
        badge.hidden = true;
      }
    }
  };

  const setCompact = (landscape: boolean): void => {
    // 横屏视口矮：把不常用的入口收进可换行的一行，避免遮挡世界
    rail.style.maxHeight = landscape ? '' : 'min(46vh, 420px)';
  };

  const destroy = (): void => {
    for (const fn of unbound.splice(0, unbound.length)) fn();
    toolButtons.clear();
    railButtons.clear();
    bar.replaceChildren();
    rail.replaceChildren();
  };

  setCompact(false);
  return { update, setCompact, destroy };
}

export { PANEL_ENTRIES, TOOL_ORDER };
