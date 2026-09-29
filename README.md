# 生态村 EcoVillage

一款 2D 开放式的**生态村庄模拟器**：从一片荒地开始，砍树采石、开荒种地、养鸡盖房，
一步步把它建成资源循环、生态稳定、能自己运转的村庄。

不是"种田→收菜→卖钱"的循环，而是**生态系统之间的相互影响**：
砍光森林 → 野生动物减少 → 土壤流失 → 农业减产；建蜂场 → 授粉增加 → 果园增产 → 收入上升。

技术栈：**Phaser 4.2.1 + TypeScript(strict) + Vite 7**，WebGL 优先（Canvas 自动回落），
DOM 层 HUD，Docker 自托管。需求全文见 [AGENTS.md](AGENTS.md)。

---

## 快速开始

环境要求：Node 22+、pnpm 10+（或 npm）、Docker（可选）。

```bash
pnpm install

# 开发（HMR，改 TS 保存即刷新）
pnpm dev

# 生产构建 + 本地预览
pnpm build
pnpm preview

# 类型检查
pnpm typecheck

# 用 Docker 跑（默认=生产）
docker compose up -d          # 或 pnpm docker:prod
docker compose -f docker-compose.dev.yml up     # 或 pnpm docker:dev（开发 + HMR）
```

> 端口固定 **6001**，且服务监听 **0.0.0.0**（不是只绑 localhost）。

---

## 📱 手机访问（局域网）

开发机/服务器这台 Mac 的局域网地址是 `192.168.31.106`。

1. 手机与电脑连**同一个 Wi-Fi / 同一路由器**。
2. 手机浏览器直接打开：<http://192.168.31.106:6001>
3. 建议 Chrome / Edge（压缩贴图支持最好）；Safari 也可运行，只是没有纹理压缩。
4. 可以"添加到主屏幕"当全屏 App 用（`viewport-fit=cover` + 独立触摸层已适配）。

若打不开，按顺序排查：
- 电脑上的服务是否真的在跑：`curl -I http://127.0.0.1:6001`
- 是否被 macOS 防火墙拦了入站连接（系统设置 → 网络 → 防火墙 → 允许 node/nginx）
- 路由器是否开了"AP 隔离/客户端隔离"（会阻断设备互访）
- IP 是否变了：`ipconfig getifaddr en0`

---

## 操作说明

### PC（键盘 + 鼠标）

| 键 | 作用 |
|---|---|
| `W A S D` / 方向键 | 移动 |
| `空格` | 对当前目标执行主动作（砍/挖/种/浇/收/拾/交谈，随上下文变化） |
| `1`–`9` | 直接切换已解锁工具 |
| `Q` / `R` | 上一个 / 下一个工具 |
| `B` | 进入建造模式 |
| `ESC` | 取消建造 / 关闭面板 |
| `I` `T` `E` `V` `O` | 背包 / 科技 / 生态 / 村庄 / 订单 面板 |
| 鼠标点击地块 | 移动到该处并就地交互 |

### 移动端

- **左下虚拟摇杆**：控制移动，外圈推满 = 奔跑。
- **右下动作键**：主动作；按钮文字会随当前目标变成"砍树 / 播种 / 浇水 / 收获 / 放置…"。
- **点地即走**：直接点世界任意可通行地块，玩家自动寻路过去。
- 底部工具栏点图标换工具；建造模式下动作键变"放置"，旁边出现"取消"。
- 横竖屏自动重排：竖屏视野更小（tile 更大更好点），横屏视野更宽。

---

## 当前 MVP 已实现链路（对照 AGENTS.md §70）

垂直切片（§57）的完整闭环已经打通：

```
进入游戏 → 看到 96×96 程序化生成世界 → 控制角色移动
  → 砍树得木材 / 挖石头得石料 → 锄头开荒成农田
  → 播种 → 浇水 → 随时间成长（6 帧生长阶段）→ 收获入库
  → 造鸡舍 → 买鸡 → 鸡会走动/吃食/下蛋 → 捡鸡蛋
  → 市场出售 → 得金币 → 造房屋
```

同时已在跑的**系统层**（`src/game/systems/`，均有真实数据+状态+交互+反馈，不是假 UI）：

时间（日/季/年、六段时辰）、天气（9 类，影响水分/光照/发电/虫害）、
四季与调色板联动、农业（含土壤七维 §13）、畜牧（鸡鸭鹅牛羊猪山羊蜂鱼，含产出/繁殖/粪便）、
林业（树龄/成长阶段/碳吸收）、采集挖矿、建造与道路、生态指标与 Eco Score 分级（D–S）、
水循环、能源收支、经济动态价格、订单、制作、科技树与解锁、成就、
Active/Passive 分区模拟、IndexedDB 存档 + 自动存档、程序化 WebAudio 音效。

数据规模（`src/game/data/`，全部数据驱动 §49）：
16 种作物、9 类动物、25 种建筑、111 种物品、49 条配方、48 项科技、16 张订单、8 件工具。

表现层：昼夜光照叠层、天气粒子（雨/雪/落叶/雷闪）、建造幽灵框、y-sort 实体视图、
自适应相机、DOM HUD（顶栏/工具栏/面板/飘字）、虚拟摇杆与动作板。

**会变化的东西**：天气会变、昼夜会变、作物会长、动物会活动、生态数值会随你的行为漂移，
存档可写可读（自动存档每 60 秒）。

---

## 尚未实现（不要当成已完成）

按 §58–§60 分阶段，当前**只完成第一阶段垂直切片**，以下明确还没做：

**第二阶段（§58）部分未完成**：鱼塘的完整养殖链（鱼苗/投喂/增氧/水质）、
人工养鱼场与捕捞压力模拟、污水→处理→回用的闭环。

**第三阶段（§59）**：村民日程与真实寻路上班（NPC 目前只有入住/工作绑定与基础属性，
没有 §25 的 07:00 起床→08:00 农场 的时间表驱动）、十维幸福度对人口增减的完整反馈、
村庄级经济与雇佣、太阳能/风力/水力接入智能电网。

**第四阶段（§60）**：自动灌溉/自动喂料的实体设备、传送带与物流机器人、
自动仓库、AI 生态管理（数据与科技节点已定义，实体行为未实现）。

**其他**：灾害系统（§34 干旱/洪水/火灾/病虫害/动物疾病）未实现；
洞穴/遗迹探索（§36）未实现；音频第三方素材未接入（现为程序化合成，见 §42 与 `ASSET_LICENSES.md`）；
AI 生图素材未实际生成（管线已就绪，见 `assets` 文档）。

---

## 项目结构

```
src/
  main.ts                    入口：移动端适配 → Phaser → DOM HUD
  game/
    GameConfig.ts            Phaser 配置（RESIZE 自适应、WebGL 优先）
    types.ts                 全局类型契约（所有模块共用，勿改签名）
    constants.ts             数值常量（禁止在系统里散落魔法数字）
    GameCoreAPI.ts           场景层与玩法核心的唯一边界
    scenes/                  Boot / Preload / Main / UI
    world/                   World（tile 真相源）、WorldGenerator、ActiveRegion（分区模拟）
    systems/                 时间/天气/农业/畜牧/林业/生态/水/能/经济/NPC/自动化/存档…
    entities/                Player / Animal / NPC / Plant / Building 的行为实体
    engine/                  渲染与输入：TileRenderer、ResponsiveCamera、WeatherFX、摇杆桥…
    art/                     TextureKeys + 规格 + 色板 + 程序化绘制 draw/*
    data/                    作物/动物/建筑/物品/配方/科技/订单（数据驱动）
    managers/                Asset / Audio / Inventory
    state/                   GameState：全部实体的单一持有者 + 存档结构
  ui/                        DOM HUD（contract 是与核心的唯一接口）
  utils/                     math（Rng/clamp/uid）、viewport（移动端适配）
  server/assetProxy.ts       只监听 127.0.0.1 的生图代理（key 不进浏览器）
scripts/generate-assets.ts   AI 素材生成 CLI（§45）
prompts/assets.prompts.json  生图 prompt 清单
docs/                        架构/玩法/系统/生态/自动化/素材/音频/Docker/存档/开发
```

详细文档：[architecture](docs/architecture.md) ·
[gameplay](docs/gameplay.md) · [systems](docs/systems.md) · [ecology](docs/ecology.md) ·
[automation](docs/automation.md) · [assets](docs/assets.md) · [audio](docs/audio.md) ·
[docker](docs/docker.md) · [save-system](docs/save-system.md) · [development](docs/development.md)
· [ART_STYLE.md](ART_STYLE.md) · [ASSET_LICENSES.md](ASSET_LICENSES.md)

---

## 素材生成（可选，不配 key 也能玩）

```bash
cp .env.example .env          # 填入 GPT_IMAGE_API_KEY=...
pnpm assets:generate --dry-run                    # 不联网、不花额度，只建目录与 manifest 骨架
pnpm assets:generate -- --model sunburst          # 高精度定稿
pnpm assets:generate -- --only animal_chicken_4frames
```

API key **只从 Node 侧环境变量读取**，经只监听 `127.0.0.1:6002` 的本机代理转发；
前端产物里不存在任何 key（§44）。规范见 [docs/assets.md](docs/assets.md)。

---

## 许可与素材

项目当前**不含任何第三方音频/图片素材**：贴图运行时程序化绘制，音效 WebAudio 实时合成。
引入任何第三方资源必须先在 [ASSET_LICENSES.md](ASSET_LICENSES.md) 逐条登记许可。
