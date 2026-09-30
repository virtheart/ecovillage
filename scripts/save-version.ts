/**
 * 存档版本策略探针（M1 验收第 4 条）：读不出来 ≠ 没有存档。
 *
 * 起因是旧实现把"版本不符"和"槽位是空的"混成同一个 null，上层一律开新荒地 ——
 * 对服务端来说就是拿一片新世界去盖掉库里唯一那份 payload。现在五种原因各有名字，
 * 只有 `empty` 允许开新档，其余四种宿主必须保住原 payload。
 *
 * 用法： npx tsx scripts/save-version.ts
 * 纯 Node 跑（SaveSystem 刻意不碰 DOM），不需要 Postgres，也不需要服务端。
 */
import { SAVE_MIN_MIGRATABLE_VERSION, SAVE_VERSION, SAVE_SLOT_AUTO } from '../src/game/constants';
import {
  applyVersionPolicy,
  loadGame,
  loadGameDetailed,
  saveGame,
  type SaveStore
} from '../src/game/systems/SaveSystem';
import { createCore } from '../src/game/core/createCore';
import type { SaveSnapshot } from '../src/game/types';

// 探针只要"格式与版本"这一层，快照内容用最小合法件：isSnapshot 校验的字段都给到，
// 版本判定本身不读这些字段（读的是 version）。
function snapshotOf(version: number): SaveSnapshot {
  const base = {
    version,
    savedAt: 1_700_000_000_000,
    clock: { day: 3, timeOfDay: 'morning', hour: 8, minute: 0, season: 'spring', year: 1, weather: 'sunny' },
    player: { gold: 250, health: 100 },
    village: { population: 0 },
    eco: { score: 50 },
    tiles: [],
    plants: [],
    animals: [],
    buildings: [],
    resources: [],
    npcs: [],
    unlockedTech: [],
    activeOrders: [],
    completedOrders: [],
    achievements: []
  };
  return base as unknown as SaveSnapshot;
}

class MemoryStore implements SaveStore {
  private readonly rows = new Map<string, string>();
  async put(slot: string, payload: string): Promise<number> {
    this.rows.set(slot, payload);
    return payload.length;
  }
  async get(slot: string): Promise<string | null> {
    return this.rows.get(slot) ?? null;
  }
  async keys(): Promise<string[]> {
    return [...this.rows.keys()];
  }
  async remove(slot: string): Promise<void> {
    this.rows.delete(slot);
  }
}

/** 判决的人话写法：detail 参数不参与类型收窄，所以统一走这里 */
function verdict(r: Awaited<ReturnType<typeof loadGameDetailed>>): string {
  if (r.ok) return `ok（版本 ${r.snapshot.version}${r.migratedFrom === null ? '' : '，自 ' + r.migratedFrom} 迁移而来）`;
  return `${r.reason}${r.version === null ? '' : ' 版本 ' + r.version}`;
}

let failed = 0;
let total = 0;
function check(name: string, ok: boolean, detail = ''): void {
  total += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' —— ' + detail : ''}`);
  if (!ok) failed += 1;
}

// 拆掉压缩，只为拿到明文 payload：下面要手工改版本号造出"旧档/未来的档"
(globalThis as Record<string, unknown>).CompressionStream = undefined;
(globalThis as Record<string, unknown>).DecompressionStream = undefined;

const store = new MemoryStore();
const written = await saveGame(SAVE_SLOT_AUTO, snapshotOf(SAVE_VERSION), store);
const payload = (await store.get(SAVE_SLOT_AUTO)) ?? '';
const [, , enc] = payload.split('\u0000');
check('当前版本能存能读（round-trip 后 migratedFrom 为空）', written.ok && enc === 'raw', `后端 ${written.backend}，编码 ${enc}`);
const loaded = await loadGameDetailed(SAVE_SLOT_AUTO, store);
check('读回来的判决是 ok 且没跑迁移',
  loaded.ok === true && loaded.migratedFrom === null,
  verdict(loaded));

// 把 payload 里的版本号改掉，造出三种"读不出来"
const withVersion = (version: number): string => {
  const parts = payload.split('\u0000');
  parts[3] = parts[3]!.replace(/"version":\s*\d+/, `"version":${version}`);
  return parts.join('\u0000');
};

const future = await (async () => {
  const s = new MemoryStore();
  await s.put(SAVE_SLOT_AUTO, withVersion(SAVE_VERSION + 1));
  return loadGameDetailed(SAVE_SLOT_AUTO, s);
})();
check(`比本构建新的档判成 future（旧构建盖它是不可逆丢档）`,
  !future.ok && future.reason === 'future', verdict(future));

const tooOld = await (async () => {
  const s = new MemoryStore();
  await s.put(SAVE_SLOT_AUTO, withVersion(SAVE_MIN_MIGRATABLE_VERSION - 1));
  return loadGameDetailed(SAVE_SLOT_AUTO, s);
})();
check(`低于最低可迁移版本判成 too_old（不猜字段）`,
  !tooOld.ok && tooOld.reason === 'too_old', verdict(tooOld));

// 'no_migration' 这一支今天走不到（MIN_MIGRATABLE == SAVE_VERSION，中间没有版本）。
// 它存在的意义是：将来有人把 MIN 调低却忘了补迁移步骤时，要当场炸出原因，
// 而不是退化成"开一片新荒地"。所以下面只验"本构建放行"这一条。
const current = applyVersionPolicy(snapshotOf(SAVE_VERSION));
check('本构建的版本直接放行，且不谎称迁移过',
  current.ok === true && current.migratedFrom === null, verdict(current));

const garbage = await (async () => {
  const s = new MemoryStore();
  await s.put(SAVE_SLOT_AUTO, 'not-a-save');
  return loadGameDetailed(SAVE_SLOT_AUTO, s);
})();
check('坏 payload 判成 corrupt（绝不能当成"没档"）',
  !garbage.ok && garbage.reason === 'corrupt', verdict(garbage));

const empty = await loadGameDetailed(SAVE_SLOT_AUTO, new MemoryStore());
check('空槽位判成 empty（这时才允许开新荒地）',
  !empty.ok && empty.reason === 'empty', verdict(empty));
check('loadGame 仍按"要么给快照要么 null"的老签名工作',
  (await loadGame(SAVE_SLOT_AUTO, store))?.version === SAVE_VERSION && (await loadGame('nope', store)) === null);

// 宿主真正依赖的那条缝：boot 遇到被拒绝的档时必须回调，服务端据此冻写盘
const rejected: { reason: string; version: number | null }[] = [];
const hostile = new MemoryStore();
await hostile.put(SAVE_SLOT_AUTO, withVersion(SAVE_VERSION + 1));
let seed = 12345;
const core = createCore({
  readSeed: () => seed,
  writeSeed: (v) => { seed = v; },
  clearSeed: () => { seed = 0; },
  store: hostile,
  autoSave: false,
  onSaveRejected: (info) => rejected.push(info)
});
const mode = await core.boot();
check('核心 boot 遇到"未来的档"会告诉宿主（onSaveRejected），服务端因此能冻住写盘',
  mode === 'new' && rejected.length === 1 && rejected[0]?.reason === 'future',
  `mode=${mode} 回调=${JSON.stringify(rejected)}`);

console.log(failed === 0 ? `\n存档版本策略 ${total} 项全绿` : `\n存档版本策略 ${failed}/${total} 项失败`);
process.exit(failed === 0 ? 0 : 1);
