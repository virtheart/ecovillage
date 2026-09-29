# architecture.md — 架构

> 本文描述**代码里真实存在**的结构。签名级契约（`types.ts` / `ui/contract.ts` /
> `GameCoreAPI.ts`）由 lead 维护，改动需同步本文。

## 1. 分层

```
┌──────────────────────────────────────────────────────────────┐
│ index.html + src/styles/hud.css     DOM 外壳（HUD 不在画布里）│
├──────────────────────────────────────────────────────────────┤
│ src/ui/*  HUD 实现（topbar/toolbar/joystick/actionPad/panels │
│           /toast/render）        —— 只依赖 ui/contract.ts    │
├──────────────────────────────────────────────────────────────┤
│ src/game/scenes/*  Boot / Preload / Main / UI  （Phaser 场景）│
├──────────────────────────────────────────────────────────────┤
│ src/game/GameCoreAPI.ts  ← 唯一的「场景 ↔ 玩法」边界接口      │
│ src/game/engine/*        ← 视图与输入（TileRenderer、相机、   │
│                            粒子、光照、建造幽灵、输入合成）    │
├──────────────────────────────────────────────────────────────┤
│ src/game/systems/*  玩法系统（无 Phaser 依赖，可单测）         │
│ src/game/entities/* 行为实体  src/game/state/GameState 实体集合│
│ src/game/world/*    世界与分区模拟  src/game/data/* 定义表     │
├──────────────────────────────────────────────────────────────┤
│ src/game/art/*  程序化贴图 + 色板 + 规格   src/utils/*  数学   │
│ src/game/systems/SaveSystem  持久化（纯 Node 也可跑）          │
│ src/server/assetProxy + scripts/  宿主侧工具，不进浏览器        │
└──────────────────────────────────────────────────────────────┘
```

依赖方向**严格自上而下**。系统层不许 import 场景/引擎；场景不许直接改系统内部状态，
只能通过 `GameCoreAPI`。UI 层不许 import 任何 System 类，只认 `ui/contract.ts`。

## 2. 入口链路

`src/main.ts`：
1. `installViewportLocks()`（`utils/viewport.ts`）——禁橡皮筋滚动、禁双击缩放、
   用 `--app-h` CSS 变量固化地址栏高度（移动浏览器地址栏收起会造成视口跳变）。
2. `new Phaser.Game(gameConfig)`。
3. `createHUD()` 建 DOM 层，并把 `{game, hud}` 挂到 `window.__ecovillage`
   （MainScene 从这里取 HUD 单例，避免模块级全局变量污染）。

`GameConfig`（`src/game/GameConfig.ts`）：`Phaser.AUTO`（WebGL 优先，失败回落 Canvas）、
`Scale.RESIZE` 画布 1:1 铺满容器、`fps.target 60`、
`render.autoMobileTextures: true`（iOS 纹理压缩）、`batchSize 8192`、
`input.activePointers: 3`（多点触控）。

## 3. 场景

| 场景 | 文件 | 职责 |
|---|---|---|
| Boot | `scenes/BootScene.ts` | 校验 art 规格（`missingKeys()`），程序化生成全部贴图，报进度 |
| Preload | `scenes/PreloadScene.ts` | 加载外部资源（当前无第三方素材，主要为未来 AI 生图/音频留位） |
| Main | `scenes/MainScene.ts` | 建视图、绑 HUD、绑输入、每帧驱动核心与渲染 |
| UI | `scenes/UIScene.ts` | 画布内的浮动反馈层（世界飘字、高亮），与 DOM HUD 并行 |

`SceneKey`（`scenes/SceneKeys.ts`）集中登记场景名。

MainScene 的 `create()` 调 `core.boot()`：**有存档则读档，否则生成新世界**，
返回 `'loaded' | 'new'`，随后建视图、挂 HUD、`scene.launch(UI)`、隐藏启动屏。

## 4. 核心边界：GameCoreAPI

`src/game/GameCoreAPI.ts` 定义 `GameCoreAPI` / `CoreView` / `CoreDefs` / `WorkOutcome`。
组合根在 `src/game/core/createCore.ts`（把各系统装配起来，返回满足该接口的对象）。

- `view: CoreView`：世界、GameState、时钟、天气与强度、时辰、是否夜晚、季节、
  当前工作目标、建造模式、暂停标志——**每帧只读下发给视图**。
- `tick(deltaMs)`：推进模拟（见 §5）。
- 玩家动作：`movePlayer` / `primaryAction` / `selectTool` / `cycleTool` /
  `setBuildMode` / `tryBuildAt` / `tapAt` / `fastForward`。
- 经济科技：`sell` / `sellAll` / `craft` / `acceptOrder` / `deliverOrder` / `research`。
- 存档：`save()` / `load()` / `newGame()`（内部调 `systems/SaveSystem`）。
- 事件：`onEvent(handler)`——核心不 import UI，只发事件，场景层决定播什么音效/飘字。
- 每个操作返回 `WorkOutcome { ok, toast?, popup?, sfx?, animate? }`，
  由 MainScene 的 `report()` 统一转成音效、Toast、世界飘字、玩家动作动画。

> `CoreDefs` 把定义表单向下发给视图，视图因此不需要 import `data/*`。

## 5. Tick 分层（§51）

四条不同频率的线，互不阻塞：

| 层 | 周期 | 位置 | 做什么 |
|---|---|---|---|
| **Render tick** | 60 FPS（`update(time, delta)`） | MainScene | 输入合成、玩家位移、tile/实体重绘、天气粒子、光照、HUD（节流 120ms） |
| **Simulation tick** | `SIM_TICK_MS = 1000ms` 真实时间 | `TimeSystem` 累加器（`accumulatorMs`） | 每次推进 `GAME_MINUTES_PER_SIM_TICK = 2` 游戏分钟；驱动作物生长速率、动物行为、天气剩余、水电能收支的连续量 |
| **Daily tick** | 游戏内每天 `DAILY_TICK_HOUR = 6` 点 | `TimeSystem.onNewDay()` → `GameEvent.DayStarted` | 饲料消耗、产出（蛋/奶/毛）、粪便→堆肥、动物老化、土壤漂移、生态重算、供需→价格、订单期限、成就检查、人口与幸福度 |
| **Season tick** | 每 `DAYS_PER_SEASON = 12` 天，`SEASONS_PER_YEAR = 4` | `GameEvent.SeasonChanged` | 换季色板与 tint、可种作物集合、温度基线（`TEMPERATURE_BY_SEASON`）、发电曲线、NPC 活动 |

时间换算：1 sim tick = 1 秒真实 = 2 游戏分钟 ⇒ 一个游戏日（1440 分钟）= 720 sim tick ≈ **12 分钟真实时间**；
一季 12 日 ≈ 2.4 小时；一年 ≈ 9.6 小时。HUD 数字每 120ms 刷新一次，不逐帧改 DOM。

自动存档 `AUTOSAVE_INTERVAL_MS = 60_000`（真实 60 秒）挂在 render tick 上节流。

## 6. Active / Passive 分区模拟（§52）

`src/game/world/ActiveRegion.ts` 的 `ChunkIndex`（chunk 边长 `REGION_SIZE_TILES = 24`）：

- `activeChunks(ptx, pty)`：与玩家 `ACTIVE_RADIUS_TILES = 14` 半径圆**有交集**的 chunk 集合
  （用矩形到点的最近距离判定，避免逐 tile 遍历）。
  Active 区内的作物、动物、实体每 tick 全量模拟，视图逐帧更新。
- `passiveChunks()` + `advancePassive(n)`：从轮转游标开始的**全量 chunk 顺序表**，
  调用方每个 tick 从头取固定数量处理，再推进游标 —— 把全图 16×16=256 个 chunk 的
  日结算摊到多个 tick 上，避免一次性重算整张图造成掉帧。
  Passive 区只做：每日增长、天气影响、土壤/生态漂移、资源变化，不做逐帧动画。
- `PASSIVE_RADIUS_TILES = 40` 界定"还值得模拟"的远界，之外的区域只在日/季尺度上变动。

`World.applySoilDelta(tx,ty,w,h,delta)` 就是 Passive 批量日结算的写入接口。

## 7. 世界与地块（§5 §6）

- `world/World.ts`：**行优先扁平数组** `tiles[]` 是唯一真相源；
  `indexOf/posOf/inBounds/getTile/tileAt/terrainAt/setTerrain`；
  `isWalkable`（`BLOCKING_TERRAIN` = river/lake/mountain，建筑占格不可走，
  植物/资源可穿行）；`isBuildable`（`BUILDABLE_TERRAIN` = grass/dirt/forest/farmland/beach 且空格）；
  `setOccupancy` 做占位互斥（同格不同 refId 拒绝覆盖），`clearOccupancyRef` 反查清除；
  `regionAt/regions` 提供 §5 的区域网格；`serialize()/load()` 与 `SerializedTile` 紧凑数组互转。
- `world/WorldGenerator.ts`：按 `Rng(seed)` 生成地形、水系、森林、资源节点与区域类型。
  **世界可从种子重建**，存档因此只需要存变化过的量。
- `state/GameState.ts`：全部实体（plants/animals/buildings/resources/npcs/village/eco/
  tech/orders/achievements）的单一持有者，内部用 Map + 位置索引，
  `serialize()` 返回 `Omit<SaveSnapshot,'version'|'savedAt'|'tiles'>` ——
  版本与 tile 由 `SaveSystem` 拼装。

## 8. 事件总线（§50）

`events/EventBus.ts` 复用 `Phaser.Events.EventEmitter` 单例，暴露 `emit/on/once/off`。
系统之间**只通过事件通信**，不互相 import。事件名全部来自 `types.ts` 的 `GameEvent`：

```
player:moved          player:stamina        item:collected       item:sold
crop:planted          crop:watered          crop:grew            crop:harvested
tree:chopped          stone:mined           animal:born          animal:died
animal:produced       building:created      building:upgraded    npc:movedIn
weather:changed       season:changed        time:dayStarted      time:simTick
ecology:changed       technology:unlocked   quest:completed      ui:toast
save:completed        load:completed
```

（共 26 个，与 `types.ts:GameEvent` 一一对应。）

## 9. 移动端优先的自适应（§40）

- **画布**：`Scale.RESIZE` 铺满容器，无黑边；尺寸变化时 `MainScene` 的 `scale.on('resize')`
  重算相机与 HUD 布局（横屏/竖屏）。
- **相机**（`engine/ResponsiveCamera.ts`）：以短边决定 zoom，
  使"逻辑可视 tile 数"落在可读范围——横屏 22 tile、竖屏 12 tile，
  zoom 夹在 `CAMERA_ZOOM_MIN 1 ~ CAMERA_ZOOM_MAX 3`。
  竖屏再按 HUD 的顶/底遮挡高度给相机跟随偏移（deadzone + followOffset），
  避免玩家被面板挡住。`screenToWorld()` 供点击寻路与建造落点。
- **输入**（`engine/InputController.ts` + `ui/joystick.ts` + `ui/actionPad.ts`）：
  每帧合成移动意图，优先级 **摇杆 > 点地寻路 > 键盘**（触屏用户期望即时响应）。
  动作按钮标签随目标上下文变化（"砍树/播种/浇水/收获/放置"），
  触摸目标 ≥44px，HUD 遮挡区的点击不会落到世界（`pointerOverHud` 过滤）。
- **音频**：必须等首次 pointerdown 才 `unlock()`（浏览器自动播放策略）。

## 10. 持久化

`src/game/systems/SaveSystem.ts` —— 详见 [save-system.md](save-system.md)。
要点：IndexedDB 优先（库 `ecovillage` / store `saves`），隐私模式自动降级 localStorage，
payload = 明文头 + 可选 gzip 体，`loadGame` 版本不符或数据损坏一律返回 `null` 不抛。

## 11. 不进了浏览器边界的东西（§44）

`src/server/assetProxy.ts` 与 `scripts/generate-assets.ts` 只在 Node 侧运行。
项目**不使用任何 `VITE_` 前缀环境变量**，因此没有 key 被 Vite 静态替换进 bundle 的可能。

## 12. 红线（所有 agent 共同遵守，§66）

- 不做 God Class / 巨型 Scene：逻辑按系统拆，场景只做装配与驱动。
- 不硬编码内容：作物/动物/建筑/物品/科技/配方/NPC 全部走 `data/*` 定义表（§49）。
- 数值常量集中在 `constants.ts`，系统内禁止散落魔法数字。
- 每个出现的系统必须有 `数据 → 状态 → 交互 → 反馈` 四要素，禁止假 UI。
