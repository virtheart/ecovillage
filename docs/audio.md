# audio.md — 声音

对应 AGENTS.md §41 §42。

## 1. 现状：**没有任何第三方音频文件**

`assets/audio/**` 目前是空目录。全部声音由
`src/game/managers/AudioManager.ts` 用 **WebAudio 实时合成**：
振荡器（sine/triangle/square/sawtooth）+ 带通/低通滤波的白噪声缓冲 + 指数包络。

为什么这么做：零包体、无授权负担、移动端可直接加载、可以随游戏状态**连续变化**
（雨声强度跟着天气强度走，而不是切两个文件）。

后续接入合法第三方素材时，必须先在 [ASSET_LICENSES.md](../ASSET_LICENSES.md) 逐条登记许可，
再把 `playSfx()` 的实现换成 `this.game.sound.play(name)`，**调用点不变**
（音效名是稳定契约）。

## 2. 浏览器自动播放策略

`unlock()` 必须在**首次用户手势**里调用——`MainScene.bindInput()` 在
`input.once('pointerdown')` 中解锁并启动环境垫音。解锁前所有 `playSfx` 静默返回。
兼容 `webkitAudioContext`（老 Safari）。

`AudioContext` 在页面切后台/锁屏时可能被挂起，恢复依赖下一次手势；
MVP 未做 `visibilitychange` 主动 resume，这是已知限制。

## 3. 静音开关

`localStorage['ecovillage.muted']` 持久化，`setMuted()` 改 master gain（0 / 0.32）。
HUD 顶栏提供开关按钮。

## 4. 音效表（`SfxName`，13 项，已实装）

| 名称 | 触发时机 | 合成方式 |
|---|---|---|
| `click` | 选工具 / UI 点击 | 660Hz 三角波 50ms |
| `chop` | 砍树（`tree:chopped`） | 380→120Hz 带通噪声 + 120→70Hz 方波 |
| `mine` | 挖矿（`stone:mined`）；雷暴时也用作雷声 | 240→160Hz 方波 + 1.6kHz 噪声 |
| `till` | 开荒翻土 | 520→220Hz 噪声（土声） |
| `plant` | 播种（`crop:planted`） | 520→720Hz 正弦上滑 |
| `water` | 浇水（`crop:watered`） | 1.2kHz→320Hz 噪声 0.5s |
| `harvest` | 收获（`crop:harvested`） | 880→1320Hz + 1180Hz 双音 |
| `build` | 建造（`building:created`） | 300→90Hz 噪声 + 180→90Hz 方波 |
| `coin` | 出售得金（`item:sold`） | 1046Hz + 1568Hz 双音（上扬） |
| `cluck` | 鸡叫（`animal:produced`） | 1500→800Hz 锯齿 |
| `error` | 体力不足 / 非法操作 | 220→140Hz 锯齿 |
| `day` | 每日 6:00（`time:dayStarted`） | 523 + 784Hz 正弦 |
| `season` | 换季（`season:changed`） | 392 / 587 / 880Hz 三音琶音 |

操作音不由系统直接播：系统返回 `WorkOutcome.sfx`，`MainScene.report()` 统一播，
并把玩家 sprite 做一次 `nudge()` 动作反馈（§69 数据→状态→交互→反馈）。

## 5. 环境声与音乐（§41）

- **垫音**（`setAmbient(season, isNight)`）：三振荡器组成的主和弦（基频按季
  110 / 138.6 / 164.8 / 98 Hz），第 0.07Hz LFO 缓慢起伏音量。
  夜间的音量（0.05）明显低于白天（0.16），冬季更低（0.1）。
- **雨声**（`setRain(intensity)`）：循环噪声过低通 1800Hz，音量 `intensity × 0.22`，
  用 1.4s 线性渐变——切到无雨天气时是**淡出**而不是硬停（§9 天气要能被听见）。
- **鸟鸣**（`maybeBirdChirp(biodiversity)`）：每天随机触发，
  概率 `0.02 + biodiversity × 0.05`——**生物多样性越高，林子越吵**（§18 生态可被听见）。
  两声滑音，音高 2200–3600Hz。

## 6. 尚未实现（不要当成已完成）

- 独立 BGM 轨道（白天/夜晚/四季的**旋律**音乐）——目前只有和弦垫音。
- 鸭 / 牛 / 羊 / 猪 的叫声（只做了 `cluck`）。
- 河流水声、森林环境声、风声（只有雨）。
- 音乐 ducking、混响、音量分轨（SFX / 环境 / 音乐三个 bus）。
- `destroy()` 已实现（场景 shutdown 时停所有源并关 context），但没有实例池复用。

## 7. 接入第三方音频的规范（§42）

```
1) 选源优先级：CC0/公有领域 > Colorosse(默认 CC-BY-4.0，也有 CC0) > OpenGameArt > Freesound(只允许 CC0 / CC-BY)
2) 逐条核对许可，禁止 NC / 许可不明 / GFDL / GPL / CC-BY-SA
3) 下载原文件 → assets/audio/{music,ambient,animals,ui,sfx}/<name>.ogg(.mp3)
4) 在 ASSET_LICENSES.md 追加登记行；需署名的把完整署名文本写进 §5 并同步到游戏内制作人员名单
5) 在 PreloadScene 注册 + AudioManager.playSfx 映射到 sound.play；调用点不变
6) 严禁抓取未知版权音乐、从别的游戏/视频里 rip 的音频
```

音频文件建议：44.1kHz、OGG(Vorbis) 主 + MP3 兜底；环境循环音用 `loop` 模式；
UI 音 < 100KB；整包目标 < 8MB（局域网手机访问要快）。
