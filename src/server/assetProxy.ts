/**
 * 本地素材生成代理（AGENTS.md §43 §44）。
 *
 * 存在的唯一理由：API key 不能进浏览器。所以
 *   Phaser 前端  ──✗──►  GPT Image API            （禁止）
 *   CLI / 宿主   ──►  本代理(127.0.0.1:6002) ──►  GPT Image API
 *
 * 约束：
 * - 只监听 127.0.0.1（局域网里的手机访问不到它，也不会被同网段他人借用）。
 * - key 只从 process.env.GPT_IMAGE_API_KEY 取，任何响应体/头里都不回传 key。
 * - 只转发到 GPT_IMAGE_BASE_URL 配置的主机，避免变成开放代理。
 * - 并发上限 2（§43），429/5xx 指数退避重试。
 *
 * 单独运行：`npx tsx src/server/assetProxy.ts`
 * 被 CLI 复用：`import { startAssetProxy } from '../src/server/assetProxy'`
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

const DEFAULT_PORT = 6002;
const DEFAULT_BASE_URL = 'https://fast.aifast.top/v1';
const DEFAULT_CONCURRENCY = 2;
/** 生图是慢请求，给足超时但必须有上限 */
const UPSTREAM_TIMEOUT_MS = 180_000;
const MAX_ATTEMPTS = 4;
const BACKOFF_BASE_MS = 800;
const MAX_BODY_BYTES = 12 * 1024 * 1024;

export interface ProxyOptions {
  port?: number;
  host?: string;
  baseUrl?: string;
  apiKey?: string;
  concurrency?: number;
  logger?: (message: string) => void;
}

export interface RunningProxy {
  server: http.Server;
  port: number;
  baseUrl: string;
  concurrency: number;
  close(): Promise<void>;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function log(logger: ((m: string) => void) | undefined, message: string): void {
  if (logger) logger(message);
  else process.stdout.write(`[asset-proxy] ${message}\n`);
}

/** 极简信号量：不引依赖，按 FIFO 放行，上限即 §43 的并发 2 */
class Semaphore {
  private available: number;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly limit: number) {
    this.available = limit;
  }

  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiting.push(resolve);
    });
  }

  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.available = Math.min(this.limit, this.available + 1);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class BodyTooLargeError extends Error {
  constructor(limit: number) {
    super(`request body too large (>${limit} bytes)`);
    this.name = 'BodyTooLargeError';
  }
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError(MAX_BODY_BYTES);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function isRetryable(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** 上游响应里可能带上回显的鉴权信息，逐条过滤，保证 key 不外泄 */
function filterResponseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie' || lower === 'authorization' || lower === 'x-api-key') return;
    // 长度/编码类头由本服务器重新生成，直接透传会与本端压缩/分块冲突
    if (['content-length', 'transfer-encoding', 'content-encoding', 'connection'].includes(lower)) return;
    out[key] = value;
  });
  return out;
}

/**
 * 只允许代理到配置过的上游，防止这个本地端口被当作任意 URL 的中转。
 */
function assertAllowedPath(rawPath: string): string {
  const clean = rawPath.split('?')[0] ?? '/';
  if (!/^\/v1\/(images|models)(\/|$)/.test(clean)) return '';
  return clean + (rawPath.includes('?') ? rawPath.slice(rawPath.indexOf('?')) : '');
}

export async function startAssetProxy(options: ProxyOptions = {}): Promise<RunningProxy> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? envInt('ASSET_PROXY_PORT', DEFAULT_PORT);
  const baseUrl = (options.baseUrl ?? process.env.GPT_IMAGE_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const concurrency = options.concurrency ?? envInt('ASSET_CONCURRENCY', DEFAULT_CONCURRENCY);
  const apiKey = options.apiKey ?? process.env.GPT_IMAGE_API_KEY ?? '';

  let target: URL;
  try {
    target = new URL(baseUrl);
  } catch {
    throw new Error(`GPT_IMAGE_BASE_URL 不是合法 URL: ${baseUrl}`);
  }
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error(`安全限制：素材代理只允许监听 127.0.0.1/localhost，收到 ${host}`);
  }

  const gate = new Semaphore(concurrency);
  const write = (message: string): void => log(options.logger, message);

  const server = http.createServer((req, res) => {
    void (async () => {
      const origin = req.headers.origin;
      // 本机页面（localhost/127.0.0.1）与无 Origin 的 CLI 请求才放行
      const localOrigin =
        !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
      const cors: Record<string, string> = localOrigin
        ? {
            'Access-Control-Allow-Origin': origin ?? 'http://127.0.0.1',
            'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type'
          }
        : { 'Access-Control-Allow-Origin': 'null' };

      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        res.end();
        return;
      }

      if (!localOrigin) {
        res.writeHead(403, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'origin not allowed' } }));
        return;
      }

      const upstreamPath = assertAllowedPath(req.url ?? '/');
      if (!upstreamPath) {
        res.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'only /v1/images/* and /v1/models are proxied' } }));
        return;
      }

      if (!apiKey) {
        res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { message: 'GPT_IMAGE_API_KEY is not set in this process environment' }
          })
        );
        return;
      }

      let body: Buffer;
      try {
        body = await readBody(req);
      } catch (error) {
        const status = error instanceof BodyTooLargeError ? 413 : 400;
        res.writeHead(status, { ...cors, 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ error: { message: error instanceof Error ? error.message : 'bad request' } })
        );
        return;
      }
      const url = `${target.origin}${target.pathname.replace(/\/+$/, '')}${upstreamPath}`;

      await gate.acquire();
      try {
        let attempt = 0;
        for (;;) {
          attempt += 1;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
          try {
            const upstream = await fetch(url, {
              method: req.method === 'GET' ? 'GET' : 'POST',
              headers: {
                'Content-Type': req.headers['content-type'] ?? 'application/json',
                Authorization: `Bearer ${apiKey}`,
                Accept: 'application/json'
              },
              // 转发体是 JSON，按字符串传可以避开 DOM BodyInit 与 Buffer 的类型差异
              body: req.method === 'GET' ? undefined : body.toString('utf8'),
              signal: controller.signal
            });
            const payload = Buffer.from(await upstream.arrayBuffer());
            if (!upstream.ok) {
              const retryable = isRetryable(upstream.status);
              if (retryable && attempt < MAX_ATTEMPTS) {
                const delay = BACKOFF_BASE_MS * 2 ** (attempt - 1);
                write(
                  `upstream ${upstream.status} on ${upstreamPath}, retry ${attempt}/${MAX_ATTEMPTS - 1} in ${delay}ms`
                );
                clearTimeout(timer);
                await sleep(delay);
                continue;
              }
              write(`upstream ${upstream.status} on ${upstreamPath} (giving up)`);
              res.writeHead(upstream.status, {
                ...cors,
                'Content-Type': 'application/json',
                'Retry-After': String(Math.ceil(BACKOFF_BASE_MS * 2 ** (attempt - 1) / 1000))
              });
              // 只回传状态与截断后的错误文本；上游 body 里若含 key 会被下面这行抹掉
              res.end(JSON.stringify({ error: { message: sanitize(payload, apiKey) } }));
              return;
            }
            clearTimeout(timer);
            res.writeHead(upstream.status, { ...cors, ...filterResponseHeaders(upstream.headers) });
            res.end(payload);
            write(`ok ${upstream.status} ${upstreamPath} (${payload.length} bytes, attempt ${attempt})`);
            return;
          } catch (error) {
            clearTimeout(timer);
            const message = error instanceof Error ? error.message : String(error);
            if (attempt < MAX_ATTEMPTS) {
              const delay = BACKOFF_BASE_MS * 2 ** (attempt - 1);
              write(`upstream error (${message}), retry ${attempt}/${MAX_ATTEMPTS - 1} in ${delay}ms`);
              await sleep(delay);
              continue;
            }
            write(`upstream error (${message}) — giving up`);
            res.writeHead(502, { ...cors, 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: `upstream unreachable: ${message}` } }));
            return;
          }
        }
      } finally {
        gate.release();
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const actual = server.address() as AddressInfo | null;
  write(`listening on http://${host}:${actual?.port ?? port} -> ${baseUrl} (concurrency ${concurrency})`);

  return {
    server,
    port: actual?.port ?? port,
    baseUrl,
    concurrency,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      })
  };
}

function sanitize(payload: Buffer, secret: string): string {
  const text = payload.toString('utf8').slice(0, 2000);
  return secret ? text.split(secret).join('[REDACTED]') : text;
}

/** 直接执行时自启（`npx tsx src/server/assetProxy.ts`），被 import 时不自动监听 */
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  startAssetProxy().catch((error: unknown) => {
    process.stderr.write(`素材代理启动失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
