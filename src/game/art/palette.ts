/**
 * 统一色板（AGENTS.md §46）：所有 draw/* 只能从这里取色，保证同一视觉语言。
 * 配色基调：Cozy 2D + Hand Painted —— 低饱和自然色 + 明显暖高光 + 偏紫的冷阴影。
 */

export const SeasonPaletteKey = {
  Spring: 'spring',
  Summer: 'summer',
  Autumn: 'autumn',
  Winter: 'winter'
} as const;

/** 24 位无 alpha hex，如 '#7fb463' 或带 alpha '#7fb46380' */
export type HexColor = string;

export interface SeasonPalette {
  /** 草地基础 / 亮部 / 暗部 / 草叶描边 */
  grass: HexColor;
  grassLight: HexColor;
  grassDark: HexColor;
  grassBlade: HexColor;
  /** 树冠三层 + 老枝 */
  leaf: HexColor;
  leafLight: HexColor;
  leafDark: HexColor;
  branch: HexColor;
  /** 点缀色：花 / 果实 / 秋意 */
  accent: HexColor;
  /** 土壤与作物绿叶 */
  soil: HexColor;
  soilDark: HexColor;
  cropLeaf: HexColor;
  cropLeafDark: HexColor;
  /** 水面（河 / 湖 / 湿地） */
  water: HexColor;
  waterLight: HexColor;
  waterDark: HexColor;
}

export const SEASON_PALETTES: Record<string, SeasonPalette> = {
  spring: {
    grass: '#7cb45f',
    grassLight: '#a1d57d',
    grassDark: '#4d8c46',
    grassBlade: '#c7e79b',
    leaf: '#5da24c',
    leafLight: '#8fce6b',
    leafDark: '#376b32',
    branch: '#6b4a2e',
    accent: '#f3a6c0',
    soil: '#8a6647',
    soilDark: '#5b4029',
    cropLeaf: '#63b253',
    cropLeafDark: '#38763b',
    water: '#529fc0',
    waterLight: '#9dd6e8',
    waterDark: '#2a6788'
  },
  summer: {
    grass: '#63a54b',
    grassLight: '#83c65f',
    grassDark: '#3c7434',
    grassBlade: '#a9dd77',
    leaf: '#417f36',
    leafLight: '#66ab47',
    leafDark: '#264f22',
    branch: '#5e3f24',
    accent: '#ffd166',
    soil: '#7d5a3c',
    soilDark: '#4e3521',
    cropLeaf: '#4f9c42',
    cropLeafDark: '#2c6329',
    water: '#3f8ec0',
    waterLight: '#8fd0ea',
    waterDark: '#20618a'
  },
  autumn: {
    grass: '#9aa254',
    grassLight: '#c3b566',
    grassDark: '#6b6c37',
    grassBlade: '#d9c473',
    leaf: '#cf7a26',
    leafLight: '#ecaa47',
    leafDark: '#8b4c1c',
    branch: '#5d3b20',
    accent: '#d94f2b',
    soil: '#7a5433',
    soilDark: '#4a301c',
    cropLeaf: '#a48a35',
    cropLeafDark: '#6b5a22',
    water: '#4a86a0',
    waterLight: '#95c6d8',
    waterDark: '#275873'
  },
  winter: {
    grass: '#d7e2e8',
    grassLight: '#f2f8fb',
    grassDark: '#adc1cd',
    grassBlade: '#eef6fa',
    leaf: '#5a7f74',
    leafLight: '#82a896',
    leafDark: '#344f47',
    branch: '#4a3524',
    accent: '#bcdfea',
    soil: '#6b5849',
    soilDark: '#413428',
    cropLeaf: '#7f9a8a',
    cropLeafDark: '#4f6a5c',
    water: '#7497ac',
    waterLight: '#d5ecf5',
    waterDark: '#3d6178'
  }
};

export function seasonPalette(season: string | undefined): SeasonPalette {
  return SEASON_PALETTES[season ?? 'summer'] ?? SEASON_PALETTES.summer!;
}

export const Terrain = {
  dirt: '#8a6446',
  dirtLight: '#a9805a',
  dirtDark: '#573b27',
  forestFloor: '#4b5a34',
  forestFloorLight: '#68794a',
  forestFloorDark: '#2c3620',
  deepFloor: '#33421f',
  deepFloorLight: '#4c6032',
  deepFloorDark: '#1c2714',
  sand: '#e2cd97',
  sandLight: '#f3e6bb',
  sandDark: '#c0a46c',
  rock: '#99a3ad',
  rockLight: '#cbd3da',
  rockMid: '#7c8692',
  rockDark: '#505a66',
  rockDeep: '#343d48',
  snow: '#f4f9fc',
  snowShadow: '#d4e3ec',
  stoneTile: '#a5a9ac',
  stoneTileLight: '#d2d6d8',
  stoneTileDark: '#6d7276',
  mortar: '#7c7365',
  roadDirt: '#a08061',
  roadDirtLight: '#c2a07a',
  roadDirtDark: '#6b5238',
  village: '#8f8577',
  villageLight: '#b0a491',
  villageDark: '#5c534a',
  wetlandMud: '#6f7140',
  wetlandMudDark: '#3e4324',
  dryRow: '#9b7a55',
  dryRowDark: '#63482f',
  wetRow: '#5a3d24',
  wetRowDark: '#3a2615',
  wetSheen: '#6ba3bd',
  deadLeaf: '#b9762c'
} as const;

export const Materials = {
  bark: '#6d4a2c',
  barkLight: '#9a7048',
  barkDark: '#3e2817',
  plank: '#c2925e',
  plankLight: '#e0b478',
  plankDark: '#8b6038',
  stone: '#a8aeb6',
  stoneLight: '#d4d9df',
  stoneDark: '#6f7681',
  adobe: '#d7b08a',
  adobeShade: '#bb926b',
  plaster: '#eee3cf',
  plasterShade: '#d3c3aa',
  roofTile: '#b0563a',
  roofTileLight: '#d2795a',
  roofTileDark: '#7a3623',
  roofSlate: '#546170',
  roofSlateLight: '#798899',
  roofSlateDark: '#333d49',
  roofStraw: '#d5ac57',
  roofStrawDark: '#9c7736',
  glass: '#bfe3f0',
  glassDark: '#7fb9cd',
  glassEdge: '#e8f8fd',
  metal: '#9aa6b2',
  metalLight: '#d3dde6',
  metalDark: '#5b6672',
  vest: '#5e4b78',
  denim: '#3f4257',
  merchantPurple: '#b58bb0',
  workerBlue: '#7d94b8',
  canvasCloth: '#e9d9b3',
  canvasClothDark: '#c3ab7d',
  copper: '#c9793f',
  solarCell: '#1f3f72',
  solarCellLight: '#3f69ac',
  solarFrame: '#ccd4da',
  panelBlue: '#3f6fb5',
  leafGreen: '#4e9c4a',
  berry: '#b5345c',
  fruitRed: '#d3402f',
  fruitYellow: '#f2c14e',
  fruitPear: '#e0d06a',
  pumpkin: '#e07a2b',
  grapePurple: '#6b3f86',
  flowerPink: '#e8628a',
  herbViolet: '#9a7fc4',
  carrotOrange: '#e2792b',
  honey: '#e8a828',
  cotton: '#f8f6ef',
  woodPile: '#a9764a',
  hay: '#dcb45f',
  hayLight: '#f0d089',
  hayDark: '#b18a3d',
  compostDark: '#463022',
  water: '#4f9fc4',
  waterDeep: '#2c6d95',
  thatch: '#c9a24f'
} as const;

export const Flesh = {
  skin: '#eab894',
  skinShade: '#c98f6a',
  skinLight: '#f6d5bb',
  hairBrown: '#5b3a22',
  hairDark: '#2f2117',
  hairGrey: '#a9a49b',
  hat: '#dcc078',
  hatBand: '#8b6a3c',
  shirt: '#c85a3c',
  shirtDark: '#983e28',
  shirtLight: '#e0785a',
  pants: '#46608c',
  pantsDark: '#2f4468',
  boots: '#4a3324',
  apron: '#c9b78b',
  vest: '#5e4b78',
  coin: '#e8b53a',
  coinDark: '#a97c1d',
  coinLight: '#fbe08d'
} as const;

export const Feather = {
  white: '#f7f3e8',
  whiteShade: '#dfd6c2',
  cream: '#f0dfae',
  creamShade: '#d2ba7e',
  rust: '#a65c32',
  rustDark: '#7b3f22',
  brown: '#8c6b4a',
  brownDark: '#5c4429',
  speckle: '#3a2c1f',
  black: '#33383f',
  grey: '#9aa1a8',
  greyDark: '#6d747c',
  ink: '#2b3037',
  rose: '#eda7ab',
  roseDark: '#c87b84',
  beak: '#e8a93a',
  beakDark: '#b87c1f',
  comb: '#d3402f',
  wattle: '#c94b38',
  leg: '#dc9a3c',
  goatCoat: '#ded4c1',
  goatDark: '#8c7c63',
  horn: '#b3a184',
  fish: '#7fa3b8',
  fishBelly: '#e4eef3',
  fishDark: '#456677'
} as const;

export const Sky = {
  day: '#79b7d8',
  dayLight: '#c9e6f3',
  dusk: '#e6a06b',
  night: '#1b2b45',
  cloud: '#f4f8fb',
  cloudShade: '#cdd9e4',
  rain: '#a9cfe4',
  snow: '#f8fcff'
} as const;

/** 通用 UI / 反馈色（§40 幽灵框、选中框） */
export const Ui = {
  highlight: '#ffefb0',
  ghostValid: '#7fe3a0',
  ghostInvalid: '#ff6b6b',
  shadow: '#1d2a1e',
  panel: '#2c3440'
} as const;

export const SeasonColors: readonly HexColor[] = [
  SEASON_PALETTES.spring!.grass,
  SEASON_PALETTES.summer!.grass,
  SEASON_PALETTES.autumn!.grass,
  SEASON_PALETTES.winter!.grass
];

const CHANNEL_MAX = 255;
const HEX_RADIX = 16;
const BYTE_MIN = 0;
const BYTE_MAX = 255;

function clampByte(v: number): number {
  return Math.max(BYTE_MIN, Math.min(BYTE_MAX, Math.round(v)));
}

function parseHex(hex: string): { r: number; g: number; b: number; a: number } {
  let body = hex.startsWith('#') ? hex.slice(1) : hex;
  if (body.length === 3) {
    body = body
      .split('')
      .map((c) => c + c)
      .join('');
  }
  const num = body.length === 8 ? Number.parseInt(body.slice(0, 6), HEX_RADIX) : Number.parseInt(body.slice(0, 6), HEX_RADIX);
  if (Number.isNaN(num) || body.length < 6) {
    return { r: 0, g: 0, b: 0, a: 1 };
  }
  const alphaSource = body.length >= 8 ? body.slice(6, 8) : '';
  const a = alphaSource ? clampByte(Number.parseInt(alphaSource, HEX_RADIX)) / CHANNEL_MAX : 1;
  return {
    r: (num >> 16) & BYTE_MAX,
    g: (num >> 8) & BYTE_MAX,
    b: num & BYTE_MAX,
    a
  };
}

function toHex(r: number, g: number, b: number, a: number): HexColor {
  const alpha = a >= 1 ? '' : clampByte(a * CHANNEL_MAX).toString(HEX_RADIX).padStart(2, '0');
  const body = (0x1000000 + (r << 16) + (g << 8) + b).toString(HEX_RADIX).slice(1);
  return `#${body}${alpha}`;
}

/** t=0 取 hexA，t=1 取 hexB；在 sRGB 空间线性插值 */
export function mix(hexA: HexColor, hexB: HexColor, t: number): HexColor {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  const k = Math.max(0, Math.min(1, t));
  return toHex(
    clampByte(a.r + (b.r - a.r) * k),
    clampByte(a.g + (b.g - a.g) * k),
    clampByte(a.b + (b.b - a.b) * k),
    a.a + (b.a - a.a) * k
  );
}

/** amount>0 向暖白提亮，amount<0 向冷暗部压暗；±1 对应 0.5 混合量 */
export function shade(hex: HexColor, amount: number): HexColor {
  return amount >= 0 ? mix(hex, '#fff6df', amount * 0.5) : mix(hex, '#141d29', -amount * 0.5);
}

/** 输出带 alpha 的色值；alpha 为绝对值（1=不透明），与已有 alpha 相乘 */
export function alpha(hex: HexColor, a: number): HexColor {
  const c = parseHex(hex);
  const k = Math.max(0, Math.min(1, a)) * c.a;
  return toHex(c.r, c.g, c.b, k);
}

/** 按光照方向微调：dx/dy 为指向光源的向量，用于同一材料在立面/顶面的明暗差 */
export function lit(hex: HexColor, dx: number, dy: number): HexColor {
  const d = Math.max(0.0001, Math.hypot(dx, dy));
  return shade(hex, ((-dx + -dy) / d) * 0.3);
}

/**
 * 求 setTint 乘数：让 base 色被着色后看起来像 target。
 * 用途：地形贴图烘成夏季色，运行时按季节 tintToward(summerGrass, seasonGrass) 换季。
 */
export function tintToward(base: HexColor, target: HexColor): HexColor {
  const b = parseHex(base);
  const t = parseHex(target);
  const scale = (from: number, to: number): number => clampByte((to / Math.max(1, from)) * CHANNEL_MAX);
  return toHex(scale(b.r, t.r), scale(b.g, t.g), scale(b.b, t.b), 1);
}

export function gradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: ReadonlyArray<readonly [number, HexColor]>
): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color);
  }
  return g;
}

export function radialGradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  r0: number,
  x1: number,
  y1: number,
  r1: number,
  stops: ReadonlyArray<readonly [number, HexColor]>
): CanvasGradient {
  const g = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
  for (const [offset, color] of stops) {
    g.addColorStop(offset, color);
  }
  return g;
}
