import type { GameState } from '../state/GameState';

/**
 * 科技门（§30 科技树 / §31 自动化 / §35 研究与解锁）：
 * 全项目唯一回答"这座村庄是否已经研究科技 X"的入口。
 *
 * 为什么落在 core/ 而不是 systems/：本模块只 type-import `state/GameState`，
 * 不 import 任何 system。现有依赖方向是 `core/createCore.ts → systems → state`
 * （`core/Facades.ts` 也只 type-import systems），所以
 * `systems/AutomationSystem → core/TechGate → state/GameState` 不会成环；
 * 反过来若把 TechGate 放进 systems/ 并需要被 core 引用，才会出现环。
 *
 * 这里**不新增第二套锁**。历史现状是：
 * - `data/technologies.ts` 的 `unlocksBuildings` / `unlocksItems` 从来没被当逻辑读；
 * - 建造与配方的可用性走的是建筑/配方自己的反向指针 `unlockTechnology`
 *   （`entities/Building.ts:59`、`engine/SnapshotProjector.ts:131,156`），
 *   UI 的"需要研究「X」"锁理由也来自它。
 * 所以科技在这里只用来门控**能力**（自动化到底跑不跑），
 * 而每个能力的科技 id 与其设施的 `unlockTechnology` 是同一颗科技，两者互相印证。
 */

/**
 * 自动化能力 → 解锁它的科技 id。
 *
 * 逐条对应关系（按代码真正在做的事映射，不是按科技名字面猜）：
 *
 * - irrigation → `auto_irrigation`（agriculture T3）
 *   `AutomationSystem.autoIrrigation` 做的正是该科技描述的"水塔→水泵→管道→农田"。
 *   `buildings.water_tower.unlockTechnology` 也是 `auto_irrigation`，两条锁同源。
 *   门控之所以有效，是因为灌溉水源还包含 `reservoir`（T2 `water_management` 即可建）：
 *   以前建个蓄水池就白捡自动灌溉，现在必须研究到 T3 才开。
 *
 * - feeding → `auto_feeding`（husbandry T3，requires livestock_farming + machinery）
 *   `autoFeedingActive` = 谷仓/仓库在畜舍半径内则远程供料，科技描述就是
 *   "粮仓→传送带→喂食器→鸡舍"。`AnimalSystem` 的自动清洁加速、远程取料、
 *   鱼塘自动投喂三处都读这个谓词，因此全部一并受控。
 *
 * - collection → `conveyor_belt`（industry T4，unlocksItems ['conveyor']）
 *   `autoCollect` 把畜舍产物缓存搬进**最近仓库**，即 §31"农场→仓库"物流段，
 *   属于传送带的搬运职能，不需要机器人。
 *
 * - harvesting → `robotics`（industry T4，描述"自动采收、自动喂养与自动采伐的执行体"）
 *   注意 `data/technologies.ts` 里的 `auto_harvest` 是 **forestry 分支的"自动采伐"**
 *   （requires sustainable_timber，对象是树），而 `autoHarvest` 收的是**作物**，
 *   名字撞车但语义不同，所以按描述取 `robotics`。
 *   `robotics.requires` 含 `conveyor_belt`，于是 §35 的阶梯在物流段是
 *   仓库物流 → 传送带（收集）→ 机器人（收获），逐级点亮、不跳档。
 */
export const AUTOMATION_TECH = {
  irrigation: 'auto_irrigation',
  feeding: 'auto_feeding',
  collection: 'conveyor_belt',
  harvesting: 'robotics'
} as const;

export type AutomationCapability = keyof typeof AUTOMATION_TECH;

/** 能力的人话名字：只用于解锁瞬间的反馈文案，不参与逻辑 */
export const CAPABILITY_NAME: Record<AutomationCapability, string> = {
  irrigation: '自动灌溉',
  feeding: '自动喂养',
  collection: '传送带收集',
  harvesting: '机器人收获'
};

/** 唯一的"有没有这项科技"谓词：其余地方不要再直接读 unlockedTech */
export function hasTech(state: GameState, techId: string): boolean {
  return state.unlockedTech.has(techId);
}

/** 某项自动化能力是否已被科技放行（设施是否通电由 AutomationSystem 自己判） */
export function automationReady(state: GameState, capability: AutomationCapability): boolean {
  return hasTech(state, AUTOMATION_TECH[capability]);
}

/** 反查：这颗科技一落地会打开哪项自动化能力（不是自动化门则 undefined） */
export function capabilityForTech(techId: string): AutomationCapability | undefined {
  for (const [capability, id] of Object.entries(AUTOMATION_TECH) as [AutomationCapability, string][]) {
    if (id === techId) return capability;
  }
  return undefined;
}
