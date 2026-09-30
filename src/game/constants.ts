/** 全局数值常量。系统代码里禁止散落硬编码魔法数字（§66）。 */

// --- 世界 / 网格 ---------------------------------------------------------
export const TILE_SIZE = 32;
export const WORLD_TILE_W = 96;
export const WORLD_TILE_H = 96;
export const WORLD_PIXEL_W = TILE_SIZE * WORLD_TILE_W;
export const WORLD_PIXEL_H = TILE_SIZE * WORLD_TILE_H;

/** 期望可见 tile 数，用于相机 zoom 自适应（移动端更少=更大 sprite） */
export const TARGET_VISIBLE_TILES_LANDSCAPE = 22;
export const TARGET_VISIBLE_TILES_PORTRAIT = 12;
export const CAMERA_ZOOM_MIN = 1;
export const CAMERA_ZOOM_MAX = 3;

/** Active/Passive 模拟分区（§52），以 tile 计 */
export const ACTIVE_RADIUS_TILES = 14;
export const PASSIVE_RADIUS_TILES = 40;

/** 区域网格（§5）：每 Region 的 tile 边长 */
export const REGION_SIZE_TILES = 24;

// --- 时间（§7）----------------------------------------------------------
/** 一个 sim tick 的真实毫秒数 */
export const SIM_TICK_MS = 1000;
/** 一个 sim tick 推进的游戏分钟数（5 分钟/秒 → 1 游戏日 ≈ 4.8 分钟，手机节奏） */
export const GAME_MINUTES_PER_SIM_TICK = 5;
export const MINUTES_PER_DAY = 24 * 60;
export const DAYS_PER_SEASON = 12;
export const SEASONS_PER_YEAR = 4;
/** 玩家每天醒来时刻 */
export const DAY_START_HOUR = 6;
/** 每日结算触发的游戏小时 */
export const DAILY_TICK_HOUR = 6;

// --- 玩家 ---------------------------------------------------------------
export const PLAYER_SPEED = 92;
export const PLAYER_SPEED_FAST = 150;
export const PLAYER_MAX_STAMINA = 100;
export const PLAYER_STAMINA_REGEN_PER_MIN = 0.06;
export const PLAYER_START_GOLD = 250;
export const PLAYER_INVENTORY_SLOTS = 24;
/** 健康上限（§10 玩家状态）。归零不是死亡，是晕倒被抬回家 */
export const PLAYER_MAX_HEALTH = 100;
/** 饥饿或口渴到底时每天扣的健康；两样一起到底额外再扣一份 */
export const HEALTH_DRAIN_PER_NEED_DAY = 9;
/** 吃饱且喝足（并当夜能回家睡）时每天回的健康 */
export const HEALTH_REGEN_PER_DAY = 5;
/** 吃一顿 / 喝一口的即时回血，让"吃东西"不只是解饿 */
export const HEALTH_ON_MEAL = 4;
export const HEALTH_ON_DRINK = 2;
/** 晕倒后被扶回家恢复到的健康值，以及顺手掉在地上的物品组数（可走回原地捡） */
export const COLLAPSE_HEALTH = 32;
export const COLLAPSE_DROP_STACKS = 3;
/** 渴到这个程度（0..1）起，站在水边/井边的主动作就变成"喝水" */
export const DRINK_AT_THIRST = 0.6;
/** 工具可作用的最大距离（tile，自玩家中心） */
export const WORK_RANGE_TILES = 1.8;

// --- 农业 ---------------------------------------------------------------
export const CROP_STRESS_WITHER = 0.85;
export const WATER_CONSUMED_PER_WATERING = 0.12;
export const COMPOST_FERTILITY_GAIN = 0.18;

// --- 畜牧 ---------------------------------------------------------------
export const MANURE_TO_COMPOST_RATIO = 0.5;
export const HUNGER_DAMAGE_THRESHOLD = 0.7;

// --- 生态 / 经济 --------------------------------------------------------
export const PRICE_ELASTICITY = 0.35;
export const PRICE_MIN_MULTIPLIER = 0.45;
export const PRICE_MAX_MULTIPLIER = 2.2;
export const ECO_WEIGHTS = {
  airQuality: 0.1,
  waterQuality: 0.12,
  soilHealth: 0.12,
  forestCover: 0.1,
  biodiversity: 0.14,
  renewableShare: 0.1,
  wasteRecycling: 0.08,
  carbon: 0.08,
  farmEfficiency: 0.08,
  resourceCycle: 0.08
} as const;

export const ECO_GRADE_THRESHOLDS = [
  { grade: 'S', min: 88 },
  { grade: 'A', min: 72 },
  { grade: 'B', min: 55 },
  { grade: 'C', min: 38 },
  { grade: 'D', min: 0 }
] as const;

// --- 科技 / 人口 --------------------------------------------------------
export const TECH_POINT_PER_ORDER = 3;
/** 开局尚无研究站时，耕作本身带来的"观察与试种"科技点间隔（天） */
export const OBSERVE_TECH_DAYS = 4;
export const POPULATION_PER_HOUSE = 2;
/** 每位村民每天需要的食物点数 */
export const FOOD_PER_VILLAGER = 1.2;

// --- 存档 ---------------------------------------------------------------
export const SAVE_VERSION = 3;
/**
 * 低于这个版本的存档不再尝试迁移（直接拒绝，不开新档、也不覆盖）。
 * SAVE_VERSION 从首个发布提交起就是 3，1/2 从未流出去，所以这里等于"只认 3"；
 * 以后字段演进时把旧版本号往下填，并在 SaveSystem 的 MIGRATIONS 里补对应的一级。
 */
export const SAVE_MIN_MIGRATABLE_VERSION = 3;
export const SAVE_DB_NAME = 'ecovillage';
export const SAVE_STORE = 'saves';
export const SAVE_SLOT_AUTO = 'auto';
export const SAVE_SLOT_MAIN = 'slot1';
export const AUTOSAVE_INTERVAL_MS = 60_000;

// --- 天气（§9）---------------------------------------------------------
export const WEATHER_BASE_DURATION_MIN = 180;
export const TEMPERATURE_BY_SEASON = {
  spring: 14,
  summer: 26,
  autumn: 11,
  winter: -3
} as const;
