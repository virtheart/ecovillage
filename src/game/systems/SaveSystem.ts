/**
 * 存档系统（AGENTS.md §39）。
 *
 * 设计要点：
 * - 大存档（96×96 tile 的 SerializedTile 紧凑数组 + 全部实体）走 IndexedDB；
 *   Safari 隐私模式 / 无 IDB 的环境自动降级 localStorage；两者都不可用才抛错。
 * - 后端可注入（{@link SaveStore}），因此本模块可在没有 DOM 的 Node 环境里做往返测试。
 * - payload 采用「明文头 + 压缩体」两段结构：`listSaves()` 只解析头部即可拿到
 *   SaveMeta，不需要解压整个大存档。
 * - `CompressionStream('gzip')` 存在则压缩（Chrome/Edge/Safari 16.4+/Firefox 113+/Node 18+），
 *   不存在则原样存 JSON。返回的 sizeBytes 始终是**实际写入的字节数**。
 *
 * 本文件刻意不 import EventBus / Phaser / 任何系统类：存档层必须能在纯 Node 下运行。
 */

import {
  AUTOSAVE_INTERVAL_MS,
  ECO_GRADE_THRESHOLDS,
  ECO_WEIGHTS,
  SAVE_DB_NAME,
  SAVE_MIN_MIGRATABLE_VERSION,
  SAVE_SLOT_AUTO,
  SAVE_STORE,
  SAVE_VERSION
} from '../constants';
import { clamp01 } from '../../utils/math';
import type { EcoGrade, EcoMetrics, SaveSnapshot, Season } from '../types';

// ---------------------------------------------------------------------------
// 公开类型（下游 UI / MainScene 只依赖这些签名）
// ---------------------------------------------------------------------------

export type SaveSlot = string;

/** 实际使用的持久化后端 */
export type SaveBackend = 'indexeddb' | 'localstorage';

/** 存档列表用的轻量摘要（不需要解压大存档即可读出） */
export interface SaveMeta {
  slot: SaveSlot;
  savedAt: number;
  day: number;
  season: Season;
  year: number;
  gold: number;
  population: number;
  grade: EcoGrade;
  sizeBytes: number;
}

/** 可注入后端；payload 是已经编码好的字符串，返回值是实际写入字节数 */
export interface SaveStore {
  put(slot: string, payload: string): Promise<number>;
  get(slot: string): Promise<string | null>;
  keys(): Promise<string[]>;
  remove(slot: string): Promise<void>;
}

/** SaveStore 实现内部用的扩展：携带自己的后端名，便于 saveGame 如实回报 */
interface NamedStore extends SaveStore {
  readonly backendName: SaveBackend;
}

export interface SaveResult {
  ok: boolean;
  error?: string;
  sizeBytes: number;
  backend: SaveBackend;
}

// ---------------------------------------------------------------------------
// 环境探测
// ---------------------------------------------------------------------------

const GZIP_ENCODER = 'gzip';
const PAYLOAD_MAGIC = 'EVS1';
/** JSON.stringify 会把控制字符转义，base64 字母表也不含 \0，所以 NUL 是安全分隔符 */
const SEP = '\u0000';
const ENC_GZIP = 'gz';
const ENC_RAW = 'raw';
const LS_PROBE_KEY = '__ecovillage_probe__';
/** IDB 打开失败后记住结论，避免每次存档都在隐私模式里重试一遍 */
const IDB_ERROR_TIMEOUT_MS = 4000;

type IDBFactoryLike = {
  open(name: string, version?: number): {
    result: unknown;
    error: unknown;
    onupgradeneeded: ((evt: unknown) => void) | null;
    onerror: ((evt: unknown) => void) | null;
    onsuccess: ((evt: unknown) => void) | null;
    onblocked: ((evt: unknown) => void) | null;
    transaction(storeName: string, mode?: string): unknown;
    objectStoreNames: { contains(name: string): boolean };
    close(): void;
  };
};

let idbKnownUnavailable = false;

/** 浏览器里 indexedDB 是否可能存在（隐私模式仍可能打开失败，见 {@link idbStore}） */
export function isIndexedDBAvailable(): boolean {
  if (idbKnownUnavailable) return false;
  try {
    const factory = (globalThis as { indexedDB?: unknown }).indexedDB as IDBFactoryLike | undefined;
    return !!factory && typeof factory.open === 'function';
  } catch {
    return false;
  }
}

function isLocalStorageAvailable(): boolean {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') return false;
    ls.setItem(LS_PROBE_KEY, '1');
    ls.removeItem(LS_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** UTF-8 字节长度，避免为统计大小而再分配一份 Uint8Array */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// gzip（可选）
// ---------------------------------------------------------------------------

type ChunkReader = { read(): Promise<{ done?: boolean; value?: Uint8Array }> };
type MinReadable = { getReader(): ChunkReader };
type MinWriter = { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> };
type CodecLike = { readable: MinReadable; writable: { getWriter(): MinWriter } };
type CodecCtor = new (format: string) => CodecLike;

function codecCtor(kind: 'CompressionStream' | 'DecompressionStream'): CodecCtor | null {
  const ctor = (globalThis as Record<string, unknown>)[kind];
  return typeof ctor === 'function' ? (ctor as CodecCtor) : null;
}

async function pumpCodecs(ctor: CodecCtor, format: string, input: Uint8Array): Promise<Uint8Array> {
  const codec = new ctor(format);
  // 关键顺序：先挂上 readable 的消费循环，再喂 writable。
  // TransformStream 的 writer.close() 要等 readable 全部消费完才 resolve，
  // 若先 await close() 再读，就会永远卡在这里。
  const draining = collectStream(codec.readable);
  const writer = codec.writable.getWriter();
  const CHUNK = 65536;
  for (let offset = 0; offset < input.length; offset += CHUNK) {
    await writer.write(input.subarray(offset, Math.min(input.length, offset + CHUNK)));
  }
  void writer.close().catch(() => undefined);
  return draining;
}

async function collectStream(readable: MinReadable): Promise<Uint8Array> {
  const reader = readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done === true) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

function gzipAvailable(): boolean {
  return codecCtor('CompressionStream') !== null && codecCtor('DecompressionStream') !== null;
}

async function gzipString(text: string): Promise<Uint8Array | null> {
  const ctor = codecCtor('CompressionStream');
  if (!ctor) return null;
  return pumpCodecs(ctor, GZIP_ENCODER, new TextEncoder().encode(text));
}

async function gunzipToString(bytes: Uint8Array): Promise<string | null> {
  const ctor = codecCtor('DecompressionStream');
  if (!ctor) return null;
  return new TextDecoder().decode(await pumpCodecs(ctor, GZIP_ENCODER, bytes));
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
let B64_LOOKUP: Int16Array | null = null;

function base64FromBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHABET[(n >>> 18) & 63];
    out += B64_ALPHABET[(n >>> 12) & 63];
    out += i + 1 < bytes.length ? B64_ALPHABET[(n >>> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_ALPHABET[n & 63] : '=';
  }
  return out;
}

function bytesFromBase64(text: string): Uint8Array | null {
  if (B64_LOOKUP === null) {
    const table = new Int16Array(128).fill(-1);
    for (let i = 0; i < B64_ALPHABET.length; i++) {
      table[B64_ALPHABET.charCodeAt(i)] = i;
    }
    B64_LOOKUP = table;
  }
  const lookup = B64_LOOKUP;
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let cursor = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const value = code < 128 ? lookup[code] : -1;
    if (value === undefined || value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[cursor] = (buffer >>> bits) & 0xff;
      cursor += 1;
    }
  }
  return out.subarray(0, cursor);
}

// ---------------------------------------------------------------------------
// payload 编码：MAGIC \0 metaJson \0 enc \0 body
// ---------------------------------------------------------------------------

type EcoKey = keyof EcoMetrics;
const ECO_KEYS = Object.keys(ECO_WEIGHTS) as EcoKey[];

/**
 * 把生态指标折算成等级。**与 systems/EcologySystem 的 scoreOf + gradeFor 完全同式**：
 * 同一份 ECO_WEIGHTS、同一份 ECO_GRADE_THRESHOLDS、同样对每项 clamp01、
 * 同样先四舍五入到 0.1，并且同样把「尚未建立的子系统」从加权里剔除后归一化
 * （开局没有电网/废物/牲畜时不能记 0 分，否则原始荒地上的新村庄会被判成 D）。
 * 摘要等级与 HUD 等级必须一致，否则存档列表里的等级会变成假信息。
 */
export function ecoGrade(
  metrics: EcoMetrics,
  applicable?: Partial<Record<EcoKey, boolean>>
): EcoGrade {
  let sum = 0;
  let weightTotal = 0;
  for (const key of ECO_KEYS) {
    if (applicable?.[key] === false) continue;
    weightTotal += ECO_WEIGHTS[key];
    sum += clamp01(metrics[key]) * ECO_WEIGHTS[key] * 100;
  }
  const score = weightTotal > 0 ? Math.round((sum / weightTotal) * 10) / 10 : 0;
  for (const band of ECO_GRADE_THRESHOLDS) {
    if (score >= band.min) return band.grade as EcoGrade;
  }
  return 'D';
}

/**
 * 从快照自身推断哪些子系统已经存在，复刻 EcoInputs 里的 applicable 判定。
 * 用的是快照里真实存在的集合（建筑/动物/地块/水/能源），不是猜的默认值。
 */
function applicableFromSnapshot(snapshot: SaveSnapshot): Partial<Record<EcoKey, boolean>> {
  const energy = snapshot.village?.energy;
  const water = snapshot.village?.water;
  const farmed = Array.isArray(snapshot.tiles)
    ? snapshot.tiles.some((tile) => tile[0] === 'farmland')
    : false;
  const hasLivestock = Array.isArray(snapshot.animals) && snapshot.animals.length > 0;
  const waste = (water?.waste ?? 0) > 0;
  return {
    renewableShare: !!energy && energy.produced + energy.consumed + energy.stored > 0,
    wasteRecycling: waste,
    resourceCycle: hasLivestock || waste || farmed,
    farmEfficiency: farmed || (Array.isArray(snapshot.plants) && snapshot.plants.length > 0)
  };
}

function normalizeSnapshot(snapshot: SaveSnapshot): SaveSnapshot {
  // 版本号由系统持有，调用方不必（也不能）自己维护
  return { ...snapshot, version: SAVE_VERSION };
}

async function encodePayload(
  snapshot: SaveSnapshot,
  metaWithoutSize: Omit<SaveMeta, 'sizeBytes'>
): Promise<{ payload: string; sizeBytes: number }> {
  const json = JSON.stringify(normalizeSnapshot(snapshot));
  const useGzip = gzipAvailable();
  let enc = ENC_RAW;
  let body: string;
  if (useGzip) {
    const compressed = await gzipString(json);
    if (compressed) {
      enc = ENC_GZIP;
      body = base64FromBytes(compressed);
    } else {
      body = json;
    }
  } else {
    body = json;
  }
  // 实际落盘的是整个 payload 字符串，sizeBytes 按它的 UTF-8 长度如实统计。
  // meta 里含 sizeBytes 自身，长度会随位数变化，因此做一次收敛。
  const build = (meta: SaveMeta): string =>
    PAYLOAD_MAGIC + SEP + JSON.stringify(meta) + SEP + enc + SEP + body;
  let sizeBytes = utf8ByteLength(build({ ...metaWithoutSize, sizeBytes: 0 }));
  let payload = build({ ...metaWithoutSize, sizeBytes });
  const exact = utf8ByteLength(payload);
  if (exact !== sizeBytes) {
    sizeBytes = exact;
    payload = build({ ...metaWithoutSize, sizeBytes });
  }
  return { payload, sizeBytes };
}

function parseHeader(payload: string): SaveMeta | null {
  const parts = payload.split(SEP);
  if (parts.length < 4 || parts[0] !== PAYLOAD_MAGIC) return null;
  try {
    const meta = JSON.parse(parts[1] ?? '') as SaveMeta;
    return typeof meta.slot === 'string' && typeof meta.savedAt === 'number' ? meta : null;
  } catch {
    return null;
  }
}

/**
 * 存档版本策略（M1 验收第 4 条）。"读不出来"分成五种，后果完全不同，
 * 一律当成"没有存档"就是丢档本身：
 *  - `future`：这份档由更新的构建写出。旧构建盖它 = 不可逆丢档，必须拒绝并冻写盘。
 *  - `too_old`：低于 {@link SAVE_MIN_MIGRATABLE_VERSION}，结构差异已不可考，猜字段是慢性丢档。
 *  - `no_migration`：版本在支持范围内，但这一级没人补迁移步骤 —— 提示开发者，而不是玩家。
 *  - `corrupt`：payload 不是我们的格式 / 解压失败 / 必填字段缺。
 *  - `empty`：槽位本来就没东西，开新荒地是唯一正确行为。
 */
export type SaveRejectReason = 'future' | 'too_old' | 'no_migration' | 'corrupt' | 'empty';

export type DecodeResult =
  | { ok: true; snapshot: SaveSnapshot; migratedFrom: number | null }
  | { ok: false; reason: SaveRejectReason; version: number | null };

/**
 * 逐级迁移表：一条 = 把 `from` 版补成 `from + 1` 版，只补那一版新增的字段。
 *
 * 为什么做成显式表，而不是在读档路径上到处 `?? 默认值`：后者会让旧档"看起来加载成功"，
 * 但玩家的建筑/动物/地块是按默认值凭空出现或消失的，出事时没人说得清是哪一级吃掉的。
 * 当前 MIN=SAVE_VERSION=3，表里必然没有条目；以后加了字段就把旧版本号填进 MIN，
 * 并在这里补一条（docs/multiplayer.md §7 记着这次变更）。
 */
const MIGRATIONS: ReadonlyArray<{ from: number; apply: (raw: Record<string, unknown>) => void }> = [];

/** 版本策略的唯一判定口：解码路径走它，回归探针也走它（docs/multiplayer.md §4 M1 第 4 条） */
export function applyVersionPolicy(snapshot: SaveSnapshot): DecodeResult {
  const from = snapshot.version;
  if (from > SAVE_VERSION) return { ok: false, reason: 'future', version: from };
  if (from < SAVE_MIN_MIGRATABLE_VERSION) return { ok: false, reason: 'too_old', version: from };
  const raw = snapshot as unknown as Record<string, unknown>;
  let version = from;
  while (version < SAVE_VERSION) {
    const step = MIGRATIONS.find((m) => m.from === version);
    if (!step) return { ok: false, reason: 'no_migration', version };
    step.apply(raw);
    version += 1;
    raw.version = version;
  }
  return { ok: true, snapshot, migratedFrom: version === from ? null : from };
}

async function decodePayload(payload: string): Promise<DecodeResult> {
  const corrupt: DecodeResult = { ok: false, reason: 'corrupt', version: null };
  const parts = payload.split(SEP);
  if (parts.length < 4 || parts[0] !== PAYLOAD_MAGIC) return corrupt;
  const enc = parts[2];
  const body = parts.slice(3).join(SEP);
  let json: string | null = null;
  if (enc === ENC_GZIP) {
    const bytes = bytesFromBase64(body);
    if (!bytes) return corrupt;
    json = await gunzipToString(bytes);
  } else if (enc === ENC_RAW) {
    json = body;
  }
  if (json === null) return corrupt;
  const parsed = JSON.parse(json) as unknown;
  if (!isSnapshot(parsed)) return corrupt;
  return applyVersionPolicy(parsed);
}

const REQUIRED_ARRAY_FIELDS = [
  'tiles',
  'plants',
  'animals',
  'buildings',
  'resources',
  'npcs',
  'unlockedTech',
  'activeOrders',
  'completedOrders',
  'achievements'
] as const;

function isSnapshot(value: unknown): value is SaveSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Partial<SaveSnapshot> & Record<string, unknown>;
  if (typeof record.version !== 'number') return false;
  if (typeof record.savedAt !== 'number') return false;
  if (typeof record.clock !== 'object' || record.clock === null) return false;
  if (typeof record.player !== 'object' || record.player === null) return false;
  if (typeof record.village !== 'object' || record.village === null) return false;
  if (typeof record.eco !== 'object' || record.eco === null) return false;
  return REQUIRED_ARRAY_FIELDS.every((field) => Array.isArray(record[field]));
}

// ---------------------------------------------------------------------------
// IndexedDB 后端
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!factory) {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(SAVE_DB_NAME, 1);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('indexedDB open threw'));
      return;
    }
    const timer = setTimeout(() => {
      reject(new Error(`indexedDB open blocked (>${IDB_ERROR_TIMEOUT_MS}ms)`));
    }, IDB_ERROR_TIMEOUT_MS);
    const fail = (message: string): void => {
      clearTimeout(timer);
      idbKnownUnavailable = true;
      dbPromise = null;
      reject(new Error(message));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SAVE_STORE)) {
        db.createObjectStore(SAVE_STORE);
      }
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => fail(request.error?.message ?? 'indexedDB open failed');
    request.onblocked = () => fail('indexedDB open blocked by another connection');
  });
  dbPromise = opening;
  return opening;
}

function doneWith(tx: IDBTransaction, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`${label}: transaction error`));
    tx.onabort = () => reject(tx.error ?? new Error(`${label}: transaction aborted`));
  });
}

async function idbRequest<T>(
  label: string,
  mode: IDBTransactionMode,
  // IDBRequest 的泛型参数在 result/onsuccess 上是不变位置，
  // 用默认（any）签名才能让 put/getAllKeys/delete 的各种结果类型都传进来
  run: (store: IDBObjectStore) => IDBRequest
): Promise<T> {
  const db = await openDatabase();
  const tx = db.transaction(SAVE_STORE, mode);
  const request = run(tx.objectStore(SAVE_STORE));
  // 事务完成（或 onerror/onabort reject）之后再读 result：请求级错误会让事务 abort，
  // 因此调用方拿到的是异常而不是「静默的空结果」
  await doneWith(tx, label);
  return request.result as T;
}

export function idbStore(): SaveStore {
  const store: NamedStore = {
    backendName: 'indexeddb',
    async put(slot: string, payload: string): Promise<number> {
      await idbRequest<void>('put', 'readwrite', (os) => os.put(payload, slot));
      return utf8ByteLength(payload);
    },
    async get(slot: string): Promise<string | null> {
      const value = await idbRequest<unknown>('get', 'readonly', (os) => os.get(slot));
      return typeof value === 'string' ? value : null;
    },
    async keys(): Promise<string[]> {
      const value = await idbRequest<unknown[]>('keys', 'readonly', (os) => os.getAllKeys());
      return value.filter((k): k is string => typeof k === 'string');
    },
    async remove(slot: string): Promise<void> {
      await idbRequest<void>('delete', 'readwrite', (os) => os.delete(slot));
    }
  };
  return store;
}

// ---------------------------------------------------------------------------
// localStorage 后端
// ---------------------------------------------------------------------------

const LS_PREFIX = 'ecovillage:save:';

export function localStore(): SaveStore {
  const store: NamedStore = {
    backendName: 'localstorage',
    async put(slot: string, payload: string): Promise<number> {
      const ls = requireLocalStorage();
      ls.setItem(LS_PREFIX + slot, payload);
      return utf8ByteLength(payload);
    },
    async get(slot: string): Promise<string | null> {
      const ls = requireLocalStorage();
      return ls.getItem(LS_PREFIX + slot);
    },
    async keys(): Promise<string[]> {
      const ls = requireLocalStorage();
      const out: string[] = [];
      for (let i = 0; i < ls.length; i++) {
        const key = ls.key(i);
        if (key && key.startsWith(LS_PREFIX)) out.push(key.slice(LS_PREFIX.length));
      }
      return out;
    },
    async remove(slot: string): Promise<void> {
      const ls = requireLocalStorage();
      ls.removeItem(LS_PREFIX + slot);
    }
  };
  return store;
}

function requireLocalStorage(): Storage {
  const ls = (globalThis as { localStorage?: Storage }).localStorage;
  if (!ls) throw new Error('localStorage unavailable');
  return ls;
}

// ---------------------------------------------------------------------------
// 后端选择
// ---------------------------------------------------------------------------

/** IDB 可用则 IDB，否则 localStorage，都不行则抛 Error（§39 无存储环境的显式失败） */
export function chooseStore(): SaveStore {
  if (isIndexedDBAvailable()) return idbStore();
  if (isLocalStorageAvailable()) return localStore();
  throw new Error('no save backend available (indexeddb / localstorage both unusable)');
}

/** IDB 优先，但运行时失败（隐私模式、配额、被阻断）时回落到 localStorage */
function fallbackStore(): SaveStore & { backendUsed(): SaveBackend } {
  let current: SaveStore & { backendName: SaveBackend };
  if (isIndexedDBAvailable()) current = idbStore() as SaveStore & { backendName: SaveBackend };
  else if (isLocalStorageAvailable()) current = localStore() as SaveStore & { backendName: SaveBackend };
  else throw new Error('no save backend available (indexeddb / localstorage both unusable)');

  let used = current.backendName;
  const secondary = (): (SaveStore & { backendName: SaveBackend }) | null =>
    used === 'indexeddb' && isLocalStorageAvailable()
      ? (localStore() as SaveStore & { backendName: SaveBackend })
      : null;

  const guard = async <T>(op: (s: SaveStore & { backendName: SaveBackend }) => Promise<T>): Promise<T> => {
    try {
      const result = await op(current);
      used = current.backendName;
      return result;
    } catch (error) {
      const next = secondary();
      if (!next) throw error;
      current = next;
      used = next.backendName;
      return op(current);
    }
  };

  const store: SaveStore & { backendUsed(): SaveBackend } = {
    put: (slot, payload) => guard((s) => s.put(slot, payload)),
    get: (slot) => guard((s) => s.get(slot)),
    keys: () => guard((s) => s.keys()),
    remove: (slot) => guard((s) => s.remove(slot)),
    backendUsed: () => used
  };
  return store;
}

function backendOf(store: SaveStore): SaveBackend {
  const named = store as Partial<NamedStore>;
  if (named.backendName === 'indexeddb' || named.backendName === 'localstorage') return named.backendName;
  return isIndexedDBAvailable() ? 'indexeddb' : 'localstorage';
}

// ---------------------------------------------------------------------------
// 对外 API
// ---------------------------------------------------------------------------

/** 写档；永远不抛（失败信息在 error 字段），大存档压缩失败也只是体积变大而不是丢档 */
export async function saveGame(
  slot: SaveSlot,
  snapshot: SaveSnapshot,
  store?: SaveStore
): Promise<{ ok: boolean; error?: string; sizeBytes: number; backend: SaveBackend }> {
  try {
    const target = store ?? fallbackStore();
    const backend = backendOf(target);
    const withoutSize: Omit<SaveMeta, 'sizeBytes'> = {
      slot,
      savedAt: snapshot.savedAt,
      day: snapshot.clock?.day ?? 0,
      season: snapshot.clock?.season ?? 'summer',
      year: snapshot.clock?.year ?? 1,
      gold: snapshot.player?.gold ?? 0,
      population: snapshot.village?.population ?? 0,
      grade: ecoGrade(snapshot.eco, applicableFromSnapshot(snapshot))
    };
    const { payload } = await encodePayload(snapshot, withoutSize);
    const sizeBytes = await target.put(slot, payload);
    return { ok: true, sizeBytes, backend };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      sizeBytes: 0,
      backend: 'localstorage'
    };
  }
}

/** 读档；被拒绝一律返回 null。想知道是哪一种拒绝（服务端要据此冻写盘）用 {@link loadGameDetailed} */
export async function loadGame(slot: SaveSlot, store?: SaveStore): Promise<SaveSnapshot | null> {
  const result = await loadGameDetailed(slot, store);
  return result.ok ? result.snapshot : null;
}

/** 读档并说清"为什么没读到"：empty 可以开新档，其余四种都必须保住原有 payload */
export async function loadGameDetailed(slot: SaveSlot, store?: SaveStore): Promise<DecodeResult> {
  try {
    const target = store ?? chooseStore();
    const payload = await target.get(slot);
    if (!payload) return { ok: false, reason: 'empty', version: null };
    return await decodePayload(payload);
  } catch {
    return { ok: false, reason: 'corrupt', version: null };
  }
}

/** 存档摘要列表，按时间倒序；只解析明文头，不解压大存档 */
export async function listSaves(store?: SaveStore): Promise<SaveMeta[]> {
  let target: SaveStore;
  try {
    target = store ?? chooseStore();
  } catch {
    return [];
  }
  try {
    const slots = await target.keys();
    const out: SaveMeta[] = [];
    for (const slot of slots) {
      const payload = await target.get(slot);
      if (!payload) continue;
      const meta = parseHeader(payload);
      if (meta) out.push({ ...meta, slot });
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function deleteSave(slot: SaveSlot, store?: SaveStore): Promise<void> {
  try {
    const target = store ?? chooseStore();
    await target.remove(slot);
  } catch {
    /* 删不存在的档不算错误 */
  }
}

export async function hasAnySave(store?: SaveStore): Promise<boolean> {
  const saves = await listSaves(store);
  return saves.length > 0;
}

// ---------------------------------------------------------------------------
// 自动存档（§39 Auto Save）
// ---------------------------------------------------------------------------

export class AutoSave {
  private readonly getSnapshot: () => SaveSnapshot;
  private readonly slot: SaveSlot;
  private readonly store: SaveStore;
  private readonly backendName: SaveBackend;
  private last: number;
  private pending: Promise<void> | null = null;
  private handlers: ((e: Error) => void)[] = [];
  private failed = false;

  /** store 注入点：浏览器缺省走 IndexedDB→localStorage 回落，服务端传自己的数据库实现 */
  constructor(
    getSnapshot: () => SaveSnapshot,
    slot: SaveSlot = SAVE_SLOT_AUTO,
    store?: SaveStore
  ) {
    this.getSnapshot = getSnapshot;
    this.slot = slot;
    this.store = store ?? fallbackStore();
    this.backendName = backendOf(this.store);
    this.last = 0;
  }

  /** 由 MainScene 每帧（或每秒）调用；内部按 AUTOSAVE_INTERVAL_MS 节流，不阻塞渲染 */
  tick(nowMs: number): void {
    if (this.pending) return;
    if (this.last !== 0 && nowMs - this.last < AUTOSAVE_INTERVAL_MS) return;
    this.last = nowMs;
    this.pending = this.write();
    void this.pending.finally(() => {
      this.pending = null;
    });
  }

  /** 切后台 / 场景卸载前调用，等待（或补发）一次落盘 */
  flush(): Promise<void> {
    if (this.pending) return this.pending;
    this.last = Date.now();
    return this.write();
  }

  lastSavedAt(): number {
    return this.last;
  }

  backend(): SaveBackend {
    return this.backendName;
  }

  onError(cb: (e: Error) => void): void {
    this.handlers.push(cb);
    // 注册时已经失败过（例如玩家关掉了存储权限）立刻回调一次，避免静默不存档
    if (this.failed) cb(new Error('autosave disabled after repeated backend failures'));
  }

  private async write(): Promise<void> {
    try {
      const snapshot = this.getSnapshot();
      const { payload } = await encodePayload(snapshot, {
        slot: this.slot,
        savedAt: Date.now(),
        day: snapshot.clock?.day ?? 0,
        season: snapshot.clock?.season ?? 'summer',
        year: snapshot.clock?.year ?? 1,
        gold: snapshot.player?.gold ?? 0,
        population: snapshot.village?.population ?? 0,
        grade: ecoGrade(snapshot.eco, applicableFromSnapshot(snapshot))
      });
      await this.store.put(this.slot, payload);
    } catch (error) {
      this.failed = true;
      const err = error instanceof Error ? error : new Error(String(error));
      for (const cb of this.handlers) cb(err);
    }
  }
}

/** 供 UI 显示「距上次存档 N 秒」；未使用 Date.now 以外的全局状态 */
export function msUntilNextAutoSave(lastSavedAt: number, nowMs: number): number {
  if (lastSavedAt === 0) return 0;
  return Math.max(0, AUTOSAVE_INTERVAL_MS - (nowMs - lastSavedAt));
}
