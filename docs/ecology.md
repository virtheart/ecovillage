# ecology.md — 生态反馈系统

> 本项目的核心不是"赚最多的钱"，而是**生态系统之间的相互影响**（§61）。
> 实现集中在 `systems/EcologySystem.ts`、`systems/WeatherSystem.ts`、
> `systems/WaterSystem.ts`、`systems/EnergySystem.ts`、`world/World.ts`（土壤与生物多样性落在 tile 上）。

## 1. 设计前提：分数必须来自世界真实数据

`EcoMetrics` 的十项**全部由世界状态推导**，玩家不能直接写：

| 指标 | 真实来源 |
|---|---|
| `airQuality` | 工业/燃煤/柴油污染源数量 vs. 森林与湿地的吸收能力 |
| `waterQuality` | 污水量 / 蓄水库 + 湿地与污水处理的净化速率（`WaterSystem.qualityScore`） |
| `soilHealth` | 全图可耕作 tile 的 `SoilProfile.health` 均值（`World.averageSoil`） |
| `forestCover` | `forest + deepForest` tile 占全图比例（`World.countTerrain`） |
| `biodiversity` | tile 的 `biodiversity` 均值，受花田/湿地/森林/蜂箱/水塘/廊道正向，农药与单一化负向 |
| `renewableShare` | 可再生发电 / 总发电（`village.energy`） |
| `wasteRecycling` | 已回收废物（堆肥/净化）/ 总废物 |
| `carbon` | 树木 `carbonAbsorb` 累计 vs. 排放（工业/砍伐） |
| `farmEfficiency` | 单位耕作地的产出（`harvestedYield / farmedTiles`） |
| `resourceCycle` | 有机循环闭环度（粪便→堆肥→田→饲料→动物） |

## 2. 评分与等级（§33）

```
score = Σ ( clamp01(metric[k]) × ECO_WEIGHTS[k] × 100 )  ÷  Σ (参与项权重)
```

权重（`constants.ts:ECO_WEIGHTS`）：生物多样性 0.14 最高，水质/土壤各 0.12，
空气/森林/可再生各 0.10，回收/碳/农业效率/资源循环各 0.08。四舍五入到 0.1。

等级阈值（`ECO_GRADE_THRESHOLDS`）：

| 等级 | 分数线 |
|---|---|
| **S** | ≥ 88 |
| **A** | ≥ 72 |
| **B** | ≥ 55 |
| **C** | ≥ 38 |
| **D** | ≥ 0 |

**关键约定（源码注释里也写了）**：尚未建立的子系统不能记 0 分。
`renewableShare / wasteRecycling / resourceCycle / farmEfficiency` 这四项在
"还没有电网 / 还没有废物 / 还没有牲畜或渔产 / 还没有耕地"时**从加权中剔除并把权重归一化**。
否则刚开局在原始荒地上建营地的村庄会因为"没有可再生能源占比"被判 D，
与"生态越好分数越高"的语义相反。

同一套折算逻辑在 `systems/SaveSystem.ts:ecoGrade()` 里被复刻了一份
（存档列表摘要需要等级，而 `SaveSnapshot` 里只存 `EcoMetrics`），
两边必须同式——改权重或改阈值时**两处都要改**。

## 3. 反馈链：正反馈（越养越好）

```
建蜂场 → 蜂量↑ → pollinationMultiplier↑ → 果树产量↑ → 水果↑ → 收入↑
建湿地 → 污水自净↑（每日 4%）→ 水质↑ → 鱼类↑ → 生物多样性↑ → Eco Score↑
种森林/保护区 → forestCover↑ → 保水固土 → 土壤流失↓ → soilHealth↑ → 农业↑
                        → carbon 吸收↑ → airQuality↑
堆肥闭环 → 粪便×0.5 → 堆肥 → 肥力 +0.18 → 产量↑ → 不用化肥 → 污染↓ → 微生物↑
轮作固氮作物 → fertilityGain 回补 → 长期肥力不衰减
```

## 4. 反馈链：负反馈（代价会回来）

```
大量砍树
 → forestCover↓ → 野生动物与鸟类减少(biodiversity↓) → 土壤保持力↓
 → 水土流失↑（暴雨时更严重）→ soilHealth↓ → 农业效率↓ → 收入↓

大量使用化肥 / 农药
 → 短期产量↑ → soil.pollution↑、microbes↓ → soilHealth↓
 → 径流污染 → waterQuality↓ → 鱼类 stock↓ → 渔获收益↓
 → 昆虫↓ → 鸟↓ → 生态稳定性↓（虫害缓冲消失 → pest 风险↑）

过度捕捞
 → fishStock↓ → 繁殖周期跟不上 → 捕鱼收益下降

过度工业化
 → 能耗↑ → 化石能源消耗↑ → 污染↑ + carbon↑ → airQuality↓ / waterQuality↓
 → 幸福度(environment/health)↓ → 人口↓
```

## 5. tile 级土壤七维（§13）

`SoilProfile = fertility, moisture, organicMatter, ph, health, pollution, microbes`（全部 0..1）。

```ts
health = clamp01(0.3·fertility + 0.25·organicMatter + 0.25·microbes + 0.14 − 0.55·pollution)
```

Active 区逐 tick 更新；Passive 区用 `World.applySoilDelta(rect, delta)` 批量日结算，
并回算 health。玩家的堆肥/轮作/覆盖种植/有机肥/绿肥/减化肥都作用在这些维度上。

## 6. 水循环（§19）

```
降雨 → collectRainfall(降水 × 汇水面 × 0.02/tile) → 蓄水库
     → 灌溉 / 饮用 / 工业 consume → 污水 addWaste
     → treat（污水处理，污泥损耗 10%）→ 回用灌溉
湿地/森林自净：每日 4%；库面蒸发：每日 1.5%
```

## 7. 生物多样性（§18）

tile 的 `biodiversity` 由地形类型、资源节点（树/灌木/野花/芦苇）、水体、
以及玩家建造的**花园/湿地/森林保护区/蜂场/生态廊道**抬升；
被农药、单一化耕作、砍光森林压低。它同时是**虫害的天然缓冲**：

```
pest 风险 = 季节基线 + (1 − biodiversity) × 0.35 + (1 − soilHealth) × 0.1
```

生态变化会通过 `GameEvent.EcologyChanged`（score 变动 ≥ 0.2 才发，避免刷屏）广播给 HUD 与其他系统。

## 8. 灾害风险（§34 的一半）

`WeatherSystem.disasterRiskTable(season, eco)` 已实现**风险计算**：
`pest / flood / fire / freeze` 四个 0..1 概率，森林既增燃料载量也保水固土（双向）。
**但灾害事件本身（干旱/洪水/火灾/暴风雨/病虫害/动物疾病的实际爆发与损失结算）尚未实现**，
"森林防火带/蓄水池/防洪堤降低灾害"这条设计目标目前只体现在风险数值上。

## 9. 不把生态做成唯一胜负（§33 §62）

Eco Score 只是**反馈仪表**，不是失败条件。玩家可以建成农业村、工业村、生态村、
科技村、旅游村或混合村；走工业路线会付出生态代价，但游戏不会因此判负——
玩家需要自己用新能源、污水处理、植树、生态农业来偿还。
