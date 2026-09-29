/**
 * 作物：6 帧对应 GrowthStage 序列 seed→sprout→early→mid→late→mature。
 * 设计约束（§47）：统一形态语言，但每作轮廓必须一眼可辨（麦有穗 / 玉米高秆 / 南瓜大叶 / 葡萄藤架 / 棉白絮）。
 * mature 帧刻意比 late 更饱满并出现果实色，玩家在地图上就能判断"能收了"。
 */

import {
  Materials,
  SEASON_PALETTES,
  Terrain,
  alpha,
  mix,
  shade,
  type SeasonPalette
} from '../palette';
import {
  TAU,
  blobPath,
  curve,
  ellipse,
  fillBlob,
  groundShadow,
  leafShape,
  line,
  makeRng,
  seedFrom,
  circle
} from './common';

const PAL: SeasonPalette = SEASON_PALETTES.summer!;
const LEAF = PAL.cropLeaf;
const LEAF_D = PAL.cropLeafDark;
const LEAF_L = shade(PAL.cropLeaf, 0.4);
const GOLD = Materials.hay;

/** 0..5 帧的生长强度，smoothstep 让前期慢后期快，比线性等比放大更像真植物 */
function grow(stage: number): number {
  const p = Math.max(0, Math.min(1, stage / 5));
  return p * p * (3 - 2 * p);
}

function soilHill(ctx: CanvasRenderingContext2D, cx: number, baseY: number, r: number, wet: boolean): void {
  const s = Math.round(cx * 7 + baseY);
  fillBlob(ctx, cx, baseY - r * 0.18, r, r * 0.4, PAL.soil, s, 0.24);
  fillBlob(ctx, cx - r * 0.2, baseY - r * 0.4, r * 0.62, r * 0.24, shade(PAL.soil, 0.28), s + 3, 0.3);
  if (wet) ellipse(ctx, cx - r * 0.1, baseY - r * 0.5, r * 0.4, r * 0.12, alpha(Terrain.wetSheen, 0.4));
}

function stem(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  topY: number,
  width: number,
  color: string,
  lean: number
): { x: number; y: number } {
  const top = { x: x + lean, y: topY };
  curve(ctx, [[x, baseY], [x + lean * 0.4, (baseY + topY) / 2], [top.x, top.y]], color, width);
  return top;
}

function grainHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  len: number,
  color: string,
  awns: boolean,
  ripe: boolean
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const gy = -len * t;
    const gw = len * 0.15 * (1 - Math.abs(t - 0.45) * 0.7);
    ellipse(ctx, -gw, gy, gw, len * 0.1, ripe ? color : shade(color, -0.3));
    ellipse(ctx, gw, gy, gw, len * 0.1, ripe ? shade(color, 0.2) : shade(color, -0.12));
    if (awns) {
      line(ctx, -gw, gy, -gw - len * 0.2, gy - len * 0.22, alpha(color, 0.7), 0.5);
      line(ctx, gw, gy, gw + len * 0.2, gy - len * 0.22, alpha(color, 0.7), 0.5);
    }
  }
  ellipse(ctx, 0, -len, len * 0.12, len * 0.15, shade(color, ripe ? 0.3 : 0));
  ctx.restore();
}

function fernLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, angle: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  line(ctx, 0, 0, 0, -len, color, 0.9);
  for (let i = 1; i <= 6; i++) {
    const t = i / 7;
    const bl = len * 0.28 * (1 - Math.abs(t - 0.4));
    line(ctx, 0, -len * t, -bl, -len * t - bl * 0.6, color, 0.75);
    line(ctx, 0, -len * t, bl, -len * t - bl * 0.6, color, 0.75);
  }
  ctx.restore();
}

function flowerHead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  petal: string,
  center: string,
  petals = 6
): void {
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * TAU;
    ellipse(ctx, x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.56, r * 0.42, petal);
    ellipse(ctx, x + Math.cos(a) * r * 0.46, y + Math.sin(a) * r * 0.46, r * 0.3, r * 0.22, alpha(shade(petal, 0.5), 0.75));
  }
  circle(ctx, x, y, r * 0.38, center);
  circle(ctx, x - r * 0.1, y - r * 0.12, r * 0.15, alpha(shade(center, 0.55), 0.9));
}

function bush(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  seed: number,
  leafCount = 9
): void {
  fillBlob(ctx, cx, cy, rx, ry, shade(color, -0.4), seed + 2, 0.2);
  fillBlob(ctx, cx - rx * 0.06, cy - ry * 0.08, rx * 0.92, ry * 0.9, color, seed, 0.18);
  const rng = makeRng(seed + 7);
  for (let i = 0; i < leafCount; i++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0.5, 1.05);
    leafShape(
      ctx,
      cx + Math.cos(a) * rx * d,
      cy + Math.sin(a) * ry * d,
      rx * rng.range(0.34, 0.55),
      rx * 0.13,
      a + Math.PI / 2,
      rng.next() > 0.55 ? shade(color, 0.38) : shade(color, -0.3)
    );
  }
  fillBlob(ctx, cx - rx * 0.28, cy - ry * 0.34, rx * 0.42, ry * 0.32, alpha(shade(color, 0.6), 0.75), seed + 11, 0.26);
}

function fruitDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, seed: number): void {
  circle(ctx, x, y, r, shade(color, -0.3));
  blobPath(ctx, x, y, r * 0.96, r * 0.96, seed, 0.08);
  ctx.fillStyle = color;
  ctx.fill();
  circle(ctx, x - r * 0.3, y - r * 0.34, r * 0.32, alpha(shade(color, 0.65), 0.9));
  circle(ctx, x + r * 0.22, y + r * 0.3, r * 0.2, alpha(shade(color, -0.4), 0.5));
}

/** 谷物：小麦 / 水稻 共用，靠 droop 与 awns 区分 */
function grainCrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stage: number,
  seed: number,
  ripe: string,
  stems: number,
  droop: number,
  awns: boolean
): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  if (stage === 0) {
    soilHill(ctx, cx, baseY, w * 0.32, true);
    ellipse(ctx, cx, baseY - 4, 2.4, 1.6, mix(ripe, PAL.soilDark, 0.4));
    return;
  }
  soilHill(ctx, cx, baseY, w * 0.36, false);
  groundShadow(ctx, cx, baseY, w * 0.32, 3, 0.14);
  const rng = makeRng(seed + 5);
  const count = stage <= 1 ? 2 : stems;
  const tall = h * (0.16 + 0.66 * p);
  const color = stage >= 5 ? ripe : mix(LEAF, ripe, stage >= 4 ? 0.45 : 0.05);
  for (let i = 0; i < count; i++) {
    const spread = count === 1 ? 0 : (i / (count - 1) - 0.5) * w * 0.42;
    const lean = spread * 0.55 + rng.range(-1, 1);
    const topY = baseY - tall * rng.range(0.86, 1);
    const top = stem(ctx, cx + spread * 0.5, baseY - 2, topY, 1.5, stage >= 5 ? mix(LEAF_D, ripe, 0.6) : LEAF, lean);
    for (let k = 0; k < 3; k++) {
      const t = 0.28 + k * 0.2;
      leafShape(
        ctx,
        cx + spread * 0.5 + lean * t,
        baseY - tall * t,
        tall * 0.3,
        1.3,
        -Math.PI / 2 + (k % 2 ? 0.85 : -0.85),
        k % 2 ? LEAF_L : LEAF_D
      );
    }
    if (stage >= 4) {
      grainHead(ctx, top.x, top.y, droop * (0.4 + rng.range(0, 0.4)), tall * 0.3, color, awns, stage >= 5);
    } else if (stage >= 2) {
      leafShape(ctx, top.x, top.y, tall * 0.16, 1.2, -Math.PI / 2, LEAF_L);
    }
  }
}

function corn(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  if (stage === 0) {
    soilHill(ctx, cx, baseY, w * 0.32, true);
    ellipse(ctx, cx, baseY - 4, 3, 2, mix('#e8c56a', PAL.soilDark, 0.3));
    return;
  }
  soilHill(ctx, cx, baseY, w * 0.34, false);
  groundShadow(ctx, cx, baseY, w * 0.3, 3, 0.16);
  const tall = h * (0.24 + 0.7 * p);
  const stalkColor = stage >= 5 ? mix(LEAF_D, GOLD, 0.4) : LEAF;
  const top = stem(ctx, cx, baseY - 2, baseY - tall, 3, stalkColor, 1);
  const rng = makeRng(seed + 3);
  const leaves = 3 + Math.round(p * 5);
  for (let i = 0; i < leaves; i++) {
    const t = 0.14 + (i / Math.max(1, leaves - 1)) * 0.78;
    const side = i % 2 === 0 ? 1 : -1;
    const y0 = baseY - tall * t;
    const len = tall * (0.52 - t * 0.16) * rng.range(0.9, 1.1);
    ctx.save();
    ctx.translate(cx, y0);
    ctx.rotate(side * (1.05 - t * 0.3));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.55, -len * 0.14, len, len * 0.42);
    ctx.quadraticCurveTo(len * 0.5, len * 0.2, 0, len * 0.16);
    ctx.closePath();
    ctx.fillStyle = side > 0 ? LEAF : LEAF_D;
    ctx.fill();
    ctx.strokeStyle = alpha(LEAF_D, 0.6);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    line(ctx, 0, len * 0.07, len * 0.92, len * 0.32, alpha(LEAF_L, 0.65), 0.8);
    ctx.restore();
  }
  if (stage >= 4) {
    const tassel = stage >= 5 ? mix(GOLD, '#c9a24f', 0.5) : LEAF_L;
    for (let i = -3; i <= 3; i++) {
      curve(
        ctx,
        [
          [top.x, top.y],
          [top.x + i * 1.6, top.y - 4],
          [top.x + i * 2.6, top.y - 8 - Math.abs(i)]
        ],
        tassel,
        1
      );
    }
  }
  if (stage >= 4) {
    // 果穗长在叶腋：late 帧苞叶青绿，mature 帧露出金黄籽粒与玉米须
    const ey = baseY - tall * 0.5;
    const er = w * (stage >= 5 ? 0.15 : 0.1);
    ctx.save();
    ctx.translate(cx + 3, ey);
    ctx.rotate(0.22);
    fillBlob(ctx, 0, 0, er * 0.95, er * 1.8, LEAF_D, seed + 9, 0.12);
    fillBlob(ctx, -er * 0.15, -er * 0.25, er * 0.7, er * 1.5, LEAF_L, seed + 11, 0.12);
    if (stage >= 5) {
      fillBlob(ctx, 0, er * 0.55, er * 0.72, er * 1.05, Materials.fruitYellow, seed + 13, 0.08);
      const rg = makeRng(seed + 21);
      for (let i = 0; i < 16; i++) {
        circle(ctx, rg.range(-er * 0.6, er * 0.6), er * 0.55 + rg.range(-er, er), 1, alpha('#fff3bd', 0.85));
      }
      for (let i = 0; i < 5; i++) {
        curve(
          ctx,
          [[0, -er * 0.7], [er * (0.3 + i * 0.2), -er * 1.4], [er * (0.2 + i * 0.3), -er * 2.1]],
          alpha('#d8b46a', 0.85),
          0.8
        );
      }
    }
    ctx.restore();
  }
}

function rootCrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stage: number,
  seed: number,
  rootColor: string,
  feathery: boolean
): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.34, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 4, 2, 1.4, mix(rootColor, PAL.soilDark, 0.5));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.3, 3, 0.14);
  const tall = h * (0.18 + 0.6 * p);
  const rng = makeRng(seed + 17);
  const count = 3 + Math.round(p * 5);
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i / (count - 1) - 0.5) * 1.5;
    const len = tall * rng.range(0.8, 1);
    if (feathery) {
      fernLeaf(ctx, cx + Math.cos(a) * 2, baseY - 4, len, a, i % 2 ? LEAF : LEAF_D);
    } else {
      leafShape(ctx, cx, baseY - 4, len, len * 0.2, a, i % 2 ? LEAF : LEAF_D);
      leafShape(ctx, cx, baseY - 4, len * 0.8, len * 0.14, a + 0.15, alpha(LEAF_L, 0.85));
    }
  }
  if (stage >= 5) {
    const shoulder = w * 0.14;
    fillBlob(ctx, cx, baseY - shoulder * 0.35, shoulder, shoulder * 0.8, shade(rootColor, -0.25), seed + 5, 0.12);
    fillBlob(ctx, cx - shoulder * 0.2, baseY - shoulder * 0.6, shoulder * 0.6, shoulder * 0.5, shade(rootColor, 0.3), seed + 7, 0.16);
    if (!feathery) {
      for (let i = 0; i < 3; i++) {
        line(ctx, cx - shoulder * 0.6 + i * shoulder * 0.5, baseY - shoulder * 0.9, cx - shoulder * 0.4 + i * shoulder * 0.5, baseY - shoulder * 0.1, alpha(shade(rootColor, -0.4), 0.5), 0.6);
      }
    }
  }
}

function bushCrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  stage: number,
  seed: number,
  opts: {
    flower?: string;
    fruit?: string;
    fruitCount?: number;
    flowerCount?: number;
    round?: boolean;
  }
): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.36, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2, 1.3, mix(LEAF, PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.34, 3.5, 0.16);
  const rx = w * (0.16 + 0.26 * p);
  const ry = rx * (opts.round ? 0.72 : 0.85);
  bush(ctx, cx, baseY - ry * 1.05 - h * 0.06, rx, ry, LEAF, seed, 6 + Math.round(p * 7));
  if (opts.flower && stage >= 4) {
    const rng = makeRng(seed + 31);
    const n = opts.flowerCount ?? 3;
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, TAU);
      flowerHead(
        ctx,
        cx + Math.cos(a) * rx * 0.75,
        baseY - ry * 1.1 - h * 0.06 + Math.sin(a) * ry * 0.6,
        rx * 0.22,
        opts.flower,
        Materials.honey
      );
    }
  }
  if (opts.fruit && stage >= 5) {
    const rng = makeRng(seed + 41);
    const n = opts.fruitCount ?? 4;
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, TAU);
      fruitDot(
        ctx,
        cx + Math.cos(a) * rx * 0.72,
        baseY - ry * 1.0 - h * 0.06 + Math.sin(a) * ry * 0.55,
        rx * rng.range(0.2, 0.28),
        opts.fruit,
        seed + i * 3
      );
    }
  }
}

function cabbage(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 4;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.36, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2, 1.3, mix(LEAF, PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.36, 4, 0.16);
  const r = w * (0.14 + 0.28 * p);
  const outer = mix(LEAF, '#9fc98a', 0.45);
  const rng = makeRng(seed + 9);
  const petals = 5 + Math.round(p * 3);
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * TAU + 0.3;
    const lx = cx + Math.cos(a) * r * (stage >= 4 ? 0.62 : 0.85);
    const ly = baseY - r * 0.6 + Math.sin(a) * r * 0.42;
    fillBlob(ctx, lx, ly, r * 0.66, r * 0.5, i % 2 ? shade(outer, -0.2) : outer, seed + i * 13, 0.22);
    line(ctx, lx, ly + r * 0.3, cx + Math.cos(a) * r * 0.1, baseY - r * 0.6 + Math.sin(a) * r * 0.08, alpha('#e8f4d8', 0.5), 0.7);
  }
  if (stage >= 3) {
    const hr = r * (stage >= 5 ? 0.72 : 0.5);
    fillBlob(ctx, cx, baseY - r * 0.72, hr, hr * 0.8, mix(outer, '#e4f2cf', 0.5), seed + 3, 0.14);
    fillBlob(ctx, cx - hr * 0.24, baseY - r * 0.9, hr * 0.5, hr * 0.42, alpha('#f4fbe8', 0.75), seed + 5, 0.2);
    for (let i = 0; i < 3; i++) {
      const a = -2.2 + i * 0.7;
      ctx.beginPath();
      ctx.arc(cx, baseY - r * 0.72, hr * (0.4 + i * 0.2), a, a + 1.2);
      ctx.strokeStyle = alpha(shade(outer, -0.35), 0.45);
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }
  if (stage >= 5) {
    const rg = makeRng(seed + 61);
    for (let i = 0; i < 4; i++) {
      const a = rg.range(0, TAU);
      leafShape(ctx, cx + Math.cos(a) * r * 1.05, baseY - r * 0.6 + Math.sin(a) * r * 0.6, r * 0.3, r * 0.1, a, alpha(rng.next() > 0.5 ? LEAF_L : shade(outer, -0.3), 0.8));
    }
  }
}

function gourdCrop(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 4;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.36, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 4, 2.6, 1.6, mix('#efe0a8', PAL.soilDark, 0.4));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.4, 4.5, 0.18);
  const rng = makeRng(seed + 3);
  const spread = w * (0.2 + 0.26 * p);
  // 藤蔓横向爬开，是南瓜与豆科最明显的剪影差异
  for (let i = 0; i < 3; i++) {
    const dir = i === 1 ? 0 : i === 0 ? -1 : 1;
    curve(
      ctx,
      [
        [cx, baseY - 2],
        [cx + dir * spread * 0.6, baseY - 3 - rng.range(0, 4)],
        [cx + dir * spread, baseY - 2 - rng.range(0, 5)]
      ],
      LEAF_D,
      1.8
    );
  }
  const leaves = 1 + Math.round(p * 3);
  for (let i = 0; i < leaves; i++) {
    const t = leaves === 1 ? 0 : i / (leaves - 1);
    const lx = cx + (t - 0.5) * spread * 1.7;
    const ly = baseY - 4 - rng.range(0, 6);
    const lr = w * (0.1 + 0.1 * p);
    fillBlob(ctx, lx, ly, lr, lr * 0.8, shade(LEAF_D, 0.05), seed + i * 17, 0.22);
    fillBlob(ctx, lx - lr * 0.2, ly - lr * 0.2, lr * 0.66, lr * 0.55, LEAF, seed + i * 19, 0.22);
    for (let k = 0; k < 4; k++) {
      const a = -Math.PI / 2 + (k / 3 - 0.5) * 2;
      line(ctx, lx, ly, lx + Math.cos(a) * lr * 0.8, ly + Math.sin(a) * lr * 0.65, alpha(LEAF_L, 0.6), 0.5);
    }
  }
  if (stage === 4) {
    const fx = cx + spread * 0.5;
    const fy = baseY - 8;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      ellipse(ctx, fx + Math.cos(a) * 3.4, fy + Math.sin(a) * 3.4, 3, 2.2, '#f0c14f');
    }
    circle(ctx, fx, fy, 2, Materials.honey);
  }
  if (stage >= 5) {
    const fr = w * 0.19;
    const fx = cx - 1;
    const fy = baseY - fr * 0.72;
    fruitDot(ctx, fx, fy, fr, Materials.pumpkin, seed);
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.ellipse(fx + i * fr * 0.34, fy, fr * 0.2, fr * 0.86, 0, 0, TAU);
      ctx.strokeStyle = alpha(shade('#b8571c', -0.2), 0.5);
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ellipse(ctx, fx, fy - fr * 0.95, fr * 0.22, fr * 0.14, LEAF_D);
    line(ctx, fx, fy - fr, fx + 2, fy - fr - 3, LEAF_D, 1.2);
  }
}

function vineCrop(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.3, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2.2, 1.4, mix('#8e6a4a', PAL.soilDark, 0.4));
    return;
  }
  // 架线 + 立柱：葡萄的剪影由架形决定
  line(ctx, 3, h * 0.3, w - 3, h * 0.3, alpha(Materials.metal, 0.85), 1.2);
  line(ctx, 3, h * 0.52, w - 3, h * 0.52, alpha(Materials.metal, 0.7), 1);
  for (const px of [5, w - 5]) {
    fillRectStroke(ctx, px - 1.4, h * 0.24, 2.8, baseY - h * 0.24, shade(Materials.bark, -0.1));
  }
  const vineTop = h * (0.8 - 0.5 * p);
  stem(ctx, cx, baseY - 2, vineTop, 2, mix(Materials.bark, LEAF_D, 0.35), 0.5);
  const rng = makeRng(seed + 13);
  const leaves = 2 + Math.round(p * 5);
  for (let i = 0; i < leaves; i++) {
    const t = rng.next();
    const lx = cx + rng.range(-w * 0.34, w * 0.34);
    const ly = vineTop + t * (baseY - vineTop) * 0.75 - 2;
    const lr = w * rng.range(0.09, 0.13);
    fillBlob(ctx, lx, ly, lr, lr * 0.9, LEAF_D, seed + i * 7, 0.3);
    fillBlob(ctx, lx - lr * 0.15, ly - lr * 0.15, lr * 0.72, lr * 0.66, i % 2 ? LEAF : LEAF_L, seed + i * 11, 0.3);
    line(ctx, lx, ly + lr * 0.6, lx, ly - lr * 0.5, alpha(LEAF_L, 0.5), 0.5);
  }
  if (stage >= 4) {
    const clusterR = w * (stage >= 5 ? 0.13 : 0.08);
    const cy = h * 0.52 + clusterR * 0.6;
    const berry = stage >= 5 ? Materials.grapePurple : mix(LEAF, '#8fae6b', 0.5);
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const ry = cy - clusterR * 0.8 + (r / rows) * clusterR * 2;
      const count = Math.max(1, 3 - Math.abs(r - 1));
      for (let i = 0; i < count; i++) {
        const bx = cx + (i - (count - 1) / 2) * clusterR * 0.72;
        fruitDot(ctx, bx, ry + rng.range(-1, 1), clusterR * 0.34, berry, seed + r * 5 + i);
      }
    }
    line(ctx, cx, cy - clusterR * 1.1, cx, h * 0.52, LEAF_D, 1);
  }
}

function bollCrop(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number, fluff: boolean): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.34, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2.4, 1.5, mix('#d9c79a', PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.34, 4, 0.16);
  const tall = h * (0.2 + 0.55 * p);
  const rng = makeRng(seed + 7);
  const branches = 1 + Math.round(p * 3);
  stem(ctx, cx, baseY - 2, baseY - tall, 2, stage >= 5 ? mix(LEAF_D, Materials.bark, 0.4) : LEAF_D, 0.5);
  for (let i = 0; i < branches; i++) {
    const t = 0.35 + (i / Math.max(1, branches)) * 0.55;
    const dir = i % 2 === 0 ? 1 : -1;
    const y0 = baseY - tall * t;
    curve(
      ctx,
      [
        [cx, y0],
        [cx + dir * w * 0.12, y0 - 2],
        [cx + dir * w * 0.22, y0 - tall * 0.1]
      ],
      LEAF_D,
      1.3
    );
    bush(ctx, cx + dir * w * 0.16, y0 - tall * 0.12, w * 0.1, w * 0.08, LEAF, seed + i * 23, 5);
  }
  bush(ctx, cx, baseY - tall * 0.95, w * (0.12 + 0.1 * p), w * 0.1, LEAF, seed + 3, 6);
  const spots = 3;
  for (let i = 0; i < spots; i++) {
    const a = rng.range(0, TAU);
    const bx = cx + Math.cos(a) * w * 0.2;
    const by = baseY - tall * 0.55 + Math.sin(a) * tall * 0.28;
    if (stage < 4) continue;
    if (fluff && stage >= 5) {
      for (let k = 0; k < 4; k++) {
        const fa = (k / 4) * TAU;
        circle(ctx, bx + Math.cos(fa) * 1.8, by + Math.sin(fa) * 1.6, 2.3, Materials.cotton);
      }
      circle(ctx, bx, by, 2, '#fffdf6');
      ellipse(ctx, bx, by + 2.4, 2.6, 1.2, mix(Materials.bark, '#7f6a4a', 0.4));
    } else {
      ellipse(ctx, bx, by, 2.2, 2.8, mix(Materials.bark, LEAF_D, 0.35), alpha('#00000055', 0.4), 0.5);
    }
  }
}

function spikeCrop(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number, spikeColor: string): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.32, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2, 1.3, mix(LEAF, PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.3, 3, 0.14);
  const tall = h * (0.22 + 0.6 * p);
  const rng = makeRng(seed + 27);
  const stems = 2 + Math.round(p * 4);
  for (let i = 0; i < stems; i++) {
    const spread = stems === 1 ? 0 : (i / (stems - 1) - 0.5) * w * 0.4;
    const top = stem(ctx, cx + spread * 0.4, baseY - 2, baseY - tall * rng.range(0.8, 1), 1.2, LEAF, spread * 0.4);
    for (let k = 0; k < 4; k++) {
      const t = 0.25 + k * 0.18;
      const dir = k % 2 === 0 ? 1 : -1;
      leafShape(ctx, cx + spread * 0.4 + dir * 0.5, baseY - tall * t, tall * 0.14, tall * 0.045, dir * 1.1, k % 3 ? LEAF_L : LEAF_D);
    }
    if (stage >= 4) {
      const spikeH = tall * (stage >= 5 ? 0.3 : 0.2);
      for (let k = 0; k < 6; k++) {
        const t = k / 6;
        const bw = spikeH * 0.22 * (1 - Math.abs(t - 0.4) * 0.7);
        ellipse(ctx, top.x, top.y - spikeH * t, bw, bw * 0.8, stage >= 5 ? spikeColor : shade(spikeColor, -0.35));
      }
      ellipse(ctx, top.x, top.y - spikeH, spikeH * 0.14, spikeH * 0.16, shade(spikeColor, 0.3));
    }
  }
}

function lowSward(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number, flowerColor: string, trifoliate: boolean): void {
  const cx = w * 0.5;
  const baseY = h - 4;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.42, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3, 1.8, 1.2, mix(flowerColor, PAL.soilDark, 0.5));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.4, 3.5, 0.14);
  const rng = makeRng(seed + 37);
  const crowns = 2 + Math.round(p * 4);
  for (let i = 0; i < crowns; i++) {
    const bx = cx + (crowns === 1 ? 0 : (i / (crowns - 1) - 0.5) * w * 0.62);
    const by = baseY - rng.range(1, 4) - h * 0.05 * p;
    const r = w * (0.07 + 0.09 * p);
    if (trifoliate) {
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + (k - 1) * 0.9;
        ellipse(ctx, bx + Math.cos(a) * r, by + Math.sin(a) * r * 0.7, r * 0.72, r * 0.62, k === 1 ? LEAF : LEAF_D);
        circle(ctx, bx + Math.cos(a) * r * 0.7, by + Math.sin(a) * r * 0.5, r * 0.24, alpha(LEAF_L, 0.6));
      }
    } else {
      fillBlob(ctx, bx, by, r, r * 0.7, LEAF, seed + i * 9, 0.3);
    }
    if (stage >= 4) {
      const fy = by - r * (stage >= 5 ? 2.2 : 1.5);
      line(ctx, bx, by, bx, fy, LEAF_D, 1);
      if (trifoliate) {
        circle(ctx, bx, fy, r * (stage >= 5 ? 0.85 : 0.55), flowerColor);
        const rg = makeRng(seed + i);
        for (let k = 0; k < 6; k++) {
          const a = rg.range(0, TAU);
          const d = rg.range(0.2, 0.8) * r;
          circle(ctx, bx + Math.cos(a) * d, fy + Math.sin(a) * d, r * 0.2, alpha(shade(flowerColor, 0.4), 0.9));
        }
      } else {
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * TAU;
          ellipse(ctx, bx + Math.cos(a) * r * 0.5, fy + Math.sin(a) * r * 0.4, r * 0.42, r * 0.34, flowerColor);
        }
        circle(ctx, bx, fy, r * 0.3, Materials.honey);
      }
    }
  }
}

function nightshade(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 3;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.34, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2, 1.3, mix(LEAF, PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.34, 4, 0.16);
  const tall = h * (0.22 + 0.62 * p);
  // 插杆：番茄需要支架，这条竖线是它的识别特征
  line(ctx, cx + 3, baseY - 1, cx + 3, baseY - tall * 1.05, alpha(Materials.bark, 0.9), 1.6);
  const rng = makeRng(seed + 43);
  stem(ctx, cx, baseY - 2, baseY - tall, 1.8, LEAF_D, -1);
  const leafCount = 3 + Math.round(p * 4);
  for (let i = 0; i < leafCount; i++) {
    const t = 0.2 + (i / Math.max(1, leafCount - 1)) * 0.72;
    const dir = i % 2 === 0 ? 1 : -1;
    const lx = cx + dir * w * 0.16;
    const ly = baseY - tall * t;
    for (let k = -1; k <= 1; k++) {
      leafShape(ctx, lx, ly, w * 0.13, w * 0.05, dir * 1.2 + k * 0.5, k === 0 ? LEAF : shade(LEAF, -0.18));
    }
    line(ctx, cx, ly, lx, ly, LEAF_D, 1);
  }
  if (stage >= 4) {
    const n = stage >= 5 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const bx = cx + rng.range(-w * 0.2, w * 0.2);
      const by = baseY - tall * rng.range(0.4, 0.85);
      const r = w * (stage >= 5 ? 0.085 : 0.06);
      fruitDot(ctx, bx, by, r, stage >= 5 ? Materials.fruitRed : mix(LEAF, '#a8c47a', 0.5), seed + i * 7);
      if (stage >= 5 && i === 0) {
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * TAU + 0.4;
          line(ctx, bx, by - r, bx + Math.cos(a) * r * 0.5, by - r - 1.5, alpha(LEAF_D, 0.8), 0.8);
        }
      }
    }
  }
}

function allium(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 4;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.36, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3, 2, 1.2, mix('#c9b58c', PAL.soilDark, 0.5));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.32, 3.5, 0.15);
  const tall = h * (0.24 + 0.56 * p);
  const tube = mix(LEAF, '#8fb89a', 0.35);
  const rng = makeRng(seed + 53);
  const tubes = 3 + Math.round(p * 3);
  for (let i = 0; i < tubes; i++) {
    const spread = tubes === 1 ? 0 : (i / (tubes - 1) - 0.5) * w * 0.44;
    const topY = baseY - tall * rng.range(0.85, 1) - (stage >= 5 ? w * 0.08 : 0);
    curve(
      ctx,
      [
        [cx + spread * 0.35, baseY - w * 0.06],
        [cx + spread * 0.8, baseY - tall * 0.6],
        [cx + spread, topY]
      ],
      i % 2 ? tube : shade(tube, -0.2),
      w * 0.075
    );
    line(ctx, cx + spread * 0.6, baseY - tall * 0.4, cx + spread * 0.95, topY + 3, alpha(shade(tube, 0.45), 0.5), 0.9);
  }
  const bulbR = stage >= 4 ? w * (0.08 + 0.09 * (stage >= 5 ? 1 : 0.4)) : 0;
  if (bulbR > 0) {
    fillBlob(ctx, cx, baseY - bulbR * 0.55, bulbR, bulbR * 0.82, stage >= 5 ? '#c8a86a' : mix('#c8a86a', LEAF, 0.45), seed + 3, 0.1);
    fillBlob(ctx, cx - bulbR * 0.25, baseY - bulbR * 0.8, bulbR * 0.5, bulbR * 0.5, alpha('#f0dcae', 0.8), seed + 5, 0.14);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.ellipse(cx + i * bulbR * 0.32, baseY - bulbR * 0.55, bulbR * 0.16, bulbR * 0.7, 0, 0, TAU);
      ctx.strokeStyle = alpha('#8b6a3c', 0.45);
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }
  if (stage >= 5) {
    const sy = baseY - tall - w * 0.1;
    line(ctx, cx, baseY - tall * 0.8, cx, sy, LEAF_D, 1.2);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      circle(ctx, cx + Math.cos(a) * 3, sy + Math.sin(a) * 2.4, 1.4, '#f4efe0');
    }
  }
}

function fillRectStroke(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = alpha('#000000', 0.25);
  ctx.lineWidth = 0.5;
  ctx.strokeRect(x, y, w, h);
}

/** 茶：常绿灌木 + 顶端嫩芽（新叶偏黄绿，是采茶的对象） */
function teaShrub(ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number): void {
  const cx = w * 0.5;
  const baseY = h - 4;
  const p = grow(stage);
  soilHill(ctx, cx, baseY, w * 0.4, stage === 0);
  if (stage === 0) {
    ellipse(ctx, cx, baseY - 3.5, 2.2, 1.4, mix(LEAF, PAL.soilDark, 0.45));
    return;
  }
  groundShadow(ctx, cx, baseY, w * 0.4, 4, 0.18);
  const rx = w * (0.18 + 0.26 * p);
  const ry = rx * 0.82;
  bush(ctx, cx, baseY - ry * 1.1, rx, ry, LEAF_D, seed, 8 + Math.round(p * 6));
  const flush = mix(LEAF, '#d6ef8a', 0.65);
  const rng = makeRng(seed + 67);
  const tips = 2 + Math.round(p * 4);
  for (let i = 0; i < tips; i++) {
    const t = tips === 1 ? 0.5 : i / (tips - 1);
    const tx = cx + (t - 0.5) * rx * 1.7;
    const ty = baseY - ry * 1.55 - rng.range(0, 3);
    leafShape(ctx, tx, ty, rx * 0.32, rx * 0.14, -Math.PI / 2 - 0.4, flush);
    leafShape(ctx, tx, ty, rx * 0.3, rx * 0.12, -Math.PI / 2 + 0.4, shade(flush, -0.15));
    circle(ctx, tx, ty - 1.5, 1.2, alpha('#f7ffd8', 0.85));
  }
  if (stage >= 4) {
    for (let i = 0; i < 3; i++) {
      const fx = cx + rng.range(-rx * 0.7, rx * 0.7);
      const fy = baseY - ry * 1.1 + rng.range(-ry * 0.4, ry * 0.4);
      flowerHead(ctx, fx, fy, rx * 0.14, '#f6f2e2', Materials.honey, 5);
    }
  }
}

const CROPS: Record<string, (ctx: CanvasRenderingContext2D, w: number, h: number, stage: number, seed: number) => void> = {
  wheat: (ctx, w, h, s, seed) => grainCrop(ctx, w, h, s, seed, GOLD, 5, 0.25, true),
  rice: (ctx, w, h, s, seed) => grainCrop(ctx, w, h, s, seed, mix(GOLD, '#e8d68a', 0.35), 6, 0.6, true),
  corn,
  carrot: (ctx, w, h, s, seed) => rootCrop(ctx, w, h, s, seed, Materials.carrotOrange, true),
  potato: (ctx, w, h, s, seed) => bushCrop(ctx, w, h, s, seed, { flower: '#efe6f5', fruit: undefined, round: true }),
  tomato: nightshade,
  cabbage,
  pumpkin: gourdCrop,
  onion: allium,
  strawberry: (ctx, w, h, s, seed) => lowSward(ctx, w, h, s, seed, Materials.fruitRed, true),
  grape: vineCrop,
  cotton: (ctx, w, h, s, seed) => bollCrop(ctx, w, h, s, seed, true),
  tea: teaShrub,
  herb: (ctx, w, h, s, seed) => spikeCrop(ctx, w, h, s, seed, Materials.herbViolet),
  flower: (ctx, w, h, s, seed) => lowSward(ctx, w, h, s, seed, Materials.flowerPink, false),
  clover: (ctx, w, h, s, seed) => lowSward(ctx, w, h, s, seed, shade(Materials.flowerPink, 0.35), true)
};

export function drawCrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  const drawer = CROPS[variant] ?? CROPS.wheat!;
  drawer(ctx, w, h, Math.max(0, Math.min(5, frame)), seedFrom(variant));
}
