/** 加载进度与启动屏的桥：DOM 由 index.html 提供，Phaser 场景只写百分比与文案 */

let current = 0;
const label = (): HTMLElement | null => document.getElementById('splash-status');
const bar = (): HTMLElement | null => document.getElementById('splash-progress');

export function reportProgress(value: number, text?: string): void {
  current = Math.max(current, Math.min(1, value));
  const el = bar();
  if (el) el.style.width = `${Math.round(current * 100)}%`;
  if (text) {
    const l = label();
    if (l) l.textContent = text;
  }
}

export function hideSplash(): void {
  const splash = document.getElementById('boot-splash');
  if (splash) {
    splash.style.transition = 'opacity 320ms ease';
    splash.style.opacity = '0';
    splash.style.pointerEvents = 'none';
    window.setTimeout(() => splash.remove(), 360);
  }
}

export function showSplashError(message: string): void {
  const l = label();
  if (l) {
    l.textContent = message;
    l.style.color = '#e77f6a';
  }
}

export function loadProgress(): number {
  return current;
}
