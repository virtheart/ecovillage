# 2D 可持续生态村庄模拟游戏

## AI Coding Agent 完整开发提示词

你现在需要从零开发一款完整的 **2D 村庄 / 农场 / 生态 / 自动化 / 建造 / 生存模拟游戏**。

这不是一个简单的 Farm Game，而是一款围绕：

> **“从荒地开始，建立一个能够长期可持续发展的生态村庄。”**

设计的 2D Sandbox Simulation Game。

---

# 一、项目核心要求

必须严格使用：

* Phaser `4.2.1`
* TypeScript
* Vite
* HTML5
* CSS
* npm 或 pnpm
* Docker
* Docker Compose
* WebGL 优先，Canvas 作为 fallback

Phaser 版本必须固定：

```json
{
  "dependencies": {
    "phaser": "4.2.1"
  }
}
```

禁止：

* Phaser 3
* Godot
* Unity
* PixiJS 作为主游戏引擎
* React 作为游戏渲染核心
* 使用伪 Phaser API
* 混用 Phaser 3 和 Phaser 4 API

游戏核心逻辑全部使用 TypeScript。

UI 可以使用原生 HTML/CSS + TypeScript。

---

# 二、游戏定位

游戏暂定名称：

# 《生态村 / Eco Village》

英文暂名：

# EcoVillage

核心玩法：

玩家获得一片未经开发的土地。

最开始这里只有：

* 草地
* 树木
* 石头
* 水源
* 野生动物
* 杂草
* 少量可采集资源

玩家需要逐步：

```text
荒地
 ↓
简易营地
 ↓
小农场
 ↓
村庄
 ↓
农业村
 ↓
生态村
 ↓
自动化村庄
 ↓
科技村
 ↓
高度自治生态社区
```

最终目标不是单纯“赚最多的钱”。

而是建立：

> **资源平衡、生态稳定、能源可持续、生产自动化、人口幸福度较高的完整村庄系统。**

---

# 三、核心游戏循环

游戏必须形成完整的：

```text
探索
 ↓
采集
 ↓
规划土地
 ↓
种植
 ↓
养殖
 ↓
生产
 ↓
建造
 ↓
销售
 ↓
获得资金
 ↓
研究科技
 ↓
自动化
 ↓
提升生产效率
 ↓
改善生态
 ↓
扩大村庄
 ↓
解锁高级科技
 ↓
形成完整生态系统
```

但必须避免：

> “资源无限 → 无限建造 → 无限赚钱”

必须存在生态反馈。

例如：

大量砍树：

```text
森林减少
 ↓
野生动物减少
 ↓
土壤质量下降
 ↓
水土流失增加
 ↓
农业效率降低
```

大量使用化肥：

```text
农作物产量增加
 ↓
土壤短期肥力增加
 ↓
长期土壤健康下降
 ↓
河流水质下降
 ↓
鱼类数量下降
```

因此：

> 玩家每一次发展都可能改变整个生态系统。

---

# 四、视觉风格

整体采用：

## Cozy 2D + Hand Painted + Modern Simulation

不要做成传统廉价像素农场游戏。

建议：

* 2D Top-Down / 3/4 View
* 清晰的地块结构
* 柔和自然色彩
* 高质量植物
* 具有层次感的建筑
* 精致动物
* 动态天气
* 动态昼夜
* 季节变化
* 丰富但不杂乱

整体观感：

> “精致现代的独立游戏 + 生态模拟器 + 村庄建造”。

地图应该拥有明显层次：

```text
远景
天空 / 山脉 / 森林

中景
河流 / 湖泊 / 森林 / 山地

近景
农田 / 村庄 / 建筑

前景
树木 / 草 / 动物 / 玩家
```

---

# 五、地图系统

地图必须支持较大的可扩展世界。

不要把整个地图做死。

使用：

```text
World
 ├── Region
 │   ├── Grassland
 │   ├── Forest
 │   ├── River
 │   ├── Lake
 │   ├── Mountain
 │   ├── Swamp
 │   ├── Farmland
 │   ├── Village
 │   └── IndustrialArea
```

每个区域具有：

* 土壤类型
* 水资源
* 生物多样性
* 地形
* 可采集资源
* 可建设区域
* 动物分布
* 植物分布

---

# 六、地块系统

地图以 Tile / Grid 为基础。

每个 Tile 至少记录：

```ts
interface Tile {
  x: number;
  y: number;

  terrainType: TerrainType;

  fertility: number;
  moisture: number;
  temperature: number;

  pollution: number;

  biodiversity: number;

  hasWater: boolean;
  hasBuilding: boolean;
  hasPlant: boolean;
  hasAnimal: boolean;

  reserved: boolean;
}
```

Tile 类型：

```text
Grass
Dirt
Forest
DeepForest
River
Lake
Beach
Mountain
Rock
Wetland
Farmland
Road
Village
```

---

# 七、时间系统

游戏必须拥有完整时间系统：

```text
秒
 ↓
分钟
 ↓
小时
 ↓
天
 ↓
周
 ↓
月
 ↓
季节
 ↓
年份
```

一天包含：

* 清晨
* 上午
* 中午
* 下午
* 傍晚
* 夜晚

时间会影响：

* NPC 行为
* 动物活动
* 植物生长
* 商店营业
* 野生动物
* 发电量
* 玩家行动

---

# 八、四季系统

至少：

```text
春
夏
秋
冬
```

每个季节影响：

* 可种植作物
* 作物成长速度
* 降雨
* 温度
* 水资源
* 动物
* 森林
* 鱼类
* 能源生产
* NPC 活动

例如：

春季：

* 雨水丰富
* 植物快速生长
* 适合播种

夏季：

* 阳光充足
* 太阳能效率高
* 水资源消耗增加

秋季：

* 收获季
* 果树大量结果

冬季：

* 农业效率下降
* 需要温室
* 生物活动减少
* 能源需求增加

---

# 九、天气系统

至少支持：

```text
晴天
多云
小雨
暴雨
雷雨
大风
干旱
寒潮
降雪
```

天气必须影响游戏系统。

例如：

暴雨：

```text
水资源增加
 ↓
农田灌溉需求下降

但

洪水风险增加
 ↓
土壤流失
 ↓
农田受损
```

晴天：

```text
太阳能增加
植物光合作用增强
水分蒸发增加
```

---

# 十、玩家系统

玩家拥有：

* 位置
* 体力
* 饥饿
* 饮水
* 移动速度
* 背包
* 金钱
* 技能
* 科技等级
* 声望

基础技能：

```text
农业
采集
伐木
挖矿
钓鱼
畜牧
建筑
制作
机械
生态
科技
```

技能提升后获得：

* 更高效率
* 新工具
* 新配方
* 新建筑
* 新自动化机器

---

# 十一、农业系统

农业不是简单：

> 挖地 → 播种 → 收获

必须有完整农业模拟。

流程：

```text
开荒
 ↓
翻土
 ↓
改善土壤
 ↓
播种
 ↓
浇水
 ↓
施肥
 ↓
除草
 ↓
防虫
 ↓
生长
 ↓
收获
```

每种作物拥有：

```ts
interface Crop {
  id: string;

  name: string;

  growthDays: number;

  preferredSeason: Season[];

  waterRequirement: number;

  soilRequirement: number;

  temperatureRange: {
    min: number;
    max: number;
  };

  yield: number;

  marketValue: number;
}
```

---

# 十二、作物系统

至少实现：

### 谷物

* 小麦
* 玉米
* 水稻

### 蔬菜

* 胡萝卜
* 土豆
* 番茄
* 白菜
* 南瓜
* 洋葱

### 水果

* 苹果
* 梨
* 草莓
* 葡萄

### 特殊植物

* 棉花
* 茶
* 药草
* 花卉
* 香草

---

# 十三、土壤生态

土壤不能只有一个 Fertility 数值。

至少拆成：

```text
肥力
含水量
有机质
酸碱度
土壤健康
污染
微生物活性
```

玩家可以：

* 堆肥
* 轮作
* 覆盖种植
* 使用有机肥
* 种植绿肥
* 减少化肥
* 建立生态农业

长期良好的农业方式：

```text
土壤健康 ↑
产量 ↑
生态 ↑
```

---

# 十四、畜牧系统

玩家可以养：

## 家禽

* 鸡
* 鸭
* 鹅

## 家畜

* 牛
* 羊
* 猪
* 山羊

## 特殊动物

* 蜜蜂

每个动物拥有：

```text
年龄
健康
饥饿
心情
繁殖
生产能力
寿命
```

例如：

鸡：

```text
鸡
 ↓
吃谷物
 ↓
产蛋
 ↓
鸡粪
 ↓
堆肥
 ↓
农田
 ↓
农作物
 ↓
谷物
 ↓
鸡
```

形成：

> 生态循环。

---

# 十五、动物繁殖

支持：

```text
成年
 ↓
配种
 ↓
怀孕 / 孵化
 ↓
幼崽
 ↓
成长
 ↓
成年
```

可以产生：

* 鸡蛋
* 牛奶
* 羊毛
* 肉
* 蜂蜜
* 羽毛

但动物数量必须受到：

* 空间
* 饲料
* 水
* 环境
* 健康

限制。

---

# 十六、鱼类生态

河流和湖泊具有独立生态系统。

鱼类：

* 鲤鱼
* 鲫鱼
* 鳟鱼
* 鲈鱼
* 虾
* 螃蟹

鱼类受到：

```text
水质
温度
食物
污染
捕捞量
繁殖周期
```

影响。

过度捕捞：

```text
鱼群减少
 ↓
生态失衡
 ↓
捕鱼收益下降
```

玩家可以建立：

> 人工养鱼场。

支持：

* 鱼苗
* 鱼塘
* 饲料
* 增氧
* 水循环
* 自动投喂
* 水质检测

---

# 十七、林业系统

树木不是单纯的装饰。

每棵树可以拥有：

```text
年龄
树种
成长阶段
健康
碳吸收
木材产量
果实
种子
```

树木：

```text
种子
 ↓
树苗
 ↓
幼树
 ↓
成年树
 ↓
老树
 ↓
死亡
 ↓
分解
 ↓
土壤
```

玩家可以：

* 砍树
* 种树
* 建立人工林
* 建立果园
* 建立森林保护区

---

# 十八、生物多样性

这是游戏的核心系统之一。

地图需要模拟：

```text
植物
昆虫
鸟类
鱼类
小型动物
大型动物
微生物
```

例如：

大量农药：

```text
害虫减少
 ↓
昆虫减少
 ↓
鸟类减少
 ↓
生态稳定性下降
```

玩家可以通过：

* 花田
* 生态廊道
* 森林
* 湿地
* 蜂箱
* 水塘

提升：

> Biodiversity。

---

# 十九、水循环系统

村庄拥有：

```text
河流
湖泊
地下水
雨水
水井
水塔
蓄水池
```

玩家可以：

```text
雨水
 ↓
收集
 ↓
蓄水池
 ↓
灌溉
```

高级阶段：

```text
污水
 ↓
污水处理
 ↓
净化
 ↓
农业灌溉
```

---

# 二十、资源循环系统

必须重点设计：

## 有机循环

```text
动物粪便
 ↓
堆肥
 ↓
农田
 ↓
作物
 ↓
动物饲料
 ↓
动物
```

## 木材循环

```text
森林
 ↓
木材
 ↓
建筑
 ↓
木屑
 ↓
堆肥 / 生物质燃料
```

## 水循环

```text
降雨
 ↓
蓄水
 ↓
农业
 ↓
污水
 ↓
净化
 ↓
再次使用
```

---

# 二十一、能源系统

游戏后期必须进入新能源和自动化阶段。

能源：

### 初级

* 木柴
* 木炭

### 中期

* 煤炭
* 柴油
* 发电机

### 绿色能源

* 太阳能
* 风力
* 水力
* 生物质

高级：

* 储能电池
* 智能电网
* 能源管理系统

---

# 二十二、能源管理

每个建筑拥有：

```text
EnergyConsumption
```

例如：

鸡舍：

```text
照明
自动喂食
加热
```

温室：

```text
照明
水泵
温控
```

自动化生产：

```text
机器
传送带
机器人
```

最终形成：

```text
太阳能
 ↓
电池
 ↓
智能电网
 ↓
农场
 ↓
工厂
 ↓
自动化村庄
```

---

# 二十三、建筑系统

建筑分为：

## 住宅

* 玩家小屋
* 木屋
* 石屋
* 住宅
* 公寓

## 农业

* 农田
* 温室
* 谷仓
* 仓库
* 鸡舍
* 鸭舍
* 牛棚
* 羊圈
* 鱼塘

## 生产

* 工作台
* 厨房
* 木工厂
* 石材加工厂
* 食品加工厂
* 纺织厂

## 科技

* 研究站
* 实验室
* 自动化中心
* AI 控制中心

## 公共设施

* 水井
* 水塔
* 学校
* 医疗站
* 商店
* 市场
* 公园

## 生态

* 森林保护区
* 湿地
* 花园
* 生态农场
* 蜂场

---

# 二十四、道路系统

支持：

* 土路
* 石路
* 木路
* 铺装道路

道路可以影响：

```text
移动速度
NPC 路径
运输效率
自动化物流
```

---

# 二十五、NPC 村民系统

村庄逐渐吸引 NPC。

NPC 类型：

* 农民
* 木匠
* 铁匠
* 商人
* 渔民
* 科学家
* 医生
* 教师
* 工程师

每个 NPC：

```text
姓名
职业
年龄
技能
家庭
需求
喜好
工作地点
住宅
日程
```

NPC 每天有自己的活动路线。

例如：

```text
07:00 起床
08:00 前往农场
12:00 午餐
13:00 工作
18:00 回家
20:00 社交
23:00 睡觉
```

---

# 二十六、村庄人口系统

人口增加条件：

```text
住房
食物
水
能源
医疗
幸福度
就业
环境
```

人口减少原因：

```text
食物不足
环境污染
住房不足
疾病
长期失业
```

---

# 二十七、幸福度系统

不要简单做一个数字。

拆成：

```text
Food
Housing
Health
Safety
Nature
Social
Entertainment
Income
Environment
Workload
```

最终计算：

```text
Village Happiness
```

玩家建设生态公园、公共设施、休闲建筑后：

* 居民活动增加
* 社交增加
* 幸福度提升

---

# 二十八、经济系统

玩家可以：

* 市场出售
* 商店购买
* 与 NPC 交易
* 订单系统
* 村庄合同
* 批量订单

动态价格：

```text
供给 ↑
价格 ↓

供给 ↓
价格 ↑
```

但不要做过度复杂的金融系统。

重点是：

> 让生产与需求产生关系。

---

# 二十九、订单系统

例如：

村里的餐厅：

> 需要 50 个番茄。

玩家接单：

```text
种植
 ↓
收获
 ↓
加工
 ↓
交付
 ↓
获得金币
```

高级订单：

> 自动化农场订单

要求：

```text
1000 玉米
500 鸡蛋
200 牛奶
```

可以使用自动化生产完成。

---

# 三十、科技树

科技系统是后期核心。

分成：

### 农业科技

* 自动灌溉
* 温室
* 高效种植
* 智慧农业

### 畜牧科技

* 自动喂养
* 自动清洁
* 动物健康监测

### 林业科技

* 快速育苗
* 森林管理
* 自动采伐

### 能源科技

* 太阳能
* 风力
* 储能
* 智能电网

### 工业科技

* 自动生产线
* 传送带
* 机械臂
* 自动仓库

### AI 科技

最终阶段：

> 智能生态村。

AI 可以：

* 自动分析农业
* 自动控制灌溉
* 自动预测天气
* 自动安排生产
* 自动管理能源
* 自动分析生态

---

# 三十一、自动化系统

自动化必须成为后期的重要玩法。

例如：

## 自动灌溉

```text
水塔
 ↓
水泵
 ↓
管道
 ↓
农田
```

## 自动喂鸡

```text
粮仓
 ↓
传送带
 ↓
自动喂食器
 ↓
鸡舍
```

## 自动物流

```text
农场
 ↓
传送带
 ↓
仓库
 ↓
加工厂
 ↓
市场
```

---

# 三十二、工业物流

支持：

* 传送带
* 管道
* 电网
* 水管
* 自动仓库
* 物流机器人

玩家最终可以打造：

> 全自动生态生产链。

---

# 三十三、生态评分

建立：

# Eco Score

至少包括：

```text
空气质量
水质
土壤健康
森林覆盖
生物多样性
可再生能源比例
废物回收率
碳排放
农业效率
资源循环率
```

玩家可以看到：

```text
生态等级

D
C
B
A
S
```

但不要把它做成唯一胜负条件。

玩家可以自由发展：

```text
农业村
工业村
生态村
科技村
旅游村
混合村
```

---

# 三十四、灾害系统

高级版本加入：

* 干旱
* 洪水
* 火灾
* 暴风雨
* 病虫害
* 动物疾病

但灾害必须能够被玩家通过建设解决。

例如：

```text
森林防火带
 ↓
减少火灾

蓄水池
 ↓
应对干旱

防洪堤
 ↓
减少洪水

生态农业
 ↓
减少虫害
```

---

# 三十五、研究与解锁

科技点来源：

* 完成订单
* 研究
* 探索
* 生态建设
* 建立学校
* 建立实验室

科技树不是一次性全部展示。

应该：

```text
农业
 ↓
先进农业
 ↓
智能农业
 ↓
自动化农业
 ↓
AI Agriculture
```

形成长期成长。

---

# 三十六、探索系统

世界不能只有村庄。

玩家可以探索：

* 森林
* 山地
* 洞穴
* 河流
* 湖泊
* 湿地
* 废弃建筑
* 古老遗迹

探索可以获得：

* 新植物
* 新动物
* 新材料
* 科技资料
* 稀有资源
* 新 NPC
* 新配方

---

# 三十七、制作系统

基础：

```text
木板
石块
工具
围栏
箱子
```

进阶：

```text
机器
发电机
水泵
灌溉设备
```

高级：

```text
机器人
自动化设备
AI 控制设备
```

---

# 三十八、玩家工具

至少：

* 斧头
* 锄头
* 镐
* 水壶
* 鱼竿
* 镰刀
* 铲子

高级：

* 电锯
* 电钻
* 自动工具
* 无人机

---

# 三十九、存档系统

必须实现：

```text
New Game
Load Game
Save Game
Auto Save
```

使用：

```text
LocalStorage / IndexedDB
```

大型存档推荐使用 IndexedDB。

存档包含：

```text
世界状态
时间
季节
地图
建筑
植物
动物
NPC
库存
金钱
科技
生态指标
任务
```

---

# 四十、游戏 UI

UI 不要做成后台管理系统。

必须是：

> 游戏 UI。

建议：

左上：

```text
时间
日期
天气
季节
```

右上：

```text
金币
能源
水资源
生态指数
```

底部：

```text
工具栏
```

点击建筑：

显示：

```text
建筑信息
库存
产量
能源
状态
升级
```

右侧可以提供：

```text
任务
村庄状态
生态信息
```

UI 必须具有现代独立游戏质感。

---

# 四十一、声音系统

需要支持：

## 环境声音

* 鸟鸣
* 风声
* 雨声
* 河流水声
* 森林
* 动物

## 动物声音

* 鸡
* 鸭
* 牛
* 羊
* 猪

## 操作声音

* 砍树
* 挖矿
* 播种
* 收获
* 建造
* 点击

## 音乐

* 白天
* 夜晚
* 春
* 夏
* 秋
* 冬

---

# 四十二、音频素材来源

可以从互联网搜索和下载合法可使用的素材。

优先考虑：

* Colorosse
* 公共领域 / CC0
* 明确允许商业使用的音频资源

Colorosse 当前资源页面采用 CC-BY-4.0 为默认许可，也存在 CC0 素材；使用 CC-BY 素材时必须保存署名信息。

项目中必须建立：

```text
assets/
  audio/
    music/
    ambient/
    animals/
    ui/
    sfx/
```

同时建立：

```text
ASSET_LICENSES.md
```

记录：

```text
资源名称
来源 URL
作者
许可证
是否允许商业使用
是否需要署名
下载日期
```

严禁随便抓取未知版权音乐。

---

# 四十三、AI Image 素材生成系统

游戏美术素材允许使用 GPT Image 2.5 专用接口生成。但是尽可能能使用SVG或者从互联网去找素材来用就找，避免过度消耗生图额度

接口：

```text
https://fast.aifast.top/v1/images/generations
```

支持：

```text
gpt-image-2.5-flare
```

用于：

> 快速生成、大批量生成、实时交互素材。

以及：

```text
gpt-image-2.5-sunburst
```

用于：

> 高精度、美术定稿、多轮编辑、风格锁定。

并发：

```text
2
```

---

# 四十四、非常重要：API Key 安全

绝对禁止：

```text
API Key 写入 Phaser 前端
```

绝对禁止：

```text
VITE_GPT_IMAGE_API_KEY
```

因为 Vite 环境变量会被打包到浏览器端。

正确方式：

```text
Phaser Frontend
       ↓
Local Asset Service / Node API
       ↓
GPT Image API
```

API Key 使用：

```text
GPT_IMAGE_API_KEY
```

通过：

```text
.env
.env.local
Docker secrets
环境变量
```

注入。

源码中禁止出现真实 API Key。

---

# 四十五、AI Asset Generator

项目需要额外提供：

```text
scripts/
  generate-assets.ts
```

功能：

```text
读取 Prompt
 ↓
调用 GPT Image API
 ↓
生成图片
 ↓
保存
 ↓
生成 manifest
```

例如：

```text
assets/generated/
```

目录：

```text
characters/
animals/
buildings/
plants/
terrain/
items/
ui/
environment/
```

生成后生成：

```text
assets.manifest.json
```

记录：

```json
{
  "id": "chicken_white",
  "type": "animal",
  "source": "gpt-image-2.5-flare",
  "prompt": "...",
  "path": "...",
  "createdAt": "..."
}
```

---

# 四十六、游戏素材生成规范

AI 生成素材必须保持统一风格。

需要建立：

```text
ART_STYLE.md
```

定义：

* 色彩
* 光照
* 线条
* 阴影
* 比例
* 视角
* 材质
* 背景透明规则
* Sprite 尺寸
* Animation Frame 规则

例如动物：

```text
鸡
鸭
牛
羊
猪
```

必须保持：

> 同一视觉语言。

建筑：

```text
木屋
石屋
农场
仓库
温室
工厂
```

必须保持：

> 同一世界观。

---

# 四十七、Sprite 与动画

所有需要动态表现的对象必须支持动画：

```text
idle
walk
work
sleep
eat
drink
attack
harvest
build
```

动物至少：

```text
idle
walk
eat
drink
sleep
```

植物：

```text
seed
sprout
growing
mature
harvest
```

---

# 四十八、游戏架构

推荐项目：

```text
src/
├── main.ts
│
├── game/
│   ├── GameConfig.ts
│   ├── Game.ts
│   │
│   ├── scenes/
│   │   ├── BootScene.ts
│   │   ├── PreloadScene.ts
│   │   ├── MainScene.ts
│   │   ├── WorldScene.ts
│   │   └── UIScene.ts
│   │
│   ├── entities/
│   │   ├── Player.ts
│   │   ├── Animal.ts
│   │   ├── NPC.ts
│   │   ├── Plant.ts
│   │   └── Building.ts
│   │
│   ├── systems/
│   │   ├── TimeSystem.ts
│   │   ├── WeatherSystem.ts
│   │   ├── FarmingSystem.ts
│   │   ├── AnimalSystem.ts
│   │   ├── FishingSystem.ts
│   │   ├── ForestrySystem.ts
│   │   ├── EcologySystem.ts
│   │   ├── WaterSystem.ts
│   │   ├── EnergySystem.ts
│   │   ├── EconomySystem.ts
│   │   ├── NPCSystem.ts
│   │   ├── AutomationSystem.ts
│   │   ├── BuildingSystem.ts
│   │   └── SaveSystem.ts
│   │
│   ├── data/
│   │   ├── crops.ts
│   │   ├── animals.ts
│   │   ├── buildings.ts
│   │   ├── items.ts
│   │   ├── recipes.ts
│   │   └── technologies.ts
│   │
│   └── managers/
│       ├── AssetManager.ts
│       ├── AudioManager.ts
│       ├── InventoryManager.ts
│       └── GameStateManager.ts
│
├── ui/
│   ├── HUD.ts
│   ├── InventoryPanel.ts
│   ├── BuildMenu.ts
│   ├── TechnologyPanel.ts
│   ├── EcologyPanel.ts
│   └── VillagePanel.ts
│
└── utils/
```

---

# 四十九、数据驱动

不要把：

```text
植物
动物
建筑
物品
科技
配方
NPC
```

全部硬编码在系统里面。

必须使用：

```ts
interface GameData
```

配合 JSON / TS Data Definition。

例如：

```ts
interface BuildingDefinition {
  id: string;
  name: string;

  width: number;
  height: number;

  cost: ItemCost[];

  energyConsumption: number;

  waterConsumption: number;

  workersRequired: number;

  production?: ProductionDefinition;

  unlockTechnology?: string;
}
```

这样后续可以非常容易扩展内容。

---

# 五十、事件系统

建立：

```ts
EventBus
```

支持：

```text
PLAYER_MOVE
ITEM_COLLECTED
CROP_PLANTED
CROP_GROWN
CROP_HARVESTED

ANIMAL_BORN
ANIMAL_DIED

BUILDING_CREATED
BUILDING_UPGRADED

WEATHER_CHANGED
SEASON_CHANGED

ECOLOGY_CHANGED

TECHNOLOGY_UNLOCKED

QUEST_COMPLETED
```

避免所有系统互相直接依赖。

---

# 五十一、性能设计

地图可能非常大。

因此：

不要每一帧更新所有：

* 植物
* NPC
* 动物
* Tile

采用：

```text
Real-time update
+
Tick simulation
```

例如：

```text
Render Tick
60 FPS

Simulation Tick
1 second

Daily Tick
1 game day

Season Tick
1 season
```

远离玩家区域的 NPC / 动物可以降低更新频率。

---

# 五十二、世界模拟

世界应该分为：

```text
Active Area
Passive Area
```

玩家附近：

```text
完整模拟
```

远处：

```text
低频模拟
```

例如：

玩家在村庄：

森林远处不需要每一帧模拟树木。

只计算：

```text
每天增长
天气影响
生态变化
资源变化
```

---

# 五十三、Docker

项目必须支持：

```bash
docker compose up -d
```

直接启动。

开发模式：

```bash
docker compose -f docker-compose.dev.yml up
```

支持：

```text
Vite HMR
```

生产模式：

```bash
docker compose -f docker-compose.prod.yml up -d
```

使用：

```text
Node Build
 ↓
Nginx
 ↓
Static Game
```

---

# 五十四、Docker 文件

至少：

```text
Dockerfile
docker-compose.yml
docker-compose.dev.yml
docker-compose.prod.yml
.dockerignore
.env.example
```

支持：

```bash
docker compose up --build
```

直接运行。

---

# 五十五、自托管开发体验

整个项目必须做到：

```text
修改 TS
 ↓
保存
 ↓
Vite HMR
 ↓
浏览器自动刷新
```

修改 Docker 配置后：

```bash
docker compose up --build
```

即可重新构建。

不要依赖特殊云服务。

游戏必须：

> 完全可以本地开发 + Docker 自托管部署。

---

# 五十六、启动脚本

必须提供：

```bash
pnpm install
pnpm dev
pnpm build
pnpm preview
```

Docker：

```bash
pnpm docker:dev
pnpm docker:build
pnpm docker:prod
```

---

# 五十七、第一阶段 MVP

不要一开始试图完成所有系统。

首先完成一个：

# Vertical Slice

完整可玩的最小世界。

必须包含：

```text
玩家
 ↓
地图
 ↓
采集木材
 ↓
采集石头
 ↓
开荒
 ↓
种植
 ↓
浇水
 ↓
收获
 ↓
养鸡
 ↓
鸡产蛋
 ↓
建造鸡舍
 ↓
建造房屋
 ↓
出售农产品
 ↓
获得金币
 ↓
扩建村庄
```

同时加入：

```text
昼夜
天气
季节
基础生态值
基础 NPC
保存/读取
```

---

# 五十八、第二阶段

增加：

```text
鸭
牛
羊
猪
鱼塘
森林
果树
温室
水循环
堆肥
能源
市场
订单
更多建筑
```

---

# 五十九、第三阶段

增加：

```text
村民
住宅
职业
幸福度
村庄经济
科技树
自动灌溉
自动喂养
传送带
仓库
电力系统
太阳能
风力
水力
```

---

# 六十、第四阶段

增加：

```text
智能农业
机器人
自动物流
智能电网
AI 生态控制
高级工业
大型村庄
生态城市
```

---

# 六十一、不要做成传统农场游戏

必须特别注意：

本项目不是：

```text
种田
收菜
卖钱
买更多种子
```

这样的简单循环。

而应该强调：

# “生态系统之间的相互影响。”

例如：

玩家建设蜂场。

```text
蜜蜂增加
 ↓
授粉增加
 ↓
果树产量增加
 ↓
水果增加
 ↓
村庄收入增加
```

玩家建立湿地。

```text
湿地
 ↓
水质改善
 ↓
鱼类增加
 ↓
生物多样性增加
 ↓
生态指数上升
```

玩家大量工业化。

```text
工业增加
 ↓
能源需求增加
 ↓
污染增加
 ↓
生态下降
```

然后玩家必须通过：

```text
新能源
污水处理
植树
生态农业
环保科技
```

解决问题。

---

# 六十二、最终目标

游戏最终应该让玩家产生这样的体验：

第一阶段：

> “我要活下来。”

第二阶段：

> “我要建立一个农场。”

第三阶段：

> “我要建立一个村庄。”

第四阶段：

> “我要让这个村庄自动运行。”

第五阶段：

> “我要让资源形成循环。”

第六阶段：

> “我要建立一个真正可持续发展的生态社区。”

---

# 六十三、自由发展

不要设计唯一正确答案。

允许玩家建立：

### 农业型村庄

重点：

```text
农业
畜牧
食品加工
```

### 工业型村庄

重点：

```text
工业
自动化
机械
物流
```

### 生态型村庄

重点：

```text
森林
湿地
新能源
生物多样性
```

### 科技型村庄

重点：

```text
AI
机器人
自动化
智能农业
```

### 综合型村庄

全部发展。

---

# 六十四、游戏胜利条件

不要简单：

> 赚到 1,000,000 金币。

应该支持多个长期目标：

```text
村庄人口达到指定规模
生态指数达到指定水平
建立完整能源体系
实现粮食自给
实现水循环
实现高比例能源自给
建立完整自动化生产链
完成科技树
完成生态村成就
```

玩家可以继续无限经营。

---

# 六十五、成就系统

例如：

```text
第一块农田
第一只鸡
第一棵树
第一座房子
第一位村民

生态守护者
森林保护者
零废弃村庄
能源独立
水循环
自动化大师
智慧村庄
```

---

# 六十六、代码质量要求

必须：

* TypeScript strict
* ESLint
* Prettier
* 清晰命名
* 模块化
* 低耦合
* 数据驱动
* 可扩展

避免：

```text
God Class
巨型 Scene
全局变量污染
硬编码数字
所有逻辑写进 MainScene
```

---

# 六十七、必须提供开发文档

创建：

```text
docs/
├── architecture.md
├── gameplay.md
├── systems.md
├── ecology.md
├── automation.md
├── assets.md
├── audio.md
├── docker.md
├── save-system.md
└── development.md
```

---

# 六十八、AI Agent 的开发要求

你不是只需要生成代码。

你需要：

1. 创建完整项目。
2. 安装 Phaser 4.2.1。
3. 创建 Vite + TypeScript。
4. 创建完整目录结构。
5. 实现第一阶段 Vertical Slice。
6. 创建测试地图。
7. 创建基础游戏循环。
8. 创建基础农业系统。
9. 创建基础动物系统。
10. 创建建筑系统。
11. 创建资源系统。
12. 创建存档系统。
13. 创建 Docker。
14. 创建开发文档。
15. 启动项目并验证。
16. 修复 TypeScript 错误。
17. 修复浏览器运行错误。
18. 确保 `pnpm build` 成功。
19. 确保 Docker 能正常启动。
20. 最终给出运行方法。

---

# 六十九、开发原则

不要为了“功能多”而写大量没有实际逻辑的假 UI。

所有出现的系统必须至少拥有：

```text
数据
 ↓
状态
 ↓
交互
 ↓
反馈
```

例如“养鸡”不能只是 UI 写着：

> 鸡：3只

而应该真的存在：

```text
Chicken Entity
 ↓
饥饿值
 ↓
移动
 ↓
吃食物
 ↓
健康
 ↓
产蛋
 ↓
繁殖
```

---

# 七十、第一版最终验收

打开游戏后必须能够：

```text
进入游戏
 ↓
看到完整地图
 ↓
控制角色移动
 ↓
砍树
 ↓
获得木材
 ↓
挖石头
 ↓
获得石头
 ↓
开荒
 ↓
建立农田
 ↓
播种
 ↓
浇水
 ↓
等待成长
 ↓
收获
 ↓
获得资源
 ↓
建造鸡舍
 ↓
购买鸡
 ↓
鸡移动
 ↓
鸡吃食
 ↓
鸡产蛋
 ↓
玩家收集鸡蛋
 ↓
出售
 ↓
获得金币
 ↓
建造房屋
 ↓
NPC 入住
 ↓
村庄开始发展
```

并且：

```text
天气会变化
昼夜会变化
作物会成长
动物会活动
生态数值会变化
游戏可以保存
游戏可以读取
```

整个项目必须是真正可玩的游戏，而不是 Demo UI。

---

# 七十一、最终产品方向

最终请将项目打造为：

> **一个具有农业、畜牧、渔业、林业、建筑、村民、经济、生态、水循环、能源、工业、自动化、科技树和 AI 智慧管理能力的 2D 开放式生态村庄模拟器。**

核心理念：

# 从一块荒地开始

# 建造一个村庄

# 建立一个生态系统

# 最终让整个村庄自己运转起来

玩家不是单纯经营一个农场。

玩家是在：

> **设计一个完整的生态文明系统。**
