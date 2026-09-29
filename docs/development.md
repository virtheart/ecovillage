# development.md — 开发指南

## 1. 环境

| 工具 | 版本（已验证） | 说明 |
|---|---|---|
| Node | 22.x | `node:22-alpine` 与 Docker 内一致 |
| pnpm | 12.4.2（lockfile v9） | 也可用 npm，但 lockfile 是 pnpm 的 |
| TypeScript | ^5.9，`strict` | 见 §3 的 tsconfig 要点 |
| Vite | ^7.1 | dev/preview 端口固定 6001 + `0.0.0.0` |
| Phaser | **4.2.1（精确锁版）** | 禁止 3.x；禁止混用 3/4 API |
| Docker | 29.x + Compose v5 | 见 [docker.md](docker.md) |

## 2. 命令一览（§56）

### 日常

```bash
pnpm install        # 装依赖
pnpm dev            # vite dev：监听 0.0.0.0:6001，HMR
pnpm build          # tsc --noEmit && vite build → dist/
pnpm preview        # 起静态站预览 dist：0.0.0.0:6001
pnpm typecheck      # tsc --noEmit，只看类型
```

- **`dev`**：开发主命令。改 `src/**` 保存即热更新；手机同网段直接开
  <http://192.168.31.106:6001> 一起看效果。
- **`build`**：交付/容器化用。**会先跑 `tsc --noEmit`**，所以任何类型错误都会让构建失败——
  提交前先单独跑 `typecheck` 更容易定位。产物在 `dist/`（带 sourcemap，
  `chunkSizeWarningLimit` 放宽到 2048KB，因为 Phaser 本身就是一个大块）。
- **`preview`**：验证**构建产物**是否正常（而不是 dev 转译版），端口与 dev 相同，
  所以不能和 `dev` 同时跑。它做的是 SPA 兜底 + history 回退，但**不含生产 nginx 的
  缓存/安全头策略**——那部分要用 `docker compose up -d` 验证。
- **`typecheck`**：CI 门槛。项目没有配 ESLint/Prettier（§66 要求，属**待补**），
  目前靠 tsc strict + 约定。

### Docker

```bash
pnpm docker:dev     # docker compose -f docker-compose.dev.yml up --build   （HMR）
pnpm docker:build   # docker compose build                                   （只出镜像）
pnpm docker:prod    # docker compose up -d                                   （默认生产）
```

### 素材

```bash
pnpm assets:generate -- --dry-run        # 不联网、无需 key，只建目录 + manifest 骨架
pnpm assets:generate -- --model flare    # 真出图（需 GPT_IMAGE_API_KEY）
```

## 3. tsconfig 严格项（写代码时会撞到的）

```jsonc
"strict": true,
"noUncheckedIndexedAccess": true,   // arr[i] 的类型带 undefined —— 必须显式收窄
"noUnusedLocals": true,             // 未使用的局部/私有成员直接报错
"noUnusedParameters": true,         // 未用参数报错（要用 _ 前缀或删掉）
"noImplicitOverride": true,         // 覆写基类方法必须写 override
"noFallthroughCasesInSwitch": true,
"exactOptionalPropertyTypes": false,
"isolatedModules": true,            // 重导出类型必须用 `export type`
"moduleResolution": "bundler",
"target": "ES2022", "lib": ["ES2022","DOM","DOM.Iterable"], "types": ["vite/client"]
```

实践要点：
- `noUncheckedIndexedAccess` 是本项目最常踩的一项。`world.tiles[i]` 是 `Tile | undefined`，
  代码里普遍用 `getTile()` + 提前 return，或 `?? 默认值`。
- 类型与值分开导出：`export type { X }`，别用 `export { X }` 导类型。
- Node 侧文件（`src/server/*`、`scripts/*`）也在 `include` 里，
  它们只用 `node:` 内置模块，`@types/node` 已装。

## 4. 代码规范（§66）

- **数据驱动**：新作物/动物/建筑/物品/科技/配方一律加到 `src/game/data/*.ts`，
  不要在系统里 if-else 硬编码内容。
- **常量集中**：数值放 `src/game/constants.ts`；系统文件顶部若出现
  `// 待提升到 constants.ts` 注释，说明那是待迁移的技术债，新增时请**直接进 constants.ts**。
- **事件解耦**：跨系统通信用 `GameEvent` + `EventBus`，不要 import 别的 System 类。
- **场景要薄**：`MainScene` 只做视图装配与输入合成；逻辑在 `systems/` 与 `core/createCore.ts`。
- **UI 与核心隔离**：`src/ui/*` 只依赖 `src/ui/contract.ts`，不得 import 任何 System。
- **不要假 UI**：任何出现在面板上的数字都必须来自真实状态（数据→状态→交互→反馈）。
- 命名全称、语义化，避免 1-2 字母变量与缩写。
- 禁止全局变量污染（`window.__ecovillage` 是 main.ts 里唯一的显式注册点）。

## 5. 契约文件与「不要改」清单

| 文件 | 为什么是契约 |
|---|---|
| `src/game/types.ts` | 全局类型 + `GameEvent` 清单；改了要同步 `docs/architecture.md` |
| `src/game/constants.ts` | 所有数值常量；`SAVE_VERSION` 改动会让旧档作废 |
| `src/game/art/TextureKeys.ts` + `art/specs.ts` | key/尺寸/帧/锚点约定，`ART_STYLE.md` 与 AI 生图 prompt 都以此为准 |
| `src/ui/contract.ts` | DOM HUD 与核心之间的唯一接口 |
| `src/game/GameCoreAPI.ts` | 场景层与玩法核心的唯一边界 |
| `vite.config.ts` / `index.html` / `src/main.ts` / `package.json` | 端口 6001 + `0.0.0.0` + 移动端 meta，是局域网手机访问的前提 |

`package.json` 的 `scripts` 已被 Dockerfile、compose 与本文引用，改脚本名要同步这些地方。

## 6. 自测清单

改完代码，提 PR 前：

```bash
pnpm typecheck                                   # 必须干净
pnpm build                                       # 必须成功
node scripts/… 或 npx tsx scripts/generate-assets.ts --dry-run   # 若动了素材
docker compose -f docker-compose.yml      config -q
docker compose -f docker-compose.dev.yml  config -q
docker compose -f docker-compose.prod.yml config -q              # 若动了容器
grep -rn "VITE_" src index.html package.json vite.config.ts | grep -i key   # 必须为空（§44）
```

浏览器侧手工回归（移动端优先）：
1. 桌面 Chrome 打开 → 砍树/开荒/播种/浇水/收获/造鸡舍/卖鸡蛋 全链走通。
2. 手机（同网段 `http://192.168.31.106:6001`）→ 摇杆能动、动作键标签随目标变化、
   点地能寻路、竖横屏切换后视野与 HUD 不重叠。
3. 刷新页面 → 自动存档被读回（时间/金币/地块/动物都在）。
4. 等一次换日与换季 → 色板、天气、音效提示都有反馈。
5. Safari 隐私模式（或无痕）→ 存档仍能写（走 localStorage 降级）。

## 7. 存档系统的无 DOM 测试写法

`SaveSystem` 不 import Phaser，因此可以在 Node 里用可注入后端直接测：

```ts
// /tmp/save-check.mts（临时脚本，跑完删）
import { saveGame, loadGame, listSaves, deleteSave } from '<abs>/src/game/systems/SaveSystem.ts';
const mem = (() => { const m = new Map(); return {
  put: async (k, v) => { m.set(k, v); return Buffer.byteLength(v, 'utf8'); },
  get: async (k) => m.get(k) ?? null, keys: async () => [...m.keys()],
  remove: async (k) => { m.delete(k); } }; })();
const r = await saveGame('slot1', snapshot96x96, mem);   // { ok, sizeBytes, backend }
```

`npx tsx /tmp/save-check.mts` 即可跑（文件名用 `.mts`，否则 tsx 按 CJS 处理、
顶层 await 会报错）。实测数字见 [save-system.md](save-system.md) §5。

## 8. 调试

- **渲染模式**：`GameConfig.type` 临时改 `Phaser.CANVAS` 可复现 WebGL 特有问题（如纹理压缩、
  `autoMobileTextures` 在 iOS 上的尺寸取整）。
- **物理/调试**：`arcade.debug: true` 打开碰撞体；`F2` 类调试面板未接入。
- **性能**：`visibleTileSpan()` 决定渲染裁剪量；掉帧时先怀疑 Passive 轮转数量（§52）
  与 tile 重绘范围，而不是先怀疑实体数。
- **存档可视化**：DevTools → Application → IndexedDB → `ecovillage` / `saves`；
  降级时看 Local Storage 的 `ecovillage:save:*`。
- **日志**：统一 `console.log('[SystemName] message', data)`。

## 9. 已知技术债 / 待补

- ESLint + Prettier 配置未建立（§66 要求）。
- 单元/集成测试框架未接入（目前靠 `pnpm build` 的 tsc 门槛 + 手工回归 + 临时脚本）。
- `docs/ecology.md` §2 里说明的等级公式在 `EcologySystem` 与 `SaveSystem` 各有一份实现，
  升 `SAVE_VERSION` 前建议抽成单一函数（改权重必须两处同改）。
- 自动化半径/速率常量散落在 `AutomationSystem.ts` 顶部，待迁 `constants.ts`。
- 多存档槽位的 UI 管理（`listSaves/deleteSave` 已就绪）。
- 存档版本迁移器未定义。
- 音频第三方素材与 AI 生图实际出图均未执行（管线已就绪，见 [assets.md](assets.md)、[audio.md](audio.md)）。
- 第二阶段以后的玩法内容（鱼塘闭环、NPC 日程、电网、传送带实体、灾害、探索）——
  见 [automation.md](automation.md) §3 与 README 的「尚未实现」。
