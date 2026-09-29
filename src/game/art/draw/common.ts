/**
 * draw/* 共用笔刷层：有机轮廓、平铺环绕散布、光影层次。
 * 这些文件只做 Canvas2D 绘制，不创建 canvas、不引用 Phaser。
 */

import { alpha as withAlpha, shade } from '../palette';

export const TAU = Math.PI * 2;

/** 所有 draw/* 入口的统一签名：纯 Canvas2D 绘制，不建 canvas、不碰 Phaser */
export type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string) => void;

export interface Rng {
  next: () => number;
  range: (min: number, max: number) => number;
  pick: <T>(items: readonly T[]) => T;
}

export function makeRng(seed: number): Rng {
  let s = (seed >>> 0) || 1;
  const next = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + next() * (max - min),
    pick: (items) => items[Math.floor(next() * items.length) % items.length]!
  };
}

export function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 4 帧循环的摆动量：主摆动 + 次级谐波，让树冠/草叶不像线性来回 */
export function sway(frame: number, frames: number, amount: number): number {
  const phase = (frame / Math.max(1, frames)) * TAU;
  return Math.sin(phase) * amount + Math.sin(phase * 2 + 0.7) * amount * 0.35;
}

export function wave(frame: number, frames: number): number {
  return Math.sin((frame / Math.max(1, frames)) * TAU);
}

export function circle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string
): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function ellipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  fill: string,
  stroke?: string,
  lineWidth = 1
): void {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export function rectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r = 0
): void {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function' && radius > 0) {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.rect(x, y, w, h);
}

export function fillRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string,
  lineWidth = 1
): void {
  rectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/** 不规则有机轮廓：半径按 seed 抖动，用来替代"圆=完美圆"的廉价感 */
export function blobPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  wobble = 0.16,
  points = 11
): void {
  const rng = makeRng(seed);
  const offs: number[] = [];
  for (let i = 0; i < points; i++) offs.push(1 - wobble / 2 + rng.next() * wobble);
  ctx.beginPath();
  for (let i = 0; i <= points; i++) {
    const idx = i % points;
    const prev = offs[(idx - 1 + points) % points]!;
    const cur = offs[idx]!;
    const a0 = (idx / points) * TAU;
    const a1 = ((idx + 1) / points) * TAU;
    const mid = (a0 + a1) / 2;
    const r0 = cur * rx;
    const r1 = prev * rx;
    if (i === 0) {
      ctx.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * (cur * ry));
    } else {
      const cxA = cx + Math.cos(mid) * ((r0 + r1) / 2) * 1.04;
      const cyA = cy + Math.sin(mid) * ((cur + prev) / 2) * ry * 1.04;
      ctx.quadraticCurveTo(cxA, cyA, cx + Math.cos(a1) * r0, cy + Math.sin(a1) * (cur * ry));
    }
  }
  ctx.closePath();
}

export function fillBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  seed: number,
  wobble = 0.16,
  stroke?: string,
  lineWidth = 1
): void {
  blobPath(ctx, cx, cy, rx, ry, seed, wobble);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/**
 * 三层上色：暗部底 → 主形 → 高光，形状逐层缩小并向上左偏移。
 * 这是本项目"手绘但不糊"的核心手法，所有实体都走这条路径。
 */
export function shadedBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  base: string,
  seed: number,
  lightFrom = -0.6
): void {
  fillBlob(ctx, cx, cy, rx, ry, shade(base, -0.45), seed + 7, 0.18);
  fillBlob(ctx, cx - rx * 0.04, cy - ry * 0.05, rx * 0.94, ry * 0.94, base, seed, 0.16);
  fillBlob(
    ctx,
    cx - rx * 0.26,
    cy - ry * (0.3 + lightFrom * 0.1),
    rx * 0.55,
    ry * 0.48,
    shade(base, 0.4),
    seed + 13,
    0.22
  );
  fillBlob(
    ctx,
    cx - rx * 0.32,
    cy - ry * 0.4,
    rx * 0.26,
    ry * 0.2,
    shade(base, 0.72),
    seed + 19,
    0.24
  );
}

export function groundShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  opacity = 0.26
): void {
  ellipse(ctx, cx, cy, rx, ry, withAlpha('#1e2b1c', opacity));
  ellipse(ctx, cx, cy, rx * 0.62, ry * 0.66, withAlpha('#141d13', opacity * 0.7));
}

export function outline(ctx: CanvasRenderingContext2D, color: string, lineWidth = 1): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function line(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 1
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function curve(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number]>,
  color: string,
  width = 1
): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const n = pts[i + 1]!;
    ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
  }
  const last = pts[pts.length - 1]!;
  ctx.lineTo(last[0], last[1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** 叶形：两点贝塞尔拼出的柳叶/草叶 */
export function leafShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  wid: number,
  angle: number,
  fill: string,
  vein?: string
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
  ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (vein) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len * 0.92, 0);
    ctx.strokeStyle = vein;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 无缝平铺散布：每个装饰点额外画 8 个跨界副本，
 * 被边界切断的部分会由相邻 tile 的对应副本补回，因此可以任意拼贴。
 */
export function scatter(
  _ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  count: number,
  seed: number,
  draw: (rng: Rng, x: number, y: number) => void,
  wrap = true
): void {
  const rng = makeRng(seed);
  const offsets = wrap ? [-1, 0, 1] : [0];
  for (let i = 0; i < count; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    for (const ox of offsets) {
      for (const oy of offsets) {
        draw(rng, x + ox * w, y + oy * h);
      }
    }
  }
}

/** 正弦周期条纹：横向周期为 w 的整数倍，保证左右无缝 */
export function flowLines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rows: number,
  color: string,
  width: number,
  amp: number,
  harmonics = 2
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  for (let r = 0; r < rows; r++) {
    const baseY = ((r + 0.5) / rows) * h;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const u = (x / w) * TAU;
      const y =
        baseY +
        Math.sin(u * harmonics + r * 1.7) * amp +
        Math.sin(u * (harmonics + 1) - r) * amp * 0.45;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

export function verticalWash(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  top: string,
  bottom: string
): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

export function softVignette(ctx: CanvasRenderingContext2D, w: number, h: number, color: string, strength = 0.25): void {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
  g.addColorStop(0, withAlpha(color, 0));
  g.addColorStop(1, withAlpha(color, strength));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

