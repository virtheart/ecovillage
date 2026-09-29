/**
 * 地形贴图（32x32 可平铺）。技法：底色 → 大块明暗 → 材质纹理 → 高光点缀。
 * 所有散布装饰都走 scatter(wrap) 或周期函数，保证相邻 tile 拼起来不断裂。
 * 季节变化不在这里烘，由 MainScene 用 palette.tintToward 做 setTint。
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
  flowLines,
  leafShape,
  line,
  makeRng,
  rectPath,
  scatter,
  seedFrom,
  circle
} from './common';

const BASE: SeasonPalette = SEASON_PALETTES.summer!;

function paintBase(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

/** 大块柔和明暗：让平面不像一张色纸 */
function mottled(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  light: string,
  dark: string,
  count = 4
): void {
  const rng = makeRng(seed);
  for (let i = 0; i < count; i++) {
    const cx = rng.next() * w;
    const cy = rng.next() * h;
    const rx = rng.range(w * 0.16, w * 0.4);
    const ry = rx * rng.range(0.5, 0.8);
    const col = rng.next() > 0.5 ? light : dark;
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        blobPath(ctx, cx + ox, cy + oy, rx, ry, seed + i * 31, 0.34);
        ctx.fillStyle = col;
        ctx.fill();
      }
    }
  }
}

function grit(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  colors: readonly string[],
  count = 40,
  maxR = 1.1
): void {
  scatter(ctx, w, h, count, seed, (rng, x, y) => {
    circle(ctx, x, y, rng.range(0.35, maxR), rng.pick(colors));
  });
}

function grass(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const rich = mix(BASE.grass, BASE.grassLight, 0.16);
  paintBase(ctx, w, h, rich);
  mottled(ctx, w, h, seedFrom(variant) + 3, alpha(BASE.grassLight, 0.28), alpha(BASE.grassDark, 0.3), 5);

  const rng = makeRng(seedFrom(`${variant}-blades`));
  for (let i = 0; i < 34; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const len = rng.range(2.6, 5.2);
    const tilt = rng.range(-0.6, 0.6) - Math.PI / 2;
    const dark = rng.next() > 0.55;
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        leafShape(ctx, x + ox, y + oy, len, len * 0.28, tilt, dark ? alpha(BASE.grassDark, 0.75) : alpha(BASE.grassBlade, 0.6));
      }
    }
  }
  grit(ctx, w, h, seedFrom(variant) + 91, [alpha(BASE.grassDark, 0.5), alpha(shade(rich, -0.3), 0.45)], 22, 0.9);
  // 少量野花点，太多会在 32px 地块上读成噪点
  scatter(ctx, w, h, 2, seedFrom(`${variant}-dot`), (rng, x, y) => {
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        circle(ctx, x + ox, y + oy, rng.range(0.6, 1), alpha(BASE.accent, 0.34));
      }
    }
  });
}

function dirt(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const base = mix(Terrain.dirt, BASE.soil, 0.35);
  paintBase(ctx, w, h, base);
  mottled(ctx, w, h, seedFrom(variant) + 5, alpha(Terrain.dirtLight, 0.4), alpha(Terrain.dirtDark, 0.42), 5);

  const rng = makeRng(seedFrom(`${variant}-clods`));
  for (let i = 0; i < 12; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const r = rng.range(1.4, 3.4);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        fillBlob(ctx, x + ox, y + oy, r, r * 0.72, shade(base, -0.28), i * 17 + seedFrom(variant), 0.3);
        fillBlob(ctx, x + ox - r * 0.2, y + oy - r * 0.24, r * 0.6, r * 0.42, Terrain.dirtLight, i * 23, 0.3);
      }
    }
  }
  grit(ctx, w, h, seedFrom(variant) + 61, [alpha(Materials.stoneLight, 0.55), alpha(Terrain.dirtDark, 0.6)], 34, 1);
}

function forestFloor(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string, deep: boolean): void {
  const base = deep
    ? mix(Terrain.deepFloor, Terrain.forestFloor, 0.2)
    : mix(Terrain.forestFloor, BASE.grassDark, 0.35);
  paintBase(ctx, w, h, base);
  mottled(
    ctx,
    w,
    h,
    seedFrom(variant) + 11,
    alpha(deep ? Terrain.deepFloorLight : Terrain.forestFloorLight, 0.34),
    alpha(deep ? Terrain.deepFloorDark : Terrain.forestFloorDark, 0.5),
    6
  );

  const rng = makeRng(seedFrom(`${variant}-litter`));
  for (let i = 0; i < (deep ? 9 : 13); i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const len = rng.range(3, 6);
    const col = rng.pick([Terrain.deadLeaf, shade(Terrain.deadLeaf, -0.25), alpha(BASE.soilDark, 0.8)]);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        leafShape(ctx, x + ox, y + oy, len, len * 0.42, rng.range(0, TAU), col);
      }
    }
  }
  for (let i = 0; i < 4; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 3; k++) pts.push([x + k * 4 - 6, y + Math.sin(k * 1.9) * 2.4]);
    for (const ox of [-w, 0, w]) {
      curve(ctx, pts.map(([px, py]) => [px + ox, py] as [number, number]), alpha(Materials.barkDark, 0.5), 1.1);
    }
  }
  if (deep) {
    scatter(ctx, w, h, 2, seedFrom(`${variant}-shroom`), (rng, x, y) => {
      const r = rng.range(1.5, 2.3);
      for (const ox of [-w, 0, w]) {
        for (const oy of [-h, 0, h]) {
          ellipse(ctx, x + ox, y + oy + r * 0.5, r * 0.8, r * 0.4, alpha('#e8dcc0', 0.85));
          ellipse(ctx, x + ox, y + oy, r, r * 0.72, alpha('#c25a3a', 0.9), alpha('#7b3520', 0.6), 0.5);
        }
      }
    });
  }
  grit(ctx, w, h, seedFrom(variant) + 71, [alpha(shade(base, 0.4), 0.4), alpha(Terrain.rockDark, 0.4)], 20, 0.8);
}

/** 水面共性：深度渐变 + 周期流纹 + 高光碎闪 */
function waterBase(ctx: CanvasRenderingContext2D, w: number, h: number, pal: SeasonPalette, deep: number): string {
  const shallow = mix(pal.water, pal.waterLight, 0.35);
  const abyss = mix(pal.waterDark, '#0d2c40', deep);
  const g = ctx.createLinearGradient(0, 0, w * 0.3, h);
  g.addColorStop(0, shade(shallow, 0.08));
  g.addColorStop(0.55, mix(shallow, abyss, 0.45));
  g.addColorStop(1, abyss);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  return abyss;
}

function river(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const pal = BASE;
  waterBase(ctx, w, h, pal, 0.5);

  flowLines(ctx, w, h, 5, alpha(pal.waterLight, 0.3), 2.2, 1.6, 2);
  flowLines(ctx, w, h, 4, alpha(shade(pal.water, 0.5), 0.4), 1.1, 1.2, 3);

  const rng = makeRng(seedFrom(variant) + 101);
  for (let i = 0; i < 16; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const len = rng.range(2, 5.5);
    for (const ox of [-w, 0, w]) {
      line(ctx, x + ox, y, x + ox + len, y + Math.sin((x / w) * TAU) * 0.8, alpha('#eaf7fb', 0.55), 0.9);
    }
  }
  scatter(ctx, w, h, 3, seedFrom(variant) + 131, (rng, x, y) => {
    ellipse(ctx, x, y, rng.range(2, 4), rng.range(1.4, 2.4), alpha(Terrain.rockMid, 0.85), alpha(Terrain.rockDark, 0.7), 0.6);
    ellipse(ctx, x - 0.6, y - 0.6, rng.range(0.8, 1.4), 0.6, alpha(Terrain.rockLight, 0.7));
    ellipse(ctx, x, y + rng.range(1.8, 2.6), rng.range(2.4, 3.4), 0.7, alpha(pal.waterLight, 0.35));
  });
  grit(ctx, w, h, seedFrom(variant) + 151, [alpha(pal.waterLight, 0.22)], 14, 0.7);
}

function lake(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const pal = BASE;
  waterBase(ctx, w, h, pal, 0.82);
  flowLines(ctx, w, h, 3, alpha(pal.waterLight, 0.16), 1.4, 1, 1);

  const rng = makeRng(seedFrom(variant) + 17);
  for (let i = 0; i < 4; i++) {
    const cx = rng.next() * w;
    const cy = rng.next() * h;
    for (let ring = 1; ring <= 3; ring++) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, ring * 3.4, ring * 1.9, 0, 0.2, Math.PI - 0.2);
      ctx.strokeStyle = alpha(pal.waterLight, 0.22 / ring);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  scatter(ctx, w, h, 2, seedFrom(variant) + 77, (rng, x, y) => {
    const r = rng.range(3, 4.6);
    fillBlob(ctx, x, y, r, r * 0.66, alpha(BASE.leafDark, 0.9), seedFrom(variant) + 3, 0.2);
    ctx.beginPath();
    ctx.moveTo(x - r * 0.7, y);
    ctx.lineTo(x + r * 0.7, y);
    ctx.strokeStyle = alpha(BASE.leafLight, 0.55);
    ctx.lineWidth = 0.6;
    ctx.stroke();
  });
  grit(ctx, w, h, seedFrom(variant) + 33, [alpha('#f0fbff', 0.4)], 12, 0.7);
}

function beach(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  paintBase(ctx, w, h, Terrain.sand);
  mottled(ctx, w, h, seedFrom(variant) + 21, alpha(Terrain.sandLight, 0.55), alpha(Terrain.sandDark, 0.4), 5);
  flowLines(ctx, w, h, 4, alpha(Terrain.sandDark, 0.28), 1.2, 0.8, 2);

  grit(ctx, w, h, seedFrom(variant) + 41, [alpha(Terrain.stoneTile, 0.7), alpha(Terrain.sandDark, 0.8), alpha('#ffffff', 0.5)], 46, 0.85);
  scatter(ctx, w, h, 3, seedFrom(variant) + 53, (rng, x, y) => {
    const r = rng.range(1.2, 2.2);
    ellipse(ctx, x, y, r, r * 0.8, alpha(Terrain.rock, 0.9), alpha(Terrain.rockDark, 0.55), 0.5);
    ellipse(ctx, x - r * 0.3, y - r * 0.3, r * 0.45, r * 0.32, alpha(Terrain.rockLight, 0.8));
  });
  scatter(ctx, w, h, 2, seedFrom(variant) + 59, (rng, x, y) => {
    const r = rng.range(1.8, 2.6);
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI, TAU);
    ctx.fillStyle = alpha('#f6e6d6', 0.9);
    ctx.fill();
    for (let k = -2; k <= 2; k++) line(ctx, x + k * 0.7, y, x, y - r * 0.85, alpha(Terrain.sandDark, 0.5), 0.4);
  });
  scatter(ctx, w, h, 4, seedFrom(variant) + 67, (rng, x, y) => {
    leafShape(ctx, x, y, rng.range(3, 6), 1, rng.range(-1.2, -0.4), alpha(BASE.grassDark, 0.5));
  });
}

function mountain(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  paintBase(ctx, w, h, Terrain.rockMid);
  mottled(ctx, w, h, seedFrom(variant) + 3, alpha(Terrain.rockLight, 0.32), alpha(Terrain.rockDark, 0.45), 6);

  const rng = makeRng(seedFrom(variant) + 13);
  // 岩层线用 x 的周期函数采样，首尾 y 相同，横向拼接才不会露缝
  for (let i = 0; i < 7; i++) {
    const y0 = rng.next() * h;
    const phase = rng.range(0, TAU);
    const amp = rng.range(1.6, 3.2);
    const pts: Array<[number, number]> = [];
    for (let k = 0; k <= 8; k++) {
      const x = (k / 8) * w;
      const u = (x / w) * TAU;
      pts.push([x, y0 + Math.sin(2 * u + phase + i) * amp + Math.sin(u) * amp * 0.5]);
    }
    for (const oy of [-h, 0, h]) {
      const shifted = pts.map(([x, y]) => [x, y + oy] as [number, number]);
      curve(ctx, shifted, alpha(Terrain.rockDeep, 0.6), 1.3);
      curve(
        ctx,
        shifted.map(([x, y]) => [x, y - 1.4] as [number, number]),
        alpha(Terrain.rockLight, 0.35),
        0.9
      );
    }
  }
  scatter(ctx, w, h, 3, seedFrom(variant) + 29, (rng, x, y) => {
    const r = rng.range(3.5, 6);
    fillBlob(ctx, x, y, r, r * 0.72, alpha(Terrain.snow, 0.9), seedFrom(variant) + 9, 0.3);
    fillBlob(ctx, x - r * 0.2, y - r * 0.2, r * 0.6, r * 0.4, alpha(Terrain.snowShadow, 0.7), seedFrom(variant) + 5, 0.3);
  });
  grit(ctx, w, h, seedFrom(variant) + 37, [alpha(Terrain.rockDark, 0.55), alpha(Terrain.rockLight, 0.5)], 30, 0.9);
}

function rockNode(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  paintBase(ctx, w, h, mix(BASE.grass, BASE.grassDark, 0.35));
  mottled(ctx, w, h, seedFrom(variant) + 7, alpha(BASE.grassLight, 0.25), alpha(BASE.grassDark, 0.35), 3);

  const cx = w * 0.5;
  const cy = h * 0.6;
  const rx = w * 0.36;
  const ry = h * 0.28;
  ellipse(ctx, cx, cy + ry * 0.75, rx * 1.15, ry * 0.4, alpha('#1e2b1c', 0.3));

  blobPath(ctx, cx, cy, rx, ry, seedFrom(variant) + 1, 0.22, 9);
  ctx.fillStyle = Terrain.rockDark;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - rx, cy + ry * 0.3);
  ctx.lineTo(cx - rx * 0.3, cy - ry * 0.55);
  ctx.lineTo(cx + rx * 0.55, cy - ry * 0.1);
  ctx.lineTo(cx + rx, cy + ry * 0.5);
  ctx.lineTo(cx - rx * 0.2, cy + ry * 0.75);
  ctx.closePath();
  ctx.fillStyle = Terrain.rock;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - rx * 0.3, cy - ry * 0.55);
  ctx.lineTo(cx + rx * 0.1, cy - ry * 0.75);
  ctx.lineTo(cx + rx * 0.55, cy - ry * 0.1);
  ctx.closePath();
  ctx.fillStyle = Terrain.rockLight;
  ctx.fill();
  line(ctx, cx - rx * 0.3, cy - ry * 0.55, cx + rx * 0.1, cy + ry * 0.5, alpha(Terrain.rockDeep, 0.7), 0.8);
  line(ctx, cx + rx * 0.1, cy - ry * 0.75, cx - rx * 0.1, cy - ry * 0.1, alpha('#ffffff', 0.5), 0.7);
  ellipse(ctx, cx + rx * 0.55, cy + ry * 0.2, rx * 0.22, ry * 0.3, alpha(Terrain.rockMid, 0.9));
  grit(ctx, w, h, seedFrom(variant) + 43, [alpha(BASE.grassBlade, 0.5)], 12, 0.8);
}

function wetland(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const mud = mix(Terrain.wetlandMud, BASE.soil, 0.3);
  paintBase(ctx, w, h, mud);
  mottled(ctx, w, h, seedFrom(variant) + 1, alpha(Terrain.wetlandMudDark, 0.5), alpha(mud, 0.4), 5);

  const rng = makeRng(seedFrom(variant) + 19);
  for (let i = 0; i < 5; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const rx = rng.range(4, 8);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        blobPath(ctx, x + ox, y + oy, rx, rx * 0.55, seedFrom(variant) + i, 0.3);
        ctx.fillStyle = alpha(mix(BASE.water, mud, 0.35), 0.85);
        ctx.fill();
        ctx.strokeStyle = alpha(BASE.waterLight, 0.35);
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
  }
  scatter(ctx, w, h, 10, seedFrom(variant) + 23, (rng, x, y) => {
    const len = rng.range(3, 6);
    for (const ox of [-w, 0, w]) {
      leafShape(ctx, x + ox, y, len, len * 0.2, -Math.PI / 2 + rng.range(-0.4, 0.4), alpha(mix(BASE.cropLeafDark, Terrain.wetlandMudDark, 0.5), 0.85));
    }
  });
  grit(ctx, w, h, seedFrom(variant) + 29, [alpha(Terrain.sandLight, 0.3), alpha(Terrain.wetlandMudDark, 0.5)], 24, 0.8);
}

function farmland(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: string,
  wet: boolean
): void {
  const soil = wet ? mix(BASE.soilDark, Terrain.wetRow, 0.4) : mix(BASE.soil, Terrain.dryRow, 0.5);
  paintBase(ctx, w, h, soil);
  const rows = 4;
  const rowH = h / rows;
  for (let i = -1; i <= rows; i++) {
    const y = i * rowH + rowH * 0.5;
    ctx.fillStyle = alpha(shade(soil, -0.4), 0.75);
    ctx.fillRect(0, y + rowH * 0.16, w, rowH * 0.34);
    ctx.fillStyle = alpha(shade(soil, 0.32), 0.55);
    ctx.fillRect(0, y - rowH * 0.16, w, rowH * 0.2);
    if (wet) {
      ctx.fillStyle = alpha(Terrain.wetSheen, 0.35);
      ctx.fillRect(0, y + rowH * 0.2, w, rowH * 0.1);
    }
  }
  const rng = makeRng(seedFrom(variant) + 7);
  for (let i = 0; i < 26; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const r = rng.range(0.6, 1.8);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        fillBlob(ctx, x + ox, y + oy, r, r * 0.7, alpha(shade(soil, rng.next() > 0.5 ? -0.3 : 0.25), 0.75), i * 13, 0.35);
      }
    }
  }
  if (wet) {
    scatter(ctx, w, h, 8, seedFrom(variant) + 11, (rng, x, y) => {
      line(ctx, x, y, x + rng.range(2, 4), y, alpha('#eaf7fb', 0.35), 0.8);
    });
  }
  grit(ctx, w, h, seedFrom(variant) + 17, [alpha(Terrain.stoneTile, 0.4), alpha(shade(soil, -0.5), 0.6)], 20, 0.9);
}

function roadDirt(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const base = mix(Terrain.roadDirt, BASE.soil, 0.3);
  paintBase(ctx, w, h, base);
  mottled(ctx, w, h, seedFrom(variant) + 2, alpha(Terrain.roadDirtLight, 0.4), alpha(Terrain.roadDirtDark, 0.4), 5);

  for (const off of [h * 0.28, h * 0.72]) {
    ctx.fillStyle = alpha(Terrain.roadDirtDark, 0.28);
    ctx.fillRect(0, off - 1, w, 3);
    ctx.fillStyle = alpha(Terrain.roadDirtLight, 0.35);
    ctx.fillRect(0, off - 3, w, 2);
  }
  const rng = makeRng(seedFrom(variant) + 5);
  for (let i = 0; i < 14; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const r = rng.range(0.8, 1.8);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        ellipse(ctx, x + ox, y + oy, r, r * 0.75, alpha(shade(base, -0.35), 0.8), alpha(Terrain.roadDirtDark, 0.4), 0.4);
      }
    }
  }
  scatter(ctx, w, h, 5, seedFrom(variant) + 9, (rng, x, y) => {
    leafShape(ctx, x, y, rng.range(3, 5), 0.8, rng.range(-0.3, 0.3), alpha(Materials.hay, 0.6));
  });
  grit(ctx, w, h, seedFrom(variant) + 31, [alpha(Terrain.stoneTile, 0.5), alpha(Terrain.rockDark, 0.4)], 26, 0.8);
}

function roadStone(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  paintBase(ctx, w, h, Terrain.mortar);
  mottled(ctx, w, h, seedFrom(variant) + 1, alpha(Terrain.stoneTileLight, 0.22), alpha(Terrain.stoneTileDark, 0.35), 4);

  const cols = 4;
  const rows = 4;
  const cw = w / cols;
  const ch = h / rows;
  const rng = makeRng(seedFrom(variant) + 3);
  for (let iy = -1; iy <= rows; iy++) {
    for (let ix = -1; ix <= cols; ix++) {
      const jitter = (iy % 2 === 0 ? cw * 0.25 : 0) + rng.range(-1, 1);
      const cx = ix * cw + cw * 0.5 + jitter;
      const cy = iy * ch + ch * 0.5;
      const rx = cw * rng.range(0.34, 0.42);
      const ry = ch * rng.range(0.3, 0.38);
      const tone = rng.pick([Terrain.stoneTile, Materials.stone, shade(Terrain.stoneTile, -0.12), Terrain.stoneTileLight]);
      fillBlob(ctx, cx, cy + 0.6, rx, ry, alpha(Terrain.stoneTileDark, 0.75), ix * 7 + iy * 13, 0.22);
      fillBlob(ctx, cx, cy, rx, ry, tone, ix * 11 + iy * 17, 0.22);
      fillBlob(ctx, cx - rx * 0.22, cy - ry * 0.3, rx * 0.5, ry * 0.4, alpha(shade(tone, 0.4), 0.8), ix * 5 + iy, 0.3);
    }
  }
  scatter(ctx, w, h, 6, seedFrom(variant) + 23, (rng, x, y) => {
    circle(ctx, x, y, rng.range(0.4, 0.9), alpha(Terrain.roadDirtDark, 0.45));
  });
}

function village(ctx: CanvasRenderingContext2D, w: number, h: number, variant: string): void {
  const base = mix(Terrain.village, Terrain.roadDirt, 0.45);
  paintBase(ctx, w, h, base);
  mottled(ctx, w, h, seedFrom(variant) + 4, alpha(Terrain.villageLight, 0.42), alpha(Terrain.villageDark, 0.4), 6);

  const rng = makeRng(seedFrom(variant) + 12);
  for (let i = 0; i < 9; i++) {
    const x = rng.next() * w;
    const y = rng.next() * h;
    const len = rng.range(4, 9);
    const thick = rng.range(1.4, 2.2);
    const a = rng.range(-0.5, 0.5);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        ctx.save();
        ctx.translate(x + ox, y + oy);
        ctx.rotate(a);
        rectPath(ctx, -len / 2, -thick / 2, len, thick, 0.7);
        ctx.fillStyle = rng.next() > 0.5 ? alpha(Materials.plankDark, 0.8) : alpha(Terrain.stoneTileDark, 0.7);
        ctx.fill();
        rectPath(ctx, -len / 2, -thick / 2, len, thick * 0.4, 0.5);
        ctx.fillStyle = alpha(Materials.plank, 0.55);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  scatter(ctx, w, h, 8, seedFrom(variant) + 18, (rng, x, y) => {
    ellipse(ctx, x, y, rng.range(1, 2), rng.range(0.7, 1.3), alpha(Terrain.stoneTile, 0.6), alpha(Terrain.stoneTileDark, 0.5), 0.4);
  });
  scatter(ctx, w, h, 5, seedFrom(variant) + 27, (rng, x, y) => {
    leafShape(ctx, x, y, rng.range(2.5, 4.5), 0.7, rng.range(-1, 1), alpha(Materials.hay, 0.55));
  });
  grit(ctx, w, h, seedFrom(variant) + 33, [alpha(Terrain.villageDark, 0.5), alpha(Terrain.villageLight, 0.45)], 32, 0.9);
}

const DRAWERS: Record<string, (ctx: CanvasRenderingContext2D, w: number, h: number, variant: string) => void> = {
  grass,
  dirt,
  forest: (ctx, w, h) => forestFloor(ctx, w, h, 'forest', false),
  deepForest: (ctx, w, h) => forestFloor(ctx, w, h, 'deepForest', true),
  river,
  lake,
  beach,
  mountain,
  rock: rockNode,
  wetland,
  farmlandDry: (ctx, w, h) => farmland(ctx, w, h, 'farmlandDry', false),
  farmlandWet: (ctx, w, h) => farmland(ctx, w, h, 'farmlandWet', true),
  roadDirt,
  roadStone,
  village
};

export function drawTerrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  _frame: number,
  variant: string
): void {
  const drawer = DRAWERS[variant];
  if (!drawer) {
    paintBase(ctx, w, h, mix(BASE.grass, BASE.grassDark, 0.2));
    return;
  }
  drawer(ctx, w, h, variant);
}
