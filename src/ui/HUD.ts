import type { HUD, HUDHost, HUDStateSnapshot, ToastKind } from './contract';
import type { ToolType } from '../game/types';
import hudCss from '../styles/hud.css?inline';
import { isCoarsePointer, isLandscape } from '../utils/viewport';
import { createActionPad } from './actionPad';
import { createJoystick } from './joystick';
import { PANEL_NAMES, createPanels } from './panels';
import { TOOL_LABEL, bindGlobal, h, icon, setText, toggleCls } from './render';
import { TOOL_ORDER, createToolbar } from './toolbar';
import { createTopbar } from './topbar';
import { createToastLayer } from './toast';

/**
 * DOM HUD 组合层（§40）。主场景只通过 HUD 契约与本模块交互：
 *   mount(host, input) → 每帧 render(snapshot) → toast / openPanel / setOrientation / destroy
 *
 * 移动端优先：摇杆左下、主动作键右下、面板入口右缘竖条、顶部两簇信息；
 * 桌面（fine pointer）隐藏虚拟控件换成键盘提示条。
 */

/** HUD → InputBridge 的写入通道（契约里 InputBridge 只有读接口，见文件末尾说明） */
export interface ControlSink {
  setMove(x: number, y: number): void;
  setRun(run: boolean): void;
  pressAction(): void;
  tapAtScreen(clientX: number, clientY: number): void;
  reset(): void;
}

export interface TouchChannels {
  axis: { x: number; y: number };
  run: boolean;
  actionSerial: number;
  tap: { x: number; y: number; at: number } | null;
}

const STYLE_ID = 'ecovillage-hud-style';
/** 节流：手机每帧写 DOM 会掉帧，这里压到 ~8 次/秒（要求 ≤30 次/秒） */
const RENDER_INTERVAL_MS = 120;
/** 低频派生数据（可研究科技数量等） */
const SLOW_INTERVAL_MS = 1000;

const TOOL_KEYS = TOOL_ORDER;

/** 面板快捷键（避开 WASD / Space / Shift，见 help 面板） */
const PANEL_KEYS: Record<string, string> = {
  i: 'inventory',
  b: 'build',
  p: 'craft',
  t: 'tech',
  g: 'eco',
  v: 'village',
  n: 'orders',
  m: 'save',
  h: 'help'
};

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = hudCss;
  document.head.appendChild(style);
}

const noopHost: HUDHost = {
  selectTool: () => undefined,
  cycleTool: () => undefined,
  setBuildMode: () => undefined,
  confirmBuildAtCursor: () => undefined,
  cancelBuild: () => undefined,
  sellItem: () => undefined,
  sellAll: () => undefined,
  craft: () => undefined,
  acceptOrder: () => undefined,
  deliverOrder: () => undefined,
  research: () => undefined,
  save: () => undefined,
  load: () => undefined,
  newGame: () => undefined,
  setPaused: () => undefined,
  toggleFullscreen: () => undefined,
  listBuildOptions: () => [],
  listCraftOptions: () => [],
  listTechOptions: () => []
};

export function createHUD(): HUD {
  let host: HUDHost = noopHost;
  let mounted = false;
  let destroyed = false;
  let touchMode = false;

  let pending: HUDStateSnapshot | null = null;
  let lastRenderAt = 0;
  let urgentKey = '';

  const bufferedToasts: { message: string; kind: ToastKind }[] = [];

  let hudRoot: HTMLElement | null = null;
  let topbar: ReturnType<typeof createTopbar> | null = null;
  let toolbar: ReturnType<typeof createToolbar> | null = null;
  let panels: ReturnType<typeof createPanels> | null = null;
  let toasts: ReturnType<typeof createToastLayer> | null = null;
  let joystick: ReturnType<typeof createJoystick> | null = null;
  let actionPad: ReturnType<typeof createActionPad> | null = null;
  let sink: ControlSink | null = null;
  let buildBanner: HTMLElement | null = null;
  let pausedBanner: HTMLElement | null = null;
  let releaseGlobal: (() => void)[] = [];
  let buildLabelCache = { id: null as string | null, label: '' };

  // ------------------------------------------------------------------ 挂载

  const mount = (nextHost: HUDHost, nextSink: ControlSink): void => {
    if (destroyed) return;
    host = nextHost ?? noopHost;
    hudRoot = document.getElementById('hud-root');
    const timeCluster = document.getElementById('cluster-time');
    const statsCluster = document.getElementById('cluster-stats');
    const railCluster = document.getElementById('cluster-panels');
    const dock = document.getElementById('cluster-dock');
    const joystickZone = document.getElementById('joystick-zone');
    const toolbarRow = document.getElementById('toolbar');
    const actionZone = document.getElementById('action-pad');
    const modalRoot = document.getElementById('modal-root');
    const toastRoot = document.getElementById('toast-root');
    if (!hudRoot || !timeCluster || !statsCluster || !railCluster || !dock) return;

    ensureStyles();
    touchMode = detectTouch();
    sink = nextSink;

    toasts = createToastLayer(toastRoot ?? hudRoot);
    for (const buffered of bufferedToasts.splice(0)) toasts.push(buffered.message, buffered.kind);

    topbar = createTopbar(timeCluster, statsCluster);

    // 移动端节奏：种完地不必守着屏幕。点时间簇即可跳到次日清晨（会结算生长/喂食/产蛋）。
    const waitBtn = h('button', {
      class: 'wait-btn',
      type: 'button',
      'aria-label': '跳到明天',
      text: '跳到明天 ⏩'
    });
    releaseGlobal.push(bindGlobal(waitBtn, 'click', () => host?.fastForward?.(1)));
    timeCluster.appendChild(waitBtn);

    toolbar = createToolbar(toolbarRow ?? dock, railCluster, {
      onSelectTool: (tool) => selectToolGuarded(tool),
      onPanel: (name) => togglePanel(name)
    });

    if (modalRoot) {
      panels = createPanels(modalRoot, {
        host: () => host,
        toast: (message, kind) => toast(message, kind),
        openPanel: (name) => togglePanel(name),
        invalidate: () => flush(true)
      });
    }

    if (joystickZone && sink) joystick = createJoystick(joystickZone, sink);

    if (actionZone && sink) {
      actionPad = createActionPad(actionZone, {
        sink,
        gameContainer: document.getElementById('game-container'),
        onConfirmBuild: () => host.confirmBuildAtCursor(),
        onCancelBuild: () => host.cancelBuild(),
        isBlocked: () => !mounted || panels?.current() != null
      });
    }

    // 顶部横幅：建造模式 / 暂停
    const header = hudRoot.querySelector('.hud-top');
    const parent = header ?? hudRoot;
    buildBanner = makeBanner('banner--build', 'build', () => host.cancelBuild());
    pausedBanner = makeBanner('banner--paused', 'play', () => host.setPaused(false));
    parent.appendChild(buildBanner);
    parent.appendChild(pausedBanner);

    // 桌面键盘提示条
    const kbd = h(
      'div',
      { class: 'kbd-bar' },
      keyHint('W A S D', '移动'),
      keyHint('Shift', '奔跑'),
      keyHint('空格', '使用工具'),
      keyHint('1-8', '换工具'),
      keyHint('I / B / T', '面板'),
      keyHint('Esc', '暂停')
    );
    dock.appendChild(kbd);

    applyOrientation(isLandscape());
    applyPointerMode();

    releaseGlobal.push(bindGlobal(window, 'keydown', onKeyDown));
    releaseGlobal.push(
      bindGlobal(window, 'orientationchange', () => {
        window.setTimeout(() => applyOrientation(isLandscape()), 120);
      })
    );
    releaseGlobal.push(
      bindGlobal(window, 'resize', () => {
        applyOrientation(isLandscape());
      })
    );

    mounted = true;
    markSplashDone();
    flush(true);
  };

  // ------------------------------------------------------------------ 渲染

  const render = (state: HUDStateSnapshot): void => {
    if (destroyed) return;
    pending = state;
    if (!mounted) return;
    const key = `${state.selectedTool}|${state.buildMode}|${state.paused}|${state.contextHint ?? ''}|${panels?.current() ?? ''}`;
    const now = performance.now();
    if (key !== urgentKey) {
      // 工具/建造/暂停/上下文这类"玩家刚做了什么"的变化立刻上屏
      urgentKey = key;
      flush(true);
    } else if (now - lastRenderAt >= RENDER_INTERVAL_MS) {
      flush(false);
    }
  };

  let renderFaults = 0;

  const flush = (force: boolean): void => {
    const state = pending;
    if (!state || !mounted) return;
    const now = performance.now();
    if (!force && now - lastRenderAt < RENDER_INTERVAL_MS) return;
    lastRenderAt = now;

    try {
      paint(state, now);
    } catch (error) {
      // 系统侧接口只实现一半时，HUD 不能把 Phaser 的主循环一起带崩
      if (renderFaults < 3) {
        renderFaults += 1;
        console.error('[HUD] 渲染跳过', error);
      }
    }
  };

  const paint = (state: HUDStateSnapshot, now: number): void => {
    topbar?.update(state);
    toolbar?.update({
      selectedTool: state.selectedTool,
      tools: state.tools,
      buildMode: state.buildMode,
      activePanel: panels?.current() ?? null,
      badges: slowBadges(state, now)
    });
    const buildLabel = buildNameOf(state.buildMode);
    actionPad?.update({
      contextHint: state.contextHint,
      selectedTool: state.selectedTool,
      buildMode: state.buildMode,
      buildLabel,
      blocked: panels?.current() != null
    });
    panels?.refresh(state);

    if (hudRoot) {
      toggleCls(hudRoot, 'panel-open', panels?.current() != null);
      toggleCls(hudRoot, 'building', state.buildMode !== null);
    }
    updateBanner(
      buildBanner,
      state.buildMode !== null,
      `建造模式 · ${buildLabel || '选择设施'} · 点地面放置`,
      '退出'
    );
    updateBanner(pausedBanner, state.paused, '游戏已暂停', '继续');
  };

  let badgeCache = { at: 0, value: {} as Record<string, number> };

  /** 低频派生数据：每 SLOW_INTERVAL_MS 才向 host 取一次完整列表 */
  const slowBadges = (state: HUDStateSnapshot, now: number): Record<string, number> => {
    if (now - badgeCache.at > SLOW_INTERVAL_MS) {
      badgeCache = { at: now, value: {} };
      try {
        const techs = host.listTechOptions();
        badgeCache.value.tech = techs.filter((t) => !t.researched && t.affordable && t.requires.length === 0).length;
      } catch {
        badgeCache.value.tech = 0;
      }
    }
    const badges: Record<string, number> = { ...badgeCache.value };
    badges.inventory = state.inventory.length;
    badges.orders = state.orders.length;
    return badges;
  };

  const buildNameOf = (buildingId: string | null): string => {
    if (buildingId === null) return '';
    if (buildLabelCache.id === buildingId && buildLabelCache.label) return buildLabelCache.label;
    let label = '';
    try {
      const found = host.listBuildOptions().find((option) => option.buildingId === buildingId);
      label = found ? found.name : '';
    } catch {
      label = '';
    }
    buildLabelCache = { id: buildingId, label };
    return label;
  };

  // ------------------------------------------------------------------ 交互

  const selectToolGuarded = (tool: ToolType): void => {
    const state = pending;
    if (state && !state.tools.includes(tool)) {
      toast(`${TOOL_LABEL[tool]} 还未解锁`, 'warn');
      return;
    }
    host.selectTool(tool);
    flush(true);
  };

  const togglePanel = (name: string): void => {
    if (!mounted || panels === null) return;
    if (PANEL_NAMES.indexOf(name) < 0) return;
    if (panels.current() === name) {
      panels.close();
    } else {
      panels.open(name);
    }
    flush(true);
  };

  const openPanel = (name: string): void => {
    if (!mounted || panels === null) return;
    if (panels.open(name)) flush(true);
  };

  const closePanel = (): void => {
    if (panels === null) return;
    panels.close();
    flush(true);
  };

  const toast = (message: string, kind: ToastKind = 'info'): void => {
    if (!mounted || toasts === null) {
      if (bufferedToasts.length < 3) bufferedToasts.push({ message, kind });
      return;
    }
    toasts.push(message, kind);
  };

  const onKeyDown = (event: Event): void => {
    const key = (event as KeyboardEvent).key;
    if ((event as KeyboardEvent).metaKey || (event as KeyboardEvent).ctrlKey || (event as KeyboardEvent).altKey) return;
    if (!mounted) return;
    const state = pending;

    if (key === 'Escape') {
      event.preventDefault();
      if (panels?.current() != null) {
        closePanel();
        return;
      }
      if (state?.buildMode) {
        host.cancelBuild();
        flush(true);
        return;
      }
      host.setPaused(!(state?.paused ?? false));
      flush(true);
      return;
    }

    if (panels?.current() != null) {
      // 面板打开时只允许 Esc 与"同一个快捷键"收起
      const lower = key.toLowerCase();
      if (PANEL_KEYS[lower] !== panels.current()) return;
    }

    if (key >= '1' && key <= '8') {
      const tool = TOOL_KEYS[Number(key) - 1];
      if (tool) {
        event.preventDefault();
        selectToolGuarded(tool);
      }
      return;
    }

    if (key === 'q' || key === 'Q') {
      event.preventDefault();
      host.cycleTool(-1);
      flush(true);
      return;
    }
    if (key === 'e' || key === 'E') {
      event.preventDefault();
      host.cycleTool(1);
      flush(true);
      return;
    }
    if (key === 'f' || key === 'F') {
      event.preventDefault();
      host.toggleFullscreen();
      return;
    }

    const panel = PANEL_KEYS[key.toLowerCase()];
    if (panel) {
      event.preventDefault();
      togglePanel(panel);
    }
  };

  // ------------------------------------------------------------------ 形态

  const isTouch = (): boolean => (mounted ? touchMode : detectTouch());

  const setOrientation = (landscape: boolean): void => {
    applyOrientation(landscape);
  };

  const applyOrientation = (landscape: boolean): void => {
    if (!hudRoot) return;
    toggleCls(hudRoot, 'landscape', landscape);
    toggleCls(hudRoot, 'portrait', !landscape);
    toolbar?.setCompact(landscape);
  };

  const applyPointerMode = (): void => {
    if (!hudRoot) return;
    toggleCls(hudRoot, 'pc', !touchMode);
    toggleCls(hudRoot, 'touch', touchMode);
  };

  // ------------------------------------------------------------------ 销毁

  const destroy = (): void => {
    destroyed = true;
    mounted = false;
    for (const release of releaseGlobal.splice(0)) release();
    sink?.reset();
    joystick?.destroy();
    actionPad?.destroy();
    panels?.destroy();
    toolbar?.destroy();
    topbar?.destroy();
    toasts?.destroy();
    buildBanner?.remove();
    pausedBanner?.remove();
    hudRoot?.querySelector('.kbd-bar')?.remove();
    joystick = null;
    actionPad = null;
    panels = null;
    toolbar = null;
    topbar = null;
    toasts = null;
    sink = null;
    pending = null;
  };

  return { mount, render, toast, openPanel, closePanel, isTouch, setOrientation, destroy };

  // ---------------------------------------------------------------- 横幅工厂
  /** 整块可点的横幅按钮（≥44px 高），避免手机上出现小得戳不到的关闭键 */
  function makeBanner(variant: string, glyph: string, onAction: () => void): HTMLButtonElement {
    const text = h('span', { class: 'txt' });
    const el = h('button', { class: `banner ${variant}`, type: 'button' }) as HTMLButtonElement;
    el.appendChild(icon(glyph, 16));
    el.appendChild(text);
    el.addEventListener('click', (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      onAction();
      flush(true);
    });
    return el;
  }

  function updateBanner(banner: HTMLElement | null, visible: boolean, message: string, action: string): void {
    if (!banner) return;
    toggleCls(banner, 'show', visible);
    if (visible) {
      const label = banner.querySelector('.txt');
      if (label) setText(label, message);
    }
    banner.setAttribute('aria-label', action);
  }
}

// ---------------------------------------------------------------------------
// 输入通道
// ---------------------------------------------------------------------------

/**
 * InputBridge 契约只有读接口（axis()/isRunning()/actionPressed()/tapTarget()），
 * 因此 HUD 用"尽力而为"的三级写入策略，MainScene 任选其一即可对接：
 *   1) 若 bridge 上存在 setAxis/setMove、setRun/setRunning、pressAction/triggerAction、
 *      setTapTargetScreen 等方法，直接调用；
 *   2) 否则尝试就地改写 bridge.axis() / bridge.tapTarget() 返回的活对象（写后回读校验）；
 *   3) 最后兜底：把状态镜像到 window.__ecovillageTouch，并派发 ecovillage:* 自定义事件，
 *      场景侧监听事件即可，无需暴露内部字段。
 * 说明：主动作键与摇杆必须有一条通路，否则移动端无法操作（§70 验收链路）。
 */

declare global {
  interface Window {
    /** HUD 触控状态的兜底镜像，MainScene 可直接读取（见 createControlSink 注释） */
    __ecovillageTouch?: TouchChannels;
  }
}

function keyHint(keys: string, label: string): HTMLElement {
  const wrap = h('span', { class: 'kbd-hint' });
  wrap.appendChild(h('kbd', { text: keys }));
  wrap.appendChild(h('span', { class: 'kbd-what', text: label }));
  return wrap;
}

function detectTouch(): boolean {
  try {
    return isCoarsePointer();
  } catch {
    return typeof window !== 'undefined' && 'ontouchstart' in window;
  }
}

/** BootScene/PreloadScene 负责进度文案；HUD 挂载即代表世界可用，做一次幂等收尾 */
function markSplashDone(): void {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  const bar = document.getElementById('splash-progress');
  if (bar) bar.style.width = '100%';
  window.setTimeout(() => {
    splash.classList.add('gone');
    window.setTimeout(() => splash.remove(), 600);
  }, 160);
}
