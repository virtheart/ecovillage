# assets.md — 素材体系（程序化美术 + AI 生图管线 + 授权）

对应 AGENTS.md §42 §43 §44 §45 §46 §47。三份必读文件：
[ART_STYLE.md](../ART_STYLE.md)（风格与尺寸/帧规则）、
[ASSET_LICENSES.md](../ASSET_LICENSES.md)（第三方素材台账）、本文（管线与安全）。

---

## 1. 现状：MVP 全部素材是运行时程序化绘制的

**项目内没有任何图片文件，也没有任何第三方素材。**

```
BootScene → art/TextureFactory.bakeTextures(scene)
          → 按 art/specs.ts 的 SPECS 逐个规格调用 art/draw/<kind>.ts 的 Canvas 2D 绘制
          → scene.textures 里注册成 TextureKeys.ts 规定的 key
          → missingKeys(required, produced) 校验：缺 key 直接报错（不允许静默缺失）
```

- `art/TextureKeys.ts`：全部 key + `TERRAIN_TEXTURE / CROP_TEXTURE / ANIMAL_TEXTURE /
  RESOURCE_TEXTURE / BUILDING_TEXTURE` 五张 id→key 映射，`allRequiredKeys()` 推导必覆盖集合。
- `art/specs.ts`：每个 key 的 `width / height / frames / transparent / anchorY`，
  以及玩家方向帧算法 `playerFrame(facing, step) = dir*4 + step`、
  多帧取图 `frameKey(key, frame)`（frame 0 不加后缀）。
- `art/palette.ts`：四季色板 + 材质/羽毛/皮肤/天空/UI 色位，
  以及 `shade / mix / alpha / lit / tintToward / gradient` 派生色工具。
- `art/draw/`：`terrain` `trees` `crops` `animals` `characters` `buildings` `icons` `effects` `common`。

好处：零下载体积、换季用 `tintToward()` 即时重着色、移动端首屏快、无授权负担。

---

## 2. AI 生图管线（§43 §45）

### 2.1 为什么必须有代理（§44 铁律）

```
Phaser 前端  ──────✗──────►  GPT Image API          禁止：key 会进浏览器包
CLI / 宿主   ─────►  127.0.0.1:6002 本代理  ─────►  /v1/images/generations
```

- 前端**不使用任何 `VITE_` 前缀变量**（本项目一个都没有），所以不存在
  Vite 静态替换把 key 打进 bundle 的路径。
- `grep -rn "VITE_" src index.html package.json vite.config.ts | grep -i key` 必须为空。
- key 只从 `process.env.GPT_IMAGE_API_KEY` 读，来源顺序：
  真实环境变量 → `.env.local` → `.env`（由 `scripts/generate-assets.ts` 里一个
  约 20 行的最小解析器读取，不引 dotenv 依赖；已存在的环境变量优先，不被覆盖）。
- 游戏容器（nginx / vite dev）**不接收任何 key**。

### 2.2 `src/server/assetProxy.ts`

`npx tsx src/server/assetProxy.ts` 单独起，或被 CLI 自动拉起/复用。

| 行为 | 取值 |
|---|---|
| 监听 | **只允许** `127.0.0.1`（传别的 host 直接抛错），端口 `ASSET_PROXY_PORT`，默认 **6002** |
| 转发 | 只代理 `/v1/images/*` 与 `/v1/models`，只打到 `GPT_IMAGE_BASE_URL` 配置的主机 → 不是开放代理 |
| 并发 | 信号量限流，默认 **2**（§43），`ASSET_CONCURRENCY` 可调 |
| 重试 | 429 / 500 / 502 / 503 / 504 与网络异常 → 指数退避 `800ms × 2^n`，最多 4 次尝试 |
| 超时 | 单次上游请求 180s；请求体上限 12MB（超限 413） |
| Origin | 只放行无 Origin（CLI）或 `localhost/127.0.0.1` 来源，其余 403 |
| key 不外泄 | 剥掉上游的 `set-cookie / authorization / x-api-key`；错误体里出现的 key 用 `[REDACTED]` 替换；日志与响应都不含 key |

### 2.3 `scripts/generate-assets.ts`（= `pnpm assets:generate`）

```bash
pnpm assets:generate -- --dry-run                      # 不联网、不花额度、无需 key
pnpm assets:generate -- --model sunburst               # 高精度定稿
pnpm assets:generate -- --only animal_chicken_4frames  # 单条（逗号可多条）
pnpm assets:generate -- --out some/dir --prompts other.json
```

流程（§45）：读 `prompts/assets.prompts.json` → 拼 fullPrompt → 调代理 →
存 `assets/generated/<outDir>/<id>.png` → 写 `assets.manifest.json`。

- **没有 key 时干净退出**（exit 1）并打印三种设法，不做任何网络请求。
- `--dry-run` 无 key 也能跑通：建好八个类别目录 + 写 manifest 骨架（`status: "dry-run"`）。
- manifest 按 id 合并，支持 `--only` 增量生成而不丢历史记录。
- 上游返回兼容 `data[0].b64_json` 与 `data[0].url` 两种形式。

### 2.4 prompt 清单结构

`prompts/assets.prompts.json`：`common.styleLock / negative / background / format`
+ `entries[]`，每条含
`id / type / textureKey / outDir / size / spriteSheet / frames / frameLayout / anchor /
targetPixels / prompt`（可选 `model` 覆盖）。

当前 16 条，覆盖 §45 要求的八类目录：
`characters / animals / buildings / plants / terrain / items / ui / environment`。

**每条都带 `textureKey`**，这是"AI 图能无缝替换程序化贴图"的关键：
生成的条带图按同一 key、同一帧数、同一锚点注册即可（见 [ART_STYLE.md](../ART_STYLE.md) §7.4）。

### 2.5 模型（§43）

| 用途 | 变量 | 值 |
|---|---|---|
| 快速批量 / 实时交互 | `ASSET_MODEL_FAST` | `gpt-image-2.5-flare` |
| 高精度 / 美术定稿 / 多轮编辑 / 风格锁定 | `ASSET_MODEL_HIGH` | `gpt-image-2.5-sunburst` |
| 服务地址 | `GPT_IMAGE_BASE_URL` | `https://fast.aifast.top/v1` |
| 并发 | `ASSET_CONCURRENCY` | `2` |

---

## 3. 目录

```
assets/
  audio/{music,ambient,animals,ui,sfx}   # §42 要求，当前为空（音频是程序化合成）
  generated/
    characters/ animals/ buildings/ plants/ terrain/ items/ ui/ environment/
assets.manifest.json                       # 生成台账：id/type/source/prompt/path/createdAt
prompts/assets.prompts.json                # 生成输入
```

`.gitignore` 忽略 `assets/generated/`（体积大、可再生），
但 `assets.manifest.json` 与 `prompts/` **保留在版本库**做记录。

---

## 4. 引入第三方素材的强制流程（§42）

任何图片/音频/字体在进入 `assets/` 之前：

1. 打开该资源**自己的页面**读许可证全称 + 版本号（不接受"免费""可商用"这类模糊说法）。
2. 确认允许商用、确认是否需要署名；**NC / 许可不明 / CC-BY-SA / GFDL / GPL 一律不引入**。
3. 落到 `assets/<类别>/<子目录>/`，snake_case 命名。
4. 在 [ASSET_LICENSES.md](../ASSET_LICENSES.md) §2 表格追加一行（资源名/来源 URL/作者/
   许可证/可否商用/是否需署名/下载日期/落库路径）；需署名的把**完整署名文本**写进 §5，
   并在游戏内可见位置（制作人员面板或 credits）出现。
5. 图片在 `TextureKeys` 注册 key、音频在 `AudioManager`/`PreloadScene` 注册。
6. commit message 带上来源 URL + 许可证 + 台账新增行。

**禁止**：伪造"已下载"记录；从视频/其他游戏 rip 素材；抓取未知版权音乐。
优先音源顺序：CC0 → Colorosse（默认 CC-BY-4.0，另有 CC0）→ OpenGameArt（逐条核对）→
Freesound（只允许 CC0 / CC-BY）→ 自建/程序化合成。
