# syntax=docker/dockerfile:1
# 《生态村 EcoVillage》生产镜像（AGENTS.md §53 §54）
#
# 多阶段：node:22-alpine 构建 dist → nginx:1.27-alpine 托管静态站。
# 不写 --platform：Apple Silicon 上原生构建 arm64，x86 机器上原生构建 amd64。
# 构建上下文见 .dockerignore（只带源码与 lockfile，不带 node_modules/dist）。

# --- Stage 1: build --------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

# pnpm 版本与宿主保持一致（package.json 未写 packageManager 字段，故显式安装，
# 不依赖 corepack 的版本推断）
RUN npm install --global pnpm@12

# 先装依赖以充分利用层缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
RUN pnpm build

# --- Stage 2: runtime ------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

# 端口固定 6001（局域网访问约定）；nginx.conf 里 listen 6001
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 6001

# nginx 官方镜像的 healthcheck 用 127.0.0.1:6001（见 docker-compose.yml）
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --output-document=/dev/null --tries=1 http://127.0.0.1:6001/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
