/**
 * 资源节点：树 / 灌木 / 石头 / 草簇 / 芦苇 / 野花。
 * 统一光照：左上打光，右下投影；4 帧做树冠风摇摆（树干不动，只转冠幅）。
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
  groundShadow,
  leafShape,
  line,
  makeRng,
  shadedBlob,
  sway,
  seedFrom,
  circle
} from './common';

const PAL: SeasonPalette = SEASON_PALETTES.summer!;

/** 果树/常绿用不同叶色：针叶更冷、更暗 */
function leafColors(pal: SeasonPalette, evergreen: boolean): { dark: string; mid: string; light: string; tip: string } {
  if (evergreen) {
    return {
      dark: shade(pal.leafDark, -0.25),
      mid: mix(pal.leaf, '#2f5d46', 0.35),
      light: mix(pal.leafLight, '#5f9a6c', 0.3),
      tip: shade(mix(pal.leafLight, '#8fd0a0', 0.3), 0.35)
    };
  }
  return {
    dark: pal.leafDark,
    mid: pal.leaf,
    light: pal.leafLight,
    tip: shade(pal.leafLight, 0.45)
  };
}

function trunk(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  topY: number,
  halfW: number,
  seed: number
): void {
  const bark = mix(PAL.branch, Materials.bark, 0.4);
  ctx.beginPath();
  ctx.moveTo(x - halfW * 1.5, baseY);
  ctx.quadraticCurveTo(x - halfW * 0.95, (baseY + topY) / 2, x - halfW * 0.5, topY);
  ctx.lineTo(x + halfW * 0.5, topY);
  ctx.quadraticCurveTo(x + halfW * 0.95, (baseY + topY) / 2, x + halfW * 1.5, baseY);
  ctx.closePath();
  ctx.fillStyle = bark;
  ctx.fill();
  ctx.strokeStyle = shade(bark, -0.5);
  ctx.lineWidth = 1;
  ctx.stroke();

  const g = ctx.createLinearGradient(x - halfW, 0, x + halfW, 0);
  g.addColorStop(0, alpha(shade(bark, 0.5), 0.55));
  g.addColorStop(0.45, alpha(bark, 0));
  g.addColorStop(1, alpha(shade(bark, -0.5), 0.6));
  ctx.fillStyle = g;
  ctx.fill();

  const rng = makeRng(seed);
  for (let i = 0; i < 3; i++) {
    const t = (i + 1) / 4;
    const y0 = baseY - (baseY - topY) * t;
    curve(
      ctx,
      [
        [x - halfW * 1.1 + rng.next() * 0.6, y0 + 3],
        [x - halfW * 0.4, y0 + rng.range(-1.5, 1.5)],
        [x + halfW * 0.9, y0 - 2]
      ],
      alpha(shade(bark, -0.55), 0.5),
      0.8
    );
  }
  ellipse(ctx, x, baseY, halfW * 1.6, halfW * 0.5, alpha(shade(bark, -0.6), 0.6));
}

function branch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  len: number,
  width: number,
  color: string
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(
    x + Math.cos(angle) * len * 0.5 - Math.sin(angle) * 2,
    y + Math.sin(angle) * len * 0.5,
    x + Math.cos(angle) * len,
    y + Math.sin(angle) * len
  );
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/** 阔叶树冠：4 团明暗递进的叶球 + 边缘碎叶 */
function broadCanopy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  seed: number,
  pal: SeasonPalette,
  evergreen = false,
  fruits?: string
): void {
  const c = leafColors(pal, evergreen);
  const lobes: ReadonlyArray<readonly [number, number, number]> = [
    [-0.55, 0.18, 0.6],
    [0.55, 0.2, 0.58],
    [-0.18, -0.5, 0.66],
    [0.32, -0.34, 0.54],
    [0, 0.05, 0.78]
  ];
  for (const [dx, dy, k] of lobes) {
    shadedBlob(ctx, cx + r * dx, cy + r * dy, r * k, r * k * 0.86, c.mid, seed + dx * 900 + dy * 400);
  }
  blobPath(ctx, cx, cy, r * 1.02, r * 0.9, seed + 3, 0.14);
  ctx.strokeStyle = alpha(c.dark, 0.5);
  ctx.lineWidth = 1;
  ctx.stroke();

  const rng = makeRng(seed + 55);
  for (let i = 0; i < 16; i++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0.82, 1.04);
    leafShape(
      ctx,
      cx + Math.cos(a) * r * d,
      cy + Math.sin(a) * r * d * 0.9,
      rng.range(3, 5.5),
      1.6,
      a + Math.PI / 2,
      rng.next() > 0.5 ? c.light : c.dark
    );
  }
  for (let i = 0; i < 9; i++) {
    const a = rng.range(-2.6, -0.4);
    const d = rng.range(0.3, 0.72);
    leafShape(ctx, cx + Math.cos(a) * r * d, cy + Math.sin(a) * r * d, rng.range(3.5, 6), 1.8, a, alpha(c.tip, 0.85));
  }

  if (fruits) {
    const fr = makeRng(seed + 99);
    for (let i = 0; i < 7; i++) {
      const a = fr.range(0, TAU);
      const d = fr.range(0.35, 0.88);
      const fx = cx + Math.cos(a) * r * d;
      const fy = cy + Math.sin(a) * r * d * 0.9 + r * 0.06;
      const rr = fr.range(1.5, 2.3);
      circle(ctx, fx, fy, rr, alpha(fruits, 0.95));
      circle(ctx, fx - rr * 0.32, fy - rr * 0.36, rr * 0.4, alpha(shade(fruits, 0.55), 0.9));
      line(ctx, fx, fy - rr, fx + rr * 0.4, fy - rr * 1.6, alpha(PAL.branch, 0.8), 0.6);
    }
  }
}

function oak(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const baseY = h - 2;
  const cx = w * 0.5;
  const rot = sway(frame, 4, 0.035);
  groundShadow(ctx, cx, baseY - 1, w * 0.34, h * 0.055, 0.3);
  trunk(ctx, cx, baseY, h * 0.52, w * 0.07, seed);
  ctx.save();
  ctx.translate(cx, h * 0.56);
  ctx.rotate(rot);
  ctx.translate(-cx, -h * 0.56);
  const r = Math.min(w, h) * 0.3;
  branch(ctx, cx, h * 0.55, -2.4, r * 0.7, 2.4, alpha(PAL.branch, 0.85));
  branch(ctx, cx, h * 0.55, -0.7, r * 0.7, 2.2, alpha(PAL.branch, 0.85));
  broadCanopy(ctx, cx, h * 0.32, r, seed, PAL);
  ctx.restore();
}

function pine(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const cx = w * 0.5;
  const baseY = h - 2;
  const c = leafColors(PAL, true);
  groundShadow(ctx, cx, baseY - 1, w * 0.28, h * 0.05, 0.28);
  trunk(ctx, cx, baseY, h * 0.8, w * 0.05, seed);

  const sw = sway(frame, 4, 2.4);
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const ty = h * 0.8 - t * h * 0.66;
    const tw = w * (0.36 - t * 0.23);
    const th = h * 0.2;
    // 越高摆幅越大，视觉上像整株在风中弯而不是平移
    const tcx = cx + sw * (0.3 + t * 1.1);
    const apex = ty - th * 1.15;
    ctx.beginPath();
    ctx.moveTo(tcx, apex);
    ctx.lineTo(tcx + tw, ty);
    ctx.lineTo(tcx + tw * 0.4, ty + th * 0.1);
    ctx.lineTo(tcx - tw * 0.4, ty + th * 0.1);
    ctx.lineTo(tcx - tw, ty);
    ctx.closePath();
    ctx.fillStyle = c.dark;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tcx, apex);
    ctx.lineTo(tcx + tw * 0.86, ty - th * 0.05);
    ctx.lineTo(tcx, ty + th * 0.02);
    ctx.closePath();
    ctx.fillStyle = c.mid;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tcx, apex + th * 0.05);
    ctx.lineTo(tcx - tw * 0.52, ty - th * 0.28);
    ctx.lineTo(tcx - tw * 0.05, ty - th * 0.18);
    ctx.closePath();
    ctx.fillStyle = c.light;
    ctx.fill();
    ctx.strokeStyle = alpha(shade(c.dark, -0.3), 0.5);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(tcx, apex);
    ctx.lineTo(tcx + tw, ty);
    ctx.lineTo(tcx - tw, ty);
    ctx.closePath();
    ctx.stroke();

    const rng = makeRng(seed + i * 17);
    ctx.strokeStyle = alpha(c.dark, 0.55);
    ctx.lineWidth = 0.7;
    for (let k = 0; k < 6; k++) {
      const x0 = tcx + rng.range(-tw, tw) * 0.85;
      const y0 = ty - rng.range(0, th * 0.8);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + rng.range(-3, 3), y0 + 2.4);
      ctx.stroke();
    }
  }
  ellipse(ctx, cx + sw * 1.4, h * 0.06, w * 0.04, h * 0.02, c.light);
}

function willow(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const cx = w * 0.5;
  const baseY = h - 2;
  const c = leafColors(PAL, false);
  groundShadow(ctx, cx, baseY - 1, w * 0.3, h * 0.05, 0.26);
  trunk(ctx, cx, baseY, h * 0.46, w * 0.06, seed);
  const sw = sway(frame, 4, 3.2);
  blobPath(ctx, cx + sw * 0.3, h * 0.3, w * 0.3, h * 0.15, seed, 0.2);
  ctx.fillStyle = c.mid;
  ctx.fill();
  ctx.strokeStyle = alpha(c.dark, 0.5);
  ctx.lineWidth = 1;
  ctx.stroke();

  const rng = makeRng(seed + 21);
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    const x0 = cx + (t - 0.5) * w * 0.56;
    const y0 = h * 0.28 + Math.sin(t * Math.PI) * -3;
    const len = h * rng.range(0.28, 0.44);
    const swayAmt = sw * (0.6 + t * 0.5);
    curve(
      ctx,
      [
        [x0, y0],
        [x0 + swayAmt * 0.4, y0 + len * 0.45],
        [x0 + swayAmt, y0 + len]
      ],
      i % 3 === 0 ? alpha(c.light, 0.9) : alpha(c.mid, 0.9),
      1.6
    );
    for (let k = 1; k <= 3; k++) {
      const yy = y0 + (len * k) / 3.4;
      leafShape(ctx, x0 + swayAmt * (k / 3.4), yy, 3, 1, 1.3, alpha(c.light, 0.8));
    }
  }
}

function fruitTree(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string,
  fruit: string
): void {
  const seed = seedFrom(variant);
  const cx = w * 0.5;
  const baseY = h - 2;
  groundShadow(ctx, cx, baseY - 1, w * 0.3, h * 0.06, 0.3);
  trunk(ctx, cx, baseY, h * 0.56, w * 0.065, seed);
  const rot = sway(frame, 4, 0.03);
  ctx.save();
  ctx.translate(cx, h * 0.58);
  ctx.rotate(rot);
  ctx.translate(-cx, -h * 0.58);
  branch(ctx, cx, h * 0.6, -2.5, w * 0.2, 2, alpha(PAL.branch, 0.85));
  branch(ctx, cx, h * 0.6, -0.6, w * 0.2, 2, alpha(PAL.branch, 0.85));
  broadCanopy(ctx, cx, h * 0.33, Math.min(w, h) * 0.27, seed, PAL, false, fruit);
  ctx.restore();
}

function berryBush(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const cx = w * 0.5;
  const baseY = h - 2;
  const c = leafColors(PAL, false);
  groundShadow(ctx, cx, baseY - 1, w * 0.32, h * 0.09, 0.28);
  const sw = sway(frame, 4, 0.9);
  shadedBlob(ctx, cx + sw * 0.4, h * 0.6, w * 0.36, h * 0.3, c.mid, seed);
  shadedBlob(ctx, cx - w * 0.16 + sw, h * 0.5, w * 0.2, h * 0.2, c.light, seed + 9);
  const rng = makeRng(seed + 33);
  for (let i = 0; i < 10; i++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0.4, 0.92);
    const bx = cx + Math.cos(a) * w * 0.3 * d + sw * 0.5;
    const by = h * 0.6 + Math.sin(a) * h * 0.22 * d;
    circle(ctx, bx, by, rng.range(1.4, 2.1), Materials.berry);
    circle(ctx, bx - 0.5, by - 0.6, 0.6, alpha('#ffd0dc', 0.8));
  }
  for (let i = 0; i < 7; i++) {
    leafShape(ctx, cx + rng.range(-w * 0.3, w * 0.3), h * rng.range(0.35, 0.55), rng.range(3, 5), 1.5, rng.range(-1.9, -1.2), alpha(c.tip, 0.8));
  }
}

function stoneCluster(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: string,
  big: boolean
): void {
  const seed = seedFrom(variant);
  const baseY = h - 2;
  const rng = makeRng(seed);
  groundShadow(ctx, w * 0.5, baseY - 1, w * 0.4, h * 0.11, 0.3);

  const pieces = big ? 4 : 3;
  for (let i = 0; i < pieces; i++) {
    const t = i / (pieces - 1);
    const px = w * (0.26 + t * 0.48) + rng.range(-2, 2);
    const py = baseY - rng.range(h * 0.14, h * 0.34);
    const rx = w * rng.range(0.14, 0.24) * (i === 1 && big ? 1.4 : 1);
    const ry = rx * rng.range(0.72, 0.95);
    blobPath(ctx, px, py, rx, ry, seed + i * 13, 0.2, 8);
    ctx.fillStyle = Terrain.rockMid;
    ctx.fill();
    ctx.strokeStyle = alpha(Terrain.rockDeep, 0.75);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px - rx * 0.9, py + ry * 0.2);
    ctx.lineTo(px - rx * 0.2, py - ry * 0.75);
    ctx.lineTo(px + rx * 0.7, py - ry * 0.1);
    ctx.closePath();
    ctx.fillStyle = Terrain.rockLight;
    ctx.fill();
    line(ctx, px - rx * 0.2, py - ry * 0.75, px + rx * 0.15, py + ry * 0.6, alpha(Terrain.rockDeep, 0.6), 0.7);
    ellipse(ctx, px - rx * 0.35, py - ry * 0.35, rx * 0.28, ry * 0.2, alpha('#ffffff', 0.45));
    leafShape(ctx, px + rx * 0.5, py - ry * 0.8, 3, 1, -1.2, alpha(PAL.grassDark, 0.7));
  }
  if (big) {
    line(ctx, w * 0.3, baseY - h * 0.5, w * 0.34, baseY - h * 0.2, alpha(Materials.metalLight, 0.35), 1);
  }
}

function grassTuft(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const rng = makeRng(seed);
  const cx = w * 0.5;
  const baseY = h - 1;
  groundShadow(ctx, cx, baseY, w * 0.3, h * 0.08, 0.22);
  const sw = sway(frame, 4, 1.6);
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const spread = (t - 0.5) * w * 0.6;
    const len = h * rng.range(0.5, 0.86);
    curve(
      ctx,
      [
        [cx + spread * 0.4, baseY],
        [cx + spread * 0.75 + sw * 0.4, baseY - len * 0.55],
        [cx + spread + sw, baseY - len]
      ],
      i % 3 === 0 ? PAL.grassBlade : i % 3 === 1 ? PAL.grassLight : PAL.grassDark,
      1.5
    );
  }
  leafShape(ctx, cx + sw, baseY - h * 0.8, 4, 1.2, -Math.PI / 2, PAL.grass);
}

function sapling(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const rng = makeRng(seedFrom(variant));
  const cx = w * 0.5;
  const baseY = h - 1;
  const c = leafColors(PAL, false);
  groundShadow(ctx, cx, baseY, w * 0.22, h * 0.05, 0.24);
  const sw = sway(frame, 4, 1.8);
  curve(
    ctx,
    [
      [cx, baseY],
      [cx + sw * 0.3, baseY - h * 0.4],
      [cx + sw, baseY - h * 0.68]
    ],
    PAL.branch,
    1.8
  );
  const tips: ReadonlyArray<readonly [number, number, number]> = [
    [-0.28, -0.62, -0.9],
    [0.3, -0.68, 0.6],
    [0.02, -0.82, -1.4],
    [-0.2, -0.44, -1.1],
    [0.24, -0.46, 0.3]
  ];
  for (const [dx, dy, a] of tips) {
    const jitter = rng.range(-0.12, 0.12);
    leafShape(ctx, cx + dx * w + sw * 0.6, baseY + dy * h, w * 0.24, w * 0.1, a + jitter + sw * 0.05, c.mid);
    leafShape(ctx, cx + dx * w + sw * 0.6, baseY + dy * h, w * 0.18, w * 0.06, a - 0.25 + jitter + sw * 0.05, alpha(c.light, 0.9));
  }
}

function reed(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const rng = makeRng(seed);
  const cx = w * 0.5;
  const baseY = h - 1;
  groundShadow(ctx, cx, baseY, w * 0.28, h * 0.06, 0.24);
  const sw = sway(frame, 4, 3);
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const x0 = cx + (t - 0.5) * w * 0.5;
    const len = h * rng.range(0.6, 0.95);
    const bend = sw * (0.5 + t);
    curve(
      ctx,
      [
        [x0, baseY],
        [x0 + bend * 0.45, baseY - len * 0.55],
        [x0 + bend, baseY - len]
      ],
      mix(PAL.cropLeafDark, Terrain.wetlandMudDark, 0.3),
      1.4
    );
    if (i % 2 === 0) {
      ctx.save();
      ctx.translate(x0 + bend, baseY - len);
      ctx.rotate(bend * 0.04);
      ellipse(ctx, 0, 0, 1.9, 5.2, Materials.woodPile, alpha(Materials.compostDark, 0.6), 0.5);
      ellipse(ctx, -0.5, -1.4, 0.8, 2.4, alpha(Materials.hay, 0.7));
      ctx.restore();
    }
    for (let k = 1; k <= 2; k++) {
      const yy = baseY - (len * k) / 2.6;
      leafShape(ctx, x0 + bend * (k / 2.6), yy, 6, 1.1, k % 2 ? -0.5 : 2.6, PAL.cropLeaf);
    }
  }
}

function wildFlower(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const seed = seedFrom(variant);
  const rng = makeRng(seed);
  const cx = w * 0.5;
  const baseY = h - 2;
  groundShadow(ctx, cx, baseY, w * 0.26, h * 0.07, 0.22);
  const sw = sway(frame, 4, 1.1);
  const heads: ReadonlyArray<readonly [number, number]> = [
    [-0.22, 0.55],
    [0.05, 0.78],
    [0.24, 0.5]
  ];
  const petals = [PAL.accent, '#ffffff', Materials.honey, '#b8a4e3'];
  for (let i = 0; i < heads.length; i++) {
    const [hx, hy] = heads[i]!;
    const x0 = cx + hx * w;
    const topY = baseY - h * hy;
    curve(
      ctx,
      [
        [x0, baseY],
        [x0 + sw * 0.4, (baseY + topY) / 2],
        [x0 + sw, topY]
      ],
      PAL.cropLeafDark,
      1.3
    );
    leafShape(ctx, x0 + sw * 0.5, (baseY + topY) / 2, 5, 1.6, -0.9, PAL.cropLeaf);
    const color = petals[i % petals.length]!;
    const r = rng.range(2.4, 3.2);
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * TAU + sw * 0.05;
      ellipse(ctx, x0 + sw + Math.cos(a) * r * 0.7, topY + Math.sin(a) * r * 0.7, r * 0.62, r * 0.44, color);
    }
    circle(ctx, x0 + sw, topY, r * 0.42, Materials.honey);
    circle(ctx, x0 + sw - 0.4, topY - 0.4, r * 0.2, alpha('#fff3cf', 0.9));
  }
}

export function drawResource(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  switch (variant) {
    case 'oak':
      return oak(ctx, w, h, frame, variant);
    case 'pine':
      return pine(ctx, w, h, frame, variant);
    case 'willow':
      return willow(ctx, w, h, frame, variant);
    case 'apple':
      return fruitTree(ctx, w, h, frame, variant, Materials.fruitRed);
    case 'pear':
      return fruitTree(ctx, w, h, frame, variant, Materials.fruitPear);
    case 'berryBush':
      return berryBush(ctx, w, h, frame, variant);
    case 'rock':
      return stoneCluster(ctx, w, h, variant, false);
    case 'stone':
      return stoneCluster(ctx, w, h, variant, true);
    case 'grassTuft':
      return grassTuft(ctx, w, h, frame, variant);
    case 'sapling':
      return sapling(ctx, w, h, frame, variant);
    case 'reed':
      return reed(ctx, w, h, frame, variant);
    case 'flower':
      return wildFlower(ctx, w, h, frame, variant);
    default:
      return grassTuft(ctx, w, h, frame, variant);
  }
}
