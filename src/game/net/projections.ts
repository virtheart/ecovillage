/**
 * 从"服务端副本"算出 HUD 面板要的那几份投影（M1）。
 *
 * 为什么客户端还要算：`ClientMsg`/`ServerMsg` 里只有 `hud` 一条投影通道，
 * 建造/制作/科技/活畜/商店/设施详情/村民名册这七类**面板列表**压根没有对应的服务端消息。
 * 但它们的输入本地副本里全都有 —— 定义表（静态内容，服务端用的是同一份 data 模块）
 * + worldFull 带来的实体与村庄聚合值。所以这里复用与本地核心**同一批**实现
 * （SnapshotProjector / BuildingSystem.findCoopFor / entities/Building 的容量与造价函数），
 * 而不是再造一套：造两套一定会漂。
 *
 * 边界：这里只读、只算"能不能买 / 要多少钱"的**预览**。点下去之后仍然只是一条 `op` 请求，
 * 结论由服务端的 `outcome` 给。服务端如果改了规则，预览会短暂不准，但不会假成功。
 */
import { PRICE_ELASTICITY, PRICE_MAX_MULTIPLIER, PRICE_MIN_MULTIPLIER, TILE_SIZE } from '../constants';
import {
  isHousingBuilding,
  type BuildingDefinition,
  type BuildingInstance,
  type ItemDefinition
} from '../types';
import type { Definitions, GameState } from '../state/GameState';
import type { World } from '../world/World';
import { clamp, clamp01 } from '../../utils/math';
import { SnapshotProjector } from '../engine/SnapshotProjector';
import type { WorkTarget } from '../engine/TargetSelector';
import { BuildingSystem } from '../systems/BuildingSystem';
import { isOnShift } from '../systems/VillageJobSystem';
import { npcActivity } from '../entities/NPC';
import {
  footprintCells,
  housingSlotsAtLevel,
  maxLevel,
  speciesOccupants,
  upgradeCost,
  upgradeGoldCost
} from '../entities/Building';
import { ANIMALS, BUILDINGS, CROPS, ITEMS, ORDERS, RECIPES, RESOURCE_NODES, TECHNOLOGIES, TOOLS } from '../data';
import { canonicalJob } from '../data/npcProfiles';
import * as Inv from '../managers/InventoryManager';
import type { CoreDefs } from '../GameCoreAPI';
import type {
  AnimalOption,
  BuildOption,
  BuildingInfoView,
  CraftOption,
  HUDStateSnapshot,
  ShopItemOption,
  TechOption,
  VillagerView
} from '../../ui/contract';

/** 静态定义表：客户端与服务端读同一份 data 模块，渲染与预览都用它 */
export const REPLICA_DEFS: CoreDefs = {
  crops: CROPS,
  animals: ANIMALS,
  buildings: BUILDINGS,
  resources: RESOURCE_NODES,
  items: ITEMS,
  recipes: RECIPES,
  technologies: TECHNOLOGIES
};

/** 供 canPlace 这类纯函数复用：定义表 + 订单表，与本地核心 definitions() 同一装配 */
export const REPLICA_DEFINITIONS: Definitions = {
  ...REPLICA_DEFS,
  orders: Object.fromEntries(ORDERS.map((order) => [order.id, order]))
};

const DEFINITIONS = REPLICA_DEFINITIONS;

/** 设施面板的"就近建筑"半径（tile）：与本地核心同一阈值，远处的仓库不该当成身边设施 */
const NEARBY_BUILDING_TILES = 4;
/** 无舍散养要求：身边 4 格内要有水（与 AnimalSystem.buy 同源规则） */
const FREE_RANGE_WATER_TILES = 4;
/** 商店购入比市价贵的那一档（EconomySystem 的私有 BUY_MARKUP，本地核心写的是 1.3） */
const SHOP_BUY_MARKUP = 1.3;

/** 一次投影需要的全部输入，都由 RemoteCore 持有 */
export interface ProjectionInput {
  readonly state: GameState;
  readonly world: World;
  /** 本地当前目标块（点选优先），用于 target 几何 */
  readonly target: WorkTarget;
  /** 服务端最近一次 hud 投影；null = 世界刚下完、第一份 HUD 还在路上 */
  readonly hud: HUDStateSnapshot | null;
  readonly buildMode: string | null;
  readonly paused: boolean;
  readonly lastSavedAt: number;
}

function itemName(id: string): string {
  return ITEMS[id]?.name ?? id;
}

function playerTile(state: GameState): { tx: number; ty: number } {
  return { tx: Math.floor(state.player.px / TILE_SIZE), ty: Math.floor(state.player.py / TILE_SIZE) };
}

/**
 * 实时单价：base × clamp(1 + (需求-供给)×弹性, min, max)。
 * 公式与常量都和 EconomySystem.priceOf 一致（那边是实例方法、要吃 DayContext，
 * 网络模式没有也不需要一套系统上下文）。供给/需求数值本身来自 worldFull，只有服务端有。
 */
function replicaUnitPrice(state: GameState, itemId: string): number {
  const base = (ITEMS[itemId] as ItemDefinition | undefined)?.basePrice;
  if (base === undefined) return 0;
  const supply = state.village.supply[itemId] ?? 0;
  const demand = state.village.demand[itemId] ?? 0;
  const mult = clamp(1 + (demand - supply) * PRICE_ELASTICITY, PRICE_MIN_MULTIPLIER, PRICE_MAX_MULTIPLIER);
  return Math.max(1, Math.round(base * mult));
}

/** 目标格的可钓水域判定：与 TerrainType 的 River/Lake 一致 */
function isFishableTerrain(terrain: string | null): boolean {
  return terrain === 'river' || terrain === 'lake';
}

function targetView(input: ProjectionInput): HUDStateSnapshot['target'] {
  const tile = input.world.getTile(input.target.tx, input.target.ty);
  return {
    tx: input.target.tx,
    ty: input.target.ty,
    terrain: tile?.terrainType ?? null,
    water: isFishableTerrain(tile?.terrainType ?? null),
    inRange: input.target.inRange,
    occupancy: tile?.occupancy?.kind ?? null
  };
}

/** 面板列表用的最小投影器：三类 list 只读 state + 定义表，不碰目标/动作上下文 */
function optionProjector(input: ProjectionInput): SnapshotProjector {
  return new SnapshotProjector({
    state: input.state,
    clock: () => input.state.clock,
    eco: () => input.state.eco,
    wateringCan: () => clamp01(input.state.waterCan),
    energy: () => input.state.village.energy,
    items: ITEMS,
    buildings: BUILDINGS,
    recipes: RECIPES,
    technologies: TECHNOLOGIES,
    contextHint: () => null,
    target: () => null,
    action: () => ({ verb: '动作', enabled: false, reason: null, kind: 'idle' }),
    paused: () => input.paused,
    buildMode: () => input.buildMode,
    lastSavedAt: () => input.lastSavedAt
  });
}

/**
 * HUD 每帧拿到的那份投影。
 *
 * 有服务端 hud 时**整份照抄**（金币、能源、生态、幸福度、动作动词只有服务端知道真相），
 * 只把 `target` 的纯几何部分换成本地即时值：往一块地走的时候"够不够得着、站在哪块"
 * 每帧都在变，等服务端下一份 HUD 会让按钮慢半拍。
 *
 * 没有服务端 hud 时（worldFull 刚到、第一份 HUD 还在路上）用副本投影：数字全部来自
 * 服务端下发的存档，只有动作那一格明确写"等待服务器状态"，不编一个动词出来。
 */
export function replicaSnapshot(input: ProjectionInput): HUDStateSnapshot {
  const projector = optionProjector(input);
  const projected = projector.snapshot();
  const server = input.hud;
  if (!server) return projected;
  return { ...server, target: targetView(input) };
}

export function replicaBuildOptions(input: ProjectionInput): BuildOption[] {
  return optionProjector(input).buildOptions();
}

export function replicaCraftOptions(input: ProjectionInput): CraftOption[] {
  return optionProjector(input).craftOptions();
}

export function replicaTechOptions(input: ProjectionInput): TechOption[] {
  return optionProjector(input).techOptions();
}

/** 活畜报价：买得起 + 有处可放（畜舍有空位，或身边有水可散养） */
export function replicaAnimalOptions(input: ProjectionInput): AnimalOption[] {
  const { state, world } = input;
  const buildings = new BuildingSystem();
  const pt = playerTile(state);
  const freeRangeOk = world.tilesInRadius(pt.tx, pt.ty, FREE_RANGE_WATER_TILES).some((tile) => tile.hasWater);
  const out: AnimalOption[] = [];
  for (const def of Object.values(ANIMALS)) {
    const home = buildings.findCoopFor(state, DEFINITIONS, def.id);
    const affordable = state.player.gold >= def.basePrice;
    const placeable = home !== null || freeRangeOk;
    out.push({
      animalId: def.id,
      name: def.name,
      price: def.basePrice,
      description: `${def.name}：每 ${def.produceEveryDays} 天产 ${itemName(def.product.itemId)}`,
      productLabel: itemName(def.product.itemId),
      affordable,
      homeBuildingId: home?.id ?? null,
      homeLabel: home ? (BUILDINGS[home.defId]?.name ?? home.defId) : null,
      canBuy: affordable && placeable,
      reason: !affordable ? `金币不足（需 ${def.basePrice}）` : !placeable ? `还没有可容纳${def.name}的畜舍` : undefined
    });
  }
  return out;
}

/** 货架：种子 + 工具 + 基础料，价格按副本里的供需现算（§28） */
export function replicaShopOptions(input: ProjectionInput): ShopItemOption[] {
  const state = input.state;
  const stocked = [
    ...Object.values(CROPS).map((crop) => crop.seedItemId),
    // ToolDefinition 没有 itemId 字段（契约缺口）：物品 id 走 camelCase→snake_case 的约定
    ...Object.values(TOOLS).map((tool) => tool.id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)),
    'plank',
    'board',
    'beam',
    'iron',
    'glass',
    'machine_part',
    'circuit',
    'fertilizer',
    'compost'
  ];
  const out: ShopItemOption[] = [];
  for (const itemId of new Set(stocked)) {
    const def = ITEMS[itemId];
    if (!def) continue;
    const price = Math.round(replicaUnitPrice(state, itemId) * SHOP_BUY_MARKUP);
    out.push({
      itemId,
      name: def.name,
      category: def.category,
      price,
      affordable: state.player.gold >= price,
      owned: Inv.count(state, itemId)
    });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.price - b.price);
}

/** 村民名册（§25）：姓名/职业/住所/工作地/此刻在做什么 */
export function replicaVillagers(state: GameState): VillagerView[] {
  const hour = state.clock.hour;
  const placeName = (id: string | null): string | null => {
    if (!id) return null;
    const building = state.buildings.get(id);
    return building ? BUILDINGS[building.defId]?.name ?? building.defId : null;
  };
  return [...state.npcs.values()].map((npc) => ({
    id: npc.id,
    name: npc.name,
    job: canonicalJob(npc.job),
    activity: npcActivity(npc, hour).label,
    homeName: placeName(npc.homeBuildingId),
    workName: placeName(npc.workBuildingId),
    happiness: Math.round(npc.happiness),
    onShift: isOnShift(npc, hour)
  }));
}

/** 畜舍容量：多物种要逐物种报"在册/上限"，只报主物种会让鸭塘里的鹅看不见位置 */
function capacityLabel(
  state: GameState,
  building: BuildingInstance,
  def: BuildingDefinition | undefined,
  slots: { animalId: string; max: number }[]
): string | null {
  if (!def) return null;
  if (slots.length > 0) {
    return slots
      .map((slot) => {
        const label = ITEMS[`live_${slot.animalId}`]?.name ?? ANIMALS[slot.animalId]?.name ?? slot.animalId;
        return `${label} ${speciesOccupants(building, state, slot.animalId)}/${slot.max}`;
      })
      .join('　');
  }
  if (def.storageCapacity) return `库存槽 ${building.inventory.length}/${def.storageCapacity}`;
  if (def.residentCapacity) return `床位 ${building.residents.length}/${def.residentCapacity}`;
  return null;
}

/** 设施详情：等级/用电/用水/工人/在册动物/库存/升级价/可补饲料 */
export function replicaBuildingInfo(state: GameState, building: BuildingInstance): BuildingInfoView {
  const def = BUILDINGS[building.defId];
  const slots = def ? housingSlotsAtLevel(def, building.level) : [];
  const animals = building.animals
    .map((id) => state.animals.get(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a && a.alive))
    .map((a) => ({
      id: a.id,
      animalId: a.defId,
      name: a.name,
      stage: a.stage,
      health: Math.round(a.health * 100),
      hunger: Math.round(a.hunger * 100),
      mood: Math.round(a.mood * 100),
      produceIn: Math.max(0, Math.round(a.produceIn)),
      alive: a.alive
    }));
  const goldNeed = def ? upgradeGoldCost(def, building.level) : 0;
  const materialCost = def ? upgradeCost(def, building.level) : [];
  const filth = state.filth.get(building.id) ?? 0;
  const isCoop = Boolean(def && (def.animalCapacity || def.animalSpecies));
  const feedOptions = isCoop
    ? state.player.inventory
        .filter((stack) => stack.count > 0 && (ITEMS[stack.itemId]?.feedValue ?? 0) > 0)
        .map((stack) => ({
          itemId: stack.itemId,
          label: ITEMS[stack.itemId]?.name ?? stack.itemId,
          owned: stack.count
        }))
        .sort((a, b) => b.owned - a.owned)
    : [];
  return {
    id: building.id,
    defId: building.defId,
    name: `${def?.name ?? building.defId} Lv.${building.level}`,
    description: def?.description ?? '',
    level: building.level,
    powered: building.powered,
    needsPower: (def?.energyConsumption ?? 0) > 0,
    energyUse: def?.energyConsumption ?? 0,
    waterUse: def?.waterConsumption ?? 0,
    workers: def?.workersRequired ?? 0,
    powerSourceLabel: powerSourceLabel(state, building),
    animals,
    stock: building.inventory.map((stack) => ({
      itemId: stack.itemId,
      label: itemName(stack.itemId),
      count: stack.count
    })),
    // 造价取定义表（BuildingSystem.upgrade 收的就是这份）；本地核心那处写死过 120×等级，
    // 服务端权威之后以定义表为准才对得上。
    upgradeCost: [
      ...materialCost.map((cost) => ({
        label: itemName(cost.itemId),
        have: Inv.count(state, cost.itemId),
        need: cost.count
      })),
      ...(goldNeed > 0 ? [{ label: '金币', have: Math.floor(state.player.gold), need: goldNeed }] : [])
    ],
    canUpgrade:
      def !== undefined &&
      building.level < maxLevel() &&
      state.player.gold >= goldNeed &&
      materialCost.every((cost) => Inv.count(state, cost.itemId) >= cost.count),
    refund: (def?.cost ?? []).map((cost) => ({ label: itemName(cost.itemId), count: Math.floor(cost.count * 0.5) })),
    capacityLabel: capacityLabel(state, building, def, slots),
    cleanliness: slots.length > 0 ? Math.round(clamp01(1 - filth) * 100) : null,
    feedOptions
  };
}

function powerSourceLabel(state: GameState, building: BuildingInstance): string | null {
  const sourceId = building.poweredBy[0];
  if (!sourceId) return null;
  const source = state.buildings.get(sourceId);
  return source ? BUILDINGS[source.defId]?.name ?? source.defId : null;
}

/** 站在哪栋建筑旁就报它：目标格优先，其次半径内最近的实体建筑 */
export function replicaNearbyBuildingInfo(
  state: GameState,
  target: WorkTarget
): BuildingInfoView | null {
  const building = state.buildingAt(target.tx, target.ty) ?? nearestBuilding(state, NEARBY_BUILDING_TILES);
  return building ? replicaBuildingInfo(state, building) : null;
}

export function replicaLivestockBuildings(state: GameState): BuildingInfoView[] {
  return [...state.buildings.values()]
    .filter((building) => {
      const def = BUILDINGS[building.defId];
      return def ? isHousingBuilding(def) : false;
    })
    .map((building) => replicaBuildingInfo(state, building));
}

function nearestBuilding(state: GameState, maxTiles: number): BuildingInstance | undefined {
  let best: BuildingInstance | undefined;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const building of state.buildings.values()) {
    const def = BUILDINGS[building.defId];
    // footprint 原点偏置：2×2 的建筑中心不在 (tx,ty)，直接按左上角量距会把隔壁格算错
    const cells = def ? footprintCells(def, building.tx, building.ty) : [{ x: 0, y: 0 }];
    const widths = cells.map((cell) => cell.x);
    const heights = cells.map((cell) => cell.y);
    const cx = (building.tx + (Math.max(...widths) + Math.min(...widths) + 1) / 2) * TILE_SIZE;
    const cy = (building.ty + (Math.max(...heights) + Math.min(...heights) + 1) / 2) * TILE_SIZE;
    const distance = Math.hypot(cx - state.player.px, cy - state.player.py) / TILE_SIZE;
    if (distance > maxTiles) continue;
    if (distance < bestDist) {
      bestDist = distance;
      best = building;
    }
  }
  return best;
}
