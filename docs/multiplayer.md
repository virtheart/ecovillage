# 多人化方案（真同屏协作）

> 决策记录：形态＝**多人共用一张世界地图**（老板 2026-09-30 拍板）；数据库＝**Postgres**；
> 第三阶段其余打磨（电网 reason 细分、水权重统一、仓库存物 UI、背包扩容）**暂停**，让位给本方案。

本文件只写"已经量到的事实"和"据此定的做法"。凡是还没实测的，明确标 **未验证**。

---

## 1. 现状（全部实测，非推断）

| 事项 | 结论 | 证据 |
| --- | --- | --- |
| 模拟能否脱离浏览器运行 | **能**。`createCore().boot()` → 推进 3 天 → 存档 → 另一实例读回，全在 Node 里跑通 | `npx tsx` 一次性验证脚本（结果：`boot:'new'`, day 1→4, `save ok`, `boot:'loaded'`） |
| 模拟层引擎耦合 | 零。`systems/state/entities/data/world/managers` 无 `import 'phaser'` | 摘掉 `EventBus` 的 Phaser 依赖与 `TargetSelector` 一处多余的 `Vector2` 之后 |
| 环境耦合 | 收在一个注入点 `CoreEnv`（种子读写 + 存档 store + 自动存档开关），缺省 `browserEnv` 不改变现有行为 | `src/game/GameCoreAPI.ts` 的 `CoreEnv`、`createCore(env?)` |
| 权威在哪 | **全在客户端**：时钟推进、每日结算、经济、库存、建造，玩家说啥是啥 | `MainScene.update` 直接 `core.tick/fastForward/applyVerb` |
| 网络 | 无。全仓无 WebSocket / socket.io / axios | grep 结果，运行时唯一 `fetch` 是 PreloadScene 读本地素材清单 |
| 后端 | 无。`docker-compose` 里只有一个 nginx 静态容器 | `nginx.conf:16` 只 `listen 6001`，无 `proxy_pass` |
| 存档 | 浏览器 IndexedDB→localStorage 回落，单槽自动档 | `SaveSystem.ts:542-549` |
| 世界种子 | **不在存档里**，单独放 `localStorage['ecovillage.worldSeed']` → 换设备/换浏览器会生成另一张图 | `createCore.ts` `SEED_KEY` |
| 存档体积 | 新开局的 payload 就有 **855 KB**（整张 tile 表都在里面） | 上面那次 Node 验证实测 |

**855 KB 这个数字直接决定了方案形状**：既不能每次自动存档都写一遍库，更不能按帧广播全量状态。
tile 差量与压缩是前置工作，不是优化项。

---

## 2. 目标架构

```
浏览器（Phaser 视图 + 输入）              Node 服务端（权威）
  ├─ 只发意图：走到哪 / 对这格做什么   →   ├─ 会话与权限（谁能对这个世界下命令）
  ├─ 本地插值：玩家/NPC 移动、动画          ├─ 唯一时钟：tick 步进、每日结算
  └─ 收状态差值 → 写进 CoreView 渲染    ←   ├─ 模拟：复用 src/game/*（同一份代码）
                                            └─ Postgres：账号 / 世界 / 成员 / 存档快照
```

要点：

1. **服务端跑同一份模拟**，不重写玩法。`CoreEnv` 已是为此留的口。
2. **客户端不再是权威**。`fastForward`（等待生长）这类"我自己推时间"的操作必须变成向服务端申请，
   否则两个人一个加速一个正常，世界就裂了。
3. **视图层保留插值**：位置、动画、镜头在本地补，状态以服务端为准；预测只在"走路"这种
   低风险动作上做，回滚要可见（表现为被拉回，而不是无声卡住）。
4. 现有 `EventBus` 是进程内的，跨进程要靠协议；`GameEvent` 可以直接当作消息名的词表复用。

---

## 3. 必须先定的游戏规则（不定就会写出互相踩的编辑）

同屏协作真正的难点不是传输，是**同一块地同时被两个人动**。以下三条需要老板拍，
未拍之前服务端只做"单人 + 云存档"，不放进第二个玩家。

- **共账还是分账**：钱是村庄公有，还是每人一个钱包？影响 `player.gold` 的所有写入点。
- **地块占用**：一块地同一时刻只允许一人作业（推荐：加软锁 + 超时自动释放），
  还是先到先得的乐观覆盖？
- **公共财产**：仓库、畜舍、村民、电网算公共（改动广播给全员）还是私有？

---

## 4. 里程碑

### M1 服务端权威 + 账号云存档（单人可玩，先不引入第二玩家）

验收标准（全部要能在浏览器里点出来，不接受"脚本能调通"）：

1. `POST /auth/register`、`POST /auth/login`（口令散列最终用 **Node 内置 scrypt**，不是原计划的 argon2 ——
   argon2 要原生编译，Alpine 镜像里装不上，而"服务端优先零原生编译"是这项目的既有约束；
   会话 token，密码不进日志）；
   刷新页面后凭会话自动回到村庄；未登录进不了世界。
2. 世界属于账号：seed 进数据库（补掉"换设备生成另一张图"这个洞）。
3. 时钟由服务端推进；客户端 `fastForward` 变成申请。
4. 存档落 Postgres；`SAVE_VERSION` 与字段演进要有显式迁移策略（现在是"版本不符就丢弃"）。
5. 断线：客户端提示"已断开，正在重连"，重连后拿到最新状态，不出现假死。
6. 回归探针在服务端权威架构下重新跑绿（原来的三条 CDP 探针 `ui-survival` / `ui-tap-to-act` /
   `ui-action-consistency` 是靠**直接改本地 state** 铺场景的，服务端权威之后客户端改不动了，
   已删除；它们各自独有的断言分别搬到了 `scripts/ui-m1-live.mjs`（点击管线、按钮文案、单次动作、
   摇杆手势、健康条数字）和 `scripts/net-gameplay.ts`（种-长-收-吃-打井-喝水））。

### M2 第二玩家进同一片世界

前置：第 3 节三条规则已定。

1. 世界成员表 + 邀请；两人同时在线，各自能看到对方的移动与作业。
2. 地块软锁生效；冲突有明确反馈（"这块地老王正在翻"），不是静默失败。
3. 服务端广播差量，带宽与 tile 压缩达标。

### M3 才谈自动化与工业（§32 传送带/物流机器人）

多人下"谁建的传送带谁受益"要先有归属，晚于 M2。

---

## 5. 部署影响

`docker-compose` 从"一个 nginx 静态容器"变成三件：`web`（nginx，仍 6001）、`api`（Node）、
`db`（Postgres）。nginx 需要 `/ws` 反代到 `api`。开发期 `pnpm dev`（Vite）保留，
额外一条 `docker compose logs -f api`。

**Secrets**：数据库口令、会话签名密钥一律走 `.env` / Docker secrets，
延续 AGENTS.md §44 那条红线——不进源码、不进前端包、不进 git。

依赖方向定了再写代码，不预先加包：`ws`、`pg`、`argon2` 到用到的那一步各加各的。

---

## 6. 风险与未验证项

- **tick 频率**：客户端现在 60FPS 渲染 + 1 秒模拟 tick；服务端要按世界数分摊，未测容量。
- **确定性**：`Math.random()` 散在生成与玩法里（种子只管世界生成），所以**不能**指望
  "客户端和服务端各跑一份得到同样结果"——必须服务端算、客户端看。
- **855 KB 存档**：压缩方案（tile 行程编码 / 只存与种子的差量）未选型。
- **iOS Safari / Android 真机**：M1 前仍未实测（第三阶段就欠着）。
- 现有 UI 面板全部直读 `core.snapshot()`：M1 要改成"服务端下发 → 客户端投影"，
  这条会碰到 `src/ui` 与 `MainScene` 的边界，工作量别低估。

---

## 7. M1 实测进度（数字都是跑出来的，不是估计）

已验通（真 Postgres + 真服务端 + 常驻探针 `scripts/net-e2e.ts`，`exit=0`）：
注册/登录、`welcome` 带回 64 字符 token、凭 token 走 `hello` 自动回世界且 seed 一致、
服务端独占时钟（day 1→4）、存档落库（`worlds.save_payload` 808 KB）。
玩法侧由 `scripts/net-gameplay.ts` 验：买入→翻土→播种→卖出全部由服务端裁决，
gold 250→247→249 对得上，未知 op 在消息校验层被拒。

修掉的两个真问题：
- **差量基线竞态**：`greet` 里 priming 排在 `await buildFullSnapshot()` 之后，
  循环可能在其间 tick 一次，空基线就把整张资源表当"首次变更"广播。表现为同一条链路
  有时首包 143 B、有时 126 KB。现在 `core.boot()` 完立刻 prime，首包稳定 143~232 B。
- **ws 未压缩**：`worldFull` 裸 JSON 1.66~1.75 MB。已开 permessage-deflate
  （threshold 1024）。压缩增益的实际字节数**尚未测到**——`ws` 在 `message` 事件前就解压了，
  要测得在 socket 层取帧长，是下一步。

待办（M1 未完项）：
1. ~~浏览器端真跑~~ **已完成**：常驻探针 `scripts/ui-m1-live.mjs`（`pnpm ui:m1`，14 项全绿，真触屏 +
   真 Postgres + 真断链）。它验的是：登录门挡住进场 → 点"注册"拿到 `welcome` 且令牌落进
   `localStorage['ecovillage.sessionToken']`（64 字符）→ `worldFull` 后金币副本与权威一致 →
   顶栏健康条数字可见 → 点邻格翻出土（服务端差量回来才算）→ 主动作按钮文案 == 核心 verb →
   一次点击只扣一次耐久 → 点 4 格外的格子自己走过去翻完 → 推摇杆不干活 →
   掐掉 socket（code 4000）后自己回到 online 且世界没被换 → 刷新凭令牌自动回同一个世界，
   之前翻的两格仍是 `farmland`。
   过程中量到的两条**真实约束**（不是 bug，是设计边界）：
   - 系统入口竖条 `#cluster-panels` 在 390×844 竖屏下占 `x 212～380 / y 406～608`，
     **压在这块下面的格子玩家点不到**——探针一开始就是被这条骗成"翻土没反应"的（落点回读成了别的格子）。
   - 服务端一次 `fastForward` 最多夹到 **3 个游戏日**（`messages.ts` 的 `FAST_FORWARD_MAX_DAYS`），
     客户端要跳更多天必须分几次申请。
2. ~~存档版本迁移策略~~ **已完成**：`SaveSystem` 现在把"读不出来"拆成
   `empty / corrupt / too_old / no_migration / future` 五种判决（`loadGameDetailed`、
   `applyVersionPolicy`、`CoreEnv.onSaveRejected`），只有 `empty` 允许开新荒地；其余四种服务端
   立刻 `payloadUnreadable=true` 冻住写盘与命令下发，绝不用新生成的世界盖掉库里唯一那份 payload。
   回归：`scripts/save-version.ts`（`pnpm save:version`，9 项全绿，纯 Node 不需要 Postgres）。
   `MIGRATIONS` 表当前为空是**如实**的：`SAVE_VERSION` 自首个提交起就是 3，1/2 从未流出去。
3. ~~过天后一包 ~118 KB 的全量资源差量~~ **已修**（顺带修掉一个玩法 bug）：根因不是差量算法，
   是**两处 stage 不同源**——`spawnResources` 生成时用 `rng.chance(0.75) ? 'mature' : 'young'`
   抽阶段，与该节点自带的 `ageDays`（60～900）无关；而 `ForestrySystem.daily()` 每天对
   **每一个**资源节点做 `stage = stageForAge(ageDays)`。第一个日结因此把整张图的节点重写成
   另一套值：实测首包 `stateDiff` **128,371 B / 1625 个资源**（`net-e2e` 早前量到 128,951 B）。
   顺带的玩法后果更严重：石头/草丛也被按树龄改成 'old'/'dead'，而 'dead' 每天掉 0.05 健康、
   约 19 天枯死；开局 60～900 岁的林子约三成**第一天就被判成枯木**。
   改法：树龄与阶段同源（生成时就用 `stageForAge(ageDays)`，抽年龄避开 >700 的枯死段），
   且只有乔木参与树龄/阶段/枯死，非乔木节点的 stage 不再被日结改写。
   实测：最大一包 `stateDiff` 从 128,371 B 降到 **1,918～3,092 B**；
   `scripts/net-gameplay.ts` 加了守卫（单包必须 < 40 KB），连跑两次 8 项全绿。
4. `worldFull` 裸 JSON 实测 **1.65～1.75 MB**（落库 payload gzip 后约 839 KB，落盘 82～121 ms，
   单次往返 139～160 ms）。**链路真实字节已量到**（`scripts/net-e2e.ts` 直接读 socket 计数）：
   开 permessage-deflate **636,241 B**、关 **1,725,100 B**、解出来裸 JSON 1,724,870 B
   → **压缩省了 63.1%**。所以：
   - 局域网（他的手机在同一个路由器上）每次连接 620 KB，实测往返 139～160 ms，可接受；
   - ~~真正贵的是每次重连都重发全量~~ **已修**：客户端重连时在 `hello` 里带上
     `{worldId, seq, epoch}`（epoch 由 `welcome` 给，每次装载世界重新生成），
     三个都对得上、且缺的那段还在服务端重放窗口（最近 240 包 / 上限 512 KB，
     只记 `stateDiff`+`worldDiff`）里，就只回 `resumed` + 那几包差量；
     任一条不满足就退回全量 —— 多发一次 636 KB 是可接受的代价，
     让客户端拿过期副本接另一个世界实例不是。
     实测（`scripts/net-e2e.ts` 三向都钉住了）：正常续传 **210 B**（对全量 637,418 B，省 99.97%）；
     epoch 过期 → 全量；副本太旧（缺的段被挤出窗口）→ 全量。
     浏览器那侧走的是同一条路（服务端日志 `续上世界 … 没有重发 worldFull`），
     且 `ui:m1` 的"断链自愈""刷新回同一个世界"两项照常全绿。
   - "客户端按 seed 自己生成静态世界、服务端只发与生成基线的差量"这条路更省（理论上几十 KB），
     但它要求世界生成本身严格可复现（§6 记着 Math.random 还散在玩法里），协议与副本模型都要改，
     留作压缩收益不够时的方案，不是现在的第一步。

---

## 8. 探针清单（跑之前要先起什么）

| 探针 | 命令 | 需要 | 盯的是 |
| --- | --- | --- | --- |
| 传输/会话 | `pnpm net:e2e` | Postgres + 服务端 + `DATABASE_URL` | 注册/登录/令牌续期/seed 一致/每条消息实测字节 |
| 玩法（服务端裁决） | `pnpm net:gameplay` | 同上 | 买种→翻土→播种→推进天数→买粮→吃→打井→喝水→非法 op 被拒 |
| 存档版本策略 | `pnpm save:version` | 无（纯 Node） | 五种"读不出来"的判决与不许覆盖 |
| 浏览器实测 | `pnpm ui:m1` | 同上 + 带 `/ws` 代理的 web（默认 6002） | 真触屏、真断链、真云存档回村 |
