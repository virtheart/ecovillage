// AGENTS.md §9 天气 / §34 灾害：天气影响 tile 数值与水体，形成真实反馈链
import { WEATHER_BASE_DURATION_MIN } from '../constants';
import type { EcoMetrics } from '../types';
import { GameEvent, Season, WeatherType } from '../types';
import { emit } from '../events/EventBus';
import { clamp, clamp01, Rng } from '../../utils/math';
import type { World } from '../world/World';
import type { WaterSystem } from './WaterSystem';

type WeatherWeights = readonly [WeatherType, number][];

const SEASON_WEATHER: Record<Season, WeatherWeights> = {
  [Season.Spring]: [
    [WeatherType.Sunny, 0.3],
    [WeatherType.Cloudy, 0.2],
    [WeatherType.LightRain, 0.26],
    [WeatherType.Thunderstorm, 0.09],
    [WeatherType.Windy, 0.1],
    [WeatherType.ColdSnap, 0.05]
  ],
  [Season.Summer]: [
    [WeatherType.Sunny, 0.36],
    [WeatherType.Cloudy, 0.14],
    [WeatherType.LightRain, 0.1],
    [WeatherType.Storm, 0.15],
    [WeatherType.Thunderstorm, 0.1],
    [WeatherType.Drought, 0.15]
  ],
  [Season.Autumn]: [
    [WeatherType.Sunny, 0.25],
    [WeatherType.Cloudy, 0.25],
    [WeatherType.LightRain, 0.2],
    [WeatherType.Windy, 0.2],
    [WeatherType.Storm, 0.06],
    [WeatherType.Thunderstorm, 0.04]
  ],
  [Season.Winter]: [
    [WeatherType.Sunny, 0.2],
    [WeatherType.Cloudy, 0.25],
    [WeatherType.Snow, 0.32],
    [WeatherType.ColdSnap, 0.18],
    [WeatherType.Windy, 0.05]
  ]
};

const SUNLIGHT: Record<WeatherType, number> = {
  [WeatherType.Sunny]: 1,
  [WeatherType.Cloudy]: 0.6,
  [WeatherType.LightRain]: 0.3,
  [WeatherType.Storm]: 0.22,
  [WeatherType.Thunderstorm]: 0.35,
  [WeatherType.Windy]: 0.8,
  [WeatherType.Drought]: 0.95,
  [WeatherType.ColdSnap]: 0.5,
  [WeatherType.Snow]: 0.25
};

const PRECIP_MM_PER_HOUR: Record<WeatherType, number> = {
  [WeatherType.Sunny]: 0,
  [WeatherType.Cloudy]: 0,
  [WeatherType.LightRain]: 0.6,
  [WeatherType.Storm]: 3.2,
  [WeatherType.Thunderstorm]: 2.4,
  [WeatherType.Windy]: 0,
  [WeatherType.Drought]: 0,
  [WeatherType.ColdSnap]: 0.15,
  [WeatherType.Snow]: 0.4
};

const WIND: Record<WeatherType, number> = {
  [WeatherType.Sunny]: 0.2,
  [WeatherType.Cloudy]: 0.3,
  [WeatherType.LightRain]: 0.35,
  [WeatherType.Storm]: 0.75,
  [WeatherType.Thunderstorm]: 0.6,
  [WeatherType.Windy]: 1,
  [WeatherType.Drought]: 0.25,
  [WeatherType.ColdSnap]: 0.5,
  [WeatherType.Snow]: 0.45
};

/** 天气对基础气温的偏移（°C） */
const TEMP_OFFSET: Record<WeatherType, number> = {
  [WeatherType.Sunny]: 2,
  [WeatherType.Cloudy]: 0,
  [WeatherType.LightRain]: -1.5,
  [WeatherType.Storm]: -2.5,
  [WeatherType.Thunderstorm]: -2,
  [WeatherType.Windy]: -0.5,
  [WeatherType.Drought]: 5,
  [WeatherType.ColdSnap]: -10,
  [WeatherType.Snow]: -6
};

const SEASON_GROWTH: Record<Season, number> = {
  [Season.Spring]: 1.15,
  [Season.Summer]: 1,
  [Season.Autumn]: 0.85,
  [Season.Winter]: 0.3
};

/** §34 灾害风险接口：供玩法侧掷灾（病虫害/洪水/火灾/冻害概率 0..1） */
export function disasterRiskTable(season: Season, eco: EcoMetrics): { pest: number; flood: number; fire: number; freeze: number } {
  const seasonPest: Record<Season, number> = { [Season.Spring]: 0.2, [Season.Summer]: 0.32, [Season.Autumn]: 0.15, [Season.Winter]: 0.05 };
  const seasonFire: Record<Season, number> = { [Season.Spring]: 0.1, [Season.Summer]: 0.28, [Season.Autumn]: 0.16, [Season.Winter]: 0.03 };
  const seasonFlood: Record<Season, number> = { [Season.Spring]: 0.16, [Season.Summer]: 0.12, [Season.Autumn]: 0.14, [Season.Winter]: 0.04 };
  const seasonFreeze: Record<Season, number> = { [Season.Spring]: 0.08, [Season.Summer]: 0, [Season.Autumn]: 0.06, [Season.Winter]: 0.4 };
  // 生物多样性是天然虫害缓冲；森林既增燃料载量也保水固土，双向作用
  const pest = seasonPest[season] + (1 - eco.biodiversity) * 0.35 + (1 - eco.soilHealth) * 0.1;
  const fire = seasonFire[season] * (0.5 + eco.forestCover * 0.5) + (1 - eco.waterQuality) * 0.1;
  const flood = seasonFlood[season] + (1 - eco.forestCover) * 0.3 + (1 - eco.soilHealth) * 0.15;
  const freeze = seasonFreeze[season] * (1.2 - eco.soilHealth * 0.4);
  return {
    pest: clamp01(pest),
    flood: clamp01(flood),
    fire: clamp01(fire),
    freeze: clamp01(freeze)
  };
}

interface ActiveRect {
  tx: number;
  ty: number;
  w: number;
  h: number;
}

export class WeatherSystem {
  private readonly world: World;
  private readonly water: WaterSystem;
  private readonly rng: Rng;
  private weather: WeatherType = WeatherType.Sunny;
  private remainingMin = WEATHER_BASE_DURATION_MIN;
  private hourOfDay = 6;
  private hoursSinceRain = 0;
  private consecutiveWetHours = 0;
  private activeRects: ActiveRect[] = [];
  private catchmentTiles = 0;

  constructor(world: World, water: WaterSystem) {
    this.world = world;
    this.water = water;
    // 与种子绑定：同一种子的读档后天气序列可复现（确定性调试友好）
    this.rng = new Rng((world.seed ^ 0x9e3779b9) >>> 0);
    this.refreshActiveArea();
  }

  /** 村庄/农田 Region 是降水主要作用区（等效 §52 的 Active 结算面） */
  refreshActiveArea(): void {
    this.activeRects = this.world
      .regions()
      .filter((r) => r.type === 'village' || r.type === 'farmland' || r.type === 'grassland')
      .map((r) => ({ tx: r.tx, ty: r.ty, w: r.tw, h: r.th }));
    let n = 0;
    for (const rect of this.activeRects) {
      for (const tile of this.world.tilesInRect(rect.tx, rect.ty, rect.w, rect.h)) {
        if (tile.terrainType !== 'river' && tile.terrainType !== 'lake') n++;
      }
    }
    this.catchmentTiles = n;
  }

  /** 由 TimeSystem.onHour 驱动 */
  tickHour(hour: number, season: Season, _day: number, _temperature: number): void {
    this.hourOfDay = hour;
    this.remainingMin -= 60;
    const precip = PRECIP_MM_PER_HOUR[this.weather];
    if (precip > 0) {
      this.hoursSinceRain = 0;
      this.consecutiveWetHours++;
    } else {
      this.hoursSinceRain++;
      this.consecutiveWetHours = 0;
    }
    // 久旱强制降雨：防止干旱状态在随机游走里无限自锁
    const breakDrought = this.hoursSinceRain > 96 && this.weather !== WeatherType.LightRain && this.weather !== WeatherType.Storm;
    if (this.remainingMin <= 0 || breakDrought) {
      this.rollNewWeather(season);
    }
  }

  private rollNewWeather(season: Season): void {
    // 复制内层元组：降级加权不能污染季节常量表
    const table = SEASON_WEATHER[season].map(([w, n]) => [w, n] as [WeatherType, number]);
    // 生态越差越极端：低空气品质推高风暴与干旱权重（§61 反馈）
    const degraded = 1 - this.lastEcoAir;
    if (degraded > 0.4) {
      for (const entry of table) {
        if (entry[0] === WeatherType.Storm || entry[0] === WeatherType.Drought) entry[1] *= 1 + degraded;
      }
    }
    const next = this.rng.weighted(table);
    const durationMul = this.rng.int(1, 3);
    this.weather = next;
    this.remainingMin = WEATHER_BASE_DURATION_MIN * durationMul;
    emit(GameEvent.WeatherChanged, { weather: next, remaining: this.remainingMin, season });
  }

  /** EcologySystem 每日同步空气指标，用于极端天气加权（避免直接 import 造成环） */
  private lastEcoAir = 1;
  feedEcoSignal(airQuality: number): void {
    this.lastEcoAir = clamp01(airQuality);
  }

  current(): WeatherType {
    return this.weather;
  }

  remainingMinutes(): number {
    return this.remainingMin;
  }

  sunlightFactor(): number {
    return SUNLIGHT[this.weather];
  }

  precipitationPerHour(): number {
    return PRECIP_MM_PER_HOUR[this.weather];
  }

  windFactor(): number {
    return WIND[this.weather];
  }

  effectiveTemperature(baseSeasonTemp: number): number {
    // 昼暖夜冷正弦摆动，峰在 14:00
    const diurnal = 5 * Math.sin(((this.hourOfDay - 8) / 24) * Math.PI * 2);
    return clamp(baseSeasonTemp + TEMP_OFFSET[this.weather] + diurnal, -30, 45);
  }

  growthMultiplier(season: Season): number {
    let mult = SEASON_GROWTH[season];
    switch (this.weather) {
      case WeatherType.Drought:
        mult *= 0.5;
        break;
      case WeatherType.ColdSnap:
        mult *= 0.6;
        break;
      case WeatherType.Snow:
        mult *= 0.55;
        break;
      case WeatherType.Storm:
        mult *= 0.8;
        break;
      case WeatherType.LightRain:
        mult *= 1.05;
        break;
      case WeatherType.Sunny:
        mult *= 1.05;
        break;
      default:
        break;
    }
    return mult;
  }

  isFloodRisk(): boolean {
    const heavy = PRECIP_MM_PER_HOUR[this.weather] >= 2.4;
    return (heavy && this.consecutiveWetHours >= 4) || this.water.fillRatio() >= 0.98;
  }

  isDrought(): boolean {
    return this.weather === WeatherType.Drought || this.hoursSinceRain >= 72;
  }

  /**
   * 每小时降水结算（§9）：
   * 降水 -> 土壤增湿 + 蓄水库蓄水；暴雨 -> 水土流失（肥力/生物多样性下降）；
   * 晴/旱 -> 蒸发失湿。
   */
  applyPrecipitation(): void {
    const mm = PRECIP_MM_PER_HOUR[this.weather];
    if (mm > 0) {
      this.water.collectRainfall(mm, this.catchmentTiles);
      const wet = mm >= 2.4;
      for (const rect of this.activeRects) {
        this.world.applySoilDelta(rect.tx, rect.ty, rect.w, rect.h, {
          moisture: mm * (wet ? 0.016 : 0.01),
          // 暴雨冲刷带走有机质，长时间干旱后突雨同样入渗率低
          organicMatter: wet ? -0.004 : 0
        });
        if (wet && this.rng.chance(0.35)) {
          for (const tile of this.world.tilesInRect(rect.tx, rect.ty, rect.w, rect.h)) {
            if (tile.terrainType === 'river' || tile.terrainType === 'lake') continue;
            tile.soil.fertility = clamp01(tile.soil.fertility - 0.01);
            tile.biodiversity = clamp01(tile.biodiversity - 0.008);
          }
        }
      }
    } else {
      const evap = 0.005 * this.sunlightFactor() * (this.weather === WeatherType.Drought ? 2.5 : 1);
      for (const rect of this.activeRects) {
        this.world.applySoilDelta(rect.tx, rect.ty, rect.w, rect.h, { moisture: -evap });
      }
    }
    // 洪水漫溢：库容爆满时把 excess 污水冲进农田
    if (this.isFloodRisk() && this.rng.chance(0.4)) {
      const inflow = Math.min(6, this.water.state.reservoir * 0.08);
      this.water.addWaste(inflow);
      for (const rect of this.activeRects) {
        this.world.applySoilDelta(rect.tx, rect.ty, rect.w, rect.h, { pollution: 0.006, moisture: 0.02 });
      }
    }
  }

  serialize(): { weather: WeatherType; remaining: number } {
    return { weather: this.weather, remaining: this.remainingMin };
  }

  restore(s: { weather: WeatherType; remaining: number }, season: Season): void {
    void season;
    this.weather = s.weather;
    this.remainingMin = s.remaining;
    this.hoursSinceRain = 0;
    this.consecutiveWetHours = 0;
    this.refreshActiveArea();
  }
}
