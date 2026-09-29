/**
 * HUD 图标（§40 右上金币/能源/水/生态）。
 * 统一做法：深色描边 + 主体渐变 + 左上高光 + 落地阴影，四个图标共用一套光向。
 */

import { Flesh, Materials, Sky, alpha, mix, shade } from '../palette';
import {
  TAU,
  blobPath,
  curve,
  ellipse,
  fillBlob,
  leafShape,
  line,
  rectPath,
  circle
} from './common';

function iconBase(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ellipse(ctx, w * 0.5, h * 0.84, w * 0.3, h * 0.07, alpha('#1b2416', 0.28));
}

function coin(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  iconBase(ctx, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.36;
  circle(ctx, cx, cy + r * 0.12, r, Flesh.coinDark);
  circle(ctx, cx, cy, r, Flesh.coin);
  blobPath(ctx, cx, cy, r * 0.82, r * 0.82, 3, 0.05);
  ctx.strokeStyle = alpha(Flesh.coinDark, 0.75);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  circle(ctx, cx, cy, r * 0.6, shade(Flesh.coin, 0.18));
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, alpha(Flesh.coinLight, 0.9));
  g.addColorStop(0.5, alpha(Flesh.coin, 0.1));
  g.addColorStop(1, alpha(Flesh.coinDark, 0.5));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.34, Math.PI * 1.1, Math.PI * 1.85);
  ctx.strokeStyle = alpha('#fffbe6', 0.85);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.32);
  ctx.quadraticCurveTo(cx + r * 0.3, cy, cx, cy - r * 0.34);
  ctx.quadraticCurveTo(cx - r * 0.3, cy, cx, cy + r * 0.32);
  ctx.fillStyle = alpha(Flesh.coinDark, 0.6);
  ctx.fill();
}

function energy(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  iconBase(ctx, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.4;
  fillBlob(ctx, cx, cy, r, r, mix(Materials.honey, '#fff0b0', 0.35), 7, 0.14, alpha(Materials.hayDark, 0.75), 1);
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  g.addColorStop(0, alpha('#fffbe0', 0.9));
  g.addColorStop(1, alpha(Materials.honey, 0.1));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx + r * 0.18, cy - r * 0.72);
  ctx.lineTo(cx - r * 0.42, cy + r * 0.08);
  ctx.lineTo(cx - r * 0.02, cy + r * 0.08);
  ctx.lineTo(cx - r * 0.2, cy + r * 0.74);
  ctx.lineTo(cx + r * 0.44, cy - r * 0.1);
  ctx.lineTo(cx + r * 0.04, cy - r * 0.1);
  ctx.closePath();
  ctx.fillStyle = alpha('#2a2110', 0.35);
  ctx.fill();
  ctx.save();
  ctx.translate(-0.6, -0.6);
  ctx.fillStyle = '#fff8c8';
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = alpha('#8a6a12', 0.9);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = -1.1 + i * 0.6;
    line(ctx, cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r * 1.05, cx + Math.cos(a) * r * 1.28, cy + Math.sin(a) * r * 1.28, alpha(Materials.honey, 0.75), 1.4);
  }
}

function water(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  iconBase(ctx, w, h);
  const cx = w * 0.5;
  const cy = h * 0.52;
  const r = Math.min(w, h) * 0.4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 1.05);
  ctx.bezierCurveTo(cx + r * 0.92, cy - r * 0.1, cx + r * 0.72, cy + r * 0.85, cx, cy + r * 0.85);
  ctx.bezierCurveTo(cx - r * 0.72, cy + r * 0.85, cx - r * 0.92, cy - r * 0.1, cx, cy - r * 1.05);
  ctx.closePath();
  ctx.fillStyle = Materials.glassDark;
  ctx.fill();
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, alpha(Sky.dayLight, 0.95));
  g.addColorStop(0.45, alpha(mix('#5aa7cf', Sky.dayLight, 0.2), 0.9));
  g.addColorStop(1, alpha('#1f5f80', 0.95));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = alpha('#15455f', 0.85);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.26, cy - r * 0.06, r * 0.22, r * 0.34, -0.4, 0, TAU);
  ctx.fillStyle = alpha('#ffffff', 0.7);
  ctx.fill();
  curve(
    ctx,
    [
      [cx - r * 0.4, cy + r * 0.42],
      [cx, cy + r * 0.28],
      [cx + r * 0.4, cy + r * 0.44]
    ],
    alpha('#eaf7ff', 0.55),
    1.1
  );
}

function leaf(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  iconBase(ctx, w, h);
  const cx = w * 0.5;
  const cy = h * 0.54;
  const r = Math.min(w, h) * 0.42;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.5);
  ctx.beginPath();
  ctx.moveTo(0, r);
  ctx.bezierCurveTo(-r * 1.05, r * 0.2, -r * 0.6, -r * 1.05, 0, -r);
  ctx.bezierCurveTo(r * 0.6, -r * 1.05, r * 1.05, r * 0.2, 0, r);
  ctx.closePath();
  ctx.fillStyle = mix(Materials.leafGreen, '#8fd06a', 0.25);
  ctx.fill();
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, alpha('#c9f0a0', 0.8));
  g.addColorStop(0.6, alpha(Materials.leafGreen, 0.2));
  g.addColorStop(1, alpha('#2c5b26', 0.7));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = alpha('#25451f', 0.9);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  line(ctx, 0, r * 0.9, 0, -r * 0.9, alpha('#2f5a2a', 0.85), 1.4);
  for (let i = 0; i < 4; i++) {
    const t = -0.55 + i * 0.36;
    const spread = r * (0.55 - Math.abs(t) * 0.35);
    line(ctx, 0, r * t, -spread, r * (t - 0.24), alpha('#2f5a2a', 0.55), 0.8);
    line(ctx, 0, r * t, spread, r * (t - 0.24), alpha('#2f5a2a', 0.55), 0.8);
  }
  fillBlob(ctx, -r * 0.3, -r * 0.4, r * 0.24, r * 0.34, alpha('#ffffff', 0.4), 5, 0.3);
  ctx.restore();
  leafShape(ctx, cx - r * 0.1, cy + r * 0.95, r * 0.35, r * 0.12, 0.9, alpha('#4c3a1c', 0.8));
  rectPath(ctx, cx - r * 0.06, cy + r * 0.86, r * 0.12, r * 0.3, 0.4);
  ctx.fillStyle = alpha('#4c3a1c', 0.7);
  ctx.fill();
}

export function drawIcon(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  _frame: number,
  variant: string
): void {
  switch (variant) {
    case 'coin':
      return coin(ctx, w, h);
    case 'energy':
      return energy(ctx, w, h);
    case 'water':
      return water(ctx, w, h);
    case 'leaf':
      return leaf(ctx, w, h);
    default:
      iconBase(ctx, w, h);
      circle(ctx, w * 0.5, h * 0.5, Math.min(w, h) * 0.3, alpha(Materials.metal, 0.85));
      return;
  }
}
