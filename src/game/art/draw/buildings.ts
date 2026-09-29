/**
 * 建筑（§23）：整栋画在一张画布上，宽 = 占地*TILE，高含屋身溢出，渲染时用自然尺寸 + origin(0.5,1)。
 * 材料语言统一：木（plank/bark 三层）· 石（stone 碎块）· 瓦（roofTile 行列）· 玻璃（glass 格架）。
 */

import {
  Feather,
  Flesh,
  Materials,
  SEASON_PALETTES,
  Sky,
  Terrain,
  Ui,
  alpha,
  mix,
  shade,
  type SeasonPalette
} from '../palette';
import {
  TAU,
  blobPath,
  ellipse,
  fillBlob,
  flowLines,
  groundShadow,
  leafShape,
  line,
  makeRng,
  rectPath,
  seedFrom,
  sway,
  circle
} from './common';

const PAL: SeasonPalette = SEASON_PALETTES.summer!;

interface Shell {
  cx: number;
  groundY: number;
  wallW: number;
  wallH: number;
  wall: string;
  roof: string;
  rise: number;
  seed: number;
  /** 屋顶形式：gable 三角瓦顶 / straw 茅草 / flat 平顶 / shed 单坡 */
  style?: 'gable' | 'straw' | 'flat' | 'shed';
}

function wallTexture(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  material: string,
  seed: number
): void {
  const dark = shade(material, -0.45);
  const light = shade(material, 0.35);
  fillRectRound(ctx, x, y, w, h, 2, material, alpha(dark, 0.85), 1.1);

  ctx.save();
  rectPath(ctx, x, y, w, h, 2);
  ctx.clip();
  const rng = makeRng(seed + 3);
  // 木板：横向分行 + 每块色差
  const rows = Math.max(2, Math.round(h / 6));
  for (let i = 0; i < rows; i++) {
    const ry = y + (i / rows) * h;
    const rh = h / rows;
    ctx.fillStyle = alpha(rng.next() > 0.5 ? light : dark, 0.22);
    ctx.fillRect(x, ry, w, rh * 0.9);
    line(ctx, x, ry, x + w, ry, alpha(dark, 0.55), 0.8);
  }
  for (let i = 0; i < 3; i++) {
    const vx = x + rng.range(0.15, 0.85) * w;
    line(ctx, vx, y, vx, y + h, alpha(dark, 0.35), 0.7);
  }
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, alpha('#fff4d8', 0.22));
  g.addColorStop(0.5, alpha(material, 0));
  g.addColorStop(1, alpha('#20160c', 0.28));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function stoneWall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number
): void {
  fillRectRound(ctx, x, y, w, h, 2, Materials.stone, alpha(Materials.stoneDark, 0.9), 1.1);
  ctx.save();
  rectPath(ctx, x, y, w, h, 2);
  ctx.clip();
  const rng = makeRng(seed + 9);
  const rows = Math.max(3, Math.round(h / 7));
  for (let r = 0; r < rows; r++) {
    const ry = y + (r / rows) * h + (h / rows) * 0.5;
    const cols = Math.max(3, Math.round(w / 9));
    for (let c = -1; c <= cols; c++) {
      const bw = (w / cols) * rng.range(0.72, 0.98);
      const bh = (h / rows) * rng.range(0.6, 0.86);
      const bx = x + (c / cols) * w + (r % 2 ? w / cols / 2 : 0) + bw * 0.5;
      const tone = rng.pick([Materials.stone, Materials.stoneLight, shade(Materials.stone, -0.12)]);
      fillBlob(ctx, bx, ry, bw * 0.5, bh * 0.5, tone, seed + r * 7 + c * 3, 0.24);
      fillBlob(ctx, bx - bw * 0.12, ry - bh * 0.16, bw * 0.26, bh * 0.24, alpha(shade(tone, 0.4), 0.75), seed + r + c, 0.3);
    }
  }
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, alpha('#ffffff', 0.14));
  g.addColorStop(1, alpha('#1b1a17', 0.24));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function fillRectRound(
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

/** 沿斜面的瓦片行：让屋顶有"一排排"而不是纯色三角形 */
function slopeTiles(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rows: number,
  color: string
): void {
  for (let i = 1; i <= rows; i++) {
    const t = i / (rows + 1);
    const ax = x0 + (x1 - x0) * t;
    const ay = y0 + (y1 - y0) * t;
    const bx = ax + (x1 - x0) * 0.06;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, ay + (y1 - y0) * 0.06 + 2.4);
    ctx.strokeStyle = alpha(shade(color, -0.42), 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax, ay - 1);
    ctx.lineTo(bx, ay + (y1 - y0) * 0.06 + 1.2);
    ctx.strokeStyle = alpha(shade(color, 0.45), 0.4);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}

function gableRoof(ctx: CanvasRenderingContext2D, shell: Shell, overhang = 3): void {
  const { cx, wallW, rise, roof, seed } = shell;
  const eaveY = shell.groundY - shell.wallH;
  const half = wallW / 2 + overhang;
  const apexY = eaveY - rise;

  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY + 2);
  ctx.lineTo(cx, apexY);
  ctx.lineTo(cx + half, eaveY + 2);
  ctx.lineTo(cx + half - 2, eaveY + 4.5);
  ctx.lineTo(cx, apexY + 3);
  ctx.lineTo(cx - half + 2, eaveY + 4.5);
  ctx.closePath();
  ctx.fillStyle = alpha('#1c1207', 0.35);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY);
  ctx.lineTo(cx, apexY);
  ctx.lineTo(cx + half, eaveY);
  ctx.closePath();
  ctx.fillStyle = roof;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY);
  ctx.lineTo(cx, apexY);
  ctx.lineTo(cx, eaveY);
  ctx.closePath();
  ctx.fillStyle = shade(roof, 0.2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, apexY);
  ctx.lineTo(cx + half, eaveY);
  ctx.lineTo(cx, eaveY);
  ctx.closePath();
  ctx.fillStyle = shade(roof, -0.22);
  ctx.fill();

  slopeTiles(ctx, cx - half * 0.94, eaveY - 1, cx - 1, apexY + 3, 4, roof);
  slopeTiles(ctx, cx + half * 0.94, eaveY - 1, cx + 1, apexY + 3, 4, roof);
  blobPath(ctx, cx, eaveY, half, half * 0.14, seed, 0.05);
  ctx.fillStyle = alpha(shade(roof, -0.35), 0.5);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY);
  ctx.lineTo(cx, apexY);
  ctx.lineTo(cx + half, eaveY);
  ctx.strokeStyle = alpha(shade(roof, -0.55), 0.9);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  line(ctx, cx - 4, apexY + 1.2, cx + 4, apexY + 1.2, shade(roof, 0.35), 2.4);
  line(ctx, cx - half, eaveY + 1.2, cx + half, eaveY + 1.2, shade(roof, -0.4), 1.6);
  ellipse(ctx, cx, apexY + 1, 2.6, 1.4, shade(roof, 0.4));
}

function strawRoof(ctx: CanvasRenderingContext2D, shell: Shell): void {
  const { cx, wallW, rise, roof } = shell;
  const eaveY = shell.groundY - shell.wallH;
  const half = wallW / 2 + 4;
  const apexY = eaveY - rise;
  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY + 3);
  ctx.quadraticCurveTo(cx - half * 0.4, apexY, cx, apexY - 1.5);
  ctx.quadraticCurveTo(cx + half * 0.4, apexY, cx + half, eaveY + 3);
  ctx.closePath();
  ctx.fillStyle = shade(roof, -0.25);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - half + 2, eaveY);
  ctx.quadraticCurveTo(cx - half * 0.4, apexY + 2, cx, apexY);
  ctx.quadraticCurveTo(cx + half * 0.4, apexY + 2, cx + half - 2, eaveY);
  ctx.closePath();
  ctx.fillStyle = roof;
  ctx.fill();
  const rng = makeRng(seedFrom('straw') + Math.round(cx));
  for (let i = 0; i < 44; i++) {
    const t = rng.next();
    const side = rng.next() > 0.5 ? 1 : -1;
    const x = cx + side * half * t;
    const y = eaveY - (apexY === eaveY ? 0 : (eaveY - apexY) * (1 - t));
    line(ctx, x, y, x + side * rng.range(1, 3), y + rng.range(2, 5), alpha(rng.next() > 0.5 ? Materials.hay : Materials.hayDark, 0.65), 0.8);
  }
  for (let i = 0; i < 12; i++) {
    const x = cx - half + (i / 11) * half * 2;
    ctx.beginPath();
    ctx.arc(x, eaveY + 2, 2.2, 0, Math.PI);
    ctx.fillStyle = alpha(Materials.hayDark, 0.5);
    ctx.fill();
  }
}

function door(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  w: number,
  h: number,
  wood: string
): void {
  fillRectRound(ctx, cx - w / 2, groundY - h, w, h, 1.6, shade(wood, -0.3), alpha('#1a1109', 0.8), 1);
  fillRectRound(ctx, cx - w / 2 + 1.4, groundY - h + 1.4, w - 2.8, h - 1.4, 1.2, wood);
  line(ctx, cx, groundY - h + 2, cx, groundY - 1, alpha(shade(wood, -0.4), 0.7), 0.8);
  circle(ctx, cx + w * 0.24, groundY - h * 0.45, 1.1, Flesh.coin);
  ctx.beginPath();
  ctx.ellipse(cx, groundY - h, w * 0.56, 1.6, 0, Math.PI, TAU);
  ctx.fillStyle = alpha(shade(wood, 0.3), 0.9);
  ctx.fill();
}

function windowLite(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  glow: boolean
): void {
  fillRectRound(ctx, x - w / 2, y - h / 2, w, h, 1, alpha('#1e1509', 0.75));
  const lit = glow ? mix('#ffe6a8', Sky.dayLight, 0.15) : Materials.glassDark;
  fillRectRound(ctx, x - w / 2 + 0.8, y - h / 2 + 0.8, w - 1.6, h - 1.6, 0.6, lit);
  line(ctx, x, y - h / 2 + 1, x, y + h / 2 - 1, alpha('#2a2116', 0.7), 0.7);
  line(ctx, x - w / 2 + 1, y, x + w / 2 - 1, y, alpha('#2a2116', 0.7), 0.7);
  ctx.beginPath();
  ctx.moveTo(x - w / 2 + 1.4, y + h / 2 - 1.4);
  ctx.lineTo(x + w / 2 - 2, y - h / 2 + 1.4);
  ctx.strokeStyle = alpha('#ffffff', 0.4);
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function chimney(ctx: CanvasRenderingContext2D, x: number, topY: number, w: number, h: number, seed: number): void {
  fillRectRound(ctx, x - w / 2, topY - h, w, h, 1, Materials.stoneDark);
  fillRectRound(ctx, x - w / 2 + 0.8, topY - h + 1, w - 1.6, h * 0.6, 0.8, Materials.stone);
  fillRectRound(ctx, x - w / 2 - 1, topY - h - 1.6, w + 2, 2.4, 0.8, shade(Materials.stoneDark, 0.1));
  const rng = makeRng(seed + 5);
  for (let i = 0; i < 3; i++) {
    const r = (1.6 + i * 1.3) * (1 + rng.range(-0.15, 0.15));
    circle(ctx, x + rng.range(-1.6, 1.6) + i * 1.4, topY - h - 3.4 - i * 4.4, r, alpha(Sky.cloud, 0.5 - i * 0.12));
  }
}

function timberFrame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const beam = Materials.barkDark;
  line(ctx, x, y + 0.5, x, y + h - 0.5, beam, 2);
  line(ctx, x + w, y + 0.5, x + w, y + h - 0.5, beam, 2);
  line(ctx, x, y + h * 0.5, x + w, y + h * 0.5, beam, 1.6);
  line(ctx, x + 1, y + 1, x + w - 1, y + h * 0.5 - 1, beam, 1.4);
  line(ctx, x + w - 1, y + 1, x + 1, y + h * 0.5 - 1, beam, 1.4);
  line(ctx, x + 1, y + h * 0.5 + 1, x + w - 1, y + h - 1, alpha(beam, 0.8), 1.2);
}

function shellFrom(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: {
    wallRatio?: number;
    wall: string;
    roof: string;
    style?: Shell['style'];
    stoneWall?: boolean;
    variant: string;
    doorW?: number;
    windows?: number;
    glow?: boolean;
    chimney?: boolean;
  }
): Shell {
  const cx = w * 0.5;
  const groundY = h - 2;
  const wallW = w * 0.78;
  const wallH = (h - 6) * (opts.wallRatio ?? 0.45);
  const shell: Shell = {
    cx,
    groundY,
    wallW,
    wallH,
    wall: opts.wall,
    roof: opts.roof,
    rise: h * (opts.style === 'straw' ? 0.26 : 0.3),
    seed: seedFrom(opts.variant),
    style: opts.style ?? 'gable'
  };
  groundShadow(ctx, cx, groundY + 1, wallW * 0.62, h * 0.055, 0.3);
  const x = cx - wallW / 2;
  const y = groundY - wallH;
  if (opts.stoneWall) {
    stoneWall(ctx, x, y, wallW, wallH, shell.seed);
  } else {
    wallTexture(ctx, x, y, wallW, wallH, opts.wall, shell.seed);
  }
  if (opts.style === 'straw') {
    strawRoof(ctx, shell);
  } else if (opts.style === 'flat') {
    flatRoof(ctx, shell);
  } else if (opts.style === 'shed') {
    shedRoof(ctx, shell);
  } else {
    gableRoof(ctx, shell);
  }
  const dw = opts.doorW ?? wallW * 0.22;
  door(ctx, cx, groundY, dw, wallH * 0.62, shade(opts.wall, -0.28));
  const wins = opts.windows ?? 2;
  for (let i = 0; i < wins; i++) {
    const t = wins === 1 ? 0.5 : 0.24 + (i / Math.max(1, wins - 1)) * 0.52;
    const wx = x + wallW * t;
    if (Math.abs(wx - cx) < dw * 0.75) continue;
    windowLite(ctx, wx, y + wallH * 0.4, wallW * 0.14, wallH * 0.24, opts.glow ?? false);
  }
  if (opts.chimney) {
    chimney(ctx, cx - wallW * 0.3, groundY - wallH - shell.rise * 0.45, wallW * 0.1, wallH * 0.34, shell.seed);
  }
  return shell;
}

function flatRoof(ctx: CanvasRenderingContext2D, shell: Shell): void {
  const { cx, wallW, groundY, wallH, roof } = shell;
  const eaveY = groundY - wallH;
  const half = wallW / 2 + 2.5;
  fillRectRound(ctx, cx - half, eaveY - 3.4, half * 2, 5, 1.2, roof, alpha(shade(roof, -0.5), 0.8), 1);
  fillRectRound(ctx, cx - half + 1.6, eaveY - 2.6, half * 2 - 3.2, 2.2, 0.8, shade(roof, 0.3));
  for (let i = 0; i < 5; i++) {
    const gx = cx - half + 4 + i * ((half * 2 - 8) / 4);
    line(ctx, gx, eaveY - 2.4, gx, eaveY - 0.6, alpha(shade(roof, -0.4), 0.6), 0.8);
  }
}

function shedRoof(ctx: CanvasRenderingContext2D, shell: Shell): void {
  const { cx, wallW, groundY, wallH, roof, rise } = shell;
  const eaveY = groundY - wallH;
  const half = wallW / 2 + 3;
  ctx.beginPath();
  ctx.moveTo(cx - half, eaveY - rise * 0.5);
  ctx.lineTo(cx + half, eaveY - rise * 1.15);
  ctx.lineTo(cx + half, eaveY);
  ctx.lineTo(cx - half, eaveY + 1.5);
  ctx.closePath();
  ctx.fillStyle = roof;
  ctx.fill();
  ctx.strokeStyle = alpha(shade(roof, -0.5), 0.85);
  ctx.lineWidth = 1;
  ctx.stroke();
  slopeTiles(ctx, cx - half + 2, eaveY, cx + half - 2, eaveY - rise * 1.05, 5, roof);
  line(ctx, cx - half, eaveY - rise * 0.5, cx + half, eaveY - rise * 1.15, shade(roof, 0.4), 1.6);
}

function pottedBushes(ctx: CanvasRenderingContext2D, cx: number, groundY: number, wallW: number, seed: number): void {
  for (const dir of [-1, 1]) {
    const bx = cx + dir * (wallW * 0.62);
    fillRectRound(ctx, bx - 3, groundY - 5, 6, 5, 1, Materials.adobe, alpha(Materials.adobeShade, 0.9), 0.8);
    blobPath(ctx, bx, groundY - 8, 5.4, 4.4, seed + dir, 0.22);
    ctx.fillStyle = PAL.cropLeaf;
    ctx.fill();
    blobPath(ctx, bx - 1.2, groundY - 9.4, 3.2, 2.6, seed + dir * 3, 0.24);
    ctx.fillStyle = PAL.cropLeafDark;
    ctx.fill();
    circle(ctx, bx + 1.6, groundY - 8.6, 1.1, alpha(PAL.accent, 0.9));
  }
}

function hayBale(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, seed: number): void {
  ellipse(ctx, x, y, r, r * 0.78, Materials.hayDark, alpha('#4a3418', 0.6), 0.8);
  ellipse(ctx, x, y - r * 0.18, r * 0.94, r * 0.6, Materials.hay);
  const rng = makeRng(seed + 21);
  for (let i = 0; i < 10; i++) {
    const a = rng.range(0, TAU);
    leafShape(ctx, x + Math.cos(a) * r * 0.6, y - r * 0.2 + Math.sin(a) * r * 0.4, r * 0.4, 0.8, a, alpha(Materials.hayLight, 0.6));
  }
  line(ctx, x - r * 0.4, y - r * 0.7, x - r * 0.4, y + r * 0.5, alpha('#5a4220', 0.5), 0.8);
  line(ctx, x + r * 0.4, y - r * 0.7, x + r * 0.4, y + r * 0.5, alpha('#5a4220', 0.5), 0.8);
}

function fenceRun(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  posts: number
): void {
  const wood = Materials.plank;
  for (let i = 0; i <= posts; i++) {
    const px = x + (i / posts) * w;
    fillRectRound(ctx, px - 1.4, y - h, 2.8, h, 0.8, wood, alpha(Materials.plankDark, 0.9), 0.7);
    ellipse(ctx, px, y - h, 1.5, 0.9, shade(wood, 0.3));
  }
  for (const t of [0.35, 0.68]) {
    const ry = y - h * t;
    line(ctx, x, ry, x + w, ry, shade(wood, -0.12), 1.8);
    line(ctx, x, ry - 1, x + w, ry - 1, alpha(shade(wood, 0.35), 0.7), 0.8);
  }
}

function waterSurface(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number
): void {
  fillRectRound(ctx, x, y, w, h, 2, PAL.waterDark);
  ctx.save();
  rectPath(ctx, x, y, w, h, 2);
  ctx.clip();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, alpha(PAL.water, 0.9));
  g.addColorStop(1, alpha(mix(PAL.waterDark, '#0e2c3d', 0.5), 0.95));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  flowLines(ctx, w, h, 3, alpha(PAL.waterLight, 0.4), 1.2, 1, 2);
  const rng = makeRng(seed + 17);
  for (let i = 0; i < 6; i++) {
    const sx = x + rng.next() * w;
    const sy = y + rng.next() * h;
    line(ctx, sx, sy, sx + rng.range(3, 7), sy, alpha('#eaf9ff', 0.5), 0.9);
  }
  ctx.restore();
}

function signPost(ctx: CanvasRenderingContext2D, x: number, groundY: number, text: 'no' | 'leaf' | 'warn'): void {
  fillRectRound(ctx, x - 1.2, groundY - 14, 2.4, 14, 0.6, Materials.plankDark);
  const colors: Record<string, string> = {
    no: Ui.ghostInvalid,
    leaf: Ui.ghostValid,
    warn: Ui.highlight
  };
  fillRectRound(ctx, x - 5.5, groundY - 22, 11, 8, 1.4, colors[text] ?? Ui.highlight, alpha('#3b2a12', 0.8), 0.8);
  ctx.beginPath();
  if (text === 'no') {
    ctx.moveTo(x - 2.4, groundY - 19.4);
    ctx.lineTo(x + 2.4, groundY - 15.4);
    ctx.moveTo(x + 2.4, groundY - 19.4);
    ctx.lineTo(x - 2.4, groundY - 15.4);
  } else if (text === 'leaf') {
    ctx.moveTo(x, groundY - 15.4);
    ctx.quadraticCurveTo(x + 4, groundY - 19, x, groundY - 20.6);
    ctx.quadraticCurveTo(x - 4, groundY - 19, x, groundY - 15.4);
  } else {
    ctx.moveTo(x, groundY - 20.6);
    ctx.lineTo(x + 3.4, groundY - 15.4);
    ctx.lineTo(x - 3.4, groundY - 15.4);
    ctx.closePath();
  }
  ctx.strokeStyle = alpha('#2f2413', 0.9);
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

/* ------------------------------------------------------------------ 具体建筑 */

function hut(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'hut',
    wall: Materials.plank,
    roof: Materials.roofStraw,
    style: 'straw',
    wallRatio: 0.42,
    windows: 1,
    doorW: w * 0.16
  });
  timberFrame(ctx, shell.cx - shell.wallW / 2 + 1, shell.groundY - shell.wallH + 1, shell.wallW - 2, shell.wallH - 2);
  hayBale(ctx, shell.cx + shell.wallW * 0.68, shell.groundY - 4, 5, shell.seed);
  pottedBushes(ctx, shell.cx, shell.groundY, shell.wallW * 0.92, shell.seed);
}

function house(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'house',
    wall: Materials.plaster,
    roof: Materials.roofTile,
    wallRatio: 0.44,
    windows: 3,
    chimney: true
  });
  timberFrame(ctx, shell.cx - shell.wallW / 2 + 2, shell.groundY - shell.wallH + 2, shell.wallW - 4, shell.wallH - 4);
  line(ctx, shell.cx - shell.wallW * 0.5, shell.groundY - shell.wallH * 0.06, shell.cx + shell.wallW * 0.5, shell.groundY - shell.wallH * 0.06, alpha('#00000055', 0.5), 1.2);
  pottedBushes(ctx, shell.cx, shell.groundY, shell.wallW, shell.seed);
}

function stoneHouse(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'stoneHouse',
    wall: Materials.stone,
    roof: Materials.roofSlate,
    stoneWall: true,
    wallRatio: 0.5,
    windows: 3,
    chimney: true,
    glow: true
  });
  line(ctx, shell.cx - shell.wallW / 2, shell.groundY - shell.wallH, shell.cx + shell.wallW / 2, shell.groundY - shell.wallH, alpha(Materials.stoneDark, 0.9), 1.2);
  fillRectRound(ctx, shell.cx - shell.wallW * 0.06, shell.groundY - shell.wallH * 0.32, shell.wallW * 0.12, shell.wallH * 0.14, 1, alpha('#dfeef5', 0.9));
  pottedBushes(ctx, shell.cx, shell.groundY, shell.wallW * 1.02, shell.seed);
}

function coop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'coop',
    wall: Materials.plank,
    roof: Materials.roofTileDark,
    style: 'shed',
    wallRatio: 0.42,
    windows: 1,
    doorW: w * 0.18
  });
  const x = shell.cx - shell.wallW / 2;
  for (const dir of [-1, 1]) {
    const nx = shell.cx + dir * shell.wallW * 0.3;
    fillRectRound(ctx, nx - 2.4, shell.groundY - shell.wallH * 0.62, 4.8, shell.wallH * 0.3, 0.8, alpha('#2b2118', 0.85));
    ellipse(ctx, nx, shell.groundY - shell.wallH * 0.36, 1.6, 1.2, alpha('#f2c14e', 0.5));
  }
  fenceRun(ctx, x - shell.wallW * 0.55, shell.groundY, shell.wallW * 0.5, shell.wallH * 0.5, 2);
  circle(ctx, shell.cx + shell.wallW * 0.62, shell.groundY - 3, 2, Feather.white);
  ellipse(ctx, shell.cx + shell.wallW * 0.62, shell.groundY - 5.4, 1.4, 1.1, '#f7f3e8', alpha('#c9bda3', 0.9), 0.6);
  line(ctx, x + shell.wallW * 0.2, shell.groundY - shell.wallH * 0.8, x + shell.wallW * 0.8, shell.groundY - shell.wallH * 0.8, Materials.barkDark, 1.6);
}

function barn(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'barn',
    wall: mix(Materials.roofTile, Materials.plankDark, 0.35),
    roof: Materials.roofTileDark,
    wallRatio: 0.52,
    windows: 0,
    doorW: w * 0.3
  });
  const x = shell.cx - shell.wallW / 2;
  const y = shell.groundY - shell.wallH;
  fillRectRound(ctx, shell.cx - shell.wallW * 0.15, y + shell.wallH * 0.2, shell.wallW * 0.3, shell.wallH * 0.8, 1.5, alpha('#3a2917', 0.85));
  line(ctx, shell.cx - shell.wallW * 0.15, y + shell.wallH * 0.55, shell.cx + shell.wallW * 0.15, y + shell.wallH * 0.2, alpha(Materials.plank, 0.9), 2);
  line(ctx, shell.cx - shell.wallW * 0.15, y + shell.wallH * 0.2, shell.cx + shell.wallW * 0.15, y + shell.wallH * 0.55, alpha(Materials.plank, 0.9), 2);
  windowLite(ctx, shell.cx, y + shell.wallH * 0.14, shell.wallW * 0.14, shell.wallH * 0.16, true);
  for (const dir of [-1, 1]) {
    line(ctx, x + shell.wallW * 0.5, y + shell.wallH * 0.5, shell.cx + dir * shell.wallW * 0.48, shell.groundY - 1, alpha(Materials.barkDark, 0.5), 1.4);
  }
  hayBale(ctx, x - 6, shell.groundY - 5, 6, shell.seed);
  hayBale(ctx, x + shell.wallW + 6, shell.groundY - 4, 5, shell.seed + 3);
}

function greenhouse(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const gw = w * 0.82;
  const gh = h * 0.42;
  groundShadow(ctx, cx, groundY + 1, gw * 0.55, h * 0.05, 0.28);
  fillRectRound(ctx, cx - gw / 2, groundY - gh * 0.34, gw, gh * 0.34, 1.5, Materials.stoneDark);
  const bodyTop = groundY - gh;
  fillRectRound(ctx, cx - gw / 2, bodyTop, gw, gh * 0.7, 2, alpha(Materials.glass, 0.9), alpha(Materials.glassDark, 0.95), 1.1);
  const g = ctx.createLinearGradient(cx - gw / 2, bodyTop, cx + gw / 2, groundY);
  g.addColorStop(0, alpha('#ffffff', 0.4));
  g.addColorStop(0.4, alpha(Materials.glassEdge, 0.18));
  g.addColorStop(1, alpha(Materials.glassDark, 0.32));
  ctx.save();
  rectPath(ctx, cx - gw / 2, bodyTop, gw, gh * 0.7, 2);
  ctx.clip();
  ctx.fillStyle = g;
  ctx.fillRect(cx - gw / 2, bodyTop, gw, gh * 0.7);
  for (let i = 1; i < 6; i++) {
    const px = cx - gw / 2 + (i / 6) * gw;
    line(ctx, px, bodyTop, px, groundY - gh * 0.3, alpha(Materials.metal, 0.85), 1);
  }
  for (let i = 1; i < 3; i++) {
    const py = bodyTop + (i / 3) * gh * 0.7;
    line(ctx, cx - gw / 2, py, cx + gw / 2, py, alpha(Materials.metal, 0.7), 0.9);
  }
  const rng = makeRng(seedFrom('greenhouse'));
  for (let i = 0; i < 8; i++) {
    const px = cx - gw / 2 + rng.range(4, gw - 4);
    const py = groundY - gh * 0.36 - rng.range(0, gh * 0.2);
    fillBlob(ctx, px, py, rng.range(2.6, 4.6), rng.range(2, 3.4), alpha(PAL.cropLeaf, 0.9), i * 7, 0.3);
    fillBlob(ctx, px - 1, py - 1.4, rng.range(1.4, 2.4), rng.range(1, 1.8), alpha(PAL.cropLeafDark, 0.85), i * 11, 0.3);
  }
  ctx.restore();
  // 拱顶：玻璃弧面 + 金属肋
  ctx.beginPath();
  ctx.moveTo(cx - gw / 2, bodyTop);
  ctx.quadraticCurveTo(cx, bodyTop - gh * 0.62, cx + gw / 2, bodyTop);
  ctx.closePath();
  ctx.fillStyle = alpha(Materials.glass, 0.92);
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.metalLight, 0.95);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (let i = 1; i < 5; i++) {
    const t = i / 5;
    const px = cx - gw / 2 + gw * t;
    const lift = Math.sin(t * Math.PI) * gh * 0.5;
    line(ctx, px, bodyTop, px, bodyTop - lift, alpha(Materials.metal, 0.8), 1);
  }
  ctx.beginPath();
  ctx.moveTo(cx - gw / 2 + 3, bodyTop - 1);
  ctx.quadraticCurveTo(cx, bodyTop - gh * 0.62 + 4, cx + gw / 2 - 3, bodyTop - 1);
  ctx.strokeStyle = alpha('#ffffff', 0.5);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  fillRectRound(ctx, cx - w * 0.06, groundY - gh * 0.3, w * 0.12, gh * 0.3, 1, Materials.glassDark, alpha(Materials.metalDark, 0.9), 1);
  line(ctx, cx + gw * 0.5, groundY - gh * 0.3, cx + gw * 0.52 + 4, groundY - gh * 0.1, Materials.metal, 2);
}

function warehouse(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'warehouse',
    wall: Materials.plank,
    roof: Materials.roofSlate,
    style: 'flat',
    wallRatio: 0.56,
    windows: 0,
    doorW: w * 0.26
  });
  const x = shell.cx - shell.wallW / 2;
  const y = shell.groundY - shell.wallH;
  for (let i = 0; i < 4; i++) {
    const sx = x + shell.wallW * (0.12 + i * 0.26);
    line(ctx, sx, y + 2, sx, shell.groundY - 2, alpha(Materials.barkDark, 0.45), 1.2);
  }
  fillRectRound(ctx, shell.cx - shell.wallW * 0.2, shell.groundY - shell.wallH * 0.55, shell.wallW * 0.4, shell.wallH * 0.2, 1, Materials.metalDark);
  for (let i = 0; i < 3; i++) {
    line(ctx, shell.cx - shell.wallW * 0.18 + i * shell.wallW * 0.13, shell.groundY - shell.wallH * 0.52, shell.cx - shell.wallW * 0.18 + i * shell.wallW * 0.13, shell.groundY - shell.wallH * 0.38, Materials.metal, 1);
  }
  hayBale(ctx, x - 7, shell.groundY - 5, 5.5, shell.seed + 2);
  fillRectRound(ctx, shell.cx + shell.wallW * 0.62, shell.groundY - 9, 10, 9, 1, Materials.woodPile, alpha(Materials.barkDark, 0.9), 0.9);
  for (let i = 0; i < 3; i++) {
    line(ctx, shell.cx + shell.wallW * 0.62 + 1, shell.groundY - 7 + i * 2.6, shell.cx + shell.wallW * 0.62 + 10, shell.groundY - 7 + i * 2.6, Materials.barkDark, 0.8);
  }
}

function well(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const r = w * 0.3;
  groundShadow(ctx, cx, groundY, r * 1.3, r * 0.35, 0.28);
  ellipse(ctx, cx, groundY - r * 0.5, r, r * 0.6, Materials.stoneDark);
  ellipse(ctx, cx, groundY - r * 0.72, r, r * 0.58, Materials.stone);
  ellipse(ctx, cx, groundY - r * 0.8, r * 0.72, r * 0.4, '#20323c');
  ellipse(ctx, cx - r * 0.1, groundY - r * 0.86, r * 0.5, r * 0.26, alpha(PAL.waterDark, 0.9));
  ellipse(ctx, cx + r * 0.16, groundY - r * 0.9, r * 0.2, r * 0.1, alpha(PAL.waterLight, 0.7));
  const rng = makeRng(seedFrom('well'));
  for (let i = 0; i < 12; i++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0.75, 1);
    fillBlob(ctx, cx + Math.cos(a) * r * d, groundY - r * 0.6 + Math.sin(a) * r * 0.5 * d, r * 0.16, r * 0.1, rng.pick([Materials.stoneLight, Materials.stone]), i * 5, 0.28);
  }
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * r * 0.78 - 1.5, groundY - h * 0.72, 3, h * 0.45, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  }
  const roofShell: Shell = {
    cx,
    groundY: groundY - h * 0.62,
    wallW: r * 2.1,
    wallH: 0,
    wall: Materials.plank,
    roof: Materials.roofTile,
    rise: h * 0.18,
    seed: seedFrom('well-roof')
  };
  gableRoof(ctx, roofShell, 2);
  line(ctx, cx, groundY - h * 0.6, cx, groundY - h * 0.3, Materials.barkDark, 1);
  fillRectRound(ctx, cx - 4, groundY - h * 0.3, 8, 5, 1, Materials.plankDark, alpha('#1d130a', 0.8), 0.8);
  ellipse(ctx, cx, groundY - h * 0.28, 3.4, 1.4, Materials.bark);
}

function waterTower(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const legTop = groundY - h * 0.52;
  groundShadow(ctx, cx, groundY, w * 0.32, h * 0.05, 0.3);
  for (const dir of [-1, 1]) {
    line(ctx, cx + dir * w * 0.06, legTop, cx + dir * w * 0.26, groundY, Materials.plankDark, 3);
    line(ctx, cx + dir * w * 0.06, legTop, cx - dir * w * 0.26, groundY, Materials.plank, 3);
  }
  line(ctx, cx - w * 0.2, groundY - h * 0.2, cx + w * 0.2, groundY - h * 0.2, Materials.plank, 2.4);
  line(ctx, cx - w * 0.16, groundY - h * 0.38, cx + w * 0.16, groundY - h * 0.38, Materials.plank, 2);
  const tankW = w * 0.56;
  const tankH = h * 0.3;
  const tankY = legTop - tankH;
  fillRectRound(ctx, cx - tankW / 2, tankY, tankW, tankH, 3, Materials.plank, alpha(Materials.plankDark, 0.95), 1.2);
  for (let i = 0; i < 4; i++) {
    const bx = cx - tankW / 2 + (i / 4) * tankW + tankW / 8;
    line(ctx, bx, tankY + 2, bx, tankY + tankH - 2, alpha(Materials.barkDark, 0.5), 1);
  }
  line(ctx, cx - tankW / 2 + 1, tankY + tankH * 0.35, cx + tankW / 2 - 1, tankY + tankH * 0.35, alpha(Materials.metal, 0.85), 1.6);
  line(ctx, cx - tankW / 2 + 1, tankY + tankH * 0.72, cx + tankW / 2 - 1, tankY + tankH * 0.72, alpha(Materials.metal, 0.85), 1.6);
  const g = ctx.createLinearGradient(cx - tankW / 2, 0, cx + tankW / 2, 0);
  g.addColorStop(0, alpha('#fff4d8', 0.28));
  g.addColorStop(1, alpha('#1b1206', 0.3));
  ctx.save();
  rectPath(ctx, cx - tankW / 2, tankY, tankW, tankH, 3);
  ctx.clip();
  ctx.fillStyle = g;
  ctx.fillRect(cx - tankW / 2, tankY, tankW, tankH);
  ctx.restore();
  const capShell: Shell = {
    cx,
    groundY: tankY + 1,
    wallW: tankW,
    wallH: 0,
    wall: Materials.plank,
    roof: Materials.roofSlate,
    rise: h * 0.16,
    seed: seedFrom('waterTower-cap')
  };
  gableRoof(ctx, capShell, 2.5);
  line(ctx, cx + tankW * 0.5, tankY + tankH * 0.8, cx + tankW * 0.5 + w * 0.14, tankY + tankH * 0.8, Materials.metal, 2.4);
  line(ctx, cx + tankW * 0.5 + w * 0.14, tankY + tankH * 0.8, cx + tankW * 0.5 + w * 0.14, groundY - h * 0.1, Materials.metal, 2.4);
  ellipse(ctx, cx - tankW * 0.1, tankY + tankH * 0.5, 2.6, 2.6, alpha(PAL.waterLight, 0.8), alpha(Materials.metalDark, 0.8), 0.8);
}

function reservoir(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const rw = w * 0.86;
  const rh = h * 0.46;
  groundShadow(ctx, cx, groundY + 1, rw * 0.5, h * 0.05, 0.24);
  fillRectRound(ctx, cx - rw / 2, groundY - rh, rw, rh, 4, mix(PAL.soil, Terrain.roadDirtDark, 0.35), alpha(PAL.soilDark, 0.9), 1.2);
  waterSurface(ctx, cx - rw / 2 + 3, groundY - rh + 3, rw - 6, rh - 8, seedFrom('reservoir'));
  fillRectRound(ctx, cx - rw / 2 - 1, groundY - rh - 3, rw + 2, 4.5, 1.6, Materials.stone, alpha(Materials.stoneDark, 0.9), 1);
  for (let i = 0; i < 7; i++) {
    const sx = cx - rw / 2 + 3 + (i / 6) * (rw - 6);
    line(ctx, sx, groundY - rh + 3, sx, groundY - 4, alpha(Materials.stoneDark, 0.35), 1);
  }
  fillRectRound(ctx, cx + rw * 0.42, groundY - rh * 0.4, w * 0.14, 4, 1.4, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
  ellipse(ctx, cx + rw * 0.42 + w * 0.14, groundY - rh * 0.4 + 2, 2.4, 2.4, alpha(PAL.waterLight, 0.85));
  const rng = makeRng(seedFrom('reservoir-reed'));
  for (let i = 0; i < 5; i++) {
    const rx = cx - rw / 2 + rng.range(2, rw - 2);
    leafShape(ctx, rx, groundY - rh + 4, rng.range(5, 9), 1.4, -Math.PI / 2 + rng.range(-0.4, 0.4), PAL.cropLeafDark);
  }
  for (const dir of [-1, 1]) {
    ellipse(ctx, cx + dir * rw * 0.3, groundY - rh * 0.55, rw * 0.09, rh * 0.1, alpha(PAL.leafDark, 0.85));
  }
}

function compost(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const bw = w * 0.7;
  const bh = h * 0.42;
  groundShadow(ctx, cx, groundY + 1, bw * 0.6, h * 0.06, 0.28);
  fillRectRound(ctx, cx - bw / 2, groundY - bh, bw, bh, 2, Materials.plank, alpha(Materials.plankDark, 0.95), 1.2);
  for (let i = 0; i < 5; i++) {
    const px = cx - bw / 2 + (i / 5) * bw + bw / 10;
    line(ctx, px, groundY - bh + 2, px, groundY - 2, alpha(Materials.barkDark, 0.55), 1.4);
  }
  const layers = [
    Materials.compostDark,
    mix(PAL.cropLeafDark, Materials.compostDark, 0.55),
    mix(Materials.hay, Materials.compostDark, 0.4)
  ];
  for (let i = 0; i < 3; i++) {
    const ly = groundY - bh * (0.28 + i * 0.22);
    fillBlob(ctx, cx, ly, bw * 0.44, bh * 0.14, layers[i]!, seedFrom('compost') + i, 0.28);
  }
  const rng = makeRng(seedFrom('compost-top'));
  for (let i = 0; i < 8; i++) {
    const px = cx + rng.range(-bw * 0.4, bw * 0.4);
    const py = groundY - bh - rng.range(0, 3);
    leafShape(ctx, px, py, rng.range(3, 6), 1.4, rng.range(-1.9, -1.1), rng.next() > 0.5 ? PAL.cropLeaf : mix(PAL.accent, Materials.compostDark, 0.3));
  }
  line(ctx, cx - bw * 0.62, groundY - 1, cx - bw * 0.62, groundY - h * 0.5, Materials.bark, 2);
  for (let i = -1; i <= 1; i++) {
    line(ctx, cx - bw * 0.62, groundY - h * 0.5, cx - bw * 0.62 + i * 2.4, groundY - h * 0.5 - 4, Materials.metal, 1.4);
  }
}

function workbench(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const tw = w * 0.78;
  const th = h * 0.1;
  const topY = groundY - h * 0.42;
  groundShadow(ctx, cx, groundY, tw * 0.55, h * 0.06, 0.26);
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * tw * 0.36 - 1.8, topY + th, 3.6, groundY - topY - th, 1, Materials.plankDark);
  }
  fillRectRound(ctx, cx - tw / 2, topY, tw, th * 1.4, 1.6, Materials.plank, alpha(Materials.plankDark, 0.9), 1);
  for (let i = 1; i < 4; i++) {
    const px = cx - tw / 2 + (i / 4) * tw;
    line(ctx, px, topY + 1, px, topY + th * 1.4 - 1, alpha(Materials.barkDark, 0.4), 0.8);
  }
  const logX = cx - tw * 0.28;
  ellipse(ctx, logX, topY - 2, 4.4, 3.4, Materials.bark, alpha(Materials.barkDark, 0.9), 0.9);
  ellipse(ctx, logX, topY - 2, 2.4, 1.8, Materials.plankLight);
  for (let i = 0; i < 3; i++) {
    ellipse(ctx, logX, topY - 2, 1.4 - i * 0.4, 1 - i * 0.28, alpha(Materials.barkDark, 0.4));
  }
  fillRectRound(ctx, cx + tw * 0.05, topY - 6, 2, 6, 0.6, Materials.metalDark);
  ellipse(ctx, cx + tw * 0.05 + 1, topY - 7, 3.4, 2, Materials.metal, alpha(Materials.metalDark, 0.8), 0.7);
  for (let i = 0; i < 3; i++) {
    fillRectRound(ctx, cx + tw * 0.22 + i * 4, topY - 3 - i, 3, 3 + i, 0.6, i === 1 ? Materials.copper : Materials.metal);
  }
  const rng = makeRng(seedFrom('workbench'));
  for (let i = 0; i < 4; i++) {
    circle(ctx, cx + rng.range(-tw * 0.4, tw * 0.4), groundY - rng.range(0, 2), rng.range(0.8, 1.6), alpha(Terrain.rockMid, 0.8));
  }
}

function kitchen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'kitchen',
    wall: Materials.adobe,
    roof: Materials.roofTile,
    wallRatio: 0.46,
    windows: 2,
    chimney: true,
    glow: true,
    doorW: w * 0.18
  });
  const x = shell.cx - shell.wallW / 2;
  const y = shell.groundY - shell.wallH;
  fillRectRound(ctx, shell.cx + shell.wallW * 0.1, y + shell.wallH * 0.22, shell.wallW * 0.24, shell.wallH * 0.2, 1, Materials.stone, alpha(Materials.stoneDark, 0.9), 0.9);
  for (let i = 0; i < 3; i++) {
    const px = shell.cx + shell.wallW * 0.14 + i * shell.wallW * 0.07;
    line(ctx, px, y + shell.wallH * 0.24, px, y + shell.wallH * 0.4, alpha(Materials.stoneDark, 0.7), 0.7);
  }
  for (let i = 0; i < 3; i++) {
    const hx = x - 4 - i * 1.5;
    fillRectRound(ctx, hx - 1.4, shell.groundY - shell.wallH * 0.75, 2.8, shell.wallH * 0.5, 0.8, mix(Materials.hay, PAL.accent, 0.1));
    leafShape(ctx, hx, shell.groundY - shell.wallH * 0.78, 4, 1.2, -1.4, PAL.cropLeafDark);
  }
  circle(ctx, shell.cx - shell.wallW * 0.34, shell.groundY - 3, 2.6, Materials.pumpkin);
  circle(ctx, shell.cx - shell.wallW * 0.34 - 0.8, shell.groundY - 3.8, 1, alpha('#ffffff', 0.5));
  const rng = makeRng(shell.seed + 9);
  for (let i = 0; i < 4; i++) {
    circle(ctx, shell.cx + shell.wallW * 0.52 + rng.range(-2, 3), shell.groundY - rng.range(1, 5), rng.range(1.4, 2), rng.pick([Materials.fruitRed, Materials.carrotOrange, Materials.fruitYellow]));
  }
}

function sawmill(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'sawmill',
    wall: Materials.plank,
    roof: Materials.roofSlate,
    style: 'shed',
    wallRatio: 0.46,
    windows: 1,
    doorW: w * 0.22
  });
  const bladeX = shell.cx + shell.wallW * 0.5;
  const bladeY = shell.groundY - shell.wallH * 0.55;
  const r = Math.min(w, h) * 0.18;
  ctx.save();
  ctx.translate(bladeX, bladeY);
  ctx.rotate(0.2);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = Materials.metalLight;
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.metalDark, 0.9);
  ctx.lineWidth = 1;
  ctx.stroke();
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * TAU;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.lineTo(Math.cos(a + 0.16) * (r + 2.2), Math.sin(a + 0.16) * (r + 2.2));
    ctx.strokeStyle = Materials.metal;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  circle(ctx, 0, 0, r * 0.26, Materials.metalDark);
  ctx.restore();
  fillRectRound(ctx, bladeX - r * 0.4, bladeY + r * 0.7, r * 0.8, shell.wallH * 0.4, 1, Materials.plankDark);
  for (let i = 0; i < 3; i++) {
    fillRectRound(ctx, shell.cx - shell.wallW * 0.62 - 4, shell.groundY - 4 - i * 3.4, 14, 3, 0.8, i % 2 ? Materials.plank : Materials.plankLight, alpha(Materials.barkDark, 0.6), 0.6);
  }
  const rng = makeRng(shell.seed + 13);
  for (let i = 0; i < 12; i++) {
    circle(ctx, shell.cx - shell.wallW * 0.4 + rng.range(-6, 6), shell.groundY - rng.range(0, 3), rng.range(0.5, 1.1), alpha(Materials.plankLight, 0.8));
  }
}

function market(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const tw = w * 0.84;
  const tableY = groundY - h * 0.34;
  groundShadow(ctx, cx, groundY, tw * 0.52, h * 0.06, 0.26);
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * tw * 0.4 - 1.6, tableY, 3.2, groundY - tableY, 1, Materials.plankDark);
  }
  fillRectRound(ctx, cx - tw / 2, tableY, tw, h * 0.08, 1.5, Materials.plank, alpha(Materials.plankDark, 0.9), 1);
  const stripes = 6;
  ctx.beginPath();
  ctx.moveTo(cx - tw * 0.52, tableY - h * 0.34);
  ctx.lineTo(cx + tw * 0.52, tableY - h * 0.34);
  ctx.lineTo(cx + tw * 0.44, tableY - h * 0.5);
  ctx.lineTo(cx - tw * 0.44, tableY - h * 0.5);
  ctx.closePath();
  ctx.fillStyle = Materials.canvasCloth;
  ctx.fill();
  for (let i = 0; i < stripes; i++) {
    const t = i / stripes;
    const x0 = cx - tw * 0.52 + t * tw * 1.04;
    const x1 = cx - tw * 0.44 + t * tw * 0.88;
    if (i % 2 === 0) continue;
    ctx.beginPath();
    ctx.moveTo(x0, tableY - h * 0.34);
    ctx.lineTo(x1, tableY - h * 0.5);
    ctx.lineTo(x1 + tw * 0.88 / stripes, tableY - h * 0.5);
    ctx.lineTo(x0 + tw * 1.04 / stripes, tableY - h * 0.34);
    ctx.closePath();
    ctx.fillStyle = mix(Materials.roofTile, '#e07a5a', 0.3);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(cx - tw * 0.52, tableY - h * 0.34);
  ctx.quadraticCurveTo(cx - tw * 0.3, tableY - h * 0.26, cx - tw * 0.05, tableY - h * 0.33);
  ctx.quadraticCurveTo(cx + tw * 0.26, tableY - h * 0.4, cx + tw * 0.52, tableY - h * 0.32);
  ctx.strokeStyle = alpha(Materials.canvasClothDark, 0.9);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (const dir of [-1, 1]) {
    line(ctx, cx + dir * tw * 0.46, tableY - h * 0.48, cx + dir * tw * 0.46, tableY, Materials.plankDark, 2);
  }
  const goods = [Materials.fruitRed, Materials.carrotOrange, Materials.fruitYellow, PAL.leaf, Materials.grapePurple];
  for (let i = 0; i < 5; i++) {
    const bx = cx - tw * 0.36 + i * tw * 0.18;
    fillRectRound(ctx, bx - 4, tableY - 5, 8, 5, 1, Materials.woodPile, alpha(Materials.barkDark, 0.85), 0.7);
    const rng = makeRng(seedFrom('market') + i);
    for (let k = 0; k < 4; k++) {
      circle(ctx, bx + rng.range(-3, 3), tableY - 6.5 - rng.range(0, 2), rng.range(1.4, 2), goods[i]!);
    }
  }
  fillRectRound(ctx, cx - tw * 0.5, groundY - h * 0.2, 7, 7, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  line(ctx, cx - tw * 0.5 + 0.8, groundY - h * 0.2 + 3.5, cx - tw * 0.5 + 6.2, groundY - h * 0.2 + 3.5, Materials.plankDark, 0.8);
}

function research(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'research',
    wall: Materials.plaster,
    roof: Materials.roofSlate,
    style: 'flat',
    wallRatio: 0.5,
    windows: 2,
    glow: true,
    doorW: w * 0.18
  });
  const domeX = shell.cx - shell.wallW * 0.26;
  const domeY = shell.groundY - shell.wallH - 2;
  const r = shell.wallW * 0.26;
  ctx.beginPath();
  ctx.arc(domeX, domeY, r, Math.PI, TAU);
  ctx.closePath();
  ctx.fillStyle = alpha(Materials.glass, 0.95);
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.metalLight, 0.95);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  for (let i = 1; i < 4; i++) {
    const a = Math.PI + (i / 4) * Math.PI;
    line(ctx, domeX, domeY, domeX + Math.cos(a) * r, domeY + Math.sin(a) * r, alpha(Materials.metal, 0.8), 0.9);
  }
  ctx.beginPath();
  ctx.arc(domeX, domeY, r * 0.62, Math.PI * 1.1, Math.PI * 1.6);
  ctx.strokeStyle = alpha('#ffffff', 0.55);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  const antX = shell.cx + shell.wallW * 0.3;
  line(ctx, antX, shell.groundY - shell.wallH, antX, shell.groundY - shell.wallH - h * 0.28, Materials.metal, 1.6);
  ellipse(ctx, antX, shell.groundY - shell.wallH - h * 0.3, 4.4, 2.6, Materials.metalLight, alpha(Materials.metalDark, 0.8), 0.8);
  circle(ctx, antX, shell.groundY - shell.wallH - h * 0.34, 1.6, alpha(Ui.ghostValid, 0.9));
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(antX, shell.groundY - shell.wallH - h * 0.34, 3 + i * 2.6, -2.4, -0.8);
    ctx.strokeStyle = alpha(Ui.ghostValid, 0.35 - i * 0.08);
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  fillRectRound(ctx, shell.cx + shell.wallW * 0.02, shell.groundY - shell.wallH * 0.34, shell.wallW * 0.2, shell.wallH * 0.2, 1, Materials.metalDark);
  for (let i = 0; i < 3; i++) {
    line(ctx, shell.cx + shell.wallW * 0.04 + i * 3, shell.groundY - shell.wallH * 0.32, shell.cx + shell.wallW * 0.04 + i * 3, shell.groundY - shell.wallH * 0.16, Materials.metal, 0.8);
  }
}

function solar(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const pw = w * 0.86;
  const ph = h * 0.42;
  const topY = groundY - h * 0.62;
  groundShadow(ctx, cx, groundY, pw * 0.5, h * 0.07, 0.26);
  for (const dir of [-1, 0, 1]) {
    fillRectRound(ctx, cx + dir * pw * 0.36 - 1.4, topY + ph * 0.5, 2.8, groundY - topY - ph * 0.5, 0.8, Materials.metalDark);
  }
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - pw / 2, topY + ph);
  ctx.lineTo(cx - pw * 0.42, topY);
  ctx.lineTo(cx + pw * 0.46, topY + ph * 0.18);
  ctx.lineTo(cx + pw / 2, topY + ph * 1.06);
  ctx.closePath();
  ctx.fillStyle = Materials.solarFrame;
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.metalDark, 0.9);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.clip();
  const g = ctx.createLinearGradient(cx - pw / 2, topY, cx + pw / 2, topY + ph);
  g.addColorStop(0, shade(Materials.solarCellLight, 0.35));
  g.addColorStop(0.5, Materials.solarCell);
  g.addColorStop(1, shade(Materials.solarCell, -0.3));
  ctx.fillStyle = g;
  ctx.fillRect(cx - pw / 2, topY - 2, pw, ph + 6);
  for (let i = 1; i < 4; i++) {
    const t = i / 4;
    line(
      ctx,
      cx - pw / 2 + pw * 0.08 * t + t * pw * 0.84,
      topY + ph * t * 0.2,
      cx - pw / 2 + pw * 0.06 * t + t * pw * 0.88,
      topY + ph * (0.6 + t * 0.5),
      alpha(Materials.solarFrame, 0.85),
      1
    );
  }
  for (let i = 1; i < 3; i++) {
    const t = i / 3;
    line(
      ctx,
      cx - pw * 0.44 + t * pw * 0.06,
      topY + ph * 0.14 + t * ph * 0.3,
      cx + pw * 0.46 - t * pw * 0.04,
      topY + ph * 0.22 + t * ph * 0.36,
      alpha(Materials.solarFrame, 0.8),
      1
    );
  }
  ctx.beginPath();
  ctx.moveTo(cx - pw * 0.36, topY + ph * 0.6);
  ctx.lineTo(cx - pw * 0.02, topY + ph * 0.1);
  ctx.lineTo(cx + pw * 0.06, topY + ph * 0.14);
  ctx.lineTo(cx - pw * 0.28, topY + ph * 0.7);
  ctx.closePath();
  ctx.fillStyle = alpha('#eaf6ff', 0.22);
  ctx.fill();
  ctx.restore();
  fillRectRound(ctx, cx + pw * 0.5, groundY - h * 0.24, w * 0.12, h * 0.24, 1.4, Materials.metalDark, alpha('#1a1d21', 0.8), 0.9);
  for (let i = 0; i < 3; i++) {
    line(ctx, cx + pw * 0.5 + 2 + i * 3, groundY - h * 0.2, cx + pw * 0.5 + 2 + i * 3, groundY - h * 0.06, Materials.metal, 0.9);
  }
}

function windmill(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const towerTop = h * 0.36;
  groundShadow(ctx, cx, groundY, w * 0.3, h * 0.05, 0.3);
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.2, groundY);
  ctx.lineTo(cx - w * 0.11, towerTop);
  ctx.lineTo(cx + w * 0.11, towerTop);
  ctx.lineTo(cx + w * 0.2, groundY);
  ctx.closePath();
  ctx.fillStyle = Materials.stone;
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.stoneDark, 0.9);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.save();
  rectPath(ctx, cx - w * 0.2, towerTop, w * 0.4, groundY - towerTop, 1);
  ctx.clip();
  const rng = makeRng(seedFrom('windmill'));
  for (let i = 0; i < 16; i++) {
    const sy = towerTop + rng.next() * (groundY - towerTop);
    const sx = cx + rng.range(-w * 0.2, w * 0.2);
    fillBlob(ctx, sx, sy, w * 0.05, h * 0.014, rng.pick([Materials.stoneLight, shade(Materials.stone, -0.1)]), i * 3, 0.3);
  }
  const g = ctx.createLinearGradient(cx - w * 0.2, 0, cx + w * 0.2, 0);
  g.addColorStop(0, alpha('#fff2d4', 0.3));
  g.addColorStop(1, alpha('#1c1a16', 0.32));
  ctx.fillStyle = g;
  ctx.fillRect(cx - w * 0.22, towerTop, w * 0.44, groundY - towerTop);
  ctx.restore();
  door(ctx, cx, groundY, w * 0.14, h * 0.16, Materials.plankDark);
  const capShell: Shell = {
    cx,
    groundY: towerTop + 2,
    wallW: w * 0.26,
    wallH: 0,
    wall: Materials.plank,
    roof: Materials.roofTile,
    rise: h * 0.09,
    seed: seedFrom('windmill-cap')
  };
  gableRoof(ctx, capShell, 2);

  const hubX = cx + w * 0.03;
  const hubY = towerTop + h * 0.02;
  const bladeLen = h * 0.3;
  const angle = (frame / 4) * (Math.PI / 4);
  ctx.save();
  ctx.translate(hubX, hubY);
  ctx.rotate(angle);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i / 4) * TAU);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-2.4, -bladeLen * 0.86);
    ctx.lineTo(2.8, -bladeLen);
    ctx.lineTo(3.4, -bladeLen * 0.2);
    ctx.closePath();
    ctx.fillStyle = Materials.canvasCloth;
    ctx.fill();
    ctx.strokeStyle = alpha(Materials.barkDark, 0.9);
    ctx.lineWidth = 1;
    ctx.stroke();
    line(ctx, 0.6, -bladeLen * 0.12, 1.4, -bladeLen * 0.92, alpha(Materials.bark, 0.9), 1.4);
    for (let k = 1; k <= 3; k++) {
      line(ctx, -2 + k * 0.3, -bladeLen * (k / 4), 3, -bladeLen * (k / 4) - 1, alpha(Materials.barkDark, 0.45), 0.7);
    }
    ctx.restore();
  }
  ellipse(ctx, 0, 0, 3.2, 3.2, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
  circle(ctx, -0.8, -0.8, 1.2, alpha('#ffffff', 0.6));
  ctx.restore();
  line(ctx, hubX, hubY, cx - w * 0.06, towerTop + h * 0.06, Materials.metalDark, 1.6);
}

function waterwheel(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const waterY = groundY - h * 0.12;
  groundShadow(ctx, cx, groundY, w * 0.34, h * 0.05, 0.26);
  fillRectRound(ctx, cx - w * 0.44, waterY - h * 0.1, w * 0.16, h * 0.18, 1.5, Materials.plank, alpha(Materials.plankDark, 0.9), 0.9);
  waterSurface(ctx, cx - w * 0.5, waterY, w, h * 0.18, seedFrom('waterwheel'));
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.46, waterY - h * 0.02);
  ctx.lineTo(cx - w * 0.2, waterY - h * 0.36);
  ctx.lineTo(cx - w * 0.08, waterY - h * 0.36);
  ctx.lineTo(cx - w * 0.3, waterY - h * 0.02);
  ctx.closePath();
  ctx.fillStyle = Materials.plankDark;
  ctx.fill();
  const wheelX = cx + w * 0.12;
  const wheelY = waterY - h * 0.2;
  const r = Math.min(w, h) * 0.28;
  ctx.save();
  ctx.translate(wheelX, wheelY);
  ctx.rotate((frame / 4) * (Math.PI / 5));
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.strokeStyle = Materials.bark;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, TAU);
  ctx.strokeStyle = alpha(Materials.barkDark, 0.85);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  const paddles = 8;
  for (let i = 0; i < paddles; i++) {
    const a = (i / paddles) * TAU;
    const px = Math.cos(a);
    const py = Math.sin(a);
    line(ctx, 0, 0, px * r, py * r, Materials.barkLight, 1.8);
    ctx.save();
    ctx.translate(px * r, py * r);
    ctx.rotate(a);
    fillRectRound(ctx, -1.4, -3, 2.8, 6, 0.6, Materials.plank, alpha(Materials.barkDark, 0.8), 0.6);
    ctx.restore();
  }
  ellipse(ctx, 0, 0, r * 0.2, r * 0.2, Materials.barkDark, alpha('#1c1207', 0.8), 0.9);
  ctx.restore();
  if (frame % 4 === 0 || frame % 4 === 1) {
    for (let i = 0; i < 5; i++) {
      const sx = wheelX - r * 0.5 + i * 2.2;
      circle(ctx, sx, waterY + 1 + (i % 2), 1.2, alpha(Sky.dayLight, 0.75));
    }
  }
  fillRectRound(ctx, wheelX + r * 0.9, wheelY - 2, w * 0.16, 4, 1, Materials.metal);
  line(ctx, wheelX, wheelY, wheelX, groundY - h * 0.02, Materials.barkDark, 2.4);
}

function fishPond(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const pw = w * 0.9;
  const ph = h * 0.5;
  groundShadow(ctx, cx, groundY, pw * 0.5, h * 0.06, 0.2);
  ctx.beginPath();
  ctx.ellipse(cx, groundY - ph * 0.42, pw / 2, ph * 0.5, 0, 0, TAU);
  ctx.fillStyle = mix(PAL.soil, Terrain.roadDirtDark, 0.4);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, groundY - ph * 0.46, pw / 2 - 4, ph * 0.42, 0, 0, TAU);
  ctx.fillStyle = PAL.waterDark;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, groundY - ph * 0.46, pw / 2 - 4, ph * 0.42, 0, 0, TAU);
  ctx.clip();
  const g = ctx.createRadialGradient(cx - pw * 0.1, groundY - ph * 0.6, 2, cx, groundY - ph * 0.46, pw * 0.5);
  g.addColorStop(0, alpha(PAL.waterLight, 0.7));
  g.addColorStop(1, alpha(mix(PAL.waterDark, '#0c2735', 0.6), 0.95));
  ctx.fillStyle = g;
  ctx.fillRect(cx - pw / 2, groundY - ph, pw, ph);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(cx + (i - 1) * pw * 0.2, groundY - ph * 0.44 + i, pw * 0.16, ph * 0.08, 0, 0.3, Math.PI - 0.3);
    ctx.strokeStyle = alpha(PAL.waterLight, 0.4);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  const rng = makeRng(seedFrom('fishPond'));
  for (let i = 0; i < 3; i++) {
    const fx = cx + rng.range(-pw * 0.3, pw * 0.3);
    const fy = groundY - ph * 0.46 + rng.range(-ph * 0.16, ph * 0.16);
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(rng.range(-0.4, 0.4));
    ellipse(ctx, 0, 0, 4.4, 2, alpha('#7fa3b8', 0.85));
    ctx.beginPath();
    ctx.moveTo(4, 0);
    ctx.lineTo(6.6, -2);
    ctx.lineTo(6.6, 2);
    ctx.closePath();
    ctx.fillStyle = alpha('#5c7f93', 0.85);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(cx, groundY - ph * 0.46, pw / 2 - 4, ph * 0.42, 0, 0, TAU);
  ctx.strokeStyle = alpha(Terrain.stoneTileDark, 0.8);
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    fillBlob(
      ctx,
      cx + Math.cos(a) * (pw / 2 - 4),
      groundY - ph * 0.46 + Math.sin(a) * ph * 0.42,
      3.4,
      2.2,
      i % 2 ? Materials.stone : Materials.stoneLight,
      i * 7,
      0.3
    );
  }
  for (let i = 0; i < 4; i++) {
    const rx = cx - pw * 0.42 + i * (pw / 6);
    leafShape(ctx, rx, groundY - ph * 0.86, 8, 1.6, -Math.PI / 2 + (i % 2 ? 0.25 : -0.25), PAL.cropLeafDark);
  }
  fillRectRound(ctx, cx + pw * 0.3, groundY - ph * 0.2, w * 0.2, 3.4, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  line(ctx, cx + pw * 0.4, groundY - ph * 0.2, cx + pw * 0.46, groundY - ph * 0.7, Materials.plankDark, 1.4);
  ctx.beginPath();
  ctx.ellipse(cx + pw * 0.48, groundY - ph * 0.76, 5, 4, 0.2, 0, TAU);
  ctx.strokeStyle = alpha(Materials.metalLight, 0.85);
  ctx.lineWidth = 1;
  ctx.stroke();
}

function beeFarm(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.34, h * 0.06, 0.26);
  const hiveW = w * 0.34;
  const boxH = h * 0.14;
  for (let i = 0; i < 3; i++) {
    const bx = cx + (i - 1) * hiveW * 1.08;
    const by = groundY - boxH * 1.1;
    fillRectRound(ctx, bx - hiveW * 0.42, by, hiveW * 0.84, boxH, 1.4, Materials.hay, alpha(Materials.hayDark, 0.9), 0.9);
    fillRectRound(ctx, bx - hiveW * 0.46, by - boxH * 0.7, hiveW * 0.92, boxH * 0.7, 1.2, Materials.plank, alpha(Materials.plankDark, 0.9), 0.9);
    ctx.beginPath();
    ctx.moveTo(bx - hiveW * 0.5, by - boxH * 0.72);
    ctx.lineTo(bx, by - boxH * 1.5);
    ctx.lineTo(bx + hiveW * 0.5, by - boxH * 0.72);
    ctx.closePath();
    ctx.fillStyle = Materials.roofTileDark;
    ctx.fill();
    fillRectRound(ctx, bx - hiveW * 0.12, by + boxH * 0.55, hiveW * 0.24, boxH * 0.35, 0.6, alpha('#2a1c0e', 0.9));
    line(ctx, bx - hiveW * 0.5, by + boxH * 0.2, bx + hiveW * 0.5, by + boxH * 0.2, alpha(Materials.hayDark, 0.7), 0.8);
  }
  const rng = makeRng(seedFrom('beeFarm') + frame);
  for (let i = 0; i < 6; i++) {
    const a = rng.range(0, TAU) + (frame / 4) * TAU;
    const bx = cx + Math.cos(a) * w * rng.range(0.24, 0.42);
    const by = groundY - h * rng.range(0.4, 0.68) + Math.sin(a * 2) * 2;
    ellipse(ctx, bx, by, 1.8, 1.2, Materials.honey, alpha(Feather.ink, 0.9), 0.6);
    ellipse(ctx, bx, by, 2.6, 1.4, alpha('#eaf6ff', 0.4));
  }
  for (let i = 0; i < 5; i++) {
    const fx = cx - w * 0.4 + i * (w * 0.2);
    leafShape(ctx, fx, groundY - 3, 5, 1.6, -Math.PI / 2, PAL.cropLeaf);
    circle(ctx, fx, groundY - 6, 1.6, i % 2 ? PAL.accent : Materials.honey);
  }
}

function forestReserve(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.42, h * 0.07, 0.24);
  const rng = makeRng(seedFrom('forestReserve'));
  const trees = 5;
  for (let i = 0; i < trees; i++) {
    const t = i / (trees - 1);
    const tx = cx + (t - 0.5) * w * 0.74;
    const th = h * rng.range(0.4, 0.66);
    const ty = groundY - rng.range(0, h * 0.1);
    line(ctx, tx, ty, tx, ty - th * 0.4, Materials.bark, 2.4);
    for (let k = 0; k < 3; k++) {
      const rr = th * (0.34 - k * 0.08);
      ctx.beginPath();
      ctx.moveTo(tx, ty - th * (0.4 + k * 0.26));
      ctx.lineTo(tx + rr, ty - th * (0.22 + k * 0.26));
      ctx.lineTo(tx - rr, ty - th * (0.22 + k * 0.26));
      ctx.closePath();
      ctx.fillStyle = k % 2 ? PAL.leaf : PAL.leafDark;
      ctx.fill();
    }
  }
  for (let i = 0; i < 6; i++) {
    const gx = cx - w * 0.4 + i * (w * 0.14);
    leafShape(ctx, gx, groundY - rng.range(0, 3), 6, 1.6, -Math.PI / 2 + rng.range(-0.4, 0.4), PAL.grassBlade);
  }
  signPost(ctx, cx, groundY, 'leaf');
}

function park(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  ctx.beginPath();
  ctx.ellipse(cx, groundY - h * 0.16, w * 0.46, h * 0.28, 0, 0, TAU);
  ctx.fillStyle = alpha(PAL.grass, 0.96);
  ctx.fill();
  ctx.strokeStyle = alpha(PAL.grassDark, 0.7);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, groundY - h * 0.16, w * 0.2, h * 0.12, 0, 0, TAU);
  ctx.fillStyle = alpha(Terrain.stoneTile, 0.85);
  ctx.fill();
  const rng = makeRng(seedFrom('park'));
  for (let i = 0; i < 14; i++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0.4, 0.95);
    leafShape(ctx, cx + Math.cos(a) * w * 0.4 * d, groundY - h * 0.16 + Math.sin(a) * h * 0.2 * d, rng.range(3, 5.5), 1.2, -Math.PI / 2 + rng.range(-0.5, 0.5), rng.next() > 0.5 ? PAL.grassBlade : PAL.grassLight);
  }
  for (let i = 0; i < 5; i++) {
    const fx = cx + rng.range(-w * 0.34, w * 0.34);
    const fy = groundY - h * 0.12 + rng.range(-h * 0.1, h * 0.1);
    circle(ctx, fx, fy, 1.8, rng.pick([PAL.accent, Materials.fruitYellow, '#ffffff']));
    circle(ctx, fx, fy, 0.8, Materials.honey);
  }
  const treeX = cx - w * 0.28;
  line(ctx, treeX, groundY - h * 0.2, treeX, groundY - h * 0.44, Materials.bark, 3);
  ellipse(ctx, treeX, groundY - h * 0.52, w * 0.13, h * 0.11, PAL.leafDark);
  ellipse(ctx, treeX - 2, groundY - h * 0.55, w * 0.09, h * 0.07, PAL.leaf);
  ellipse(ctx, treeX + 3, groundY - h * 0.5, w * 0.07, h * 0.05, PAL.leafLight);
  fillRectRound(ctx, cx + w * 0.06, groundY - h * 0.24, w * 0.28, 3, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  fillRectRound(ctx, cx + w * 0.06, groundY - h * 0.34, w * 0.28, 2.4, 0.8, Materials.plankLight);
  for (const dir of [0, 1]) {
    const lx = cx + w * 0.08 + dir * w * 0.24;
    line(ctx, lx, groundY - h * 0.22, lx, groundY - h * 0.06, Materials.barkDark, 2);
  }
  line(ctx, cx + w * 0.36, groundY - h * 0.06, cx + w * 0.44, groundY - h * 0.44, Materials.metalDark, 2);
  fillBlob(ctx, cx + w * 0.44, groundY - h * 0.48, 4.4, 3.4, mix(Sky.dayLight, Materials.honey, 0.4), seedFrom('park-lamp'), 0.25);
}

function corral(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  ctx.beginPath();
  ctx.ellipse(cx, groundY - h * 0.2, w * 0.46, h * 0.26, 0, 0, TAU);
  ctx.fillStyle = alpha(mix(PAL.soil, Terrain.roadDirt, 0.5), 0.95);
  ctx.fill();
  const rng = makeRng(seedFrom('corral'));
  for (let i = 0; i < 18; i++) {
    circle(ctx, cx + rng.range(-w * 0.4, w * 0.4), groundY - h * 0.2 + rng.range(-h * 0.18, h * 0.18), rng.range(0.6, 1.4), alpha(Terrain.roadDirtDark, 0.5));
  }
  fenceRun(ctx, cx - w * 0.46, groundY - h * 0.02, w * 0.92, h * 0.16, 5);
  fenceRun(ctx, cx - w * 0.42, groundY - h * 0.34, w * 0.84, h * 0.13, 5);
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * w * 0.44 - 1.6, groundY - h * 0.4, 3.2, h * 0.36, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  }
  hayBale(ctx, cx - w * 0.28, groundY - h * 0.12, 6, seedFrom('corral-hay'));
  fillRectRound(ctx, cx + w * 0.1, groundY - h * 0.16, w * 0.22, 5, 1.2, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
  ellipse(ctx, cx + w * 0.21, groundY - h * 0.15, w * 0.09, 2, alpha(PAL.waterLight, 0.85));
  fillRectRound(ctx, cx - w * 0.02, groundY - h * 0.44, w * 0.06, h * 0.1, 0.8, Materials.plankDark);
  signPost(ctx, cx + w * 0.5, groundY - h * 0.04, 'warn');
}

function stamp(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const frameW = w * 0.72;
  const topY = h * 0.24;
  groundShadow(ctx, cx, groundY, frameW * 0.6, h * 0.06, 0.28);
  fillRectRound(ctx, cx - frameW * 0.52, groundY - 5, frameW * 1.04, 6, 1.4, Materials.plankDark);
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * frameW * 0.44 - 2.4, topY, 4.8, groundY - topY - 4, 1.2, Materials.plank, alpha(Materials.plankDark, 0.9), 1);
  }
  fillRectRound(ctx, cx - frameW * 0.5, topY - 6, frameW, 8, 1.6, Materials.plank, alpha(Materials.plankDark, 0.95), 1.1);
  for (let i = 0; i < 4; i++) {
    line(ctx, cx - frameW * 0.44 + i * frameW * 0.28, topY - 5, cx - frameW * 0.44 + i * frameW * 0.28, topY + 1, alpha(Materials.barkDark, 0.5), 0.9);
  }
  const lift = sway(frame, 4, 4);
  const pestleX = cx + frameW * 0.1;
  fillRectRound(ctx, pestleX - 2.4, topY + 4 + lift, 4.8, groundY - topY - 12 - lift, 1, Materials.bark, alpha(Materials.barkDark, 0.9), 0.9);
  fillRectRound(ctx, pestleX - 6, groundY - 12 + lift * 0.4, 12, 8, 1.4, Materials.stoneDark, alpha('#150f09', 0.85), 1);
  fillRectRound(ctx, cx - frameW * 0.42, groundY - 12, 16, 11, 1.6, Materials.plankDark, alpha('#150f09', 0.8), 1);
  ellipse(ctx, cx - frameW * 0.42 + 8, groundY - 8, 6.4, 3.4, Materials.fruitYellow);
  const rng = makeRng(seedFrom('stamp') + frame);
  for (let i = 0; i < 6; i++) {
    circle(ctx, cx - frameW * 0.42 + 8 + rng.range(-5, 5), groundY - 10 - rng.range(0, 4), rng.range(0.5, 1.1), alpha('#f6e6b8', 0.8));
  }
  fillRectRound(ctx, cx + frameW * 0.3, groundY - 10, 12, 10, 1.4, Materials.canvasCloth, alpha(Materials.canvasClothDark, 0.9), 0.9);
  line(ctx, cx + frameW * 0.3 + 1, groundY - 6, cx + frameW * 0.3 + 11, groundY - 6, alpha(Materials.canvasClothDark, 0.9), 1);
  for (const dir of [-1, 1]) {
    line(ctx, cx + dir * frameW * 0.4, topY + 2, cx + dir * frameW * 0.4 + dir * 6, topY - 4, Materials.barkDark, 1.6);
  }
  line(ctx, cx - frameW * 0.5, topY + groundY * 0.12, cx + frameW * 0.5, topY + groundY * 0.2, alpha(Materials.metalDark, 0.35), 1);
}

/* ------------------------------------------------- 第二阶段：多物种畜舍 / 冶铁 / 道路 */

/** 水禽：椭圆身 + 头 + 喙，尺寸由 s 缩放（与 animal_duck 同一形状语言） */
function waterfowl(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  coat: string
): void {
  ellipse(ctx, x, y, 4.4 * s, 3 * s, coat, alpha('#8f7a55', 0.45), 0.7);
  ellipse(ctx, x - 2.6 * s, y - 1.4 * s, 2 * s, 1.3 * s, alpha(shade(coat, 0.35), 0.8));
  circle(ctx, x + 3.5 * s, y - 2.7 * s, 1.8 * s, coat);
  circle(ctx, x + 4.3 * s, y - 3 * s, 0.45 * s, Feather.ink);
  line(ctx, x + 5 * s, y - 2.6 * s, x + 6.8 * s, y - 2.2 * s, Feather.beak, 1.4 * s);
}

/** 鸭塘（§14）：左侧茅草禽棚 + 右侧浅水塘，鸭与鹅共用，必须临水 */
function duckPond(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.44, h * 0.05, 0.22);

  const pondX = w * 0.68;
  const pondY = groundY - h * 0.14;
  const pondRx = w * 0.27;
  const pondRy = h * 0.17;
  ellipse(ctx, pondX, pondY, pondRx + 3, pondRy + 2.4, mix(PAL.soil, Terrain.roadDirtDark, 0.4));
  ctx.beginPath();
  ctx.ellipse(pondX, pondY, pondRx, pondRy, 0, 0, TAU);
  ctx.fillStyle = PAL.waterDark;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const g = ctx.createLinearGradient(pondX, pondY - pondRy, pondX, pondY + pondRy);
  g.addColorStop(0, alpha(PAL.water, 0.9));
  g.addColorStop(1, alpha(mix(PAL.waterDark, '#0e2c3d', 0.5), 0.95));
  ctx.fillStyle = g;
  ctx.fillRect(pondX - pondRx, pondY - pondRy, pondRx * 2, pondRy * 2);
  const rng = makeRng(seedFrom('duckPond'));
  for (let i = 0; i < 6; i++) {
    const sx = pondX + rng.range(-pondRx * 0.75, pondRx * 0.5);
    const sy = pondY + rng.range(-pondRy * 0.5, pondRy * 0.55);
    line(ctx, sx, sy, sx + rng.range(3, 7), sy, alpha(PAL.waterLight, 0.5), 0.9);
  }
  ctx.restore();
  ellipse(ctx, pondX, pondY, pondRx, pondRy, alpha('#000000', 0), alpha(Terrain.stoneTileDark, 0.7), 1.6);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    fillBlob(ctx, pondX + Math.cos(a) * pondRx, pondY + Math.sin(a) * pondRy, 3, 2, i % 2 ? Materials.stone : Materials.stoneLight, i * 5, 0.3);
  }
  for (let i = 0; i < 3; i++) {
    const rx = pondX - pondRx * 0.7 + i * pondRx * 0.3;
    leafShape(ctx, rx, pondY - pondRy * 1.1, 7, 1.5, -Math.PI / 2 + (i % 2 ? 0.3 : -0.3), PAL.cropLeafDark);
  }
  waterfowl(ctx, pondX + pondRx * 0.1, pondY - pondRy * 0.15, 1, mix(Feather.cream, Feather.white, 0.3));
  waterfowl(ctx, pondX - pondRx * 0.35, pondY + pondRy * 0.3, 0.85, mix(Feather.cream, Feather.white, 0.3));

  const shed: Shell = {
    cx: w * 0.2,
    groundY,
    wallW: w * 0.3,
    wallH: h * 0.26,
    wall: Materials.plank,
    roof: Materials.roofStraw,
    rise: h * 0.15,
    seed: seedFrom('duckPond-shed'),
    style: 'straw'
  };
  wallTexture(ctx, shed.cx - shed.wallW / 2, groundY - shed.wallH, shed.wallW, shed.wallH, shed.wall, shed.seed);
  strawRoof(ctx, shed);
  fillRectRound(ctx, shed.cx - shed.wallW * 0.16, groundY - shed.wallH * 0.58, shed.wallW * 0.32, shed.wallH * 0.58, 1.5, shade(shed.wall, -0.34), alpha('#1d130a', 0.7), 0.8);
  fenceRun(ctx, w * 0.04, groundY - 1, w * 0.34, h * 0.13, 3);
  waterfowl(ctx, w * 0.36, groundY - h * 0.08, 1.15, mix(Feather.white, Feather.grey, 0.18));
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, w * 0.05 + (dir < 0 ? 0 : w * 0.3), groundY - h * 0.3, 2.6, h * 0.28, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  }
}

/** 羊圈（§14）：三面围栏 + 敞篷羊棚 + 草垛，羊与山羊混养 */
function sheepPen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.44, h * 0.055, 0.22);
  ctx.beginPath();
  ctx.ellipse(cx, groundY - h * 0.16, w * 0.44, h * 0.2, 0, 0, TAU);
  ctx.fillStyle = alpha(mix(PAL.soil, Terrain.roadDirt, 0.55), 0.95);
  ctx.fill();
  const rng = makeRng(seedFrom('sheepPen'));
  for (let i = 0; i < 14; i++) {
    circle(ctx, cx + rng.range(-w * 0.4, w * 0.4), groundY - h * 0.16 + rng.range(-h * 0.14, h * 0.14), rng.range(0.6, 1.3), alpha(Terrain.roadDirtDark, 0.4));
  }

  // 敞篷羊棚：双柱 + 单坡茅草顶
  const roofShell: Shell = {
    cx: cx + w * 0.2,
    groundY: groundY - h * 0.34,
    wallW: w * 0.34,
    wallH: 0,
    wall: Materials.plank,
    roof: Materials.roofStraw,
    rise: h * 0.16,
    seed: seedFrom('sheepPen-roof'),
    style: 'shed'
  };
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, roofShell.cx + dir * roofShell.wallW * 0.46 - 1.8, roofShell.groundY, 3.6, h * 0.34, 1, Materials.bark, alpha(Materials.barkDark, 0.9), 0.8);
  }
  shedRoof(ctx, roofShell);
  wallTexture(ctx, cx + w * 0.06, groundY - h * 0.2, w * 0.28, h * 0.05, Materials.plankDark, seedFrom('sheepPen-manger'));

  // 羊：卷毛一团 + 深色头腿（与 animal_sheep 同色）
  const wool = mix(Feather.white, '#e8e2d4', 0.5);
  const sheepAt = (x: number, y: number, s: number) => {
    ellipse(ctx, x, y, 6.4 * s, 4.4 * s, shade(wool, -0.1), alpha('#6d6455', 0.45), 0.7);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      circle(ctx, x + Math.cos(a) * 5 * s, y + Math.sin(a) * 3.2 * s, 2 * s, shade(wool, i % 2 ? 0.22 : -0.14));
    }
    for (const dir of [-1, 1]) line(ctx, x + dir * 3 * s, y + 3 * s, x + dir * 3 * s, y + 6.4 * s, Feather.greyDark, 1.4 * s);
    ellipse(ctx, x + 6 * s, y - 1.4 * s, 2.4 * s, 2 * s, Feather.brownDark);
    circle(ctx, x + 6.9 * s, y - 2 * s, 0.5 * s, '#f2ede1');
  };
  sheepAt(cx - w * 0.24, groundY - h * 0.14, 1);
  sheepAt(cx - w * 0.06, groundY - h * 0.26, 0.82);
  hayBale(ctx, cx + w * 0.3, groundY - h * 0.1, 6, seedFrom('sheepPen-hay'));
  fenceRun(ctx, cx - w * 0.45, groundY - 1, w * 0.9, h * 0.15, 6);
  fenceRun(ctx, cx - w * 0.42, groundY - h * 0.4, w * 0.5, h * 0.12, 3);
  signPost(ctx, cx + w * 0.46, groundY - h * 0.04, 'leaf');
}

/** 猪圈（§14）：泥浆坑 + 木板棚，粪量最大，是堆肥工业原料 */
function pigsty(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.42, h * 0.06, 0.24);
  // 泥浆浴坑
  ctx.beginPath();
  ctx.ellipse(cx + w * 0.1, groundY - h * 0.12, w * 0.3, h * 0.13, 0, 0, TAU);
  ctx.fillStyle = mix(PAL.soil, Terrain.wetlandMudDark, 0.45);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + w * 0.1, groundY - h * 0.13, w * 0.24, h * 0.09, 0, 0, TAU);
  ctx.fillStyle = alpha(Terrain.wetlandMud, 0.75);
  ctx.fill();
  const rng = makeRng(seedFrom('pigsty'));
  for (let i = 0; i < 8; i++) {
    circle(ctx, cx + w * 0.1 + rng.range(-w * 0.26, w * 0.26), groundY - h * 0.12 + rng.range(-h * 0.1, h * 0.1), rng.range(0.5, 1.2), alpha(Terrain.wetlandMudDark, 0.6));
  }

  const shell: Shell = {
    cx: cx - w * 0.24,
    groundY,
    wallW: w * 0.4,
    wallH: h * 0.3,
    wall: Materials.plankDark,
    roof: Materials.roofStrawDark,
    rise: h * 0.16,
    seed: seedFrom('pigsty-shed'),
    style: 'shed'
  };
  wallTexture(ctx, shell.cx - shell.wallW / 2, groundY - shell.wallH, shell.wallW, shell.wallH, shell.wall, shell.seed);
  shedRoof(ctx, shell);
  fillRectRound(ctx, shell.cx - shell.wallW * 0.2, groundY - shell.wallH * 0.62, shell.wallW * 0.4, shell.wallH * 0.62, 3, alpha('#1b120a', 0.85));

  // 猪：粉胖身 + 卷尾（与 animal_pig 同色）
  const pigAt = (x: number, y: number, s: number) => {
    ellipse(ctx, x, y, 7 * s, 4.6 * s, Feather.rose, alpha(Feather.roseDark, 0.6), 0.8);
    ellipse(ctx, x - 1 * s, y + 1.4 * s, 5 * s, 2.4 * s, alpha(shade(Feather.rose, -0.16), 0.8));
    ellipse(ctx, x + 6.2 * s, y - 1.6 * s, 3 * s, 2.7 * s, Feather.rose, alpha(Feather.roseDark, 0.5), 0.7);
    ellipse(ctx, x + 8.4 * s, y - 1.2 * s, 1.5 * s, 1.1 * s, Feather.roseDark);
    circle(ctx, x + 6.6 * s, y - 2.6 * s, 0.5 * s, Feather.ink);
    ctx.beginPath();
    ctx.moveTo(x - 7 * s, y - 1.4 * s);
    ctx.quadraticCurveTo(x - 9.4 * s, y - 3.4 * s, x - 7.6 * s, y - 0.4 * s);
    ctx.strokeStyle = Feather.roseDark;
    ctx.lineWidth = 1.3 * s;
    ctx.stroke();
    for (const dir of [-1, 1]) line(ctx, x + dir * 3.4 * s, y + 3.4 * s, x + dir * 3.4 * s, y + 6.2 * s, Feather.roseDark, 1.5 * s);
  };
  pigAt(cx + w * 0.12, groundY - h * 0.16, 1);
  pigAt(cx - w * 0.02, groundY - h * 0.34, 0.78);
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * w * 0.44 - 1.6, groundY - h * 0.42, 3.2, h * 0.4, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  }
  fenceRun(ctx, cx - w * 0.46, groundY - 1, w * 0.92, h * 0.14, 5);
  fillRectRound(ctx, cx + w * 0.28, groundY - h * 0.14, w * 0.16, 4.4, 1.2, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
}

/** 锻炉（§21 木炭 / §37 基础冶铁）：石砌炉体 + 火口 + 铁砧 + 烟肉 */
function smithy(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.42, h * 0.06, 0.26);
  // 炉台
  stoneWall(ctx, cx - w * 0.34, groundY - h * 0.34, w * 0.46, h * 0.32, seedFrom('smithy-hearth'));
  // 炉膛口与炭火
  const mouthX = cx - w * 0.11;
  const mouthY = groundY - h * 0.16;
  fillRectRound(ctx, mouthX - w * 0.1, mouthY - h * 0.12, w * 0.2, h * 0.16, 3, alpha('#1b120a', 0.95));
  const g = ctx.createLinearGradient(mouthX, mouthY - h * 0.12, mouthX, mouthY + h * 0.04);
  g.addColorStop(0, alpha(Materials.fruitYellow, 0.95));
  g.addColorStop(0.6, alpha(Materials.carrotOrange, 0.9));
  g.addColorStop(1, alpha(Materials.roofTileDark, 0.9));
  ctx.save();
  rectPath(ctx, mouthX - w * 0.086, mouthY - h * 0.1, w * 0.172, h * 0.13, 2.4);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  const rng = makeRng(seedFrom('smithy-fire'));
  for (let i = 0; i < 7; i++) {
    const fx = mouthX + rng.range(-w * 0.07, w * 0.07);
    const fh = rng.range(h * 0.05, h * 0.11);
    ctx.beginPath();
    ctx.moveTo(fx - 1.8, mouthY + h * 0.02);
    ctx.quadraticCurveTo(fx, mouthY - fh, fx + 1.8, mouthY + h * 0.02);
    ctx.closePath();
    ctx.fillStyle = alpha(rng.next() > 0.5 ? Materials.honey : Materials.fruitRed, 0.7);
    ctx.fill();
  }
  // 烟囱 + 烟
  chimney(ctx, cx - w * 0.3, groundY - h * 0.52, w * 0.09, h * 0.2, seedFrom('smithy-stack'));
  for (let i = 0; i < 3; i++) {
    circle(ctx, cx - w * 0.26 + i * 3, groundY - h * 0.6 - i * h * 0.1, 2.2 + i, alpha('#cfd6d8', 0.28 - i * 0.06));
  }
  // 斜顶棚
  const roofShell: Shell = {
    cx,
    groundY: groundY - h * 0.46,
    wallW: w * 0.78,
    wallH: 0,
    wall: Materials.plank,
    roof: Materials.roofTileDark,
    rise: h * 0.14,
    seed: seedFrom('smithy-roof'),
    style: 'shed'
  };
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, cx + dir * w * 0.36 - 2, groundY - h * 0.46, 4, h * 0.44, 1.2, Materials.bark, alpha(Materials.barkDark, 0.9), 0.8);
  }
  shedRoof(ctx, roofShell);
  // 铁砧与胚料
  fillRectRound(ctx, cx + w * 0.16, groundY - h * 0.16, w * 0.2, h * 0.06, 1.4, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
  fillRectRound(ctx, cx + w * 0.22, groundY - h * 0.1, w * 0.08, h * 0.08, 1, Materials.metalDark);
  fillRectRound(ctx, cx + w * 0.14, groundY - h * 0.2, w * 0.1, 3.2, 1, alpha(Materials.fruitYellow, 0.9));
  line(ctx, cx + w * 0.02, groundY - h * 0.24, cx + w * 0.14, groundY - h * 0.19, Materials.barkDark, 1.6);
  // 原料堆：铁矿石 + 木炭
  for (let i = 0; i < 4; i++) {
    fillBlob(ctx, cx + w * 0.3 + rng.range(-4, 6), groundY - h * 0.03 - (i % 2) * 3, 3.4, 2.4, i % 2 ? Materials.stone : Materials.stoneDark, i * 3, 0.3);
  }
  for (let i = 0; i < 3; i++) {
    circle(ctx, cx - w * 0.4 + i * 3.4, groundY - h * 0.03 - (i % 2) * 2.4, 1.8, '#2f2a26');
  }
  signPost(ctx, cx + w * 0.46, groundY - h * 0.02, 'warn');
}

/**
 * 土路（§24）：满铺 1x1，斑点用「跨边镜像」绘制，
 * 因此左右/上下相邻地块拼起来是连续纹理，不出现接缝。
 */
function roadDirtTile(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const base = mix(Terrain.roadDirt, PAL.soil, 0.22);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  rectPath(ctx, 0, 0, w, h, 0);
  ctx.clip();
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, alpha(Terrain.roadDirtLight, 0.22));
  g.addColorStop(1, alpha(Terrain.roadDirtDark, 0.24));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // 车辙：居中对称两条，相邻地块首尾相接
  for (const t of [0.3, 0.7]) {
    line(ctx, w * t, 0, w * t, h, alpha(shade(base, -0.24), 0.45), 2.4);
    line(ctx, w * t + 2, 0, w * t + 2, h, alpha(shade(base, 0.28), 0.3), 1.2);
  }
  const rng = makeRng(seedFrom('roadDirtTile'));
  for (let i = 0; i < 16; i++) {
    const x = rng.range(0, w);
    const y = rng.range(0, h);
    const r = rng.range(0.6, 1.5);
    const color = alpha(rng.next() > 0.5 ? Terrain.roadDirtLight : Terrain.roadDirtDark, 0.5);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) circle(ctx, x + ox, y + oy, r, color);
    }
  }
  for (let i = 0; i < 3; i++) {
    const x = rng.range(3, w - 3);
    const y = rng.range(3, h - 3);
    ellipse(ctx, x, y, 2.6, 1.8, alpha(Materials.stone, 0.55), alpha(Terrain.roadDirtDark, 0.5), 0.6);
  }
  ctx.restore();
}

/** 石板路（§24）：2x2 砌块 + 灰缝落在 tile 边界上，天然无缝；块内色差用镜像保持连续 */
function roadStoneTile(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = Terrain.mortar;
  ctx.fillRect(0, 0, w, h);
  const gap = 1.4;
  const cw = (w - gap * 3) / 2;
  const ch = (h - gap * 3) / 2;
  const rng = makeRng(seedFrom('roadStoneTile'));
  const tones = [Terrain.stoneTile, Materials.stone, Terrain.stoneTileLight, mix(Terrain.stoneTile, Terrain.roadDirt, 0.25)];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const x = gap + c * (cw + gap);
      const y = gap + r * (ch + gap);
      const tone = tones[(r * 2 + c) % tones.length] ?? Terrain.stoneTile;
      fillRectRound(ctx, x, y, cw, ch, 2.4, tone, alpha(Terrain.stoneTileDark, 0.75), 1);
      const g = ctx.createLinearGradient(x, y, x + cw, y + ch);
      g.addColorStop(0, alpha('#ffffff', 0.18));
      g.addColorStop(1, alpha('#241f1a', 0.2));
      ctx.save();
      rectPath(ctx, x + 1, y + 1, cw - 2, ch - 2, 1.8);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
      // 磨损与缺口：靠边的斑点做跨边镜像，拼块后仍是同一条缝
      for (let i = 0; i < 3; i++) {
        const px = x + rng.range(1, cw - 1);
        const py = y + rng.range(1, ch - 1);
        const rr = rng.range(0.5, 1.1);
        const color = alpha(rng.next() > 0.6 ? Terrain.stoneTileDark : '#ffffff', 0.35);
        for (const ox of [-w, 0, w]) {
          for (const oy of [-h, 0, h]) circle(ctx, px + ox, py + oy, rr, color);
        }
      }
    }
  }
  // 排水沟方向感：两条浅缝穿过砌块之间，与相邻 tile 的中缝对齐
  line(ctx, 0, h * 0.5, w, h * 0.5, alpha(Terrain.stoneTileDark, 0.5), gap);
  line(ctx, w * 0.5, 0, w * 0.5, h, alpha(Terrain.stoneTileDark, 0.5), gap);
}

/* -------------------------------------------------------------------- 分派 */

const BUILDINGS: Record<string, (ctx: CanvasRenderingContext2D, w: number, h: number, frame: number) => void> = {
  hut,
  house,
  stoneHouse,
  coop,
  barn,
  greenhouse,
  warehouse,
  well,
  waterTower,
  reservoir,
  compost,
  workbench,
  kitchen,
  sawmill,
  market,
  research,
  solar,
  windmill,
  waterwheel,
  fishPond,
  beeFarm,
  forestReserve,
  park,
  corral,
  stamp,
  duckPond,
  sheepPen,
  pigsty,
  smithy,
  roadDirtTile,
  roadStoneTile
};

export function drawBuilding(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  const drawer = BUILDINGS[variant];
  if (!drawer) {
    shellFrom(ctx, w, h, {
      variant,
      wall: Materials.plank,
      roof: Materials.roofTile,
      wallRatio: 0.45,
      windows: 1
    });
    return;
  }
  drawer(ctx, w, h, frame);
}
