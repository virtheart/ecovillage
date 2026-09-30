/**
 * Postgres 接入层（docs/multiplayer.md §5：db 是 compose 里的第三个容器）。
 *
 * 这一层的职责只有三件：连接池、建表、把错误说成一句人话。
 * 表专属的 SQL 不放这里（放 auth.ts / saveStore.ts），否则改表要横跨整个目录。
 */

import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import type { LogFn } from './config';

// --- 可调项 -----------------------------------------------------------------
/** 池上限：M1 一个进程只跑少量世界，5 条连接够覆盖"存档写入 + 认证查询"并发 */
const POOL_MAX = 5;
/** 拿连接的等待上限：超时说明池被占满，宁可报错也不要悄悄排队 */
const CONNECTION_TIMEOUT_MS = 5_000;
/** 空闲连接回收 */
const IDLE_TIMEOUT_MS = 30_000;
/** 语句超时：855 KB 的 payload 写一次也就几十毫秒，15s 还没完就是出事了 */
const STATEMENT_TIMEOUT_MS = 15_000;
/** 唯一键冲突（注册并发撞号） */
const SQL_UNIQUE_VIOLATION = '23505';
/** 外键不存在（会话对应用户被删） */
const SQL_FOREIGN_VIOLATION = '23503';
/**
 * 建表脚本清单。启动时整份重放（脚本本身幂等）。
 * 将来加字段就追加 0002_xxx.sql，不要改已发布的那份。
 */
const SCHEMA_FILES = ['./schema.sql'] as const;

export interface QueryResult<R> {
  readonly rows: R[];
  readonly rowCount: number | null;
}

/**
 * 已打开的数据库句柄。用 `open()` 拿，构造器不对外——
 * 因为"能拿到实例"本身就等价于"连上过且表已建好"。
 */
export class Database {
  private constructor(
    private readonly pool: Pool,
    private readonly log: LogFn
  ) {}

  /**
   * 连接 + 建表；任何一步失败都抛（M1 不做内存回落，见 config.ts 的理由）。
   */
  static async open(databaseUrl: string, log: LogFn): Promise<Database> {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: POOL_MAX,
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
      idleTimeoutMillis: IDLE_TIMEOUT_MS,
      statement_timeout: STATEMENT_TIMEOUT_MS,
      application_name: 'ecovillage-m1'
    });

    // node-postgres 的已知坑：池里的**空闲**连接断开时会 emit('error')，
    // 没监听者就把整个进程炸掉。这里必须接住并如实记一条，而不是让它变成崩溃。
    pool.on('error', (error: Error) => {
      log(`连接池后台错误（空闲连接已丢弃）：${describeError(error)}`);
    });

    try {
      await pool.query('select 1');
    } catch (error) {
      await pool.end().catch(() => undefined);
      throw new Error(
        `数据库连不上：${describeError(error)}。请检查 DATABASE_URL 指向的 Postgres 是否在跑。`
      );
    }

    const db = new Database(pool, log);
    await db.applySchema();
    log('数据库已连接，表结构就绪');
    return db;
  }

  /** 幂等建表：整份 SQL 一次送到 simple query 协议（多语句、无参数） */
  private async applySchema(): Promise<void> {
    for (const relative of SCHEMA_FILES) {
      // 用 import.meta.url 解析，脚本和数据文件同目录，不依赖进程 cwd
      const url = new URL(relative, import.meta.url);
      const sql = readFileSync(url, 'utf8');
      await this.pool.query(sql);
    }
  }

  async query<R = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<QueryResult<R>> {
    const result = await this.pool.query<R>(text, values ? [...values] : undefined);
    return { rows: result.rows, rowCount: result.rowCount };
  }

  /** 给 /healthz 用：一次极轻的往返。不抛，只回真假。 */
  async healthy(): Promise<boolean> {
    try {
      await this.pool.query('select 1');
      return true;
    } catch (error) {
      this.log(`健康检查失败：${describeError(error)}`);
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | undefined)?.code === SQL_UNIQUE_VIOLATION;
}

export function isForeignKeyViolation(error: unknown): boolean {
  return (error as { code?: string } | undefined)?.code === SQL_FOREIGN_VIOLATION;
}

/**
 * 把 Error 收成一句日志。
 * 只在服务端日志里出现，**不要**原样发给客户端——pg 的错误串可能带主机、端口、库名。
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/\s+/g, ' ').trim();
  return String(error);
}
