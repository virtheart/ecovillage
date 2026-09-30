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

/* ------------------------------- 第三/四阶段：化石与生物质能源 · 储能 · 治污 · 文教科研 */

/**
 * 柴油发电机（§21 中期能源）：隔音箱体 + 散热百叶 + 电气铭牌 + 金属排气筒 + 油桶与燃料堆。
 * 识别点：全场唯一"没有屋顶的金属方箱 + 细烟囱"，烧煤取电但不看天。
 */
function generator(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const padTop = groundY - h * 0.1;
  groundShadow(ctx, cx, groundY, w * 0.46, h * 0.06, 0.3);
  fillRectRound(
    ctx,
    cx - w * 0.46,
    padTop,
    w * 0.92,
    h * 0.1,
    2,
    mix(Terrain.stoneTile, Materials.stone, 0.45),
    alpha(Materials.stoneDark, 0.9),
    1
  );
  line(ctx, cx - w * 0.42, padTop + h * 0.052, cx + w * 0.42, padTop + h * 0.052, alpha(Materials.stoneDark, 0.45), 1);

  const bw = w * 0.44;
  const bh = h * 0.34;
  const bx = cx - w * 0.36;
  const by = padTop - bh;
  fillRectRound(ctx, bx, by, bw, bh, 2.2, shade(Materials.metal, -0.45), alpha('#1d1710', 0.85), 1.1);
  fillRectRound(ctx, bx + 1.2, by + 1.2, bw - 2.4, bh - 2.6, 1.6, Materials.metal);
  ctx.save();
  rectPath(ctx, bx + 1.2, by + 1.2, bw - 2.4, bh - 2.6, 1.6);
  ctx.clip();
  const bodyG = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  bodyG.addColorStop(0, alpha(Materials.metalLight, 0.62));
  bodyG.addColorStop(0.45, alpha(Materials.metal, 0));
  bodyG.addColorStop(1, alpha(Materials.metalDark, 0.6));
  ctx.fillStyle = bodyG;
  ctx.fillRect(bx, by, bw, bh);
  // 散热百叶：四条深槽 + 上沿高光，读作"闷在箱子里的机器"
  const ventX = bx + bw * 0.1;
  const ventW = bw * 0.36;
  for (let i = 0; i < 4; i++) {
    const ly = by + bh * (0.3 + i * 0.16);
    fillRectRound(ctx, ventX, ly, ventW, bh * 0.08, 0.5, alpha(Materials.metalDark, 0.92));
    line(ctx, ventX, ly - 0.6, ventX + ventW, ly - 0.6, alpha(Materials.metalLight, 0.7), 0.8);
  }
  ctx.restore();
  for (const t of [0.1, 0.9]) {
    circle(ctx, bx + bw * t, by + bh * 0.12, 0.85, alpha(Materials.metalLight, 0.8));
    circle(ctx, bx + bw * t, by + bh * 0.88, 0.85, alpha(Materials.metalLight, 0.55));
  }
  // 电气警示铭牌（闪电剪影，§7.3 不出现文字）
  const plateX = bx + bw * 0.7;
  const plateY = by + bh * 0.54;
  fillRectRound(ctx, plateX - bw * 0.1, plateY - bh * 0.2, bw * 0.2, bh * 0.4, 1, Materials.metalDark, alpha('#14100a', 0.8), 0.8);
  ctx.beginPath();
  ctx.moveTo(plateX + bw * 0.03, plateY - bh * 0.14);
  ctx.lineTo(plateX - bw * 0.055, plateY + bh * 0.02);
  ctx.lineTo(plateX, plateY + bh * 0.02);
  ctx.lineTo(plateX - bw * 0.03, plateY + bh * 0.15);
  ctx.lineTo(plateX + bw * 0.06, plateY - bh * 0.045);
  ctx.lineTo(plateX + bw * 0.008, plateY - bh * 0.045);
  ctx.closePath();
  ctx.fillStyle = mix(Ui.highlight, Materials.honey, 0.35);
  ctx.fill();
  // 箱盖顶面（左上受光最强）
  fillRectRound(ctx, bx - 2, by - bh * 0.15, bw + 4, bh * 0.18, 1.6, Materials.metalLight, alpha(Materials.metalDark, 0.9), 1);
  for (let i = 1; i < 3; i++) {
    line(ctx, bx + bw * (i / 3), by - bh * 0.13, bx + bw * (i / 3), by - bh * 0.01, alpha(Materials.metalDark, 0.42), 0.8);
  }
  // 排气筒：管身 + 管口烟炱 + 防雨帽 + 三号浓烟
  const stackX = bx + bw * 0.82;
  const stackW = w * 0.075;
  const stackTop = by - h * 0.3;
  fillRectRound(ctx, stackX - stackW / 2, stackTop, stackW, by - bh * 0.06 - stackTop, 1, Materials.metalDark, alpha('#150f09', 0.82), 0.9);
  fillRectRound(ctx, stackX - stackW * 0.34, stackTop + 1.6, stackW * 0.26, by - stackTop - 4, 0.6, alpha(Materials.metal, 0.8));
  ellipse(ctx, stackX, stackTop + 1.4, stackW * 0.5, stackW * 0.26, alpha('#2b241f', 0.9));
  fillRectRound(ctx, stackX - stackW * 0.84, stackTop - 2.8, stackW * 1.68, 2.8, 1, Materials.metal, alpha(Materials.metalDark, 0.9), 0.8);
  const puffRng = makeRng(seedFrom('generator') + 5);
  for (let i = 0; i < 3; i++) {
    circle(
      ctx,
      stackX + 1.4 + i * 4 + puffRng.range(-0.7, 0.7),
      stackTop - 3.4 - i * 3,
      1.8 + i * 1.5,
      alpha(mix(Sky.cloud, Materials.metalDark, 0.22 + i * 0.16), 0.44 - i * 0.1)
    );
  }
  // 燃油桶 + 输油管
  const drumX = cx + w * 0.33;
  const drumW = w * 0.16;
  const drumH = h * 0.2;
  fillRectRound(ctx, drumX - drumW / 2, padTop - drumH, drumW, drumH, 2, mix(Materials.metalDark, Terrain.rockMid, 0.35), alpha('#1a1611', 0.85), 1);
  ellipse(ctx, drumX, padTop - drumH, drumW * 0.5, drumW * 0.18, Materials.metalLight, alpha(Materials.metalDark, 0.9), 0.7);
  for (const t of [0.34, 0.66]) {
    line(ctx, drumX - drumW * 0.42, padTop - drumH * t, drumX + drumW * 0.42, padTop - drumH * t, alpha(Materials.metal, 0.75), 1.1);
  }
  circle(ctx, drumX + drumW * 0.2, padTop - drumH - 0.2, 1.1, Materials.copper);
  line(ctx, drumX - drumW / 2, padTop - drumH * 0.5, bx + bw, by + bh * 0.72, Materials.barkDark, 2.2);
  line(ctx, drumX - drumW / 2, padTop - drumH * 0.5 - 1.1, bx + bw, by + bh * 0.72 - 1.1, alpha(Materials.metal, 0.4), 0.8);
  // 煤堆：与锻炉木炭同一形状语言，但堆在台基上而非炉前
  const coalX = cx + w * 0.15;
  const coalRng = makeRng(seedFrom('generator-coal'));
  for (let i = 0; i < 5; i++) {
    const lx = coalX + coalRng.range(-3, 4);
    const lr = coalRng.range(1.3, 2.5);
    fillBlob(ctx, lx, padTop - lr * 0.55, lr, lr * 0.72, i % 2 ? Materials.metalDark : mix(Terrain.rockDeep, '#2f2a26', 0.5), i * 5, 0.3);
    circle(ctx, lx - lr * 0.3, padTop - lr * 1.05, lr * 0.24, alpha(Materials.stoneLight, 0.45));
  }
}

/**
 * 生物质电厂（§20 木材循环末端）：石砌炉体 + 金属进料斗（口沿塞秸秆）+ 投料口炉火 + 秸秆垛。
 * 与锻炉区分：这里是"漏斗往炉子里喂作物残余"，燃料堆是方形草垛而不是矿石/木炭。
 */
function biomassPlant(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  groundShadow(ctx, cx, groundY, w * 0.46, h * 0.06, 0.28);
  const bw = w * 0.42;
  const bh = h * 0.3;
  const bx = cx - w * 0.38;
  const by = groundY - h * 0.06 - bh;
  chimney(ctx, bx + bw * 0.06, by - h * 0.02, w * 0.08, h * 0.26, seedFrom('biomass-stack'));
  stoneWall(ctx, bx, by, bw, bh, seedFrom('biomassPlant'));
  fillRectRound(ctx, bx - 2.2, by - h * 0.055, bw + 4.4, h * 0.06, 1.4, Materials.roofSlate, alpha(Materials.roofSlateDark, 0.92), 1);

  // 进料斗：上宽下窄的金属漏斗，左面受光
  const hopX = bx + bw * 0.58;
  const hopTopY = by - h * 0.24;
  const hopW = w * 0.34;
  const hopNeck = w * 0.12;
  ctx.beginPath();
  ctx.moveTo(hopX - hopW / 2, hopTopY);
  ctx.lineTo(hopX + hopW / 2, hopTopY);
  ctx.lineTo(hopX + hopNeck / 2, by - h * 0.03);
  ctx.lineTo(hopX - hopNeck / 2, by - h * 0.03);
  ctx.closePath();
  ctx.fillStyle = Materials.metal;
  ctx.fill();
  ctx.strokeStyle = alpha(Materials.metalDark, 0.9);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(hopX - hopW / 2, hopTopY);
  ctx.lineTo(hopX, hopTopY);
  ctx.lineTo(hopX, by - h * 0.03);
  ctx.lineTo(hopX - hopNeck / 2, by - h * 0.03);
  ctx.closePath();
  ctx.fillStyle = alpha(shade(Materials.metal, 0.38), 0.5);
  ctx.fill();
  ellipse(ctx, hopX, hopTopY, hopW / 2, 3, Materials.metalLight, alpha(Materials.metalDark, 0.9), 0.9);
  ellipse(ctx, hopX, hopTopY + 0.4, hopW * 0.4, 2, alpha('#1a1611', 0.85));
  // 斗口的秸秆与青贮：一眼看出烧的是植物
  const strawRng = makeRng(seedFrom('biomass-straw'));
  for (let i = 0; i < 7; i++) {
    const sx = hopX + strawRng.range(-hopW * 0.34, hopW * 0.34);
    const ang = -Math.PI / 2 + strawRng.range(-0.65, 0.65);
    leafShape(
      ctx,
      sx,
      hopTopY - 0.6,
      strawRng.range(6, 11),
      1.1,
      ang,
      i % 3 === 0 ? PAL.cropLeaf : i % 2 ? Materials.hay : Materials.hayLight,
      alpha(Materials.hayDark, 0.5)
    );
  }

  // 投料门里的炉火
  const mouthW = bw * 0.44;
  const mouthH = bh * 0.34;
  const mouthX = bx + bw * 0.44;
  const mouthY = groundY - h * 0.07;
  fillRectRound(ctx, mouthX - mouthW / 2 - 1.4, mouthY - mouthH - 1.4, mouthW + 2.8, mouthH + 2.8, 1.2, Materials.metalDark, alpha('#150f09', 0.8), 0.8);
  fillRectRound(ctx, mouthX - mouthW / 2, mouthY - mouthH, mouthW, mouthH, 1, alpha('#1b120a', 0.95));
  const fireG = ctx.createLinearGradient(mouthX, mouthY - mouthH, mouthX, mouthY);
  fireG.addColorStop(0, alpha(Materials.fruitYellow, 0.9));
  fireG.addColorStop(0.55, alpha(Materials.carrotOrange, 0.85));
  fireG.addColorStop(1, alpha(Materials.roofTileDark, 0.8));
  ctx.save();
  rectPath(ctx, mouthX - mouthW / 2 + 1, mouthY - mouthH + 1, mouthW - 2, mouthH - 2, 0.8);
  ctx.fillStyle = fireG;
  ctx.fill();
  ctx.restore();
  const fireRng = makeRng(seedFrom('biomass-fire'));
  for (let i = 0; i < 4; i++) {
    const fx = mouthX + fireRng.range(-mouthW * 0.28, mouthW * 0.28);
    const fh = fireRng.range(mouthH * 0.4, mouthH * 0.85);
    ctx.beginPath();
    ctx.moveTo(fx - 1.4, mouthY - 1);
    ctx.quadraticCurveTo(fx, mouthY - fh, fx + 1.4, mouthY - 1);
    ctx.closePath();
    ctx.fillStyle = alpha(fireRng.next() > 0.5 ? Materials.honey : Materials.fruitRed, 0.62);
    ctx.fill();
  }
  // 炉灰堆 + 余烬
  fillBlob(ctx, bx - w * 0.02, groundY - 3, w * 0.075, h * 0.04, mix(Terrain.rock, Materials.stoneDark, 0.45), seedFrom('biomass-ash'), 0.24);
  circle(ctx, bx - w * 0.035, groundY - 4.6, 1.1, alpha(Materials.fruitYellow, 0.6));

  // 燃料垛：方形秸秆捆两层 + 一捆散装草垛 + 两根薪柴
  const baleX = cx + w * 0.28;
  fillRectRound(ctx, baleX - w * 0.14, groundY - h * 0.16, w * 0.28, h * 0.16, 2, Materials.hay, alpha(Materials.hayDark, 0.92), 1);
  fillRectRound(ctx, baleX - w * 0.09, groundY - h * 0.27, w * 0.18, h * 0.11, 1.8, mix(Materials.hay, Materials.hayLight, 0.4), alpha(Materials.hayDark, 0.9), 0.9);
  for (const t of [0.3, 0.68]) {
    line(ctx, baleX - w * 0.14 + w * 0.28 * t, groundY - h * 0.155, baleX - w * 0.14 + w * 0.28 * t, groundY - 0.8, alpha(Materials.hayDark, 0.7), 1);
    line(ctx, baleX - w * 0.09 + w * 0.18 * t, groundY - h * 0.265, baleX - w * 0.09 + w * 0.18 * t, groundY - h * 0.165, alpha(Materials.hayDark, 0.6), 0.9);
  }
  line(ctx, baleX - w * 0.13, groundY - h * 0.145, baleX + w * 0.13, groundY - h * 0.145, alpha(Materials.hayLight, 0.65), 1.2);
  hayBale(ctx, cx + w * 0.04, groundY - h * 0.05, 5.4, seedFrom('biomass-loose'));
  for (const dir of [0, 1]) {
    ellipse(ctx, bx + bw + w * 0.03 + dir * 3, groundY - 3 - dir * 3.4, 2.6, 1.9, Materials.barkLight, alpha(Materials.barkDark, 0.85), 0.7);
    ellipse(ctx, bx + bw + w * 0.03 + dir * 3, groundY - 3 - dir * 3.4, 1.1, 0.8, alpha(Materials.plankLight, 0.8));
  }
}

/** 储能电池组（§21 §22 削峰填谷）：立式金属柜 + 电芯抽屉 + 电量指示 + 铜母线接地 */
function batteryBank(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const padH = h * 0.07;
  groundShadow(ctx, cx, groundY, w * 0.4, h * 0.05, 0.28);
  fillRectRound(
    ctx,
    cx - w * 0.42,
    groundY - padH,
    w * 0.84,
    padH,
    1.6,
    mix(Terrain.stoneTile, Materials.stone, 0.4),
    alpha(Materials.stoneDark, 0.9),
    1
  );
  const cabW = w * 0.64;
  const cabH = h * 0.58;
  const left = cx - cabW / 2;
  const top = groundY - padH - cabH;
  fillRectRound(ctx, left - 1.4, top - 1.4, cabW + 2.8, cabH + 1.6, 2.4, Materials.metalDark, alpha('#14100a', 0.85), 1);
  fillRectRound(ctx, left, top, cabW, cabH, 1.6, Materials.metal);
  ctx.save();
  rectPath(ctx, left, top, cabW, cabH, 1.6);
  ctx.clip();
  const faceG = ctx.createLinearGradient(left, top, left + cabW, top + cabH);
  faceG.addColorStop(0, alpha(Materials.metalLight, 0.55));
  faceG.addColorStop(0.5, alpha(Materials.metal, 0));
  faceG.addColorStop(1, alpha(Materials.metalDark, 0.55));
  ctx.fillStyle = faceG;
  ctx.fillRect(left, top, cabW, cabH);
  ctx.restore();
  // 柜顶散热帽
  fillRectRound(ctx, left - 2.4, top - 4.6, cabW + 4.8, 4.4, 1.2, Materials.metalLight, alpha(Materials.metalDark, 0.9), 0.9);
  for (let i = 0; i < 3; i++) {
    const gx = left + cabW * (0.26 + i * 0.24);
    line(ctx, gx, top - 3.8, gx, top - 1.4, alpha(Materials.metalDark, 0.7), 0.9);
  }
  // 充电指示：四格电量条，末格留空表示未充满
  const indW = cabW * 0.66;
  const indH = h * 0.09;
  const indX = cx - indW / 2;
  const indY = top + h * 0.03;
  const segW = (indW - 3) / 4;
  fillRectRound(ctx, indX - 1, indY - 1, indW + 2, indH + 2, 1, Materials.metalDark, alpha('#10161b', 0.85), 0.8);
  const litTone = mix(Ui.ghostValid, PAL.cropLeaf, 0.4);
  for (let i = 0; i < 4; i++) {
    fillRectRound(ctx, indX + 1.4 + i * segW, indY + 1, segW - 1.2, indH - 2, 0.4, i < 3 ? litTone : alpha(Materials.stoneDark, 0.85));
  }
  circle(ctx, indX + indW + 1.8, indY + indH * 0.5, 0.9, alpha(Materials.fruitYellow, 0.85));
  // 电芯抽屉模组：三段同色带 + 端子 + 状态灯
  const cellX = left + cabW * 0.1;
  const cellW = cabW * 0.8;
  for (let i = 0; i < 3; i++) {
    const cy = top + cabH * (0.26 + i * 0.23);
    const ch = cabH * 0.18;
    fillRectRound(ctx, cellX, cy, cellW, ch, 1, mix(Materials.metalLight, Materials.stoneLight, 0.45), alpha(Materials.metalDark, 0.85), 0.8);
    line(ctx, cellX + 1, cy + ch * 0.52, cellX + cellW - 1, cy + ch * 0.52, alpha(Materials.stoneDark, 0.5), 0.8);
    for (const t of [0.26, 0.58]) {
      circle(ctx, cellX + cellW * t, cy + ch * 0.24, 0.8, Materials.metalDark);
    }
    circle(ctx, cellX + cellW - 1.8, cy + ch * 0.76, 0.9, i === 2 ? alpha(Materials.honey, 0.9) : alpha(litTone, 0.9));
  }
  // 铜母线 + 接地电缆
  const barX = left + cabW + 0.6;
  fillRectRound(ctx, barX, top + cabH * 0.28, 1.8, cabH * 0.5, 0.5, Materials.copper, alpha(mix(Materials.copper, Materials.barkDark, 0.5), 0.8), 0.6);
  for (let i = 0; i < 3; i++) {
    const wy = top + cabH * (0.34 + i * 0.16);
    line(ctx, cellX + cellW, wy, barX, wy, alpha(Materials.copper, 0.85), 1);
  }
  line(ctx, barX + 0.9, top + cabH * 0.78, w - 2.4, groundY - padH - 0.6, Materials.copper, 1.8);
  fillRectRound(ctx, w - 4, groundY - padH + 0.4, 3, 2.8, 0.6, Materials.metalDark);
  for (const t of [0.08, 0.92]) {
    circle(ctx, left + cabW * t, top + cabH * 0.06, 0.8, alpha(Materials.metalLight, 0.8));
    circle(ctx, left + cabW * t, top + cabH * 0.96, 0.8, alpha(Materials.metalLight, 0.55));
  }
}

/** 污水处理厂（§19 高级阶段）：格栅过滤箱 + 沉淀池两格（脏→净）+ 连管与清水外排 */
function sewagePlant(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w * 0.5;
  const groundY = h - 2;
  const apronY = groundY - h * 0.12;
  groundShadow(ctx, cx, groundY, w * 0.46, h * 0.055, 0.26);
  fillRectRound(
    ctx,
    cx - w * 0.46,
    apronY,
    w * 0.92,
    h * 0.12,
    2.4,
    mix(Terrain.stoneTile, Materials.stone, 0.5),
    alpha(Materials.stoneDark, 0.85),
    1
  );
  for (let i = 1; i < 4; i++) {
    const sx = cx - w * 0.46 + i * w * 0.23;
    line(ctx, sx, apronY + 1.2, sx, groundY - 1, alpha(Materials.stoneDark, 0.35), 0.9);
  }

  // 后侧过滤箱：石砌箱体 + 金属格栅盖
  const boxW = w * 0.26;
  const boxH = h * 0.22;
  const boxX = cx - w * 0.45;
  const boxY = apronY + 2 - boxH;
  stoneWall(ctx, boxX, boxY, boxW, boxH, seedFrom('sewage-filter'));
  fillRectRound(ctx, boxX - 1.4, boxY - 3.4, boxW + 2.8, 3.8, 1.1, Materials.metal, alpha(Materials.metalDark, 0.9), 0.9);
  for (let i = 0; i < 3; i++) {
    const gx = boxX + 1 + (i + 0.5) * ((boxW - 2) / 3);
    line(ctx, gx, boxY - 3, gx, boxY - 0.3, alpha(Materials.metalDark, 0.75), 0.9);
  }

  // 左侧进水立管 + 横管：把"污水进厂"的方向感立起来，同时补出厂区高度
  const riserX = cx - w * 0.44;
  const mainY = groundY - h * 0.52;
  const dropX = boxX + boxW * 0.78;
  line(ctx, riserX, apronY + 3, riserX, mainY, Materials.metal, 3.4);
  line(ctx, riserX + 1.3, apronY + 3, riserX + 1.3, mainY, alpha(Materials.metalLight, 0.6), 1.1);
  line(ctx, riserX, mainY + 1.4, dropX, mainY + 1.4, alpha(Materials.metalDark, 0.8), 3.2);
  line(ctx, riserX, mainY, dropX, mainY, Materials.metal, 3.2);
  line(ctx, riserX, mainY - 1, dropX, mainY - 1, alpha(Materials.metalLight, 0.65), 1);
  line(ctx, dropX, mainY, dropX, boxY - 2.6, Materials.metal, 3);
  ellipse(ctx, riserX + (dropX - riserX) * 0.5, mainY, 0.9, 2.1, alpha(Materials.metalDark, 0.8), alpha(Materials.metalLight, 0.65), 0.6);
  ellipse(ctx, dropX, boxY - 2.6, 2.6, 1.4, alpha(Materials.metalDark, 0.85));
  ellipse(ctx, riserX, apronY + 3.4, 2.8, 1.4, Materials.metal, alpha(Materials.metalDark, 0.9), 0.8);

  const tankRx = w * 0.13;
  const tankRy = h * 0.085;
  const tankY = groundY - h * 0.13;
  const tank = (x: number, fill: string, sheen: string, seed: number): void => {
    ellipse(ctx, x, tankY + 2, tankRx + 2.6, tankRy + 1.8, mix(Terrain.stoneTileDark, Materials.stoneDark, 0.45));
    ellipse(ctx, x, tankY, tankRx + 2.2, tankRy + 1.4, Materials.stone, alpha(Materials.stoneDark, 0.9), 1);
    ctx.beginPath();
    ctx.ellipse(x, tankY, tankRx, tankRy, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.save();
    ctx.clip();
    const g = ctx.createLinearGradient(x - tankRx, tankY - tankRy, x + tankRx, tankY + tankRy);
    g.addColorStop(0, alpha(sheen, 0.55));
    g.addColorStop(1, alpha(mix(PAL.waterDark, '#0e2735', 0.5), 0.6));
    ctx.fillStyle = g;
    ctx.fillRect(x - tankRx, tankY - tankRy, tankRx * 2, tankRy * 2);
    for (let i = 0; i < 3; i++) {
      // 高光放在左上（光源侧），避免在池心画出"笑脸"式的同心下半弧
      ctx.beginPath();
      ctx.ellipse(
        x - tankRx * 0.22,
        tankY - tankRy * 0.18,
        tankRx * (0.3 + i * 0.22),
        tankRy * (0.34 + i * 0.24),
        0,
        Math.PI * 1.02,
        Math.PI * 1.52
      );
      ctx.strokeStyle = alpha(sheen, 0.45 - i * 0.1);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
    const rng = makeRng(seed);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + rng.range(-0.1, 0.1);
      fillBlob(
        ctx,
        x + Math.cos(a) * (tankRx + 1.6),
        tankY + Math.sin(a) * (tankRy + 0.9),
        2.4,
        1.6,
        i % 2 ? Materials.stone : Materials.stoneLight,
        i * 4,
        0.3
      );
    }
  };
  const dirtyX = cx + w * 0.02;
  const cleanX = cx + w * 0.3;
  tank(dirtyX, mix(PAL.waterDark, Materials.compostDark, 0.5), mix(Materials.hayDark, PAL.soil, 0.35), seedFrom('sewage-dirty'));
  tank(cleanX, PAL.water, PAL.waterLight, seedFrom('sewage-clean'));
  // 脏池浮渣：只堆在背光的右下侧，避免与水面高光组成错觉
  const scumRng = makeRng(seedFrom('sewage-scum'));
  for (let i = 0; i < 2; i++) {
    fillBlob(
      ctx,
      dirtyX + scumRng.range(tankRx * 0.08, tankRx * 0.52),
      tankY + scumRng.range(tankRy * 0.05, tankRy * 0.4),
      scumRng.range(1.4, 2.2),
      1,
      alpha(mix(Materials.hayDark, PAL.soilDark, 0.4), 0.5),
      i * 6,
      0.3
    );
  }
  line(ctx, boxX + boxW - 0.5, boxY + boxH * 0.5, dirtyX - tankRx - 0.6, tankY - 1.2, Materials.metal, 3);
  // 沉淀池之间的连管（拱起跨过池沿）
  const pipeTop = tankY - tankRy - h * 0.09;
  ctx.beginPath();
  ctx.moveTo(dirtyX + 1, tankY - tankRy - 2.4);
  ctx.quadraticCurveTo((dirtyX + cleanX) / 2, pipeTop, cleanX - 1, tankY - tankRy - 2.4);
  ctx.strokeStyle = Materials.metalDark;
  ctx.lineWidth = 3.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(dirtyX + 1, tankY - tankRy - 3.4);
  ctx.quadraticCurveTo((dirtyX + cleanX) / 2, pipeTop - 1, cleanX - 1, tankY - tankRy - 3.4);
  ctx.strokeStyle = alpha(Materials.metalLight, 0.7);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (const px of [dirtyX + 1, cleanX - 1]) {
    ellipse(ctx, px, tankY - tankRy - 2.4, 2, 2, Materials.metal, alpha(Materials.metalDark, 0.9), 0.7);
  }
  // 中途泵 + 手轮：把两级池连成一套工艺
  const pumpX = (dirtyX + cleanX) / 2;
  const pumpY = groundY - h * 0.075;
  fillRectRound(ctx, pumpX - 3.6, pumpY, 7.2, h * 0.075, 1.2, Materials.metalDark, alpha('#14100a', 0.8), 0.8);
  ellipse(ctx, pumpX, pumpY, 3.6, 1.5, Materials.metal, alpha(Materials.metalDark, 0.85), 0.7);
  line(ctx, pumpX + 2.6, pumpY - 0.5, pumpX + 2.6, pumpY - 4, Materials.metalDark, 1.4);
  ellipse(ctx, pumpX + 2.6, pumpY - 5.2, 2.6, 2.2, alpha(Materials.metal, 0.95), alpha(Materials.metalDark, 0.9), 0.8);
  line(ctx, pumpX, pumpY - 5.2, pumpX + 5.2, pumpY - 5.2, alpha(Materials.metalDark, 0.85), 0.9);
  line(ctx, pumpX + 2.6, pumpY - 7.4, pumpX + 2.6, pumpY - 3, alpha(Materials.metalDark, 0.85), 0.9);
  // 清水出口：溢流短管 + 台面上的净水流，全部留在画布内
  const spoutX = cleanX + tankRx * 0.35;
  fillRectRound(ctx, spoutX, tankY + tankRy * 0.4, w * 0.07, 3.4, 1, Materials.metal, alpha(Materials.metalDark, 0.9), 0.8);
  line(ctx, spoutX + w * 0.07 - 0.8, tankY + tankRy * 0.5, spoutX + w * 0.07 + 0.4, groundY - 3.4, alpha(PAL.waterLight, 0.8), 1.6);
  ellipse(ctx, spoutX + w * 0.07 + 0.2, groundY - 2.2, 3.6, 1.5, alpha(PAL.waterLight, 0.5), alpha(PAL.water, 0.6), 0.8);
  // 净水侧的湿地植物（§18 生态反馈）
  const reedRng = makeRng(seedFrom('sewage-reed'));
  for (let i = 0; i < 3; i++) {
    leafShape(
      ctx,
      boxX + 2 + i * 3.2 + reedRng.range(-0.6, 0.6),
      groundY - 1,
      reedRng.range(6, 9),
      1.3,
      -Math.PI / 2 + reedRng.range(-0.35, 0.35),
      PAL.cropLeafDark
    );
  }
}

/**
 * 村学（§23 公共设施 / §25 §35）：暖色抹灰 + 大黑板窗 + 屋脊铜钟 + 门前石阶与书箱。
 * 与民居区分：无烟囱、无木构架、不挂花盆，靠钟与黑板说话。
 */
function school(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const doorW = w * 0.19;
  const shell = shellFrom(ctx, w, h, {
    variant: 'school',
    wall: mix(Materials.plaster, Materials.adobe, 0.35),
    roof: Materials.roofTile,
    wallRatio: 0.46,
    windows: 0,
    doorW
  });
  const x = shell.cx - shell.wallW / 2;
  const y = shell.groundY - shell.wallH;
  // 石砌墙基：公共建筑的厚重感
  const plinthY = shell.groundY - 5;
  for (const seg of [
    [x, shell.cx - doorW * 0.62 - x],
    [shell.cx + doorW * 0.62, x + shell.wallW - shell.cx - doorW * 0.62]
  ]) {
    if (seg[1]! > 0.5) {
      fillRectRound(ctx, seg[0]!, plinthY, seg[1]!, 5.4, 1, mix(Materials.stone, Terrain.stoneTile, 0.4), alpha(Materials.stoneDark, 0.8), 0.8);
    }
  }
  // 黑板窗：木框 + 墨绿板面 + 抽象粉笔痕
  const boardX = x + shell.wallW * 0.03;
  const boardW = shell.wallW * 0.34;
  const boardY = y + shell.wallH * 0.16;
  const boardH = shell.wallH * 0.46;
  fillRectRound(ctx, boardX - 1.2, boardY - 1.2, boardW + 2.4, boardH + 2.4, 1.4, Materials.plankDark, alpha('#1a1109', 0.8), 0.9);
  fillRectRound(ctx, boardX, boardY, boardW, boardH, 0.8, mix(PAL.leafDark, Materials.denim, 0.45));
  const chalk = alpha('#eef6fa', 0.55);
  line(ctx, boardX + 2, boardY + boardH * 0.26, boardX + boardW * 0.52, boardY + boardH * 0.26, chalk, 1);
  line(ctx, boardX + 2, boardY + boardH * 0.5, boardX + boardW * 0.74, boardY + boardH * 0.5, alpha('#eef6fa', 0.42), 1);
  line(ctx, boardX + 2, boardY + boardH * 0.72, boardX + boardW * 0.4, boardY + boardH * 0.72, alpha('#eef6fa', 0.34), 1);
  ctx.beginPath();
  ctx.arc(boardX + boardW * 0.76, boardY + boardH * 0.64, boardH * 0.18, 0.3, TAU * 0.72);
  ctx.strokeStyle = alpha('#eef6fa', 0.4);
  ctx.lineWidth = 0.9;
  ctx.stroke();
  fillRectRound(ctx, boardX - 0.6, boardY + boardH + 0.8, boardW + 1.2, 2, 0.6, Materials.plankLight, alpha(Materials.plankDark, 0.7), 0.6);
  circle(ctx, boardX + boardW * 0.14, boardY + boardH + 1.8, 0.8, Feather.white);
  // 右侧教室窗（灯火）
  windowLite(ctx, x + shell.wallW * 0.76, y + shell.wallH * 0.42, shell.wallW * 0.17, shell.wallH * 0.3, true);
  // 校门过梁与台阶
  fillRectRound(ctx, shell.cx - doorW * 0.66, y + shell.wallH * 0.3, doorW * 1.32, 2.6, 0.8, Materials.stone, alpha(Materials.stoneDark, 0.85), 0.7);
  fillRectRound(ctx, shell.cx - doorW * 0.8, shell.groundY - 3, doorW * 1.6, 3.8, 1.2, mix(Terrain.stoneTile, Materials.stone, 0.45), alpha(Materials.stoneDark, 0.85), 0.8);
  // 屋脊钟架 + 铜铃：全村集合的信号，公共建筑专属
  const apexY = y - shell.rise;
  const bellY = apexY - 8;
  for (const dir of [-1, 1]) {
    fillRectRound(ctx, shell.cx + dir * 5 - 0.9, bellY - 1, 1.8, apexY - bellY + 2.5, 0.5, Materials.plankDark);
  }
  fillRectRound(ctx, shell.cx - 6.6, bellY - 2.8, 13.2, 2.4, 0.8, Materials.plank, alpha(Materials.plankDark, 0.9), 0.7);
  fillBlob(ctx, shell.cx, bellY + 1.4, 3.2, 2.8, Materials.honey, seedFrom('school-bell'), 0.1, alpha(mix(Materials.copper, Materials.barkDark, 0.4), 0.9), 0.8);
  ellipse(ctx, shell.cx, bellY + 3.8, 3.2, 1.1, mix(Materials.copper, Materials.honey, 0.5), alpha(Materials.barkDark, 0.6), 0.6);
  circle(ctx, shell.cx, bellY + 5.2, 0.8, Materials.barkDark);
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.arc(shell.cx, bellY + 1.4, 5 + i * 2.6, -2.5, -0.7);
    ctx.strokeStyle = alpha(Materials.metalLight, 0.4 - i * 0.14);
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  // 门前修剪整齐的黄杨球（公共绿化，而非民居花盆）
  const hedgeRng = makeRng(seedFrom('school-hedge'));
  for (const dir of [-1, 1]) {
    const hx = shell.cx + dir * w * 0.3;
    fillRectRound(ctx, hx - 4.8, shell.groundY - 7, 9.6, 7, 2.4, mix(PAL.leafDark, PAL.cropLeafDark, 0.4), alpha('#22401f', 0.6), 0.8);
    fillBlob(ctx, hx - 1.4 + hedgeRng.range(-0.5, 0.5), shell.groundY - 8.2, 3.4, 1.7, alpha(PAL.leafLight, 0.85), seedFrom('school-hedge-top') + dir, 0.28);
    circle(ctx, hx + 2.4, shell.groundY - 5.4, 0.9, alpha(PAL.accent, 0.85));
  }
  // 书箱：三摞书压在墙根
  const bookX = shell.cx + w * 0.16;
  const bookTones = [Materials.roofTileDark, Materials.plasterShade, Materials.hay];
  for (let i = 0; i < 3; i++) {
    const off = i % 2 ? 0.9 : -0.5;
    fillRectRound(ctx, bookX - 4 + off, shell.groundY - 2.3 - i * 2.1, 8, 2.2, 0.5, bookTones[i]!, alpha('#2b1d10', 0.7), 0.6);
    line(ctx, bookX - 3 + off, shell.groundY - 1.3 - i * 2.1, bookX + 3.2 + off, shell.groundY - 1.3 - i * 2.1, alpha(Feather.white, 0.6), 0.6);
  }
}

/**
 * 实验室（§30 科技分支，研究站的进阶）：明亮玻璃观察窗（架上架具剪影）+ 屋顶排风筒
 * + 门前器皿台。与研究站区分：无穹顶、无天线，靠大面积玻璃与烧杯说话。
 */
function lab(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const shell = shellFrom(ctx, w, h, {
    variant: 'lab',
    wall: mix(Materials.plaster, Materials.stone, 0.3),
    roof: mix(Materials.metalLight, Materials.roofSlate, 0.45),
    style: 'flat',
    wallRatio: 0.52,
    windows: 0,
    doorW: w * 0.16
  });
  const x = shell.cx - shell.wallW / 2;
  const y = shell.groundY - shell.wallH;
  // 观察窗：两层器皿架剪影 + 竖向格条 + 强高光
  const panelX = x + shell.wallW * 0.06;
  const panelW = shell.wallW * 0.32;
  const panelY = y + shell.wallH * 0.14;
  const panelH = shell.wallH * 0.52;
  fillRectRound(ctx, panelX - 1.4, panelY - 1.4, panelW + 2.8, panelH + 2.8, 1.4, Materials.metalDark, alpha('#151a20', 0.8), 0.9);
  fillRectRound(ctx, panelX, panelY, panelW, panelH, 1, mix(Materials.glass, '#ffffff', 0.16), alpha(Materials.metalLight, 0.9), 0.9);
  ctx.save();
  rectPath(ctx, panelX, panelY, panelW, panelH, 1);
  ctx.clip();
  for (let i = 0; i < 2; i++) {
    const sy = panelY + panelH * (0.46 + i * 0.36);
    line(ctx, panelX + 1, sy, panelX + panelW - 1, sy, alpha(Materials.metalDark, 0.55), 1);
    const rng = makeRng(seedFrom('lab-shelf') + i);
    for (let k = 0; k < 4; k++) {
      const fx = panelX + 2.2 + (k * (panelW - 5)) / 4 + rng.range(-0.6, 0.6);
      const fh = rng.range(panelH * 0.12, panelH * 0.24);
      fillRectRound(ctx, fx, sy - fh, 2.4, fh, 0.5, alpha(mix(Materials.glassEdge, PAL.waterLight, 0.4), 0.85));
    }
  }
  for (let i = 1; i < 3; i++) {
    const gx = panelX + (panelW / 3) * i;
    line(ctx, gx, panelY + 0.5, gx, panelY + panelH - 0.5, alpha(Materials.metalLight, 0.8), 1);
  }
  ctx.beginPath();
  ctx.moveTo(panelX + 1.5, panelY + panelH * 0.8);
  ctx.lineTo(panelX + panelW * 0.44, panelY + 1.2);
  ctx.lineTo(panelX + panelW * 0.6, panelY + 1.2);
  ctx.lineTo(panelX + panelW * 0.18, panelY + panelH * 0.92);
  ctx.closePath();
  ctx.fillStyle = alpha('#ffffff', 0.34);
  ctx.fill();
  ctx.restore();
  // 右侧小窗 + 门上的观察玻璃
  windowLite(ctx, x + shell.wallW * 0.8, y + shell.wallH * 0.36, shell.wallW * 0.14, shell.wallH * 0.26, true);
  const doorTop = shell.groundY - shell.wallH * 0.62;
  fillRectRound(ctx, shell.cx - 2.4, doorTop + 2.4, 4.8, 4.2, 0.6, alpha(Materials.glass, 0.95), alpha(Materials.metalDark, 0.8), 0.7);
  // 屋顶天窗带（比研究站更"亮"的科技体块）
  fillRectRound(ctx, shell.cx - shell.wallW * 0.06, y - 2.9, shell.wallW * 0.26, 2.6, 0.6, alpha(mix(Materials.glass, '#ffffff', 0.1), 0.92), alpha(Materials.metalLight, 0.9), 0.7);
  // 排风筒：金属圆筒 + 防雨帽 + 三道冷气
  const stackX = x + shell.wallW * 0.84;
  const stackW = w * 0.09;
  const stackTop = y - h * 0.2;
  fillRectRound(ctx, stackX - stackW / 2, stackTop, stackW, y - 1.6 - stackTop, 1.2, Materials.metalLight, alpha(Materials.metalDark, 0.9), 0.9);
  for (let i = 0; i < 2; i++) {
    const wy = stackTop + 3.6 + i * 3.8;
    line(ctx, stackX - stackW / 2 + 0.8, wy, stackX + stackW / 2 - 0.8, wy, alpha(Materials.metalDark, 0.55), 0.8);
  }
  fillRectRound(ctx, stackX - stackW * 0.8, stackTop - 2.6, stackW * 1.6, 2.8, 1, Materials.metal, alpha(Materials.metalDark, 0.9), 0.8);
  ellipse(ctx, stackX, stackTop - 2.2, stackW * 0.42, 1.1, alpha(mix(Sky.day, Materials.metalDark, 0.35), 0.9));
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(stackX, stackTop - 4, 3 + i * 3.2, -2.6, -0.6);
    ctx.strokeStyle = alpha(Sky.dayLight, 0.34 - i * 0.1);
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  // 门前器皿台：锥形瓶 + 烧杯 + 试管架
  const benchX = x - 2;
  const benchW = w * 0.3;
  const benchY = shell.groundY - h * 0.14;
  fillRectRound(ctx, benchX, benchY, benchW, 3, 1, Materials.plank, alpha(Materials.plankDark, 0.9), 0.8);
  for (const t of [0.12, 0.86]) {
    fillRectRound(ctx, benchX + benchW * t, benchY + 3, 2.2, shell.groundY - benchY - 4.4, 0.6, Materials.plankDark);
  }
  const flaskX = benchX + benchW * 0.22;
  const flaskR = h * 0.05;
  fillRectRound(ctx, flaskX - 1, benchY - 5.4, 2, 4.2, 0.4, alpha(Materials.glass, 0.9), alpha(Materials.glassDark, 0.85), 0.6);
  ellipse(ctx, flaskX, benchY - 2.4, flaskR, flaskR * 0.86, alpha(mix(Materials.glass, '#ffffff', 0.12), 0.95), alpha(Materials.glassDark, 0.9), 0.8);
  ellipse(ctx, flaskX, benchY - 1.5, flaskR * 0.72, flaskR * 0.42, alpha(mix(PAL.waterLight, Materials.herbViolet, 0.4), 0.9));
  circle(ctx, flaskX - flaskR * 0.4, benchY - 3.4, 0.8, alpha('#ffffff', 0.6));
  const beakerX = benchX + benchW * 0.54;
  fillRectRound(ctx, beakerX, benchY - 5, 4.8, 5, 0.8, alpha(Materials.glass, 0.9), alpha(Materials.glassDark, 0.9), 0.7);
  fillRectRound(ctx, beakerX + 0.6, benchY - 2.2, 3.6, 2.2, 0.4, alpha(mix(PAL.water, Materials.leafGreen, 0.3), 0.85));
  for (let i = 0; i < 2; i++) {
    const tx = benchX + benchW * 0.79 + i * 2.6;
    fillRectRound(ctx, tx, benchY - 6, 1.4, 6, 0.4, alpha(Materials.glassEdge, 0.85), alpha(Materials.glassDark, 0.7), 0.5);
    circle(ctx, tx + 0.7, benchY - 1.2, 0.7, i === 0 ? alpha(Materials.herbViolet, 0.9) : alpha(Materials.carrotOrange, 0.85));
  }
  fillRectRound(ctx, benchX + benchW * 0.75, benchY - 1.6, 5.6, 1.7, 0.5, Materials.plankDark);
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
  generator,
  biomassPlant,
  batteryBank,
  sewagePlant,
  school,
  lab,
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
