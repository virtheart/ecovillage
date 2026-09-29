import type { ControlSink } from './HUD';
import { h } from './render';

/**
 * 虚拟摇杆（移动优先）：
 *  · floating origin —— 手指在左下热区任意位置按下即为杆心，避免手机上的盲摸
 *  · 只跟踪第一个触点，其余手指（点动作键 / 双指缩放）被忽略
 *  · 死区 0.18：小幅抖动不产生位移；推到底（≥0.88）自动进入跑步
 *  · 松手 / 触点丢失 / 窗口失焦 一律回零，避免玩家"卡住往前走"
 *  · 热区里**没推开**的一次轻点当作点地交给世界 —— 这块热区有 52vw×168px，
 *    正好是拇指最够得着的地方，全吞掉就等于"点地面没反应"。
 */

const DEAD_ZONE = 0.18;
const RUN_THRESHOLD = 0.88;
/** 摇杆可移动半径（px），与 .js-base 尺寸对应 */
const THROW_RADIUS = 56;
const BASE_SIZE = 128;
/** 手指移动超过这个距离就不算"轻点" */
const TAP_SLOP = 14;
/** 按住超过这个时间也不算轻点（是在瞄准/犹豫） */
const TAP_MAX_MS = 600;

export interface JoystickApi {
  reset(): void;
  isDragging(): boolean;
  destroy(): void;
}

export function createJoystick(
  zone: HTMLElement,
  sink: ControlSink,
  isBlocked: () => boolean = () => false
): JoystickApi {
  const base = h('div', { class: 'js-base' }, h('div', { class: 'js-run-ring' }));
  const knob = h('div', { class: 'js-knob' });
  zone.appendChild(base);
  zone.appendChild(knob);
  zone.setAttribute('aria-hidden', 'true');

  let pointerId: number | null = null;
  let originX = 0;
  let originY = 0;
  let lastAxis = 0;
  let lastRun = false;
  let dragging = false;
  let tapStartX = 0;
  let tapStartY = 0;
  let tapStartAt = 0;
  let tapCandidate = false;

  const zoneRect = (): DOMRect => zone.getBoundingClientRect();

  const placeVisual = (x: number, y: number, offsetX: number, offsetY: number): void => {
    base.style.left = `${x}px`;
    base.style.top = `${y}px`;
    knob.style.left = `${x + offsetX}px`;
    knob.style.top = `${y + offsetY}px`;
  };

  const clearVisual = (): void => {
    base.style.removeProperty('left');
    base.style.removeProperty('top');
    knob.style.removeProperty('left');
    knob.style.removeProperty('top');
  };

  const writeAxis = (x: number, y: number): void => {
    sink.setMove(x, y);
  };

  const reset = (): void => {
    dragging = false;
    pointerId = null;
    tapCandidate = false;
    if (lastAxis !== 0) {
      lastAxis = 0;
      writeAxis(0, 0);
    }
    if (lastRun) {
      lastRun = false;
      sink.setRun(false);
    }
    zone.classList.remove('active', 'running');
    clearVisual();
  };

  const begin = (id: number, clientX: number, clientY: number): void => {
    const rect = zoneRect();
    // 把杆心约束在热区内，保证外圈可视化不会被裁掉
    const half = BASE_SIZE / 2;
    originX = Math.min(Math.max(clientX - rect.left, half * 0.55), Math.max(rect.width - half * 0.55, half * 0.55));
    originY = Math.min(Math.max(clientY - rect.top, half * 0.5), Math.max(rect.height - half * 0.5, half * 0.5));
    pointerId = id;
    dragging = true;
    tapStartX = clientX;
    tapStartY = clientY;
    tapStartAt = performance.now();
    tapCandidate = true;
    zone.classList.add('active');
    placeVisual(originX, originY, 0, 0);
  };

  const move = (clientX: number, clientY: number): void => {
    if (!dragging) return;
    if (Math.hypot(clientX - tapStartX, clientY - tapStartY) > TAP_SLOP) tapCandidate = false;
    const rect = zoneRect();
    const rawX = clientX - rect.left - originX;
    const rawY = clientY - rect.top - originY;
    const dist = Math.hypot(rawX, rawY);
    const magnitude = dist > 0 ? Math.min(1, dist / THROW_RADIUS) : 0;
    const dirX = dist > 0 ? rawX / dist : 0;
    const dirY = dist > 0 ? rawY / dist : 0;

    const visual = dist > THROW_RADIUS ? THROW_RADIUS / dist : 1;
    placeVisual(originX, originY, rawX * visual, rawY * visual);

    const shaped = magnitude <= DEAD_ZONE ? 0 : (magnitude - DEAD_ZONE) / (1 - DEAD_ZONE);
    if (shaped !== lastAxis || shaped > 0) {
      lastAxis = shaped;
      writeAxis(dirX * shaped, dirY * shaped);
    }

    const run = magnitude >= RUN_THRESHOLD;
    if (run !== lastRun) {
      lastRun = run;
      sink.setRun(run);
      zone.classList.toggle('running', run);
    }
  };

  // --- touch：只用第一个触点 -------------------------------------------------

  const onTouchStart = (event: TouchEvent): void => {
    if (pointerId !== null) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    event.preventDefault();
    begin(touch.identifier, touch.clientX, touch.clientY);
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (pointerId === null) return;
    event.preventDefault();
    for (let i = 0; i < event.changedTouches.length; i += 1) {
      const touch = event.changedTouches[i];
      if (touch && touch.identifier === pointerId) {
        move(touch.clientX, touch.clientY);
        return;
      }
    }
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (pointerId === null) return;
    for (let i = 0; i < event.changedTouches.length; i += 1) {
      const touch = event.changedTouches[i];
      if (touch && touch.identifier === pointerId) {
        const stayed = tapCandidate && Math.hypot(touch.clientX - tapStartX, touch.clientY - tapStartY) <= TAP_SLOP;
        const quick = performance.now() - tapStartAt <= TAP_MAX_MS;
        event.preventDefault();
        reset();
        if (stayed && quick && !isBlocked()) sink.tapAtScreen(touch.clientX, touch.clientY);
        return;
      }
    }
  };

  // --- 鼠标兜底（桌面端验证摇杆逻辑用；pc 模式下 zone 已被 CSS 隐藏） ---------

  const onMouseDown = (event: MouseEvent): void => {
    if (pointerId !== null) return;
    event.preventDefault();
    begin(-1, event.clientX, event.clientY);
  };
  const onMouseMove = (event: MouseEvent): void => {
    if (pointerId !== -1) return;
    event.preventDefault();
    move(event.clientX, event.clientY);
  };
  const onMouseUp = (event: MouseEvent): void => {
    if (pointerId !== -1) return;
    event.preventDefault();
    reset();
  };

  const onBlur = (): void => reset();
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') reset();
  };

  zone.addEventListener('touchstart', onTouchStart, { passive: false });
  // move/end 必须挂在 window：手指滑出热区也要继续跟踪
  window.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('touchend', onTouchEnd, { passive: false });
  window.addEventListener('touchcancel', onTouchEnd, { passive: false });
  zone.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibility);

  return {
    reset,
    isDragging: () => dragging,
    destroy: () => {
      reset();
      zone.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      zone.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      zone.replaceChildren();
    }
  };
}
