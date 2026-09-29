/**
 * 特效与反馈贴图：地块高亮框、建造幽灵、柔和阴影、天气粒子、昼夜叠加。
 * 这些都要求"可叠加不糊"：主体是描边 + 低透明填充，不用实心色块。
 */

import { Materials, Sky, Terrain, Ui, alpha, mix, shade } from '../palette';
import {
  TAU,
  ellipse,
  fillBlob,
  leafShape,
  line,
  makeRng,
  rectPath,
  seedFrom,
  sway,
  circle
} from './common';

const INSET = 2;

/** 选中框：外圈实线 + 四角加粗标记，中心极淡提亮，保证叠在任何地形上都能读 */
function tileFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  color: string,
  fillOpacity: number,
  cornerScale: number
): void {
  rectPath(ctx, INSET, INSET, w - INSET * 2, h - INSET * 2, 4);
  ctx.fillStyle = alpha(color, fillOpacity);
  ctx.fill();
  ctx.strokeStyle = alpha(color, 0.9);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const arm = Math.min(w, h) * 0.26 * cornerScale;
  ctx.lineCap = 'round';
  const corners: ReadonlyArray<readonly [number, number, number, number]> = [
    [INSET, INSET, 1, 1],
    [w - INSET, INSET, -1, 1],
    [INSET, h - INSET, 1, -1],
    [w - INSET, h - INSET, -1, -1]
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * arm, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * arm);
    ctx.strokeStyle = alpha(shade(color, 0.45), 1);
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }
  ellipse(ctx, w * 0.5, h * 0.5, 1.8, 1.8, alpha(shade(color, 0.5), 0.5));
}

function shadowBlob(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createRadialGradient(w / 2, h / 2, 0.5, w / 2, h / 2, w / 2);
  g.addColorStop(0, alpha(Ui.shadow, 0.5));
  g.addColorStop(0.55, alpha(Ui.shadow, 0.3));
  g.addColorStop(1, alpha(Ui.shadow, 0));
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, h / w);
  ctx.translate(-w / 2, -h / 2);
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 0.5, 0, TAU);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

function rainDrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, alpha(Sky.rain, 0));
  g.addColorStop(0.55, alpha(Sky.rain, 0.85));
  g.addColorStop(1, alpha('#ffffff', 0.95));
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.04);
  ctx.quadraticCurveTo(w * 0.86, h * 0.5, w * 0.5, h * 0.98);
  ctx.quadraticCurveTo(w * 0.14, h * 0.5, w * 0.5, h * 0.04);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  line(ctx, w * 0.5, h * 0.2, w * 0.5, h * 0.8, alpha('#ffffff', 0.6), Math.max(1, w * 0.18));
}

function snowFlake(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.44;
  circle(ctx, cx, cy, r * 1.05, alpha('#dff1fb', 0.28));
  ctx.strokeStyle = alpha('#ffffff', 0.95);
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    const ex = cx + Math.cos(a) * r;
    const ey = cy + Math.sin(a) * r;
    line(ctx, cx, cy, ex, ey, alpha('#ffffff', 0.95), 1.2);
    for (const t of [0.5, 0.8]) {
      const bx = cx + Math.cos(a) * r * t;
      const by = cy + Math.sin(a) * r * t;
      const bl = r * 0.3 * (1 - t * 0.4);
      for (const dir of [-1, 1]) {
        line(ctx, bx, by, bx + Math.cos(a + dir * 0.9) * bl, by + Math.sin(a + dir * 0.9) * bl, alpha('#eaf7ff', 0.85), 0.9);
      }
    }
  }
  circle(ctx, cx, cy, r * 0.16, '#ffffff');
}

function leafParticle(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const spin = (frame / 4) * TAU;
  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.scale(1, 0.7 + Math.abs(Math.cos(spin)) * 0.35);
  const color = frame % 2 === 0 ? mix(Terrain.deadLeaf, Materials.hay, 0.3) : Terrain.deadLeaf;
  leafShape(ctx, -w * 0.34, 0, w * 0.7, h * 0.3, 0, color, alpha(shade(color, -0.4), 0.8));
  line(ctx, -w * 0.4, 0, w * 0.42, 0, alpha(shade(color, -0.5), 0.8), 1);
  ctx.restore();
}

/** 昼夜叠加：中心透明、四角压暗的暖冷双色渐层，直接当全屏 overlay 用 */
function dayNight(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.12, w * 0.5, h * 0.5, w * 0.78);
  g.addColorStop(0, alpha(Sky.night, 0.04));
  g.addColorStop(0.6, alpha(Sky.night, 0.26));
  g.addColorStop(1, alpha(mix(Sky.night, '#0a1224', 0.5), 0.62));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const cool = ctx.createLinearGradient(0, 0, 0, h);
  cool.addColorStop(0, alpha('#3b5f8a', 0.12));
  cool.addColorStop(1, alpha('#101a2c', 0.18));
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, w, h);
}

function ghostInvalid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  tileFrame(ctx, w, h, Ui.ghostInvalid, 0.16, 1);
  const pad = w * 0.28;
  line(ctx, pad, pad, w - pad, h - pad, alpha(Ui.ghostInvalid, 0.95), 2.4);
  line(ctx, w - pad, pad, pad, h - pad, alpha(Ui.ghostInvalid, 0.95), 2.4);
}

function ghostValid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  tileFrame(ctx, w, h, Ui.ghostValid, 0.14, 1);
  const cx = w * 0.5;
  const cy = h * 0.5;
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.14, cy);
  ctx.lineTo(cx - w * 0.02, cy + h * 0.13);
  ctx.lineTo(cx + w * 0.16, cy - h * 0.14);
  ctx.strokeStyle = alpha(shade(Ui.ghostValid, 0.35), 0.95);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/** 建造预览用的地形剪影：淡色块 + 网格，提示"这里会盖一栋楼" */
function buildGhostBase(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  rectPath(ctx, INSET, INSET, w - INSET * 2, h - INSET * 2, 3);
  ctx.fillStyle = alpha(color, 0.12);
  ctx.fill();
  const rng = makeRng(seedFrom(color) + Math.round(w));
  for (let i = 0; i < 6; i++) {
    const x = INSET + rng.next() * (w - INSET * 2);
    const y = INSET + rng.next() * (h - INSET * 2);
    fillBlob(ctx, x, y, 2.4, 1.8, alpha(color, 0.22), i * 5, 0.3);
  }
}

export function drawEffect(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  switch (variant) {
    case 'highlight':
      buildGhostBase(ctx, w, h, Ui.highlight);
      return tileFrame(ctx, w, h, Ui.highlight, 0.1, 0.7);
    case 'ghostValid':
      buildGhostBase(ctx, w, h, Ui.ghostValid);
      return ghostValid(ctx, w, h);
    case 'ghostInvalid':
      buildGhostBase(ctx, w, h, Ui.ghostInvalid);
      return ghostInvalid(ctx, w, h);
    case 'shadow':
      return shadowBlob(ctx, w, h);
    case 'rainDrop':
      return rainDrop(ctx, w, h);
    case 'snowFlake':
      return snowFlake(ctx, w, h);
    case 'leafParticle':
      return leafParticle(ctx, w, h, frame);
    case 'dayNight':
      return dayNight(ctx, w, h);
    default: {
      const sw = sway(frame, 4, 0.4);
      fillBlob(ctx, w * 0.5 + sw, h * 0.5, w * 0.34, h * 0.34, alpha(Ui.highlight, 0.45), seedFrom(variant), 0.22);
      return;
    }
  }
}
