/**
 * 进程配置：secret 只从环境变量进来（AGENTS.md §44 那条红线）。
 *
 * 单独一个文件的原因：端口与 DSN 是所有模块的共同前提，散在各处就会有人顺手写一个
 * "连不上就用内存"的默认值。M1 明确不要这种假功能——账号、会话、seed、存档全在
 * Postgres 里，缺 DSN 就必须启动失败，否则玩家会以为已经云上存档了。
 */

// --- 可调项 -----------------------------------------------------------------
/** nginx 反代 / 局域网直连的默认端口；6001 已被前端（vite/nginx）占住 */
const DEFAULT_PORT = 6010;
const MIN_PORT = 1;
const MAX_PORT = 65_535;
/** 环境变量的名字写死在这里，别让每个模块各拼一次 */
const ENV_DATABASE_URL = 'DATABASE_URL';
const ENV_PORT = 'PORT';

/** nginx 反代到本进程的路径（docs/multiplayer.md §5）。协议侧约定死了是 /ws。 */
export const WS_PATH = '/ws';
/** 健康检查路径：docker compose 的 healthcheck 与运维都用它 */
export const HEALTH_PATH = '/healthz';

export interface ServerConfig {
  readonly port: number;
  readonly databaseUrl: string;
}

/**
 * 读配置；缺 DATABASE_URL 直接抛，错误信息里给可复制的示例。
 * 注意：不打印 DSN 本身——它里面带着数据库口令。
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const databaseUrl = (env[ENV_DATABASE_URL] ?? '').trim();
  if (!databaseUrl) {
    throw new Error(
      `${ENV_DATABASE_URL} 未设置。M1 的账号/会话/世界 seed/存档都存在 Postgres，` +
        `缺它就没法保证"换设备还是同一张图"，所以不做内存回落。\n` +
        `  例：${ENV_DATABASE_URL}=<schema>://<user>:<password>@<host>:<port>/<db>`
    );
  }

  const rawPort = (env[ENV_PORT] ?? '').trim();
  if (!rawPort) return { port: DEFAULT_PORT, databaseUrl };
  const parsed = Number.parseInt(rawPort, 10);
  // 端口不是 secret，可以回显；DSN 永远不行
  if (!Number.isFinite(parsed) || parsed < MIN_PORT || parsed > MAX_PORT) {
    throw new Error(`${ENV_PORT} 不是合法端口号：${rawPort}`);
  }
  return { port: parsed, databaseUrl };
}

export type LogFn = (message: string) => void;

/**
 * 极简 logger：stdout 一行一条。
 * 约定：调用方拼消息时不得塞 DSN / token / pass_hash / 原始密码。
 */
export function makeLogger(prefix: string): LogFn {
  return (message: string) => {
    process.stdout.write(`${prefix} ${message}\n`);
  };
}
