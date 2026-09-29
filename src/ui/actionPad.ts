import type { ToolType } from '../game/types';
import type { ControlSink } from './HUD';
import { TOOL_VERB, h, icon, iconSpan, setText } from './render';

/**
 * 右下主动作键 + 上下文提示（拇指热区）。
 *  · 短按 = 一次主动作；按住 320ms 后每 240ms 连续触发（砍树/收获这类重复动作）
 *  · 建造模式下按钮切成"放置"，旁边出现"取消"
 *  · 另负责"点地面 → 走到该处并交互"：把 #game-container 上的点击转发给 InputBridge，
 *    HUD 不需要知道世界坐标换算（换算仍由 MainScene 负责）
 */

const REPEAT_DELAY_MS = 320;
const REPEAT_INTERVAL_MS = 240;

/** §16 钓鱼语境：由 HUD 从快照判定（工具 = 鱼竿 且 目标是水域） */
export interface FishingContext {
  active: boolean;
  /** 目标水域格坐标；契约尚未暴露目标地块时为 null，此时用"点水面下竿"兜底 */
  tx: number | null;
  ty: number | null;
}

export interface ActionPadState {
  contextHint: string | null;
  selectedTool: ToolType;
  buildMode: string | null;
  buildLabel: string | null;
  /** 面板打开 / 未 mount 时禁用交互 */
  blocked: boolean;
  fishing: FishingContext;
  /** 玩家脚下的建筑名（出现 ⓘ 详情键，§23 升级 / 拆除 / 畜群入口） */
  buildingNearby: string | null;
  /** 核心给出的"按下会执行什么"。文案与可用性一律以它为准，不再由工具反推 */
  action?: { verb: string; enabled: boolean; reason: string | null; kind: 'work' | 'build' | 'idle' } | null;
}

export interface ActionPadDeps {
  sink: ControlSink;
  gameContainer: HTMLElement | null;
  onConfirmBuild(): void;
  onCancelBuild(): void;
  onFish(tx: number, ty: number): void;
  onOpenBuilding(): void;
  isBlocked(): boolean;
}

export interface ActionPadApi {
  update(state: ActionPadState): void;
  destroy(): void;
}

export function createActionPad(pad: HTMLElement, deps: ActionPadDeps): ActionPadApi {
  const chip = h('div', { class: 'act-context hide' });

  const glyphHost = h('span', { class: 'ico' });
  const label = h('span', { class: 'act-label', text: '动作' });
  const main = h('button', { class: 'act-main', type: 'button', 'aria-label': '主动作' }, glyphHost, label);

  const cancelBtn = h(
    'button',
    { class: 'act-side hide', type: 'button', 'aria-label': '取消建造' },
    iconSpan('close', 22)
  );
  const infoBtn = h(
    'button',
    { class: 'act-side act-side--info hide', type: 'button', 'aria-label': '查看脚下设施' },
    iconSpan('info', 22)
  );
  const row = h('div', { class: 'act-row' }, cancelBtn, infoBtn, main);
  pad.appendChild(chip);
  pad.appendChild(row);

  let repeatTimer = 0;
  let holdTimer = 0;
  let building = false;
  let fishing: FishingContext = { active: false, tx: null, ty: null };
  let lastGlyphKey = '';
  let lastHint: string | null = null;

  const fire = (): void => {
    if (deps.isBlocked()) return;
    if (building) {
      deps.onConfirmBuild();
      return;
    }
    if (fishing.active && fishing.tx !== null && fishing.ty !== null) {
      deps.onFish(fishing.tx, fishing.ty);
      return;
    }
    deps.sink.pressAction();
  };

  const stopRepeat = (): void => {
    window.clearTimeout(holdTimer);
    window.clearInterval(repeatTimer);
    holdTimer = 0;
    repeatTimer = 0;
  };

  const onMainDown = (event: Event): void => {
    event.preventDefault();
    if (deps.isBlocked()) return;
    fire();
    // 建造与钓鱼都不做连发：钓鱼每次下竿都要结算水域鱼群（§16 过度捕捞）
    if (building || (fishing.active && fishing.tx !== null)) return;
    holdTimer = window.setTimeout(() => {
      repeatTimer = window.setInterval(() => {
        if (deps.isBlocked()) stopRepeat();
        else deps.sink.pressAction();
      }, REPEAT_INTERVAL_MS);
    }, REPEAT_DELAY_MS);
  };

  const onMainUp = (event: Event): void => {
    event.preventDefault();
    stopRepeat();
  };

  const onCancel = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    deps.onCancelBuild();
  };

  const onInfo = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    deps.onOpenBuilding();
  };

  main.addEventListener('pointerdown', onMainDown);
  main.addEventListener('pointerup', onMainUp);
  main.addEventListener('pointercancel', onMainUp);
  main.addEventListener('pointerleave', onMainUp);
  // 触屏上的 pointer 事件已覆盖 click 语义；桌面保底：click 再触发一次会被 down 抑制
  main.addEventListener('click', (event: Event) => event.preventDefault());
  cancelBtn.addEventListener('click', onCancel);
  infoBtn.addEventListener('click', onInfo);

  // --- 点地面寻路 / 交互 ------------------------------------------------------

  let tapStartX = 0;
  let tapStartY = 0;
  let tapStartAt = 0;

  const onTapStart = (event: Event): void => {
    const touch = event as TouchEvent;
    const t = touch.changedTouches?.[0];
    if (!t) return;
    tapStartX = t.clientX;
    tapStartY = t.clientY;
    tapStartAt = performance.now();
  };

  const onTapEnd = (event: Event): void => {
    const touch = event as TouchEvent;
    const t = touch.changedTouches?.[0];
    if (!t) return;
    if (deps.isBlocked()) return;
    const moved = Math.hypot(t.clientX - tapStartX, t.clientY - tapStartY);
    if (moved > 26 || performance.now() - tapStartAt > 600) return;
    deps.sink.tapAtScreen(t.clientX, t.clientY);
  };

  const onMouseUp = (event: Event): void => {
    const mouse = event as MouseEvent;
    if (deps.isBlocked() || mouse.button !== 0) return;
    deps.sink.tapAtScreen(mouse.clientX, mouse.clientY);
  };

  const container = deps.gameContainer;
  if (container) {
    container.addEventListener('touchstart', onTapStart, { passive: true });
    container.addEventListener('touchend', onTapEnd, { passive: true });
    container.addEventListener('mouseup', onMouseUp);
  }

  const update = (state: ActionPadState): void => {
    building = state.buildMode !== null;
    fishing = state.fishing;
    main.classList.toggle('build', building);
    main.classList.toggle('fishing', fishing.active && !building);
    cancelBtn.classList.toggle('hide', !building);
    infoBtn.classList.toggle('hide', building || state.buildingNearby === null);
    if (state.buildingNearby !== null) infoBtn.setAttribute('aria-label', `查看 ${state.buildingNearby}`);
    // 面板打开时禁用；核心说"走近一点/没什么可做"时也禁用（并给出原因）
    const blocked = state.blocked || (state.action ? !state.action.enabled : false);
    main.setAttribute('aria-disabled', blocked ? 'true' : 'false');
    main.style.opacity = blocked ? '0.55' : '';

    if (building) {
      setText(label, '放置');
      if (lastGlyphKey !== 'build') {
        lastGlyphKey = 'build';
        glyphHost.replaceChildren(iconSpan('build', 26));
      }
      const text = state.buildLabel ? `放置：${state.buildLabel}` : '点地面放置';
      setText(chip, text);
      chip.classList.remove('hide');
      lastHint = text;
    } else {
      // 文案来自核心：它知道目标格上到底是什么（树/作物/畜舍/水），
      // 用工具反推会出现"显示翻土、实际砍树"的分叉
      const verb = state.action?.verb ?? (fishing.active ? '钓鱼' : (TOOL_VERB[state.selectedTool] ?? '动作'));
      const isFish = verb === '钓鱼';
      setText(label, verb);
      if (lastGlyphKey !== (isFish ? 'fish' : state.selectedTool)) {
        lastGlyphKey = isFish ? 'fish' : state.selectedTool;
        glyphHost.replaceChildren(icon(isFish ? 'fish' : state.selectedTool, 26));
      }
      // 钓鱼语境优先占提示位：移动端需要知道"这一竿下在哪、能不能下"
      const text = fishing.active
        ? fishing.tx !== null && fishing.ty !== null
          ? `水域 ${fishing.tx},${fishing.ty} · 按下竿`
          : '对准水域 · 点水面下竿'
        : state.contextHint;
      if (text !== lastHint) {
        lastHint = text;
        if (text) {
          setText(chip, text);
          chip.classList.remove('hide');
        } else {
          chip.classList.add('hide');
        }
      }
    }
  };

  const destroy = (): void => {
    stopRepeat();
    main.removeEventListener('pointerdown', onMainDown);
    main.removeEventListener('pointerup', onMainUp);
    main.removeEventListener('pointercancel', onMainUp);
    main.removeEventListener('pointerleave', onMainUp);
    cancelBtn.removeEventListener('click', onCancel);
    infoBtn.removeEventListener('click', onInfo);
    if (container) {
      container.removeEventListener('touchstart', onTapStart);
      container.removeEventListener('touchend', onTapEnd);
      container.removeEventListener('mouseup', onMouseUp);
    }
    pad.replaceChildren();
  };

  return { update, destroy };
}
