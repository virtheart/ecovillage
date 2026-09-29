# automation.md — 自动化与物流

> §31 §32。**当前状态：实现了自动化的"逻辑闭环 MVP 版"（按日结算的抽象设施联动），
> 没有实现传送带/管道/机器人的实体与寻路动画。** 本文区分两者，不要把设计目标读成已完成。

## 1. 已实现（`systems/AutomationSystem.ts`，由 `DayScheduler` 每日调用 `daily(ctx)`）

### 1.1 自动灌溉 `autoIrrigation()`

```
水塔 / 蓄水池（且 powered === true）
   → 覆盖半径 IRRIGATION_RADIUS = 8 tile 内的所有作物
   → 土壤 moisture < 0.55 时向 WaterSystem 申请灌溉量（IRRIGATION_WATER_PER_FIELD = 0.3）
   → 申请成功才真正抬升 tile.soil.moisture 并标记 plant.watered
   → 统计写入 state.bump('auto_irrigated')
```

真实约束：没电（`powered === false`）不灌溉；没水（`irrigate()` 返回 0）不灌溉。
所以"建了水塔但电网撑不住"会直接表现为田旱。

### 1.2 自动喂食 `autoFeedingActive(coop)`

粮仓 `barn` / 仓库 `warehouse` 在畜舍 `FEED_STORAGE_RADIUS = 12` tile 内 → 该舍自动供料，
与 `AnimalSystem` 的取料逻辑（`drawFeed`）联动。玩家不再需要每天手动倒饲料。

### 1.3 自动收集 `autoCollect()`

畜舍产物缓存达到阈值后搬运进**最近的仓库**（`nearestWarehouse`），
受仓库剩余 `storageCapacity` 限制；仓库满则留在舍内（会看得见堆积，不会凭空消失）。

### 1.4 自动收获 `autoHarvest()`

`CONVEYOR_RADIUS = 6` 内的成熟作物由传送带/仓库体系收走，
每仓库每天搬运上限 `AUTO_HARVEST_CAPACITY_PER_WAREHOUSE = 6`（运力是真实瓶颈）。

### 1.5 计量 `automationCount()`

水塔 + 仓库 + 粮仓数量，供幸福度 `workload`（自动化降负担）与成就"自动化大师"使用。

## 2. 依赖关系（自动化不是孤岛）

```
能源科技解锁 → 建水塔/风电/光伏 → EnergySystem 按小时算 powered
                                    ↓
        AutomationSystem 只作用于 powered 的设施
                                    ↓
WaterSystem 蓄水量 → 灌溉是否真的成功
InventoryManager + warehouse.storageCapacity → 收集是否有地方放
ResearchSystem → 自动灌溉/自动喂养/自动清洁 等科技前置
```

## 3. 设计目标（§31 §32）—— **未实现，属第三/第四阶段**

| 目标 | 现状 |
|---|---|
| 管道网络（水塔→水泵→管道→农田逐格连通） | 未实现，目前是"半径覆盖"抽象 |
| 传送带**实体**与物品在带上的移动/合流/分流 | 未实现，目前是半径 + 每日搬运量 |
| 机械臂、机器人、物流机器人的路径与动画 | 未实现 |
| 自动仓库的分区与请求式调度 | 未实现（只有容量上限） |
| 智能电网 / 储能电池优先级调度 | 部分：`EnergySystem.POWER_PRIORITY` 有断电优先序（公共/生态 先于 生产），但没有电网拓扑 |
| AI 控制中心：自动分析农业、控制灌溉、预测天气、安排生产、管理能源、分析生态 | 未实现（`data/technologies.ts` 里 ai 分支节点已定义） |
| 农场→传送带→仓库→加工厂→市场 的全自动产线 | 未实现 |

> 上面这些半径/速率常量目前写在 `AutomationSystem.ts` 顶部并标注了
> "待提升到 constants.ts"（§66 禁止散落魔法数字），接线时应迁入 `constants.ts`。

## 4. 自动化的玩家动机

第一阶段靠体力（每次动作消耗 `stamina`），第二阶段时间不够用（作物要浇水、鸡要喂食、
蛋要捡），第三阶段把这些重复劳动交给设施——腾出的时间与金币用于扩大规模与改善生态。
自动化本身会推高 `energy.consumed`，于是逼玩家去解决能源（§61 的工业化→污染→偿还链条）。
