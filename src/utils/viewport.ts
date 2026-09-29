/** 移动端浏览器适配：把可视高度写进 CSS 变量，规避 iOS/Android 地址栏抖动。 */

export function installViewportLocks(): void {
  const set = (): void => {
    const h = window.visualViewport?.height ?? window.innerHeight;
    document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
    const w = window.visualViewport?.width ?? window.innerWidth;
    document.documentElement.style.setProperty('--app-w', `${Math.round(w)}px`);
  };
  set();
  window.addEventListener('resize', set, { passive: true });
  window.visualViewport?.addEventListener('resize', set, { passive: true });

  // 阻止画布区域的下拉刷新与双指缩放（HUD 内的滚动面板不受影响）
  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.scrollable')) return;
      if (target.closest('#game-container')) e.preventDefault();
    },
    { passive: false }
  );

  document.addEventListener('gesturestart', (e: Event) => e.preventDefault());
  window.addEventListener('orientationchange', () => setTimeout(set, 120));
}

export function isCoarsePointer(): boolean {
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}

export function isLandscape(): boolean {
  return window.innerWidth > window.innerHeight;
}
