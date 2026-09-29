// AGENTS.md §18 生物多样性 / §33 生态评分：十项 Eco Score 指标全部来自世界真实数据
import { ECO_GRADE_THRESHOLDS, ECO_WEIGHTS } from '../constants';
import { type EcoGrade, type EcoMetrics, type EcoReport, GameEvent, TerrainType } from '../types';
import { emit } from '../events/EventBus';
import { clamp01, round1 } from '../../utils/math';
import type { World } from '../world/World';
import type { WaterSystem } from './WaterSystem';

export interface EcoInputs {
  world: World;
  animalTotal: number;
  buildingDefs: string[];
  pollutionSources: number;
  renewableEnergy: number;
  totalEnergy: number;
  recycledWaste: number;
  totalWaste: number;
  harvestedYield: number;
  farmedTiles: number;
  fishStock: number;
}

function zeroMetrics(): EcoMetrics {
  return {
    airQuality: 0,
    waterQuality: 0,
    soilHealth: 0,
    forestCover: 0,
    biodiversity: 0,
    renewableShare: 0,
    wasteRecycling: 0,
    carbon: 0,
    farmEfficiency: 0,
    resourceCycle: 0
  };
}

function gradeFor(score: number): EcoGrade {
  for (const t of ECO_GRADE_THRESHOLDS) {
    if (score >= t.min) return t.grade;
  }
  return 'D';
}

/**
 * 加权评分。关键约定：尚未建立的子系统（没电网就没有可再生能源占比、没废物就没有回收率）
 * 不能记 0 分，否则原始森林里的开局村庄会被判成 D —— 那与"生态越好分数越高"的语义相反（§33）。
 * 因此这类指标在未适用时从加权中剔除，权重按剩余项归一化。
 */
function scoreOf(metrics: EcoMetrics, applicable: Partial<Record<keyof EcoMetrics, boolean>>): number {
  let sum = 0;
  let weightTotal = 0;
  for (const key of Object.keys(ECO_WEIGHTS) as (keyof EcoMetrics)[]) {
    if (applicable[key] === false) continue;
    weightTotal += ECO_WEIGHTS[key];
    sum += metrics[key] * ECO_WEIGHTS[key] * 100;
  }
  return weightTotal > 0 ? round1(sum / weightTotal) : 0;
}

export class EcologySystem {
  report: EcoReport;
  private readonly world: World;
  private readonly water: WaterSystem | null;
  private lastInputs: EcoInputs | null = null;
  private lastScore = -1;

  /** WaterSystem 可选注入：水质指标优先取真实水循环状态，缺省退化为土壤污染推算 */
  constructor(world: World, water?: WaterSystem) {
    this.world = world;
    this.water = water ?? null;
    this.report = {
      metrics: zeroMetrics(),
      score: 0,
      grade: 'D',
      population: 0,
      animals: 0,
      buildings: 0,
      forestTiles: 0
    };
  }

  setPopulation(population: number): void {
    this.report.population = population;
  }

  recompute(inputs: EcoInputs): EcoReport {
    this.lastInputs = inputs;
    const totalTiles = inputs.world.width * inputs.world.height;
    const forestTiles =
      inputs.world.countTerrain(TerrainType.Forest) + inputs.world.countTerrain(TerrainType.DeepForest);
    const forestCover = totalTiles > 0 ? forestTiles / totalTiles : 0;
    const avgPollution = inputs.world.averageSoil('pollution');
    const avgFertility = inputs.world.averageSoil('fertility');
    const soilHealth = inputs.world.averageSoil('health');
    const renewableShare = inputs.totalEnergy > 0 ? clamp01(inputs.renewableEnergy / inputs.totalEnergy) : 0;
    const wasteRecycling = inputs.totalWaste > 0 ? clamp01(inputs.recycledWaste / inputs.totalWaste) : 0;

    const waterQuality = this.water
      ? this.water.qualityScore()
      : clamp01(1 - avgPollution * 2 - inputs.pollutionSources * 0.03);

    // 森林与可再生能源是空气净化器；工业点源与土壤污染是排放源
    const airQuality = clamp01(
      0.9 - avgPollution * 1.5 - inputs.pollutionSources * 0.04 + forestCover * 0.5 + renewableShare * 0.2
    );

    // 碳收支：森林碳汇抵消工业排放，得分越高越接近碳中和
    const fossilLoad = Math.max(0, inputs.totalEnergy - inputs.renewableEnergy);
    const carbon = clamp01(0.5 + forestCover * 1.2 - inputs.pollutionSources * 0.06 - fossilLoad * 0.03);

    // 生物多样性 = 世界均值 + 动物种群小加成 - 污染压制
    const biodiversity = clamp01(
      inputs.world.averageBiodiversity() + Math.min(0.08, inputs.animalTotal * 0.003) - avgPollution * 0.5
    );

    // 农业效率：单位耕地收获产出归一 + 土壤本底肥力
    const yieldPerTile = inputs.farmedTiles > 0 ? inputs.harvestedYield / inputs.farmedTiles : 0;
    const farmEfficiency = clamp01(Math.min(1, yieldPerTile / 5) * 0.6 + avgFertility * 0.4);

    // 资源循环：废物回收 + 畜便-堆肥-农田环 + 鱼产循环
    const resourceCycle = clamp01(
      wasteRecycling * 0.5 + Math.min(1, inputs.animalTotal / 24) * 0.3 + Math.min(1, inputs.fishStock / 60) * 0.2
    );

    const metrics: EcoMetrics = {
      airQuality,
      waterQuality,
      soilHealth,
      forestCover,
      biodiversity,
      renewableShare,
      wasteRecycling,
      carbon,
      farmEfficiency,
      resourceCycle
    };

    const score = scoreOf(metrics, {
      renewableShare: inputs.totalEnergy > 0,
      wasteRecycling: inputs.totalWaste > 0,
      resourceCycle: inputs.animalTotal > 0 || inputs.totalWaste > 0 || inputs.fishStock > 0,
      farmEfficiency: inputs.farmedTiles > 0
    });

    this.report = {
      metrics,
      score,
      grade: gradeFor(score),
      population: this.report.population,
      animals: inputs.animalTotal,
      buildings: inputs.buildingDefs.length,
      forestTiles
    };

    if (this.lastScore === -1 || Math.abs(score - this.lastScore) >= 0.2) {
      this.lastScore = score;
      emit(GameEvent.EcologyChanged, { score, grade: this.report.grade, metrics });
    }
    return this.report;
  }

  /**
   * 每日连锁反馈（§3 / §61）：
   * 污染扩散进土壤；森林过少 -> 保水能力下降 -> 湿度/生物多样性下滑；
   * 生态良好 -> 微生物缓慢修复肥力。
   */
  daily(): void {
    const inputs = this.lastInputs;
    if (!inputs) return;
    const villageRects = this.world
      .regions()
      .filter((r) => r.type === 'village' || r.type === 'farmland' || r.type === 'industrial');

    if (inputs.pollutionSources > 0) {
      const perDay = Math.min(0.02, 0.002 * inputs.pollutionSources);
      for (const r of villageRects) {
        this.world.applySoilDelta(r.tx, r.ty, r.tw, r.th, { pollution: perDay, microbes: -perDay * 0.5 });
      }
    }

    const forestCover = this.report.metrics.forestCover;
    if (forestCover < 0.2) {
      // 失去森林冠层：蒸渗保水崩塌，草地土壤逐日退化
      for (const r of villageRects) {
        this.world.applySoilDelta(r.tx, r.ty, r.tw, r.th, { moisture: -0.006, organicMatter: -0.003 });
      }
      for (const tile of this.world.tiles) {
        if (tile.terrainType === TerrainType.River || tile.terrainType === TerrainType.Lake) continue;
        tile.biodiversity = clamp01(tile.biodiversity - 0.002);
      }
    } else if (forestCover > 0.4 && this.report.metrics.soilHealth > 0.55) {
      const regen = Math.min(0.004, 0.002 * forestCover);
      for (const r of villageRects) {
        this.world.applySoilDelta(r.tx, r.ty, r.tw, r.th, { fertility: regen, microbes: regen });
      }
    }

    this.recompute(inputs);
  }

  serialize(): EcoMetrics {
    return { ...this.report.metrics };
  }

  restore(m: EcoMetrics): void {
    // 读档时没有"未建立的子系统"信息，按全部指标计入
    const score = scoreOf(m, {});
    this.report = { ...this.report, metrics: { ...m }, score, grade: gradeFor(score) };
    this.lastScore = score;
  }
}
