# save-system.md — 存档系统（§39）

实现：`src/game/systems/SaveSystem.ts`（单文件，零 Phaser 依赖，因此可在 Node 里直接测）。
消费方：`src/game/core/createCore.ts` 的 `boot()/save()/load()/newGame()` 与 `AutoSave`。

## 1. 对外 API（签名契约）

```ts
export type SaveSlot = string;                       // 'auto' | 'slot1' | …
export type SaveBackend = 'indexeddb' | 'localstorage';

export interface SaveMeta { slot; savedAt; day; season; year; gold; population; grade; sizeBytes }

export interface SaveStore {                         // 可注入后端（测试 / 未来云存档）
  put(slot: string, payload: string): Promise<number>;   // 返回实际写入字节数
  get(slot: string): Promise<string | null>;
  keys(): Promise<string[]>;
  remove(slot: string): Promise<void>;
}

export function isIndexedDBAvailable(): boolean;
export function idbStore(): SaveStore;
export function localStore(): SaveStore;
export function chooseStore(): SaveStore;            // IDB → localStorage → 抛 Error

export function saveGame(slot, snapshot, store?): Promise<{ ok; error?; sizeBytes; backend }>;
export function loadGame(slot, store?): Promise<SaveSnapshot | null>;
export function listSaves(store?): Promise<SaveMeta[]>;
export function deleteSave(slot, store?): Promise<void>;
export function hasAnySave(store?): Promise<boolean>;

export class AutoSave {
  constructor(getSnapshot: () => SaveSnapshot, slot = SAVE_SLOT_AUTO);
  tick(nowMs: number): void;                         // 内部按 AUTOSAVE_INTERVAL_MS 节流
  flush(): Promise<void>;                            // 切后台 / 退出前落盘
  lastSavedAt(): number;
  backend(): SaveBackend;
  onError(cb: (e: Error) => void): void;
}

export function ecoGrade(metrics, applicable?): EcoGrade;   // 与 EcoSystem 同式
export function msUntilNextAutoSave(lastSavedAt, nowMs): number;  // HUD「距上次 N 秒」
```

**错误契约**：`saveGame` 永不抛（失败信息在 `error` 字段 + `ok:false`）；
`loadGame` 在版本不符 / 数据损坏 / 后端异常时一律返回 `null`，**绝不抛、绝不返回半截数据**。

## 2. 存储选型

| 后端 | 条件 | 说明 |
|---|---|---|
| **IndexedDB** | `globalThis.indexedDB` 存在且能打开 | 数据库 `ecovillage`（`SAVE_DB_NAME`），object store `saves`（`SAVE_STORE`），version 1，`onupgradeneeded` 里 `createObjectStore` |
| **localStorage** | IDB 不可用（Safari 隐私模式、老浏览器） | key 前缀 `ecovillage:save:<slot>`；启动时用一次性写入探针判断是否真能用 |
| 抛 Error | 两者都不可用 | 只在 `chooseStore()`；`saveGame` 走降级路径返回 `ok:false` |

`fallbackStore()`（`saveGame`/`AutoSave` 的默认路径）在 **IndexedDB 运行时失败**
（打开被阻断、事务 abort、配额满）时**自动切到 localStorage 重试一次**，
并在结果里如实回报实际使用的 `backend`。IDB 打开失败会被记住（`idbKnownUnavailable`），
避免每次存档都在隐私模式里重试。

IDB 打开带 4s 超时（`onblocked` 也判失败），事务用 `oncomplete/onerror/onabort`
三向收敛，`onversionchange` 时主动关连接并把缓存的连接 Promise 置空。

## 3. 快照结构

`SaveSnapshot`（`types.ts`，签名不可改）：

```
version, savedAt, clock, player, tiles[], plants[], animals[], buildings[],
resources[], npcs[], village, eco, unlockedTech[], activeOrders[],
completedOrders[], achievements[]
```

`src/game/state/GameState.ts:serialize()` 返回 `Omit<SaveSnapshot,'version'|'savedAt'|'tiles'>`，
版本与 tile 由本系统拼装：`version` 在写档时**强制归一为 `SAVE_VERSION`**（当前 3），
tile 来自 `World.serialize()`。

### tile 的紧凑序列化（§39「大型存档推荐」）

`SerializedTile` 是**定长 10 元组**，不带字段名，96×96 = 9216 格：

```ts
[ terrain, fertility, moisture, organicMatter, ph, health, pollution, microbes,
  biodiversity, occupancy /* "kind:refId" | null */ ]
```

`hasWater` 不入档（由 terrain 是 river/lake 推出），`x/y/region` 不入档（由数组下标与
`REGION_SIZE_TILES` 网格重建）。世界本身可从 `WorldGenerator` 的种子复原，
存档只承载变化过的量。

## 4. payload 线格式

```
"EVS1" \0 <metaJson> \0 <enc> \0 <body>
```

- `\0` 作分隔符是安全的：`JSON.stringify` 会把控制字符转义，base64 字母表也不含 `\0`。
- **明文头**：`metaJson` 就是 `SaveMeta`。`listSaves()` 只切前两段，
  **不需要解压 100KB 级的大存档**就能列出存档列表。
- `enc`：`gz`（gzip + base64）或 `raw`（原样 JSON）。
  `CompressionStream('gzip')` 存在就用（Chrome/Edge、Safari 16.4+、Firefox 113+、Node 18+），
  不存在原样存。
- gzip 的流式实现有个坑已踩并修掉：`WritableStreamWriter.close()` 要等 readable 被消费完
  才 resolve，所以必须**先挂上读循环再喂写入端**，且不能 `await close()`。

**`sizeBytes` 是真实落盘字节数**：由 `store.put()` 返回（UTF-8 长度，不额外分配副本），
并回写进 `meta.sizeBytes`（做一次位数收敛，保证头部自描述）。

## 5. 实测数字（96×96 tile 的完整快照）

| 指标 | 实测值 |
|---|---|
| 纯 JSON 体积 | 774,232 字节 |
| gzip payload（`enc=gz`） | **112,138 字节**（约为 JSON 的 14.5%，即省 ~85%） |
| 无 CompressionStream（`enc=raw`） | 774,377 字节 |
| localStorage 分支写入 | 112,137 字节 |
| `meta` 摘要 | day=3 season=summer gold=1234 pop=1 grade=C |

单 slot 约 **110 KB**（gzip 后），远低于 IndexedDB 配额；
localStorage 降级路径同样放得下（多数浏览器 5 MB 配额）。

## 6. 兼容与升级

- 版本不符 → `loadGame` 返回 `null`（调用方据此开新档并提示）。**不做自动迁移**，
  迁移脚本策略由 lead 决定；升 `SAVE_VERSION` 前要先想好是否接受旧档作废。
- 在**不支持 `DecompressionStream`** 的老浏览器里读 gzip 档会返回 `null`（而不是崩）。
  Chrome/Edge 80+、Safari 16.4+、Firefox 113+ 都满足；更老的浏览器属于已知不支持范围。

## 7. 自动存档（AutoSave）

- `AUTOSAVE_INTERVAL_MS = 60_000`（真实 60 秒）。
- `tick(nowMs)` 由主循环每帧调用；内部节流，并且**同一时刻只允许一次写入在飞**
  （不阻塞渲染）。
- `flush()` 用于 `visibilitychange`/场景 shutdown 前落盘；`lastSavedAt()` 给 HUD 显示
  「上次存档 N 秒前」；`backend()` 给设置面板显示当前用的是 IDB 还是 localStorage。
- `onError(cb)`：连续失败时注册方会收到 Error（并在注册时已失败的情况下立刻补发一次），
  避免"默默不存档"。

## 8. 安全边界

- 存档里**不含任何密钥**；IndexedDB 是同源隔离的，手机通过 `http://192.168.31.106:6001`
  访问时，存档按 origin 隔离——换设备/换浏览器不会串档，清浏览器数据会丢档。
- 本项目是纯静态站，**没有服务端存档接口**；云存档属未实现项。

## 9. 未实现 / 待接

- **多槽位 UI**：`listSaves/deleteSave` 已备好，但 HUD 里还没有"存档管理"面板
  （目前只用 `auto` 与 `slot1` 两个槽）。
- **版本迁移器**（上表策略待定）。
- **存档压缩字典**：目前 tile 的土壤小数直接存 float，未来可量化成 0-255 整数进一步压缩。
- **导入/导出 JSON**（方便调试与备份）——payload 已是自描述格式，加个下载按钮即可。
