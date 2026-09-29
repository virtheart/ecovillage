#!/usr/bin/env tsx
/**
 * AI 素材生成 CLI（AGENTS.md §45）。
 *
 *   pnpm assets:generate -- --dry-run
 *   pnpm assets:generate -- --only animal_chicken_4frames
 *   pnpm assets:generate -- --model sunburst
 *
 * 流程（§45）：读 prompts/assets.prompts.json → 调本地产代理（§44，key 不进浏览器）
 *             → 存 assets/generated/<目录>/<id>.png → 写 assets.manifest.json。
 *
 * 安全：key 只从 process.env（.env / .env.local / 宿主环境变量 / Docker secrets）读取，
 * 本文件绝不使用 import.meta.env（Vite 会把带 VITE_ 前缀的变量打进浏览器包）。
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { startAssetProxy, type RunningProxy } from '../src/server/assetProxy';

const ROOT = path.resolve(import.meta.dirname, '..');
const PROMPTS_FILE = path.join(ROOT, 'prompts', 'assets.prompts.json');
const DEFAULT_PROXY_PORT = 6002;

interface StyleLocks {
  styleLock: string;
  negative: string;
  background: string;
  format: string;
}

interface PromptEntry {
  id: string;
  type: string;
  textureKey: string;
  outDir: string;
  size: string;
  spriteSheet: boolean;
  frames: number;
  frameLayout?: string;
  anchor?: number[];
  targetPixels?: string;
  prompt: string;
  /** 单条覆盖全局模型；写 flare / sunburst 全称或简称均可 */
  model?: string;
}

interface PromptFile {
  version: number;
  outputRoot: string;
  manifest: string;
  common: StyleLocks;
  entries: PromptEntry[];
}

interface ManifestRecord {
  id: string;
  type: string;
  /** 实际使用的模型（§45 示例里的 source） */
  source: string;
  prompt: string;
  path: string;
  createdAt: string;
  /** dry-run / ok / failed / skipped */
  status: string;
  textureKey?: string;
  size?: string;
  frames?: number;
  bytes?: number;
  error?: string;
}

interface Options {
  dryRun: boolean;
  only: string | null;
  model: 'flare' | 'sunburst' | null;
  out: string;
  promptsFile: string;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    dryRun: false,
    only: null,
    model: null,
    out: path.join(ROOT, 'assets', 'generated'),
    promptsFile: PROMPTS_FILE
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--only':
        if (!next) fail('--only 需要一个条目 id');
        opts.only = next;
        i += 1;
        break;
      case '--model':
        if (next !== 'flare' && next !== 'sunburst') fail('--model 只接受 flare 或 sunburst');
        opts.model = next;
        i += 1;
        break;
      case '--out':
        if (!next) fail('--out 需要一个目录');
        opts.out = path.resolve(ROOT, next);
        i += 1;
        break;
      case '--prompts':
        if (!next) fail('--prompts 需要一个 json 文件路径');
        opts.promptsFile = path.resolve(ROOT, next);
        i += 1;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
      default:
        fail(`未知参数：${arg ?? ''}（用 --help 看用法）`);
    }
  }
  return opts;
}

function fail(message: string): never {
  process.stderr.write(`\n素材生成中止：${message}\n`);
  process.exit(1);
}

function printHelp(): void {
  process.stdout.write(
    [
      '用法：npx tsx scripts/generate-assets.ts [选项]',
      '',
      '  --dry-run            不联网、不需要 key：只建目录并写 manifest 骨架',
      '  --only <id>          只生成指定条目（可重复用逗号分隔，如 a,b）',
      '  --model flare        用 gpt-image-2.5-flare（快速批量）',
      '  --model sunburst     用 gpt-image-2.5-sunburst（高精度定稿）',
      '  --out <dir>          覆盖输出根目录（默认 assets/generated）',
      '  --prompts <file>     覆盖 prompt 清单（默认 prompts/assets.prompts.json）',
      '',
      'key 从环境变量 GPT_IMAGE_API_KEY 读取（.env / .env.local / Docker secrets）。',
      'key 绝不写入前端产物：请求经只监听 127.0.0.1 的本地代理转发（AGENTS.md §44）。',
      ''
    ].join('\n')
  );
}

/** 最小 .env 读取器：避免为此项目引入 dotenv 依赖。已存在的环境变量优先，不覆盖。 */
function loadDotEnv(file: string): void {
  if (!existsSync(file)) return;
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function resolveModel(entry: PromptEntry, opts: Options): string {
  const override = entry.model ?? (opts.model ? aliasToModel(opts.model) : null);
  if (override) return override;
  return opts.model === 'sunburst'
    ? process.env.ASSET_MODEL_HIGH || 'gpt-image-2.5-sunburst'
    : process.env.ASSET_MODEL_FAST || 'gpt-image-2.5-flare';
}

function aliasToModel(alias: 'flare' | 'sunburst'): string {
  return alias === 'sunburst'
    ? process.env.ASSET_MODEL_HIGH || 'gpt-image-2.5-sunburst'
    : process.env.ASSET_MODEL_FAST || 'gpt-image-2.5-flare';
}

function buildFullPrompt(entry: PromptEntry, locks: StyleLocks): string {
  const sheet = entry.spriteSheet
    ? ` Output a single ${entry.frames}-frame sprite sheet laid out as: ${entry.frameLayout ?? 'horizontal strip, equal-width cells'}; every frame exactly the same scale and baseline.`
    : ` Output one single centered sprite, no sheet.`;
  return [
    entry.prompt.trim(),
    locks.styleLock,
    `Avoid: ${locks.negative}.`,
    `Background must be fully transparent, export as ${locks.format}.`,
    `Game usage: ${entry.targetPixels ?? 'engine default'} sprite, anchor (${(entry.anchor ?? [0.5, 1]).join(', ')}).`,
    `Do not draw any grid lines, labels or frame numbers.${sheet}`
  ].join(' ');
}

async function ensureProxyOrReuse(apiKey: string): Promise<{ proxy: RunningProxy | null; base: string }> {
  const port = DEFAULT_PROXY_PORT;
  const health = await probe(`http://127.0.0.1:${port}/v1/models`);
  if (health) {
    process.stdout.write(`复用已在运行的代理 http://127.0.0.1:${port}\n`);
    return { proxy: null, base: `http://127.0.0.1:${port}/v1` };
  }
  const proxy = await startAssetProxy({ port, apiKey });
  return { proxy, base: `http://127.0.0.1:${proxy.port}/v1` };
}

async function probe(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(1500) });
    return res.status < 500;
  } catch {
    return false;
  }
}

interface GenerationResponse {
  data?: { b64_json?: string; url?: string }[];
}

async function generateOne(
  base: string,
  fullPrompt: string,
  model: string,
  size: string
): Promise<{ bytes: Buffer; note: string }> {
  const res = await fetch(`${base}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt: fullPrompt,
      n: 1,
      size,
      response_format: 'b64_json'
    }),
    signal: AbortSignal.timeout(200_000)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
  let parsed: GenerationResponse;
  try {
    parsed = JSON.parse(text) as GenerationResponse;
  } catch {
    throw new Error('上游返回非 JSON');
  }
  const first = parsed.data?.[0];
  if (first?.b64_json) return { bytes: Buffer.from(first.b64_json, 'base64'), note: 'b64_json' };
  if (first?.url) {
    const img = await fetch(first.url, { signal: AbortSignal.timeout(120_000) });
    if (!img.ok) throw new Error(`图片下载失败 HTTP ${img.status}`);
    return { bytes: Buffer.from(await img.arrayBuffer()), note: 'url' };
  }
  throw new Error('上游响应没有 data[0].b64_json / url');
}

/** 简单并发闸：§43 规定并发 2 */
class Gate {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  // .env.local 优先于 .env（与 Vite 的顺序一致，但我们自己解析，绝不暴露给浏览器）
  loadDotEnv(path.join(ROOT, '.env'));
  loadDotEnv(path.join(ROOT, '.env.local'));

  const apiKey = (process.env.GPT_IMAGE_API_KEY ?? '').trim();

  if (!existsSync(opts.promptsFile)) {
    fail(`找不到 prompt 清单：${path.relative(ROOT, opts.promptsFile)}`);
  }
  const file = JSON.parse(await readFile(opts.promptsFile, 'utf8')) as PromptFile;
  const wanted = opts.only
    ? new Set(opts.only.split(',').map((s) => s.trim()).filter((s) => s.length > 0))
    : null;
  const entries = wanted ? file.entries.filter((e) => wanted.has(e.id)) : file.entries;
  if (entries.length === 0) {
    fail(`没有匹配的条目（--only ${opts.only}）；可用 id：${file.entries.map((e) => e.id).join(', ')}`);
  }

  const manifestPath = path.join(ROOT, file.manifest);
  const records: ManifestRecord[] = [];

  // --- 干跑：无 key 也必须跑通（§45 验证要求）------------------------------
  if (opts.dryRun) {
    for (const entry of entries) {
      const dir = path.join(opts.out, entry.outDir);
      await mkdir(dir, { recursive: true });
      records.push({
        id: entry.id,
        type: entry.type,
        source: resolveModel(entry, opts),
        prompt: buildFullPrompt(entry, file.common),
        path: path.relative(ROOT, path.join(dir, `${entry.id}.png`)),
        createdAt: new Date().toISOString(),
        status: 'dry-run',
        textureKey: entry.textureKey,
        size: entry.size,
        frames: entry.frames
      });
    }
    await writeManifest(manifestPath, file, records);
    process.stdout.write(
      `\n[dry-run] 已建好 ${entries.length} 个条目的目录与 manifest 骨架：${path.relative(ROOT, manifestPath)}\n` +
        `未联网、未使用 key。真出图请执行：GPT_IMAGE_API_KEY=... npx tsx scripts/generate-assets.ts\n\n`
    );
    return;
  }

  if (!apiKey) {
    process.stderr.write(
      [
        '',
        '素材生成未启动：没有读到 GPT_IMAGE_API_KEY。',
        '',
        '三种设法（任选其一，key 只在 Node 侧存在，不会进浏览器包）：',
        `  1) cp ${path.relative(ROOT, path.join(ROOT, '.env.example'))} ${path.relative(ROOT, path.join(ROOT, '.env'))}  然后填入 GPT_IMAGE_API_KEY=sk-...`,
        '  2) export GPT_IMAGE_API_KEY="sk-..."   # 然后再跑 pnpm assets:generate',
        '  3) Docker：把 key 放进 secrets / 部署平台环境变量（AGENTS.md §44）',
        '',
        '想先检查目录结构与 manifest 骨架而不花额度：加 --dry-run（无需 key）。',
        ''
      ].join('\n')
    );
    process.exit(1);
  }

  const { proxy, base } = await ensureProxyOrReuse(apiKey);
  const gate = new Gate(Number.parseInt(process.env.ASSET_CONCURRENCY ?? '2', 10) || 2);
  let failures = 0;

  try {
    for (const entry of entries) {
      const model = resolveModel(entry, opts);
      const fullPrompt = buildFullPrompt(entry, file.common);
      const dir = path.join(opts.out, entry.outDir);
      const target = path.join(dir, `${entry.id}.png`);
      const createdAt = new Date().toISOString();
      const record: ManifestRecord = {
        id: entry.id,
        type: entry.type,
        source: model,
        prompt: fullPrompt,
        path: path.relative(ROOT, target),
        createdAt,
        status: 'failed',
        textureKey: entry.textureKey,
        size: entry.size,
        frames: entry.frames
      };
      await gate.run(async () => {
        try {
          await mkdir(dir, { recursive: true });
          process.stdout.write(`→ ${entry.id} (${model}, ${entry.size})\n`);
          const { bytes, note } = await generateOne(base, fullPrompt, model, entry.size);
          await writeFile(target, bytes);
          record.status = 'ok';
          record.bytes = bytes.length;
          process.stdout.write(`   ✓ ${record.path} (${bytes.length} bytes, ${note})\n`);
        } catch (error) {
          failures += 1;
          record.error = error instanceof Error ? error.message : String(error);
          process.stderr.write(`   ✗ ${entry.id}: ${record.error}\n`);
        }
        records.push(record);
      });
    }
  } finally {
    await proxy?.close();
  }

  await writeManifest(manifestPath, file, records);
  process.stdout.write(
    `\n完成：${records.filter((r) => r.status === 'ok').length} 成功 / ${failures} 失败；manifest → ${path.relative(ROOT, manifestPath)}\n`
  );
  if (failures > 0) process.exit(2);
}

async function writeManifest(
  manifestPath: string,
  file: PromptFile,
  records: ManifestRecord[]
): Promise<void> {
  let previous: ManifestRecord[] = [];
  if (existsSync(manifestPath)) {
    try {
      const old = JSON.parse(await readFile(manifestPath, 'utf8')) as { assets?: ManifestRecord[] };
      previous = old.assets ?? [];
    } catch {
      previous = [];
    }
  }
  // 同 id 覆盖，其余保留：支持 --only 增量生成而不丢历史
  const byId = new Map<string, ManifestRecord>();
  for (const r of previous) byId.set(r.id, r);
  for (const r of records) byId.set(r.id, r);
  const merged = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));

  const payload = {
    generatedAt: new Date().toISOString(),
    promptsFile: path.relative(ROOT, PROMPTS_FILE),
    promptsVersion: file.version,
    styleLock: file.common.styleLock,
    /** §45：id/type/source/prompt/path/createdAt */
    assets: merged
  };
  await writeFile(manifestPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

await main();
