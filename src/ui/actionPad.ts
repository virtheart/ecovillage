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

export interface ActionPadState {
  contextHint: string | null;
  selectedTool: ToolType;
  buildMode: string | null;
  buildLabel: string | null;
  /** 面板打开 / 未 mount 时禁用交互 */
  blocked: boolean;
}

export interface ActionPadDeps {
  sink: ControlSink;
  gameContainer: HTMLElement | null;
  onConfirmBuild(): void;
  onCancelBuild(): void;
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
  const row = h('div', { class: 'act-row' }, cancelBtn, main);
  pad.appendChild(chip);
  pad.appendChild(row);

  let repeatTimer = 0;
  let holdTimer = 0;
  let building = false;
  let lastGlyphKey = '';
  let lastHint: string | null = null;

  const fire = (): void => {
    if (deps.isBlocked()) return;
    if (building) {
      deps.onConfirmBuild();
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
    if (building) return;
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

  main.addEventListener('pointerdown', onMainDown);
  main.addEventListener('pointerup', onMainUp);
  main.addEventListener('pointercancel', onMainUp);
  main.addEventListener('pointerleave', onMainUp);
  // 触屏上的 pointer 事件已覆盖 click 语义；桌面保底：click 再触发一次会被 down 抑制
  main.addEventListener('click', (event: Event) => event.preventDefault());
  cancelBtn.addEventListener('click', onCancel);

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
    main.classList.toggle('build', building);
    cancelBtn.classList.toggle('hide', !building);
    main.setAttribute('aria-disabled', state.blocked ? 'true' : 'false');
    main.style.opacity = state.blocked ? '0.55' : '';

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
      const verb = TOOL_VERB[state.selectedTool] ?? '动作';
      setText(label, verb);
      if (lastGlyphKey !== state.selectedTool) {
        lastGlyphKey = state.selectedTool;
        glyphHost.replaceChildren(icon(state.selectedTool, 26));
      }
      const hint = state.contextHint;
      if (hint !== lastHint) {
        lastHint = hint;
        if (hint) {
          setText(chip, hint);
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
    if (container) {
      container.removeEventListener('touchstart', onTapStart);
      container.removeEventListener('touchend', onTapEnd);
      container.removeEventListener('mouseup', onMouseUp);
    }
    pad.replaceChildren();
  };

  return { update, destroy };
}
