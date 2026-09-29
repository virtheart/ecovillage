/**
 * 角色：玩家（4 方向 x 4 帧）与 NPC（站/走 2 帧）。
 * 16x24 的逻辑比例放大到底对齐画布，保证 3/4 视角下头大身小、剪影干净。
 * 帧号约定见 specs.PLAYER_FACING：idle 用 dir，walk 用 dir*4+step。
 */

import {
  Flesh,
  Materials,
  SEASON_PALETTES,
  Terrain,
  alpha,
  mix,
  shade,
  type SeasonPalette
} from '../palette';
import {
  blobPath,
  curve,
  ellipse,
  fillBlob,
  groundShadow,
  line,
  rectPath,
  TAU
} from './common';

const PAL: SeasonPalette = SEASON_PALETTES.summer!;
type Facing = 'down' | 'left' | 'right' | 'up';

const DIRS: readonly Facing[] = ['down', 'left', 'right', 'up'];

export interface HumanOptions {
  facing: Facing;
  /** 0=站立 1..3=步伐相位 */
  step: number;
  shirt: string;
  pants: string;
  skin?: string;
  hair?: string;
  hat?: 'straw' | 'cap' | 'none';
  apron?: string;
  /** 玩家随身工具带 */
  strap?: boolean;
  scale?: number;
}

function facingOf(index: number): Facing {
  return DIRS[Math.max(0, Math.min(3, index))] ?? 'down';
}

/** 后视角与侧视角只画单臂/单腿，用可见肢数量控制 */
function visibleLimbCount(facing: Facing): number {
  return facing === 'left' || facing === 'right' ? 1 : 2;
}

export function drawHuman(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: HumanOptions
): void {
  const skin = opts.skin ?? Flesh.skin;
  const hair = opts.hair ?? Flesh.hairBrown;
  const shirt = opts.shirt;
  const pants = opts.pants;
  const facing = opts.facing;
  const step = opts.step % 4;
  const k = (opts.scale ?? 1) * Math.min(w / 48, h / 48);
  const cx = w * 0.5;
  const groundY = h - 2 * k;

  const bodyW = 15 * k;
  const bodyH = 13 * k;
  const legH = 9 * k;
  const headR = 6.6 * k;
  const footY = groundY - 1 * k;
  const hipY = footY - legH;
  const shoulderY = hipY - bodyH;
  const headCy = shoulderY - headR * 0.85;

  groundShadow(ctx, cx, groundY, bodyW * 0.62, 2.6 * k, 0.3);

  const swing = step === 0 ? 0 : Math.sin((step / 4) * TAU + 0.6) * 2.6 * k;
  const bounce = step === 0 ? 0 : -Math.abs(Math.sin((step / 4) * TAU)) * 0.9 * k;

  const side = facing === 'left' || facing === 'right';
  ctx.save();
  if (facing === 'left') {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }

  // 腿 + 靴：步伐用前后摆动量，靴底压一条浅色
  const limbs = visibleLimbCount(facing);
  for (let i = 0; i < limbs; i++) {
    const back = i === 0;
    const off = back ? -bodyW * 0.26 : bodyW * 0.26;
    const dx = back ? swing : -swing;
    const topY = hipY + bounce;
    ctx.save();
    ctx.translate(cx + off * (side ? 0.2 : 1), topY);
    rectPath(ctx, -2.4 * k + dx * 0.4, 0, 4.8 * k, legH, 1.6 * k);
    ctx.fillStyle = back ? shade(pants, -0.22) : pants;
    ctx.fill();
    rectPath(ctx, -3 * k + dx, legH - 2.6 * k, 6.2 * k, 3.2 * k, 1.2 * k);
    ctx.fillStyle = Flesh.boots;
    ctx.fill();
    line(ctx, -2.4 * k + dx, legH + 0.4 * k, 2.6 * k + dx, legH + 0.4 * k, shade(Flesh.boots, 0.35), 0.9 * k);
    ctx.restore();
  }

  // 躯干：衣服三层 + 衣褶
  const torsoY = shoulderY + bounce;
  blobPath(ctx, cx, torsoY + bodyH * 0.5, bodyW * 0.55, bodyH * 0.58, 11, 0.1);
  ctx.fillStyle = shade(shirt, -0.35);
  ctx.fill();
  rectPath(ctx, cx - bodyW * 0.5, torsoY, bodyW, bodyH, 3.4 * k);
  ctx.fillStyle = shirt;
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, torsoY + bodyH * 0.18, bodyW * 0.5, bodyH * 0.34, 0, Math.PI, TAU);
  ctx.fillStyle = shade(shirt, 0.22);
  ctx.fill();
  rectPath(ctx, cx - bodyW * 0.5, torsoY, bodyW * 0.42, bodyH, 3.4 * k);
  ctx.fillStyle = alpha(shade(shirt, 0.3), 0.35);
  ctx.fill();
  ctx.strokeStyle = alpha(shade(shirt, -0.55), 0.55);
  ctx.lineWidth = 0.9 * k;
  rectPath(ctx, cx - bodyW * 0.5, torsoY, bodyW, bodyH, 3.4 * k);
  ctx.stroke();
  curve(
    ctx,
    [
      [cx - bodyW * 0.2, torsoY + bodyH * 0.55],
      [cx - bodyW * 0.05, torsoY + bodyH * 0.7],
      [cx + bodyW * 0.16, torsoY + bodyH * 0.6]
    ],
    alpha(shade(shirt, -0.4), 0.5),
    0.7 * k
  );

  if (opts.apron) {
    rectPath(ctx, cx - bodyW * 0.36, torsoY + bodyH * 0.2, bodyW * 0.72, bodyH * 0.8, 1.8 * k);
    ctx.fillStyle = opts.apron;
    ctx.fill();
    ctx.strokeStyle = alpha(shade(opts.apron, -0.45), 0.6);
    ctx.lineWidth = 0.7 * k;
    ctx.stroke();
  }
  if (opts.strap) {
    line(ctx, cx - bodyW * 0.45, torsoY + bodyH * 0.15, cx + bodyW * 0.4, torsoY + bodyH * 0.85, alpha(Materials.barkDark, 0.85), 1.8 * k);
    rectPath(ctx, cx + bodyW * 0.24, torsoY + bodyH * 0.62, 4.4 * k, 3.6 * k, 1 * k);
    ctx.fillStyle = Materials.bark;
    ctx.fill();
  }

  // 手臂：与腿反相摆动
  for (let i = 0; i < limbs; i++) {
    const back = i === 0;
    const off = back ? -bodyW * 0.52 : bodyW * 0.52;
    const dx = back ? -swing * 0.8 : swing * 0.8;
    ctx.save();
    ctx.translate(cx + off * (side ? 0.15 : 1), torsoY + bodyH * 0.12);
    rectPath(ctx, -1.9 * k, 0, 3.8 * k, bodyH * 0.82, 1.7 * k);
    ctx.fillStyle = back ? shade(shirt, -0.3) : shade(shirt, 0.1);
    ctx.fill();
    ellipse(ctx, dx * 0.5, bodyH * 0.86, 2.1 * k, 2 * k, back ? shade(skin, -0.2) : skin, alpha(Flesh.skinShade, 0.6), 0.6 * k);
    ctx.restore();
  }

  // 头 + 发 + 帽
  const headY = headCy + bounce;
  ellipse(ctx, cx, headY + headR * 0.1, headR * 0.98, headR, shade(skin, -0.25));
  blobPath(ctx, cx, headY, headR, headR * 1.02, 7, 0.06);
  ctx.fillStyle = skin;
  ctx.fill();
  ellipse(ctx, cx - headR * 0.28, headY - headR * 0.3, headR * 0.42, headR * 0.32, alpha(Flesh.skinLight, 0.5));

  if (facing === 'up') {
    blobPath(ctx, cx, headY - headR * 0.15, headR * 1.02, headR * 0.95, 9, 0.05);
    ctx.fillStyle = hair;
    ctx.fill();
    fillBlob(ctx, cx, headY + headR * 0.5, headR * 0.7, headR * 0.45, shade(hair, -0.2), 13, 0.12);
  } else {
    ctx.beginPath();
    ctx.ellipse(cx, headY - headR * 0.42, headR * 0.99, headR * 0.62, 0, Math.PI, TAU);
    ctx.fillStyle = hair;
    ctx.fill();
    const eyeOff = facing === 'down' ? headR * 0.34 : headR * 0.5;
    const eyes = facing === 'down' ? 2 : 1;
    for (let i = 0; i < eyes; i++) {
      const ex = facing === 'down' ? cx + (i === 0 ? -eyeOff : eyeOff) : cx + eyeOff;
      ellipse(ctx, ex, headY + headR * 0.02, 0.95 * k, 1.15 * k, '#2c2118');
      line(ctx, ex - 1.1 * k, headY - headR * 0.28, ex + 1.1 * k, headY - headR * 0.32, shade(hair, -0.3), 0.9 * k);
    }
    if (facing === 'down') {
      curve(ctx, [[cx - 1.2 * k, headY + headR * 0.45], [cx, headY + headR * 0.58], [cx + 1.2 * k, headY + headR * 0.45]], alpha('#a2543c', 0.8), 0.8 * k);
      ellipse(ctx, cx, headY + headR * 0.26, 0.7 * k, 0.6 * k, alpha(Flesh.skinShade, 0.8));
    } else {
      curve(ctx, [[cx + headR * 0.72, headY + headR * 0.1], [cx + headR * 0.95, headY + headR * 0.3]], alpha(Flesh.skinShade, 0.9), 0.9 * k);
      ellipse(ctx, cx - headR * 0.1, headY + headR * 0.1, headR * 0.22, headR * 0.3, alpha(Flesh.skinShade, 0.55));
    }
  }

  if (opts.hat === 'straw') {
    const brimY = headY - headR * 0.55;
    ellipse(ctx, cx, brimY + 1.4 * k, headR * 1.6, headR * 0.5, alpha('#000000', 0.18));
    ellipse(ctx, cx, brimY, headR * 1.62, headR * 0.48, shade(Flesh.hat, -0.15));
    ellipse(ctx, cx, brimY - 0.6 * k, headR * 1.5, headR * 0.4, Flesh.hat);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      line(
        ctx,
        cx + Math.cos(a) * headR * 0.5,
        brimY - 0.4 * k + Math.sin(a) * headR * 0.14,
        cx + Math.cos(a) * headR * 1.45,
        brimY - 0.6 * k + Math.sin(a) * headR * 0.36,
        alpha(Flesh.hatBand, 0.35),
        0.6 * k
      );
    }
    fillBlob(ctx, cx, brimY - headR * 0.62, headR * 0.78, headR * 0.55, shade(Flesh.hat, 0.2), 5, 0.1);
    ellipse(ctx, cx, brimY - headR * 0.22, headR * 0.82, headR * 0.2, Flesh.hatBand);
  } else if (opts.hat === 'cap') {
    const capY = headY - headR * 0.5;
    ctx.beginPath();
    ctx.ellipse(cx, capY, headR * 1.02, headR * 0.72, 0, Math.PI, TAU);
    ctx.fillStyle = mix(Materials.panelBlue, '#20344f', 0.2);
    ctx.fill();
    ellipse(ctx, cx + headR * 0.5, capY + 0.4 * k, headR * 0.9, headR * 0.22, shade(Materials.panelBlue, 0.15));
  }

  ctx.restore();
}

/** 玩家：idle 帧号 = 方向，walk 帧号 = 方向*4 + 步相位 */
function player(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const isWalk = variant === 'playerWalk';
  // idle 与 walk 共用 dir*4+step 索引，静止帧取每个方向的第一帧
  const facing = facingOf(Math.floor(frame / 4));
  const step = isWalk ? frame % 4 : 0;
  drawHuman(ctx, w, h, {
    facing,
    step,
    shirt: Flesh.shirt,
    pants: Flesh.pants,
    hat: 'straw',
    strap: true,
    skin: Flesh.skin,
    hair: Flesh.hairBrown,
    scale: 1.05
  });
}

function npc(ctx: CanvasRenderingContext2D, w: number, h: number, frame: number, variant: string): void {
  const farmer = variant === 'farmer';
  drawHuman(ctx, w, h, {
    facing: 'down',
    step: frame % 4 === 1 ? 2 : 0,
    shirt: farmer ? mix(Materials.workerBlue, PAL.cropLeafDark, 0.18) : mix(Materials.merchantPurple, Materials.vest, 0.3),
    pants: farmer ? mix(Materials.bark, Terrain.dirt, 0.4) : Materials.denim,
    hat: farmer ? 'straw' : 'cap',
    apron: farmer ? undefined : mix(Materials.canvasCloth, '#cbb894', 0.3),
    skin: farmer ? mix(Flesh.skin, '#d9a878', 0.4) : Flesh.skinLight,
    hair: farmer ? Flesh.hairBrown : Flesh.hairGrey,
    scale: farmer ? 1 : 0.96
  });
}

export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: number,
  variant: string
): void {
  if (variant === 'playerIdle' || variant === 'playerWalk') {
    player(ctx, w, h, frame, variant);
    return;
  }
  npc(ctx, w, h, frame, variant);
}
