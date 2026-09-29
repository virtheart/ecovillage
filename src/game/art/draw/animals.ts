/**
 * 动物：4 帧 = idle_a / idle_b / walk / eat（§47 动画帧规则）。
 * 体积感来自 shadedBlob 三层 + 腹部阴影 + 柔和深色描边；种类靠剪影特征区分（牛角/羊卷毛/猪卷尾/山羊胡）。
 */

import {
  Feather,
  Materials,
  SEASON_PALETTES,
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
  shadedBlob,
  seedFrom,
  circle
} from './common';

const PAL: SeasonPalette = SEASON_PALETTES.summer!;

type Pose = 'idleA' | 'idleB' | 'walk' | 'eat';
const POSES: readonly Pose[] = ['idleA', 'idleB', 'walk', 'eat'];

function poseOf(frame: number): Pose {
  return POSES[Math.max(0, Math.min(POSES.length - 1, frame))] ?? 'idleA';
}

interface BodySpec {
  coat: string;
  belly: string;
  accent: string;
  leg: string;
  /** 身体中心相对画布底部的比例 */
  /** 腿长占画布高比例 */
  legH: number;
  bodyRx: number;
  bodyRy: number;
  headR: number;
  /** 头部相对身体中心的纵向偏移（负值更靠下） */
  headY: number;
  eye: string;
}

function legPair(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  groundY: number,
  width: number,
  color: string,
  stride: number
): void {
  for (let i = 0; i < 2; i++) {
    const off = i === 0 ? -width * 1.6 : width * 1.6;
    const swing = i === 0 ? stride : -stride;
    const topY = y;
    ctx.save();
    ctx.translate(x + off, topY);
    ctx.beginPath();
    ctx.moveTo(-width / 2, 0);
    ctx.lineTo(width / 2, 0);
    ctx.lineTo(width / 2 + swing * 0.5, groundY - topY);
    ctx.lineTo(-width / 2 + swing * 0.5, groundY - topY);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ellipse(ctx, swing * 0.5, groundY - topY, width * 0.62, width * 0.4, shade(color, -0.35));
    ctx.restore();
  }
}

/** 四足家畜：牛 / 羊 / 猪 / 山羊 */
function quadruped(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string,
  spec: BodySpec,
  decorate: (opts: {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    headX: number;
    headY: number;
    headR: number;
    groundY: number;
    pose: Pose;
    seed: number;
  }) => void
): void {
  const pose = poseOf(frame);
  const seed = seedFrom(variant);
  const cx = w * 0.5;
  const groundY = h - 1.5;
  const rx = w * spec.bodyRx;
  const ry = h * spec.bodyRy;
  const legLen = h * spec.legH;
  const cy = groundY - legLen - ry * 0.82;
  const bob = pose === 'walk' ? Math.sin((frame / 4) * TAU) * 0.8 : pose === 'idleB' ? 0.6 : 0;
  const stride = pose === 'walk' ? 2.2 : pose === 'eat' ? 0 : 0.6;

  groundShadow(ctx, cx, groundY, rx * 1.02, ry * 0.3, 0.28);

  const legTop = cy + ry * 0.45;
  legPair(ctx, cx - rx * 0.45, legTop, groundY - 1, Math.max(1.6, rx * 0.14), spec.leg, stride);
  legPair(ctx, cx + rx * 0.42, legTop, groundY - 1, Math.max(1.6, rx * 0.14), shade(spec.leg, -0.12), -stride);

  shadedBlob(ctx, cx, cy + bob, rx, ry, spec.coat, seed);
  ellipse(ctx, cx, cy + ry * 0.55 + bob, rx * 0.78, ry * 0.34, alpha(spec.belly, 0.85));
  blobPath(ctx, cx, cy + bob, rx, ry, seed, 0.14);
  ctx.strokeStyle = alpha(shade(spec.coat, -0.6), 0.55);
  ctx.lineWidth = 1;
  ctx.stroke();

  const headX = cx + rx * 1.06;
  const headY = cy - ry * spec.headY + bob + (pose === 'eat' ? legLen * 0.7 : 0);
  const headR = Math.min(w, h) * spec.headR;

  // 颈部：头前伸的畜（牛/羊）需要一段过渡，否则头会像浮在身上
  ctx.beginPath();
  ctx.moveTo(cx + rx * 0.5, cy - ry * 0.5 + bob);
  ctx.quadraticCurveTo((cx + headX) / 2, (cy + headY) / 2 - ry * 0.2, headX - headR * 0.42, headY + headR * 0.5);
  ctx.lineTo(headX - headR * 0.72, headY - headR * 0.55);
  ctx.quadraticCurveTo(cx + rx * 0.34, cy - ry * 0.95 + bob, cx + rx * 0.05, cy - ry * 0.9 + bob);
  ctx.closePath();
  ctx.fillStyle = shade(spec.coat, -0.1);
  ctx.fill();

  shadedBlob(ctx, headX, headY, headR, headR * 0.92, spec.coat, seed + 5);
  blobPath(ctx, headX, headY, headR, headR * 0.92, seed + 5, 0.12);
  ctx.strokeStyle = alpha(shade(spec.coat, -0.6), 0.5);
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 角/耳/鼻等特征画在头形之上，才能被读出头朝向
  decorate({ cx, cy: cy + bob, rx, ry, headX, headY, headR, groundY, pose, seed });

  if (pose !== 'eat') {
    circle(ctx, headX + headR * 0.18, headY - headR * 0.1, Math.max(0.8, headR * 0.16), spec.eye);
    circle(ctx, headX + headR * 0.14, headY - headR * 0.16, Math.max(0.3, headR * 0.06), alpha('#ffffff', 0.85));
  } else {
    curve(ctx, [[headX + headR * 0.02, headY - headR * 0.08], [headX + headR * 0.3, headY - headR * 0.2]], spec.eye, 0.8);
  }
}

function chicken(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const pose = poseOf(frame);
  const seed = seedFrom('chicken');
  const cx = w * 0.5;
  const groundY = h - 1.5;
  const rx = w * 0.28;
  const ry = h * 0.3;
  const cy = groundY - ry - 2;
  const feather = mix(Feather.white, PAL.grassLight, 0.06);
  const stride = pose === 'walk' ? 2 : 0;

  groundShadow(ctx, cx, groundY, rx * 1.15, ry * 0.28, 0.26);
  for (let i = 0; i < 2; i++) {
    const off = (i === 0 ? -1 : 1) * rx * 0.34 + (pose === 'walk' ? (i === 0 ? stride : -stride) : 0);
    line(ctx, cx + off, cy + ry * 0.6, cx + off + stride * 0.4, groundY - 1, Feather.leg, 1.4);
    line(ctx, cx + off + stride * 0.4, groundY - 1, cx + off + stride * 0.4 + 2, groundY - 1, Feather.leg, 1.2);
  }
  // 尾羽先画，被身体压住才有层次
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI * 0.85 + i * 0.22;
    leafShape(ctx, cx - rx * 0.75, cy - ry * 0.25, ry * (1 + i * 0.1), 2.4, a, i % 2 ? Feather.whiteShade : Feather.creamShade);
  }
  shadedBlob(ctx, cx, cy, rx, ry, feather, seed);
  ellipse(ctx, cx + rx * 0.1, cy + ry * 0.4, rx * 0.62, ry * 0.4, alpha(Feather.whiteShade, 0.8));
  // 翅膀：闭合时是一条弧形羽片
  ctx.beginPath();
  ctx.ellipse(cx + rx * 0.05, cy, rx * 0.55, ry * 0.5, -0.2, 0, TAU);
  ctx.fillStyle = alpha(mix(feather, Feather.cream, 0.35), 0.95);
  ctx.fill();
  ctx.strokeStyle = alpha(Feather.whiteShade, 0.9);
  ctx.lineWidth = 0.8;
  ctx.stroke();

  const headY = cy - ry * 0.85 + (pose === 'eat' ? ry * 1.05 : pose === 'idleB' ? -1 : 0);
  const headX = cx + rx * 0.72;
  const hr = w * 0.11;
  shadedBlob(ctx, headX, headY, hr, hr * 1.05, feather, seed + 9);
  for (let i = 0; i < 3; i++) {
    circle(ctx, headX - hr * 0.2 + i * hr * 0.34, headY - hr * 0.95, hr * 0.28, Feather.comb);
  }
  ellipse(ctx, headX - hr * 0.15, headY + hr * 0.75, hr * 0.3, hr * 0.42, Feather.wattle);
  ctx.beginPath();
  ctx.moveTo(headX + hr * 0.6, headY - hr * 0.1);
  ctx.lineTo(headX + hr * 1.5, headY + hr * 0.15);
  ctx.lineTo(headX + hr * 0.6, headY + hr * 0.42);
  ctx.closePath();
  ctx.fillStyle = Feather.beak;
  ctx.fill();
  ctx.strokeStyle = alpha(Feather.beakDark, 0.7);
  ctx.lineWidth = 0.5;
  ctx.stroke();
  circle(ctx, headX + hr * 0.2, headY - hr * 0.15, hr * 0.22, Feather.ink);
  if (pose === 'eat') {
    const rng = makeRng(seed + 3);
    for (let i = 0; i < 5; i++) {
      leafShape(ctx, headX + hr * 1.4 + rng.range(-2, 2), groundY - rng.range(1, 4), 2.4, 0.9, rng.range(0, TAU), PAL.cropLeaf);
    }
  }
}

function waterfowl(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: 'duck' | 'goose'
): void {
  const pose = poseOf(frame);
  const seed = seedFrom(variant);
  const goose = variant === 'goose';
  const cx = w * 0.5;
  const groundY = h - 1.5;
  const rx = w * (goose ? 0.27 : 0.3);
  const ry = h * (goose ? 0.24 : 0.28);
  const cy = groundY - ry - (goose ? h * 0.16 : 2.5);
  const coat = goose ? mix(Feather.white, Feather.grey, 0.18) : mix(Feather.cream, Feather.white, 0.3);
  const stride = pose === 'walk' ? 1.8 : 0;

  groundShadow(ctx, cx, groundY, rx * 1.1, ry * 0.26, 0.26);
  for (let i = 0; i < 2; i++) {
    const off = (i === 0 ? -1 : 1) * rx * 0.3 + (pose === 'walk' ? (i === 0 ? stride : -stride) : 0);
    line(ctx, cx + off, cy + ry * 0.7, cx + off, groundY - 2, Feather.leg, 1.6);
    // 蹼足：扇形一片
    ctx.beginPath();
    ctx.moveTo(cx + off - 2.6, groundY - 1);
    ctx.lineTo(cx + off + 3, groundY - 2.2);
    ctx.lineTo(cx + off + 2.4, groundY);
    ctx.closePath();
    ctx.fillStyle = Feather.beakDark;
    ctx.fill();
  }
  leafShape(ctx, cx - rx * 0.8, cy - ry * 0.4, ry * 0.9, 2.6, -Math.PI * 0.78, goose ? Feather.whiteShade : coat);
  shadedBlob(ctx, cx, cy, rx, ry, coat, seed);
  ctx.beginPath();
  ctx.ellipse(cx + rx * 0.05, cy + ry * 0.05, rx * 0.6, ry * 0.52, -0.25, 0, TAU);
  ctx.fillStyle = alpha(shade(coat, -0.18), 0.5);
  ctx.fill();
  ctx.strokeStyle = alpha(shade(coat, -0.5), 0.5);
  ctx.lineWidth = 0.7;
  ctx.stroke();

  const neckLen = goose ? h * 0.3 : h * 0.18;
  const headY = cy - neckLen + (pose === 'eat' ? neckLen * 0.95 : pose === 'idleB' ? -1.2 : 0);
  const headX = cx + rx * 0.62 + (goose ? 1 : 0.5);
  const hr = w * (goose ? 0.1 : 0.11);
  if (goose) {
    ctx.beginPath();
    ctx.moveTo(cx + rx * 0.45, cy - ry * 0.2);
    ctx.quadraticCurveTo(cx + rx * 0.95, headY + hr, headX - hr * 0.2, headY + hr * 0.6);
    ctx.lineTo(headX - hr * 0.6, headY - hr * 0.2);
    ctx.quadraticCurveTo(cx + rx * 0.55, headY + neckLen * 0.4, cx + rx * 0.1, cy - ry * 0.35);
    ctx.closePath();
    ctx.fillStyle = coat;
    ctx.fill();
  }
  shadedBlob(ctx, headX, headY, hr, hr, coat, seed + 7);
  ctx.beginPath();
  ctx.moveTo(headX + hr * 0.5, headY - hr * 0.2);
  ctx.quadraticCurveTo(headX + hr * (goose ? 1.9 : 2.2), headY, headX + hr * 0.5, headY + hr * 0.42);
  ctx.closePath();
  ctx.fillStyle = goose ? Feather.beak : Feather.beakDark;
  ctx.fill();
  ctx.strokeStyle = alpha(Feather.beakDark, 0.8);
  ctx.lineWidth = 0.5;
  ctx.stroke();
  circle(ctx, headX + hr * 0.15, headY - hr * 0.15, hr * 0.2, Feather.ink);
  if (pose === 'eat') {
    scatterPeck(ctx, headX + hr, groundY - 1, seed, PAL.cropLeaf, PAL.grassBlade);
  }
}

function scatterPeck(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number, a: string, b: string): void {
  const rng = makeRng(seed + 71);
  for (let i = 0; i < 5; i++) {
    leafShape(ctx, x + rng.range(-3, 4), y - rng.range(0, 3), 2.6, 1, rng.range(0, TAU), i % 2 ? a : b);
  }
}

/** 牛：体型最大，黑白花斑 + 乳房 + 尾梢 */
/** 牛：体型最大，黑白花斑 + 乳房 + 尾梢 + 短角 */
function cow(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const spec: BodySpec = {
    coat: mix(Feather.white, PAL.grassLight, 0.04),
    belly: Feather.whiteShade,
    accent: Feather.ink,
    leg: mix(Feather.white, Feather.greyDark, 0.35),
    legH: 0.17,
    bodyRx: 0.33,
    bodyRy: 0.19,
    headR: 0.115,
    headY: 0.5,
    eye: Feather.ink
  };
  quadruped(ctx, w, h, frame, 'cow', spec, ({ cx, cy, rx, ry, headX, headY, headR, groundY, pose, seed }) => {
    const rng = makeRng(seed + 5);
    for (let i = 0; i < 4; i++) {
      const px = cx + rng.range(-rx * 0.8, rx * 0.75);
      const py = cy + rng.range(-ry * 0.5, ry * 0.5);
      fillBlob(ctx, px, py, rx * rng.range(0.2, 0.34), ry * rng.range(0.3, 0.55), Feather.ink, seed + i * 7, 0.3);
    }
    ellipse(ctx, cx + rx * 0.1, cy + ry * 0.78, rx * 0.3, ry * 0.3, Feather.rose);
    for (let i = -1; i <= 1; i++) {
      ellipse(ctx, cx + rx * 0.1 + i * rx * 0.18, cy + ry * 0.95, rx * 0.07, ry * 0.16, Feather.roseDark);
    }
    curve(
      ctx,
      [
        [cx - rx, cy - ry * 0.3],
        [cx - rx * 1.2, cy + ry * 0.2],
        [cx - rx * 1.12 + (pose === 'walk' ? 2 : 0), groundY - ry * 0.3]
      ],
      spec.coat,
      2
    );
    fillBlob(ctx, cx - rx * 1.1, groundY - ry * 0.25, rx * 0.12, ry * 0.18, Feather.ink, seed, 0.3);
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(headX + dir * headR * 0.35, headY - headR * 0.72);
      ctx.quadraticCurveTo(headX + dir * headR * 1.25, headY - headR * 1.5, headX + dir * headR * 1.05, headY - headR * 0.35);
      ctx.strokeStyle = Feather.horn;
      ctx.lineWidth = headR * 0.42;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ellipse(ctx, headX - headR * 0.85, headY - headR * 0.05, headR * 0.5, headR * 0.32, shade(spec.coat, -0.3));
    ellipse(ctx, headX + headR * 0.1, headY + headR * 0.62, headR * 0.78, headR * 0.52, Feather.rose);
    for (const dir of [-1, 1]) {
      circle(ctx, headX + dir * headR * 0.3, headY + headR * 0.66, headR * 0.12, Feather.ink);
    }
  });
}

/** 羊：卷毛用一圈小圆堆出来，脸与四肢深色 */
function sheep(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const spec: BodySpec = {
    coat: mix(Feather.white, '#e8e2d4', 0.5),
    belly: Feather.whiteShade,
    accent: Feather.greyDark,
    leg: Feather.greyDark,
    legH: 0.15,
    bodyRx: 0.31,
    bodyRy: 0.2,
    headR: 0.105,
    headY: 0.5,
    eye: Feather.ink
  };
  quadruped(ctx, w, h, frame, 'sheep', spec, ({ cx, cy, rx, ry, headX, headY, headR, seed }) => {
    const wool = spec.coat;
    const rng = makeRng(seed + 17);
    for (let i = 0; i < 15; i++) {
      const a = rng.range(0, TAU);
      const d = rng.range(0.5, 1.04);
      const bx = cx + Math.cos(a) * rx * d;
      const by = cy + Math.sin(a) * ry * d;
      const br = rx * rng.range(0.17, 0.25);
      circle(ctx, bx, by, br, shade(wool, -0.12));
      circle(ctx, bx - br * 0.2, by - br * 0.24, br * 0.66, alpha(shade(wool, 0.4), 0.95));
    }
    ellipse(ctx, headX - headR * 0.9, headY + headR * 0.1, headR * 0.5, headR * 0.3, Feather.brownDark);
    for (const dir of [-1, 1]) {
      ellipse(ctx, headX + dir * headR * 0.72, headY + headR * 0.3, headR * 0.42, headR * 0.22, dir < 0 ? Feather.greyDark : Feather.grey);
    }
    // 头顶一撮卷毛，遮住脸的上缘
    for (let i = 0; i < 4; i++) {
      circle(ctx, headX - headR * 0.5 + i * headR * 0.34, headY - headR * 0.62, headR * 0.34, wool);
    }
    ellipse(ctx, headX + headR * 0.42, headY + headR * 0.42, headR * 0.3, headR * 0.22, Feather.ink);
  });
}

/** 猪：粉胖，鼻子是椭圆+鼻孔，尾巴打卷 */
function pig(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const spec: BodySpec = {
    coat: Feather.rose,
    belly: shade(Feather.rose, -0.18),
    accent: Feather.roseDark,
    leg: Feather.roseDark,
    legH: 0.12,
    bodyRx: 0.34,
    bodyRy: 0.21,
    headR: 0.12,
    headY: 0.42,
    eye: Feather.ink
  };
  quadruped(ctx, w, h, frame, 'pig', spec, ({ cx, cy, rx, ry, headX, headY, headR, seed }) => {
    const rng = makeRng(seed + 23);
    for (let i = 0; i < 5; i++) {
      fillBlob(ctx, cx + rng.range(-rx * 0.6, rx * 0.5), cy + rng.range(-ry * 0.4, ry * 0.4), rx * 0.16, ry * 0.2, alpha(Feather.roseDark, 0.45), seed + i, 0.3);
    }
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.95, cy - ry * 0.3);
    ctx.quadraticCurveTo(cx - rx * 1.3, cy - ry * 0.55, cx - rx * 1.12, cy - ry * 0.05);
    ctx.quadraticCurveTo(cx - rx * 1.0, cy + ry * 0.15, cx - rx * 1.28, cy - ry * 0.2);
    ctx.strokeStyle = Feather.roseDark;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(headX + dir * headR * 0.1, headY - headR * 0.7);
      ctx.quadraticCurveTo(headX + dir * headR * 0.85, headY - headR * 1.35, headX + dir * headR * 0.55, headY - headR * 0.35);
      ctx.fillStyle = Feather.roseDark;
      ctx.fill();
    }
    ellipse(ctx, headX + headR * 0.42, headY + headR * 0.2, headR * 0.52, headR * 0.42, shade(Feather.rose, 0.18), alpha(Feather.roseDark, 0.85), 0.8);
    for (const dir of [-1, 1]) {
      ellipse(ctx, headX + headR * 0.42 + dir * headR * 0.2, headY + headR * 0.2, headR * 0.1, headR * 0.18, Feather.ink);
    }
  });
}

/** 山羊：浅色被毛、弯角、下巴胡须、直立耳 */
function goat(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const spec: BodySpec = {
    coat: Feather.goatCoat,
    belly: Feather.grey,
    accent: Feather.goatDark,
    leg: Feather.goatDark,
    legH: 0.19,
    bodyRx: 0.29,
    bodyRy: 0.18,
    headR: 0.105,
    headY: 0.42,
    eye: Feather.ink
  };
  quadruped(ctx, w, h, frame, 'goat', spec, ({ cx, cy, rx, ry, headX, headY, headR, groundY, seed }) => {
    fillBlob(ctx, cx - rx * 0.2, cy - ry * 0.25, rx * 0.5, ry * 0.45, alpha(shade(spec.coat, 0.4), 0.7), seed + 5, 0.2);
    line(ctx, cx - rx * 0.98, cy - ry * 0.45, cx - rx * 1.14, groundY - ry * 0.2, spec.coat, 1.8);
    // 弯角：向后外侧扫出，是山羊的第一识别特征
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(headX + dir * headR * 0.25, headY - headR * 0.7);
      ctx.quadraticCurveTo(headX + dir * headR * 1.15, headY - headR * 1.9, headX - dir * headR * 0.15, headY - headR * 2.1);
      ctx.strokeStyle = Feather.horn;
      ctx.lineWidth = headR * 0.34;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = alpha(Feather.goatDark, 0.45);
      ctx.lineWidth = headR * 0.12;
      ctx.stroke();
      ellipse(ctx, headX - dir * headR * 0.8, headY - headR * 0.05, headR * 0.42, headR * 0.22, dir < 0 ? Feather.goatDark : Feather.grey);
    }
    ellipse(ctx, headX + headR * 0.5, headY + headR * 0.35, headR * 0.42, headR * 0.3, '#f3ead9');
    fillBlob(ctx, headX + headR * 0.1, headY + headR * 0.95, headR * 0.26, headR * 0.34, shade(spec.coat, -0.2), seed + 9, 0.25);
  });
}

function bee(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const seed = seedFrom('bee');
  const cx = w * 0.5;
  const cy = h * 0.55 + Math.sin((frame / 4) * TAU) * 1.2;
  const r = w * 0.22;
  groundShadow(ctx, cx, h - 2, r * 1.1, r * 0.4, 0.14);
  // 翅膀：两拍一转的透明度变化做出振翅
  const flap = frame % 2 === 0 ? 1 : 0.55;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + dir * r * 0.5, cy - r * 0.6, r * 0.95 * flap, r * 0.5 * flap, dir * -0.5, 0, TAU);
    ctx.fillStyle = alpha('#eaf6ff', 0.6);
    ctx.fill();
    ctx.strokeStyle = alpha('#b7d7ea', 0.8);
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
  ellipse(ctx, cx + r * 0.5, cy + r * 0.15, r * 0.6, r * 0.45, Feather.ink);
  shadedBlob(ctx, cx - r * 0.15, cy, r * 1.05, r * 0.85, Materials.honey, seed);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.2 + i * r * 0.45, cy, r * 0.14, r * 0.78, 0, 0, TAU);
    ctx.fillStyle = alpha(Feather.ink, 0.85);
    ctx.fill();
  }
  circle(ctx, cx - r * 0.95, cy - r * 0.15, r * 0.45, '#3a3126');
  circle(ctx, cx - r * 1.05, cy - r * 0.25, r * 0.14, alpha('#ffffff', 0.7));
  for (const dir of [-1, 1]) {
    line(ctx, cx - r * 1.1, cy - r * 0.4, cx - r * 1.5, cy - r * 0.9 * (dir > 0 ? 1 : 0.6), Feather.ink, 0.6);
  }
}

function fish(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number): void {
  const seed = seedFrom('fish');
  const cx = w * 0.44;
  const cy = h * 0.5 + Math.sin((frame / 4) * TAU) * 0.7;
  const rx = w * 0.3;
  const ry = h * 0.19;
  const wag = Math.sin((frame / 4) * TAU) * 0.35;

  // 尾鳍：随帧摆动，先画身体才压得住根部
  ctx.save();
  ctx.translate(cx + rx * 0.92, cy);
  ctx.rotate(wag);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(rx * 0.5, -ry * 1.1, rx * 0.95, -ry * 1.25);
  ctx.quadraticCurveTo(rx * 0.62, -ry * 0.2, rx * 0.62, ry * 0.2);
  ctx.quadraticCurveTo(rx * 0.5, ry * 1.1, 0, 0);
  ctx.closePath();
  ctx.fillStyle = shade(Feather.fishDark, 0.1);
  ctx.fill();
  ctx.strokeStyle = alpha(Feather.fishDark, 0.7);
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.restore();

  // 背鳍
  ctx.beginPath();
  ctx.moveTo(cx - rx * 0.1, cy - ry * 0.85);
  ctx.quadraticCurveTo(cx + rx * 0.25, cy - ry * 2, cx + rx * 0.62, cy - ry * 0.6);
  ctx.closePath();
  ctx.fillStyle = alpha(Feather.fishDark, 0.85);
  ctx.fill();

  blobPath(ctx, cx, cy, rx, ry, seed, 0.07);
  ctx.fillStyle = Feather.fish;
  ctx.fill();
  ctx.strokeStyle = alpha(Feather.fishDark, 0.8);
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ellipse(ctx, cx - rx * 0.05, cy + ry * 0.42, rx * 0.78, ry * 0.5, alpha(Feather.fishBelly, 0.9));
  ctx.beginPath();
  ctx.ellipse(cx + rx * 0.1, cy - ry * 0.55, rx * 0.5, ry * 0.3, -0.2, 0, TAU);
  ctx.fillStyle = alpha(shade(Feather.fish, 0.45), 0.6);
  ctx.fill();
  for (let i = 0; i < 5; i++) {
    const sx = cx + rx * (0.5 - i * 0.22);
    ctx.beginPath();
    ctx.ellipse(sx, cy, ry * 0.55, ry * 0.85, 0, -1.1, 1.1);
    ctx.strokeStyle = alpha(Feather.fishDark, 0.3);
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(cx - rx * 0.05, cy + ry * 0.15, rx * 0.3, ry * 0.55, 0.5, 0, TAU);
  ctx.fillStyle = alpha(Feather.fishDark, 0.55);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - rx * 0.55, cy - ry * 0.1, ry * 0.5, -0.9, 1.1);
  ctx.strokeStyle = alpha(Feather.fishDark, 0.6);
  ctx.lineWidth = 0.7;
  ctx.stroke();
  circle(ctx, cx - rx * 0.66, cy - ry * 0.24, Math.max(1.2, ry * 0.34), '#ffffff');
  circle(ctx, cx - rx * 0.7, cy - ry * 0.24, Math.max(0.7, ry * 0.18), Feather.ink);
  curve(ctx, [[cx - rx * 0.95, cy + ry * 0.16], [cx - rx * 0.8, cy + ry * 0.34]], alpha(Feather.fishDark, 0.85), 0.8);
  for (let i = 0; i < 3; i++) {
    circle(ctx, cx + rx * (1.2 + i * 0.28), cy - ry * (0.9 - i * 0.5), 0.9 + i * 0.3, alpha(PAL.waterLight, 0.5));
  }
}

export function drawAnimal(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  switch (variant) {
    case 'chicken':
      return chicken(ctx, w, h, frame);
    case 'duck':
      return waterfowl(ctx, w, h, frame, 'duck');
    case 'goose':
      return waterfowl(ctx, w, h, frame, 'goose');
    case 'cow':
      return cow(ctx, w, h, frame);
    case 'sheep':
      return sheep(ctx, w, h, frame);
    case 'pig':
      return pig(ctx, w, h, frame);
    case 'goat':
      return goat(ctx, w, h, frame);
    case 'bee':
      return bee(ctx, w, h, frame);
    case 'fish':
      return fish(ctx, w, h, frame);
    default:
      return chicken(ctx, w, h, frame);
  }
}
