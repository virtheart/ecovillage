# docker.md — 容器化与部署

对应 AGENTS.md §53 §54 §55 §56。**无特殊云服务依赖，完全本地开发 + 自托管。**

## 0. 端口与访问（硬约束）

| 项 | 值 |
|---|---|
| 端口 | **6001**（容器内外一致） |
| 绑定 | **0.0.0.0**（`vite --host 0.0.0.0`、nginx `listen 6001 default_server` + `server_name _`） |
| 局域网访问 | **http://<宿主 LAN IP>:6001**（手机与电脑同一路由器）。IP 是 DHCP 发的，会变：2026-09-30 实测已从 `192.168.31.106` 变成 `192.168.31.181`，手机打不开先 `ifconfig en0 \| grep inet` 看现在这台机器是哪个地址，别急着怀疑部署。 |

`server_name _` + `default_server` 是刻意的：不按 Host 头筛选，
所以用 IP、`localhost`、任意域名访问都命中同一个站点。手机用 IP 打开不会因为
Host 不匹配而 404/落到 nginx 默认页。

## 1. 文件清单

```
Dockerfile                 多阶段：node:22-alpine 构建 → nginx:1.27-alpine 托管 dist
nginx.conf                 监听 6001、gzip、缓存策略、安全头、SPA 兜底
docker-compose.yml         默认 = 生产（build + 6001:6001 + healthcheck）
docker-compose.dev.yml     开发 = vite dev + HMR（同一 6001 端口）
docker-compose.prod.yml    生产加固 = 显式镜像名 + 只读根文件系统 + tmpfs
.dockerignore              不带 node_modules/dist/.env*/.git/assets/generated
.env.example               变量样例（key 留空，注明绝不注入前端）
```

基础镜像已核对为多架构（含 **arm64**），Apple Silicon 原生运行，
Dockerfile 里**不写 `--platform`**，不做跨架构模拟。

## 2. 三条命令（§53 §56）

```bash
# ① 生产：构建并后台启动（= pnpm docker:prod）
docker compose up -d

# ② 开发：Vite HMR，改 TS 保存即热更新（= pnpm docker:dev）
docker compose -f docker-compose.dev.yml up

# ③ 只构建镜像（= pnpm docker:build）
docker compose build
```

其他常用：

```bash
docker compose config -q                 # 只校验语法，不构建（三个 compose 文件都可用 -f 指定）
docker compose logs -f web               # 看日志
docker compose down                      # 停止并移除
docker compose -f docker-compose.prod.yml up -d --build   # 加固生产模式
```

三个 compose 文件在交付前都用 `docker compose -f <file> config -q` 校验通过。

## 3. Dockerfile 说明

- **Stage 1 `build`**：`node:22-alpine` → 全局装 `pnpm@12`（与宿主版本一致；
  `package.json` 没有 `packageManager` 字段，所以不依赖 corepack 的版本推断）→
  先 `COPY package.json pnpm-lock.yaml pnpm-workspace.yaml` 再
  `pnpm install --frozen-lockfile`（依赖层缓存）→ 拷源码 → `pnpm build`
  （= `tsc --noEmit && vite build`，产物在 `/app/dist`）。
- **Stage 2 `runtime`**：`nginx:1.27-alpine` → `COPY nginx.conf /etc/nginx/conf.d/default.conf`
  → `COPY --from=build /app/dist /usr/share/nginx/html` → `EXPOSE 6001` →
  `CMD ["nginx","-g","daemon off;"]`。
- 自带 `HEALTHCHECK`（`wget http://127.0.0.1:6001/`）。
- **服务端镜像 `Dockerfile.server`**：`node:22-alpine` + `pnpm install --frozen-lockfile`，
  `CMD ["npx","tsx","src/server/net/index.ts"]`，只监听容器内 9060，对外一律走 nginx 的 `/ws`。
- 两个 Dockerfile 开头**都没有** `# syntax=docker/dockerfile:1` 了：那行会让 BuildKit 每次构建
  先去 `docker.io` 取 frontend 镜像，而宿主的 Docker Hub 出口经常不通（见 §8）。这两个文件
  没用到任何 BuildKit 专有语法，去掉它不改变构建结果。
- 开发模式复用 **同一个 Dockerfile 的 `build` 阶段**（`target: build`），
  避免维护第二份镜像定义。

## 4. nginx 缓存与安全策略

| 路径 | 策略 | 原因 |
|---|---|---|
| `= /index.html` | `no-cache, no-store, must-revalidate`，`expires -1` | 改了代码刷新即生效；手机不会卡在旧 HTML |
| Vite 带 hash 产物 `name.xxxxxxxx.js|css|mjs` | `public, max-age=31536000, immutable` | 内容变了文件名就变，可永久缓存 |
| `/assets/` | `public, max-age=604800, must-revalidate`（7 天） | 生成素材按 manifest 版本刷新 |
| 其余 | `try_files $uri $uri/ /index.html` | SPA 兜底 |

- **gzip**：level 6，`min_length 1024`，覆盖 js/css/json/svg/woff/woff2/text。
  png/jpg/woff2 本身已压缩，不重复处理。
  **注意**：官方 nginx 镜像不含 `ngx_brotli`，因此只做 gzip；要 br 需自建带模块的镜像。
- **安全头**：`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`、
  `X-Frame-Options: SAMEORIGIN`、`server_tokens off`、
  CSP（默认 `'self'`，放开 `data:`/`blob:` 供 Phaser 纹理与 AudioWorklet，
  `style-src 'unsafe-inline'` 供 HUD 动态设置 CSS 变量）。
- 移动端相关：`client_max_body_size 32m`、`open_file_cache`、静态资源关 access_log。

## 5. 生产加固版（docker-compose.prod.yml）

```yaml
read_only: true                       # 根文件系统只读
tmpfs: [/var/cache/nginx, /var/run, /tmp]   # nginx 运行期必须可写的路径
security_opt: [no-new-privileges:true]
cap_drop: [ALL]                        # 监听 6001(>1024) 不需要 NET_BIND_SERVICE
image: ecovillage:1.0.0               # 显式镜像名，便于 push / 回滚
stop_grace_period: 10s
```

## 6. 开发模式（docker-compose.dev.yml）

```yaml
build.target: build          # 复用同一 Dockerfile 的构建阶段
command: pnpm dev --host 0.0.0.0 --port 6001
volumes:
  - ./src:/app/src           # 改 TS → Vite HMR → 浏览器（含手机）自动刷新
  - ./index.html:…  ./vite.config.ts:…  ./tsconfig.json:…
  - ./assets:/app/assets     # Vite 以项目根为静态根，可直接访问 /assets/generated/**
  - /app/node_modules        # 匿名卷：容器内独立依赖，不复用 macOS 的二进制
  - vite-cache:/app/node_modules/.vite
```

HMR 与站点走同一个 6001 端口，所以手机访问地址与生产完全一致。
`vite.config.ts` 已设 `allowedHosts: true`，用 IP 访问不会被 Host 校验拦下。

## 7. 环境变量（§44）

`.env.example` 提供 `GPT_IMAGE_API_KEY`（留空）、`GPT_IMAGE_BASE_URL`、
`ASSET_MODEL_FAST/HIGH`、`ASSET_CONCURRENCY`、`ASSET_PROXY_PORT`、`PORT=6001`。

**key 不进任何游戏容器**：compose 文件里没有 `env_file`，也不透传 key。
生图只在宿主机用 `pnpm assets:generate` 跑；若一定要容器化生图，
用 Docker secrets（`secrets:` + `GPT_IMAGE_API_KEY_FILE`），不要把 key 写进 `environment:`。

## 8. 排障

| 现象 | 排查 |
|---|---|
| `port is already allocated` | 宿主 6001 被占用：`lsof -i :6001`；或先 `docker compose down` |
| 手机打不开，电脑能开 | macOS 防火墙拦入站（系统设置→网络→防火墙→放行）；或路由器开了 AP 隔离 |
| 打开是 nginx 默认页 | `nginx.conf` 没被 COPY 进去（改了 Dockerfile 后需 `--build`） |
| 改了代码手机还是旧画面 | 确认访问的是 dev 编排；生产模式需重新 `up -d --build` |
| 容器 unhealthy | `docker compose logs web`；`docker exec <c> wget -qO- http://127.0.0.1:6001/` |
| 构建时 pnpm install 失败 | lockfile 与 pnpm 大版本不匹配（当前 Dockerfile 固定 `pnpm@12`，lockfile v9） |
| `... registry-1.docker.io ... Bad Gateway` / `failed to resolve source metadata` | Docker Hub 从这台机器出不去（OrbStack 的出口代理 `proxy.orb.internal:8305` 回 502），**不是** Dockerfile 的问题。先把基础镜像从镜像站拉下来再改名成 `FROM` 用的名字，构建就会用本地镜像、不再问 registry：`docker pull docker.m.daocloud.io/library/node:22-alpine && docker tag docker.m.daocloud.io/library/node:22-alpine node:22-alpine`（`nginx:1.27-alpine` 同理；`postgres:16-alpine` 通常已在本地）。 |
| 起来了但进不了世界 | M1 之后游戏**必须有服务端**（不做本地单机兜底）。`docker compose ps` 看三个服务是否都 healthy；`curl :6001/healthz` 应返回 `{"ok":true,...}`，这条走的是 nginx 反代 |
| `POSTGRES_PASSWORD is not set` | 项目根缺 `.env`（被 `.gitignore`/`.dockerignore` 排除，不进镜像也不进 git）。照 `.env.example` 建一份，口令自己生成：`openssl rand -hex 24` |

## 9. 未做的运维项（如实说明）

无 CI/CD、无镜像仓库推送配置、无 HTTPS（局域网 IP 访问自签证书反而会给手机带来麻烦，
故 MVP 只做 HTTP）、无多站反代、无日志收集。需要公网部署时再加 TLS 与 `docker-compose.override.yml`。
