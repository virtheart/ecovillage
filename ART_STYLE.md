# ART_STYLE.md —《生态村 EcoVillage》美术规范

> AGENTS.md §46 要求的风格锁定文件。
> 本文件是**机器可读**的：`src/game/art/TextureKeys.ts`（key 与命名）、`src/game/art/specs.ts`
> （尺寸/帧数/锚点）、`src/game/art/palette.ts`（色板）三者与本文件一一对应。
> 任何一方改动，其余三方必须同步；AI 生图 prompt 清单 `prompts/assets.prompts.json`
> 里的 `textureKey / frames / anchor / targetPixels` 字段同样以本文件为准。

---

## 0. 当前状态（务必先读）

MVP 阶段**没有使用任何 AI 生成图片或第三方贴图**。全部素材由
`src/game/art/draw/*`（terrain / trees / crops / animals / characters）在运行时用
Canvas 2D 程序化绘制，再由 `AssetManager` 注册成 Phaser 纹理。
这样做的原因：包体小、换季可以即时重着色、移动端加载快，且不产生授权负担。

AI 生成素材是**后续替换项**：按本文件的 key 与帧规则生成 PNG，
放进 `assets/generated/<类别>/`，用 `AssetManager` 的同名 key 覆盖程序化贴图即可，
**玩法代码与渲染代码一行都不用改**（详见 §7）。

整体目标风格：**Cozy 2D + Hand Painted + Modern Simulation**（§4）。
不是廉价像素农场，也不是写实渲染。

---

## 1. 视角与投影

| 项 | 规定 |
|---|---|
| 主视角 | 3/4 俯视（top-down 略斜），不是正交俯视，也不是等距（iso）网格 |
| 地平线 | 画面无真实天空；远景靠 `environment` 类分层背景带（视差）表达 |
| 层次（§4） | 远景 山/林带 → 中景 河/湖/林/田 → 近景 村庄/建筑 → 前景 树/草/动物/玩家 |
| 遮挡排序 | 按脚底 y 值做 y-sort；所有实体锚点为 **bottom-center**（`anchorY = 1`） |
| 光照方向 | 固定：光来自**左上方**，阴影落向右下方；全场不得出现第二光源方向 |
| 地块网格 | 边长 32 逻辑像素的正交网格（`TILE_SIZE = 32`），世界 96×96 tile |

---

## 2. 色彩

唯一来源：`src/game/art/palette.ts`。绘制层**禁止**直接写十六进制字面量。

- **基调**：低饱和自然色 + 明显暖高光 + 偏紫的冷阴影。
- **四季调色板**（`SEASON_PALETTES`，spring / summer / autumn / winter）：
  每季 15 个语义色位（草地 4、树冠 3 + 老枝 1、点缀 1、土壤 2、作物叶 2、水面 3）。
  - 春：嫩绿 `#7cb45f` + 樱花粉点缀 `#f3a6c0`
  - 夏：饱和绿 `#63a54b` + 金黄点缀 `#ffd166`
  - 秋：枯黄绿 `#9aa254` + 橙红 `#cf7a26` / `#d94f2b`
  - 冬：冷雪白 `#d7e2e8` + 青灰枝 `#5a7f74`
- **材质组**（`Materials`）：木（bark/plank）、石（stone/adobe/plaster）、
  屋顶（tile/slate/straw/thatch）、玻璃（glass）、金属（metal/copper/solarCell）、
  作物产物（berry/fruitRed/fruitYellow/fruitPear/honey/cotton/hay/compostDark）。
  同一栋建筑只用一组材质色，不得混用两种屋顶材质。
- **生物组**：`Feather`（禽畜羽毛、喙、冠、腿、鱼）、`Flesh`（人皮肤/发/衣/币）。
- **天空与天气**：`Sky`（day/dusk/night/cloud/rain/snow）。
- **UI/反馈**：`Ui`（highlight `#ffefb0`、ghostValid `#7fe3a0`、ghostInvalid `#ff6b6b`、
  shadow、panel）。反馈色只用于选中框与建造幽灵，不参与场景美术。

派生色的唯一途径：
`shade()`（±0.5 以内向暖白 `#fff6df` / 冷暗 `#141d29` 混合）、`mix()`、`alpha()`、
`lit(dx,dy)`（按面法线微调，用于同一材料的立面/顶面明暗差）、
`tintToward()`（把夏季烘进贴图的地形按季节乘性 tint 换色）。

**禁止**：纯黑 `#000`、纯白 `#fff` 直接入画；高饱和霓虹色；大面积单一色块无纹理。

---

## 3. 线条与阴影

| 项 | 规定 |
|---|---|
| 轮廓 | 统一 **2px** 深棕描边（取当季 `branch` 或 `soilDark` 再 `shade(-0.4)`），只在剪影外缘出现，不在内部铺线 |
| 内部结构线 | 1px、同色系暗部，透明度 ≤ 0.5；用于木板缝、砖缝、叶脉 |
| 体素明暗 | 每个体块 3 层：亮面（顶/左上）、固有色（正面）、暗面（右下）；不得用平涂无体积 |
| 投影 | 用 `fx_shadow` 椭圆贴（48×24，半透明深色），不画在 sprite 本体里；建筑阴影与本体同图 |
| 高光 | 单一左上点光；每 sprite 高光面积 < 15% |
| 抖动/噪点 | 允许低幅度噪点做手绘颗粒感；不得出现规则像素网格图案 |

---

## 4. 比例与尺寸（与 `specs.ts` 完全一致）

| 类别 | 画布尺寸 | 说明 |
|---|---|---|
| 地形 tile | **32×32** | 无透明通道，必须四边无缝；不画投影 |
| 一般实体（作物/角色） | **48×48（ENTITY 基准）** | 3/4 视角允许向上溢出地块；透明背景 |
| 资源节点 | 树 56–64 宽 × 72–84 高；灌木 40×36；石块 32–40；芦苇 32×44 | 树冠高于地块是正常的，靠 bottom 锚点对齐 |
| 动物 | 鸡鸭 36×36、鹅 40×44、牛 56×52、羊 48×44、猪 48×40、山羊 44×48、蜂 20×20、鱼 32×24 | 体量按真实比例缩小，但头/眼放大 1.2×（cozy 感） |
| 建筑 | 宽 = `BuildingDefinition.width × 32`；高 = 屋身像素（见下表） | 单图覆盖整栋，不拆瓦片 |
| UI 图标 | **32×32** | 剪影优先，需在 16px 下仍可辨认 |
| 天气/粒子 | 雨滴 8×24、雪 12×12、落叶粒子 16×16（4 帧） | 极小尺寸，不加描边 |

建筑高度表（屋身像素，取自 `specs.ts:buildingSpecs`）：
hut 80 / house 100 / stoneHouse 112 / coop 76 / barn 104 / greenhouse 92 / warehouse 96 /
well 52 / waterTower 120 / reservoir 72 / compost 60 / workbench 44 / kitchen 76 /
sawmill 100 / market 84 / research 92 / solar 56 / windmill 124 / waterwheel 92 /
fishPond 96 / beeFarm 64 / forestReserve 88 / park 88 / corral 72 / stamp 88。

**尺度一致性检查**：同屏内 1 个村民身高 ≈ 1.5 个 tile；1 只鸡 ≈ 0.6 个 tile；
1 棵成年橡树冠宽 ≈ 2 个 tile。AI 生图必须在同一基准下出图。

---

## 5. 材质表现

- **木**：纵向纹理 + 板缝 + 上亮下暗；新木偏 `plankLight`，老建筑用 `shade(bark,-0.2)`。
- **石/砖**：块状错缝，缝色 `mortar`；顶面 `stoneLight`、立面 `stone`、底面 `stoneDark`。
- **屋顶**：陶瓦 `roofTile` 三档、石板 `roofSlate`、茅草 `roofStraw`/`thatch`（画草束条纹）。
- **玻璃（温室）**：`glass` 半透明 + `glassEdge` 高光条 + `glassDark` 内壁；能看到内部苗床。
- **金属/科技**：`metal`/`metalLight`/`metalDark`，光伏电池 `solarCell` + `solarFrame` 网格。
- **土壤**：`soil`/`soilDark` + 犁沟；浇水后切换 `t_farmlandWet`（带 `wetSheen` 反光）。
- **水**：三层 `waterDark`（深）→ `water`（本）→ `waterLight`（浪脊/泡沫高光）。

---

## 6. 透明背景规则

1. **除 15 张地形 tile 外，全部素材必须 alpha 透明背景。** 不得有白底、棋盘格、纯色底。
2. 不得在透明区留下 1–2px 的抗锯齿"脏边"；边缘须干净，因为贴图会被缩放与 tint。
3. 不得把地面投影烘焙进 sprite（投影是独立 `fx_shadow` 贴图层）。
4. 落地接触线（阴影中心线）必须落在画布**底边**，即 `anchorY = 1`；
   地形与水面特效用 `anchorY = 0.5`，蜂/鱼这类悬浮体也用 0.5。
5. AI 生图统一要求 "flat transparent background (alpha), no ground shadow baked in"，
   导出 PNG-24；若模型不支持真透明，须走抠图后处理，不能直接入素材库。

---

## 7. Sprite 尺寸 / Animation Frame 规则（替换程序化贴图的关键）

### 7.1 命名（`TextureKeys.ts` 顶部注释）

```
<类别前缀>_<名称>[_<帧号>]
```
类别前缀：`t_` 地形、`oak/pine/...` 资源、`crop_` 作物、`animal_` 动物、
`player_` 玩家、`npc_` 村民、`b_` 建筑、`ui_` 图标、`fx_` 特效。
帧号从 1 开始（`frameKey()` 规定 frame 0 就是 key 本身，不加后缀）。

### 7.2 帧数规定

| 对象 | 帧数 | 排列 | 语义 |
|---|---|---|---|
| 地形 | 1 | 单图 | 静态，无缝 |
| 作物（16 种） | **6** | 横向条带，等宽格 | seed → sprout → early → mid → late → mature（对应 `GrowthStage`） |
| 动物（9 类） | **4** | 横向条带 | 0=idle、1=idle 微动、2=walk、3=eat（§47 还要求 drink/sleep，MVP 未实现，见 §9） |
| 玩家 | **4 方向 × 4 帧** | 4 行 × 4 列（`player_walk` 共 16 帧）+ `player_idle` 4 帧（每方向 1 帧） | 行序 down/left/right/up（`PLAYER_FACING`），列序步态 0..3；帧号 = `dir*4 + step`（`playerFrame()`） |
| NPC | **2** | 横向条带 | 0=idle、1=step |
| 树/芦苇/野花等 | 4 | 横向条带 | 同一主体的风摆 4 帧，树干底边必须逐帧对齐 |
| 建筑 | 1（风车/水车 4） | 单图 | 旋转部件才需要多帧 |

### 7.3 帧对齐硬性要求

- 条带内每格**等宽等高**，格与格之间不得有间距或分隔线（导出时 `padding = 0`）。
- 同一 sprite 所有帧的**脚底基线必须落在画布同一条水平线**上，横向重心抖动 ≤ 2px。
- 尺寸必须是 4 的倍数，便于 `autoMobileTextures` 与 mipmap。
- 任何一帧不得包含文字、编号、网格线、水印。

### 7.4 未来用 AI 素材替换的落地方式

1. `prompts/assets.prompts.json` 中每条已声明 `textureKey / frames / anchor / targetPixels`；
   生成结果落 `assets/generated/<outDir>/<id>.png`，并写进 `assets.manifest.json`（§45）。
2. 把条带图按 §7.2 切成帧（Vite 侧可用 TexturePacker / 手工 `textures` + frame 配置），
   在 `AssetManager` 里以**同一个 key** 注册，`specs.ts` 的规格不用改。
3. `art/TextureFactory` 的校验（`missingKeys()`，`BootScene` 启动时跑）保证：
   只要 key 齐全，来源是程序化还是 PNG 对上层完全透明。
4. 换季仍靠 `tintToward()`：地形贴图烘夏季色，运行时按季 tint，
   因此**AI 生成的地形图必须是夏季色调**，不要在图里画秋叶或积雪。

---

## 8. UI 美术（§40）

- HUD 是 DOM 层（`index.html` 的 `#hud-root` + `src/styles/hud.css`），**不进画布**。
- 视觉：深绿玻璃面板 + 暖金强调；圆角 12–16px；1px 高光内描边；投影柔和不外露。
- 字体：系统无衬线；数字用 tabular-nums 防跳动。
- 触控目标 ≥ 44×44px（移动端优先）；工具栏横屏排底部、竖屏可折叠。
- 图标走 `ui_*`（32×32），剪影优先、单色 + 1 个高光色。

---

## 9. 当前 MVP **未实现**的美术项（不要当成已完成）

- 玩家的 `work / harvest / build / sleep` 动画帧（只有 idle + 4 方向 walk）。
- 动物的 `drink / sleep` 帧。
- 作物枯萎（`Withered`）单独帧——现在用降饱和 tint 代替。
- 远景视差带（`environment_forest_edge_backdrop` 只在 prompt 清单里，未生成、未接入）。
- 天气粒子只有雨滴/雪/落叶三种贴图，无雷暴专用闪光贴图（用全屏白闪实现）。
- 灾害相关美术（火、洪水漫溢）完全未开始（§34 属后续阶段）。
