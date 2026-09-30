import { clamp01 } from '../../utils/math';
import { ECO_WEIGHTS } from '../constants';
import type { ClockState, EcoReport } from '../types';
import type { World } from '../world/World';
import type { TimeSystem } from '../systems/TimeSystem';
import type { WeatherSystem } from '../systems/WeatherSystem';
import type { WaterSystem } from '../systems/WaterSystem';
import type { EcologySystem } from '../systems/EcologySystem';
import type { Definitions, EcoInputs as FacadeEcoInputs, GameState, WeatherFacade, WaterFacade, TimeFacade, EcologyFacade } from '../state/GameState';
import { TerrainType } from '../types';

/**
 * 适配层：世界模拟侧（TimeSystem/WeatherSystem/WaterSystem/EcologySystem）与
 * 玩法侧声明的 facade 接口形状不同，这里做唯一一次翻译，
 * 避免任一侧重构后到处改调用点。
 */

const SUNRISE_HOUR = 6;
const SUNSET_HOUR = 19;

/** 0..1 的日照曲线（正午最强，夜间为 0）；太阳能与光合都走这条线 */
function daylight(hour: number): number {
  if (hour < SUNRISE_HOUR || hour > SUNSET_HOUR) return 0;
  const t = (hour - SUNRISE_HOUR) / (SUNSET_HOUR - SUNRISE_HOUR);
  return Math.sin(t * Math.PI);
}

export function adaptTime(time: TimeSystem): TimeFacade {
  return {
    get clock(): ClockState {
      return time.state;
    }
  };
}

export function adaptWeather(weather: WeatherSystem): WeatherFacade {
  const rainRatio = () => clamp01(weather.precipitationPerHour() / 3.2);
  return {
    sunlight(clock: ClockState): number {
      return clamp01(weather.sunlightFactor() * (0.15 + 0.85 * daylight(clock.hour)));
    },
    wind(): number {
      return clamp01(weather.windFactor());
    },
    rain(): number {
      return rainRatio();
    },
    /** 日平均有效光照：作物日结用（逐时瞬时值给太阳能，两者不能混用） */
    dailySunlight(): number {
      let sum = 0;
      for (let h = 0; h < 24; h++) sum += daylight(h);
      // 归一到晴天正午≈1：日照曲线日均值约 0.42，除以它得到"相对晴天"的日照量
      return clamp01((sum / 24 / 0.42) * weather.sunlightFactor());
    },
    /** 净增益 = 降水补给 - 蒸散；干旱/晴天为负（§9 天气真的改变土壤） */
    moistureGainPerDay(): number {
      const rain = rainRatio();
      const sun = 1 - rain;
      return rain * 0.3 - sun * 0.075;
    },
    evaporationFactor(): number {
      return clamp01(1 - rainRatio());
    }
  };
}

export function adaptWater(water: WaterSystem, world: World): WaterFacade {
  return {
    dailyCycle(state: GameState, weather: WeatherFacade, days: number): void {
      for (let i = 0; i < Math.max(1, Math.round(days)); i++) {
        // 屋顶/蓄水池集雨：村庄与农田面积决定集水能力
        const catchment = world.countTerrain(TerrainType.Village) + world.countTerrain(TerrainType.Farmland);
        water.collectRainfall(weather.rain() * 12, Math.max(8, catchment));
        water.daily();
      }
      state.village.water = { ...water.state };
    },
    buildingCycle(units) {
      return water.dailyBuildingCycle(units);
    },
    /** 只有站在水边或水利建筑旁才取得到水（§19） */
    draw(tx: number, ty: number, amount: number): number {
      const nearWater = world.tilesInRadius(tx, ty, 1.6).some((t) => t.hasWater);
      const nearWell = world.tilesInRadius(tx, ty, 2).some((t) => t.terrainType === TerrainType.Village);
      if (!nearWater && !nearWell) return 0;
      return water.consume(Math.min(amount, 1));
    },
    irrigate(amount: number): number {
      return water.consume(amount);
    },
    quality(): number {
      return water.qualityScore();
    }
  };
}

/**
 * 调度器交出完整的 13 项生态输入；世界侧 EcologySystem 只认 11 项
 * （碳汇与授粉是玩法侧概念），这里补齐翻译并把后两项折进相关指标（§61 蜜蜂链）。
 */
export function adaptEcology(
  ecology: EcologySystem,
  defs: Definitions
): EcologyFacade {
  return {
    recompute(inputs: FacadeEcoInputs): EcoReport {
      let pollution = 0;
      let filters = 0;
      for (const b of inputs.buildingDefs) {
        const def = defs.buildings[b];
        if (!def) continue;
        if (def.category === 'production') pollution += 1;
        filters += def.pollutionFilter ?? 0;
      }
      const report = ecology.recompute({
        world: inputs.world as World,
        animalTotal: inputs.animalTotal,
        buildingDefs: inputs.buildingDefs,
        pollutionSources: Math.max(0, pollution - filters),
        renewableEnergy: inputs.renewableEnergy,
        totalEnergy: inputs.totalEnergy,
        recycledWaste: inputs.recycledWaste,
        totalWaste: inputs.totalWaste,
        harvestedYield: inputs.harvestedYield,
        farmedTiles: inputs.farmedTiles,
        fishStock: inputs.fishStock
      });
      // 授粉与碳汇是玩法侧独有的贡献项，折进产出效率与空气分后重新汇总（§61 蜜蜂链）
      const m = report.metrics;
      m.farmEfficiency = clamp01(m.farmEfficiency * (1 + inputs.pollination));
      m.airQuality = clamp01(m.airQuality + inputs.carbonAbsorbed * 0.0002);
      const keys = Object.keys(ECO_WEIGHTS) as (keyof typeof ECO_WEIGHTS)[];
      report.score =
        Math.round(
          keys.reduce((sum, key) => sum + m[key] * ECO_WEIGHTS[key] * 100, 0) * 10
        ) / 10;
      return report;
    }
  };
}
