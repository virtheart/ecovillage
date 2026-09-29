# systems.md — 系统清单

所有玩法系统都在 `src/game/systems/`，**不 import Phaser 场景**，只依赖
`types.ts` / `constants.ts` / `state/GameState` / `events/EventBus` / `utils/math`。
系统之间不互相直接调用，通过 `GameEvent` 与 `GameState` 通信（§50）。

每日/每小时结算由 `DayScheduler` 统一编排，它把 `GameState + 各系统 + World + defs`
打包成 `DayContext` 传给每个系统的 `daily(ctx)` / `hourly(ctx)`。

## 分层 tick 归属

| 系统 | 驱动频率 | 说明 |
|---|---|---|
| TimeSystem | render → 1s sim tick | 时间累加器与日/季事件源 |
| WeatherSystem | sim tick（`tickHour`） | 天气马尔可夫切换 + 因子输出 |
| FarmingSystem | sim tick（生长速率）+ daily | 农田全链 |
| AnimalSystem / Plant / Building 实体 | active 区每 tick，passive 区 daily | §52 分区 |
| EnergySystem / WaterSystem / CraftingSystem | hourly | 产出/消耗按小时 |
| EcologySystem / EconomySystem / OrderSystem / ResearchSystem / PlayerSystem / AutomationSystem / AchievementSystem | daily | 结算类 |

---

## 1. TimeSystem（§7）
`update(deltaMs)` 累加真实毫秒，每满 `SIM_TICK_MS=1000` 推进 `GAME_MINUTES_PER_SIM_TICK=2`
游戏分钟；跨过 `DAILY_TICK_HOUR=6` 触发 `DayStarted`，换季触发 `SeasonChanged`。
暴露 `minuteOfDay/isNight/isDay/timeOfDay/onDaily/onHour/pause/advance`。
`ClockState` 是存档里的时间唯一真相。

## 2. WeatherSystem（§9）
9 类天气（晴/多云/小雨/暴雨/雷雨/大风/干旱/寒潮/降雪）按季节权重表切换，
持续 `WEATHER_BASE_DURATION_MIN` 浮动。对外输出**可计算的因子**而非仅贴图：
`sunlightFactor()`（光合/光伏）、`precipitationPerHour()`（汇水/土壤水分/洪水风险）、
`windFactor()`（风机/蒸发/授粉）、`effectiveTemperature()`（体感与作物压力）、
`remainingMinutes()`、`refreshActiveArea()`（把天气落到 active 区 tile 的湿度）。
`feedEcoSignal()` 把降水与污染冲稀释分给 EcologySystem。

> `disasterRiskTable(season, eco)` 已实现**风险掷骰表**（pest/flood/fire/freeze，
> 生物多样性是虫害缓冲、森林双向作用），但**灾害事件本身尚未实现**（§34 属后续）。

## 3. FarmingSystem（§11 §12 §13）
`till / plant / water / refillCan / fertilize / weed / pestControl / harvest / compostDaily / daily`。
生长点按 季节 × 土壤 × 温度 × 水分 折算；`GrowthStage` 六阶段与作物 6 帧贴图一一对应；
压力超 `CROP_STRESS_WITHER=0.85` 枯萎；浇水消耗水 `WATER_CONSUMED_PER_WATERING`；
堆肥回补 `COMPOST_FERTILITY_GAIN`；固氮作物回补肥力（轮作）。
`entities/Plant.ts` 持有单株行为。

## 4. AnimalSystem（§14 §15）
`buy / sell / cleanCoop / daily / catchWildFish`。每只动物有年龄、健康、饥饿、心情、
`produceIn`、`gestation`、阶段（juvenile/adult/old）、居所与逻辑坐标。
`entities/Animal.ts` 负责活动：在舍内/院内游走、吃饲料、饮水、排便（进堆肥循环）、
成年后按 `produceEveryDays` 产出（蛋/奶/毛/蜂蜜…）、繁殖受空间/饲料/水/环境/健康约束。
`BuildingSystem.findCoopFor()` 提供畜舍容量校验。

## 5. ForestrySystem（§17）
`chop / plantTree / harvestFruit / daily`。树有 `ageDays`、`stage`
（sapling→young→mature→old→dead）、health、`carbonAbsorb`、产量随树龄变化；
`regenerates` 的树种砍后可再发；果树按季结果（`fruitTrees` 索引）。

## 6. MiningSystem（§36 部分）
`mine()`：石/矿资源节点耐久递减、产出物品、技能经验。洞穴探索未实现。

## 7. BuildingSystem（§23 §24）
`place / remove / upgrade / findCoopFor / addToBuilding / pollinationMultiplier /
insideGreenhouse / pollutionFilterAt`，加 `roadAt / speedMultiplierAt`（道路移速）与 `UTILITY`。
占地互斥走 `World.setOccupancy`；`unlockTechnology` 控制可用列表；
`greenhouse` 让冬季也能种；`pollinationMultiplier` 把蜂场→果园产量真正连起来（§61）；
`pollutionFilterAt` 让湿地/森林保护区抵消工业污染。

## 8. EcologySystem（§18 §33）
`recompute / daily / setPopulation / serialize / restore`。
十项 Eco Score 指标**全部由世界真实数据算出**（不是玩家直接写的数字）。详见 [ecology.md](ecology.md)。

## 9. WaterSystem（§19）
蓄水库容量、`collectRainfall`（按降水×汇水面）、`consume`（灌溉/饮用/工业）、
`addWaste`（畜牧/生活/工业排污）、`treat`（污水处理厂，含污泥损耗 `TREATMENT_LOSS`）、
`qualityScore`、`fillRatio`、`daily`（蒸发 1.5%/日、湿地自净 4%/日）。

## 10. EnergySystem（§21 §22）
`hourly / sourceFor / daily`。生产者（太阳能/风/水力/生物质/燃煤/柴油）按天气与时段出功率，
消费者（鸡舍照明/自动喂食/加热、温室补光/水泵/温控、工厂机器/传送带）按定义扣电；
储能取 `BATTERY_BASE` + 每仓库 `+15` + 电池建筑；
断电按 `POWER_PRIORITY` 保公共/生态先于生产。

## 11. EconomySystem（§28）
`priceOf / sell / sellAll / buy / tradeWithMerchant / daily`。
每日按供需重算价格，弹性与上下限见常量。

## 12. OrderSystem（§29）
`daily / accept / deliver`。按天数与村庄规模生成可接订单（最多 3 张），
交付扣库存、发金币与科技点，逾期失败。

## 13. ResearchSystem（§30 §35）
`canResearch / research / grantPoints / daily`。前置 `requires` 全部解锁才可研究，
逐层展开；科技点来自研究站/实验室/学校每日产出与订单奖励，生态长期良好有加成。

## 14. CraftingSystem（§37）
`canCraft / craft / hourly`。配方按 `station` 限定工作台类别，`craftTimeHours` 计进度。

## 15. PlayerSystem（§10）
`bind / move / useStaminaOrKick / xp / levelOf / eat / drink / selectTool / daily`。
体力、饥饿、饮水按日衰减（0.34/日、0.46/日），吃东西/喝水恢复，技能经验按工具类型累积。

## 16. AutomationSystem（§31 §32）
`autoIrrigation / autoFeedingActive / autoCollect / autoHarvest / automationCount / daily`。
详见 [automation.md](automation.md)。

## 17. AchievementSystem（§65）
`unlocked / check / list`。条件全是对 `GameState` 的真实判定，不做假成就。

## 18. SaveSystem（§39）
持久化与自动存档，见 [save-system.md](save-system.md)。

## 19. 非 systems 但同级的支撑模块

- `world/World.ts`：tile 真相源 + 序列化 + 占位/通行/可建判定 + Passive 批量土壤写入。
- `world/WorldGenerator.ts`：从种子生成地形/水系/森林/区域/资源。
- `world/ActiveRegion.ts`：`ChunkIndex`，Active/Passive 分区与轮转摊销。
- `state/GameState.ts`：全部实体集合 + 位置索引 + 存档结构 + `gameEmit/toast/need` 辅助。
- `managers/InventoryManager.ts`：堆叠、容量、取放、统计。
- `managers/AssetManager.ts`：启动屏与加载进度桥（`reportProgress/hideSplash/showSplashError`），
  贴图烘焙由 `art/TextureFactory.ts:bakeTextures(scene)` 负责。
- `managers/AudioManager.ts`：程序化 WebAudio（见 [audio.md](audio.md)）。
- `entities/*`：Player / Animal / NPC / Plant / Building 的纯函数行为层，被系统调用。
- `engine/*`：`TileRenderer`（视口裁剪）、`EntityView`（y-sort）、`PlayerView`、
  `ResponsiveCamera`、`WeatherFX`、`LightingOverlay`、`BuildGhost`、`TargetSelector`、
  `InputController`、`SnapshotProjector`（GameState → HUDStateSnapshot）。

## 20. 数据表规模（`src/game/data/`，§49）

| 文件 | 条目 |
|---|---|
| `items.ts` | 111 物品 |
| `recipes.ts` | 49 配方 |
| `technologies.ts` | 48 科技（6 分支） |
| `buildings.ts` | 25 建筑（8 类） |
| `crops.ts` | 16 作物 |
| `orders.ts` | 16 订单 |
| `animals.ts` | 9 动物 |
| `resources.ts` | 11 资源节点类型 |
| `tools.ts` | 8 工具 |
| `npcProfiles.ts` | NPC 职业档案 |
| `index.ts` | 聚合与查询助手（按季取作物、按类别取建筑、按分支取科技、起始背包） |
