/**
 * `pg` 的最小类型声明（只覆盖本服务用到的那一小块 API）。
 *
 * 为什么手写：本仓只用 pnpm 装依赖，而 `@types/pg` 目前不在 node_modules 里
 * （只有 @types/node 与 @types/ws），import 'pg' 在 strict 下会报
 * TS7016 "implicitly has an 'any' type"。加依赖不是我能决定的，所以先在这里
 * 如实声明我用到的部分——**装好 `@types/pg` 后本文件应整份删除**，
 * 因为这里的签名是"够用即可"，不是 pg 的完整真相。
 *
 * 注意：pg 返回的 int8（bigint 列）在 node-postgres 里默认是 **字符串**，
 * 所以读 seed 的地方必须自己 Number()，别指望它是 number。
 */
declare module 'pg' {
  export interface QueryResult<R = Record<string, unknown>> {
    readonly rows: R[];
    readonly rowCount: number | null;
    readonly command: string;
  }

  export interface PoolConfig {
    connectionString?: string;
    /** 连接池上限 */
    max?: number;
    /** 从池里拿连接的等待上限 */
    connectionTimeoutMillis?: number;
    /** 空闲连接回收 */
    idleTimeoutMillis?: number;
    /** 服务端语句超时（ms），防一条慢查询吊死整个 tick 循环 */
    statement_timeout?: number;
    application_name?: string;
  }

  export class Pool {
    constructor(config?: PoolConfig);
    query<R = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ): Promise<QueryResult<R>>;
    end(): Promise<void>;
    on(event: 'error', listener: (error: Error) => void): this;
    readonly totalCount: number;
    readonly idleCount: number;
    readonly waitingCount: number;
  }

  export class DatabaseError extends Error {
    readonly code?: string;
    readonly detail?: string;
    readonly constraint?: string;
  }

  const pg: { Pool: typeof Pool };
  export default pg;
}
