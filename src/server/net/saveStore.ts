/**
 * 世界表访问 + Postgres 版 SaveStore。
 *
 * 为什么存档层只有这么点：编码/压缩/版本校验/摘要头全在
 * src/game/systems/SaveSystem.ts 里已经实现并实测过（payload = 明文头 + gzip+base64 体）。
 * 服务端要做的事只有一件——把那**一整个字符串**放进 text 列再取回来。
 * 自己重写一遍 encode 就会和浏览器端分叉，那才是真的灾难。
 */

import { SAVE_SLOT_AUTO } from '../../game/constants';
import type { SaveStore } from '../../game/systems/SaveSystem';
import { Database } from './db';

// --- 可调项 -----------------------------------------------------------------
/**
 * seed 取值范围与 createCore 自己生成时**完全一致**
 * （`Math.floor(Math.random() * 1_000_000) + 1`）。
 * 服务端先生成再落库，这样 `CoreEnv.readSeed()` 永远拿得到值，
 * 不会出现"core 生成了一个库里没有的 seed"。
 */
/** pg 的 int8 在 node-postgres 里按字符串返回（见 pg-shim.d.ts 顶部注释） */
const SEED_SPAN = 1_000_000;
const SEED_MIN = 1;

/**
 * NUL 转义。Postgres 的 text 列**不能含 0x00**，而 SaveSystem 的 payload 格式是
 * `MAGIC \0 metaJson \0 enc \0 body`——分隔符就是 U+0000。
 * 这一条是探针打出来的：不转义时每次写盘都被库拒绝，连续三次就把世界推进降级。
 *
 * 用可逆的两步转义（`\` → `\\`，再 `\0` → `\` + '0'），读的时候逐字符还原。
 * 为什么不改列类型：lead 定了"payload 原样存进 text 列"；bytea 会让 octet_length
 * 和 dump 工具的行为变复杂。为什么不重做编码：编码格式是 SaveSystem 的既有真相，
 * 服务端重抄一遍迟早和浏览器分叉。代价：整串多 3 字节。
 */
const ESCAPE_CHAR = '\\';
const ESCAPED_BACKSLASH = '\\\\';
const ESCAPED_NUL = '\\0';

function escapePayload(payload: string): string {
  // 顺序不能反：先转义反斜杠，再插入 \0 标记，否则还原时会把原有的 \\0 也吃掉
  return payload.split(ESCAPE_CHAR).join(ESCAPED_BACKSLASH).split('\u0000').join(ESCAPED_NUL);
}

function unescapePayload(stored: string): string {
  let out = '';
  for (let index = 0; index < stored.length; index++) {
    const char = stored[index];
    if (char !== ESCAPE_CHAR) {
      out += char ?? '';
      continue;
    }
    const next = stored[index + 1];
    if (next === ESCAPE_CHAR) {
      out += ESCAPE_CHAR;
      index += 1;
    } else if (next === '0') {
      out += '\u0000';
      index += 1;
    } else {
      // 合法 payload 不该有孤立反斜杠；原样保留好过静默丢字节
      out += char ?? '';
    }
  }
  return out;
}

export interface WorldRow {
  readonly id: string;
  readonly ownerId: string;
  readonly seed: number;
  readonly hasSave: boolean;
}

/** M1 一个账号一个世界：并发注册时 ON CONFLICT 兜住，再回读那一条 */
export class WorldRepository {
  constructor(private readonly db: Database) {}

  async findByOwner(userId: string): Promise<WorldRow | null> {
    const { rows } = await this.db.query<WorldRowDto>(
      `SELECT id, owner_id, seed, save_payload IS NOT NULL AS has_save
         FROM worlds WHERE owner_id = $1`,
      [userId]
    );
    const row = rows[0];
    return row ? toWorldRow(row) : null;
  }

  async findById(worldId: string): Promise<WorldRow | null> {
    const { rows } = await this.db.query<WorldRowDto>(
      `SELECT id, owner_id, seed, save_payload IS NOT NULL AS has_save
         FROM worlds WHERE id = $1`,
      [worldId]
    );
    const row = rows[0];
    return row ? toWorldRow(row) : null;
  }

  /** 建世界行（seed 立刻落库——这一列就是 M1 的全部意义） */
  async create(userId: string): Promise<WorldRow> {
    const seed = randomSeed();
    const { rows } = await this.db.query<WorldRowDto>(
      `INSERT INTO worlds (owner_id, seed)
           VALUES ($1, $2)
           ON CONFLICT (owner_id) DO NOTHING
           RETURNING id, owner_id, seed, save_payload IS NOT NULL AS has_save`,
      [userId, seed]
    );
    const inserted = rows[0];
    if (inserted) return toWorldRow(inserted);
    // 走到这里说明并发下另一条请求已经建好了世界，回读它那一条即可（不是错误）
    const existing = await this.findByOwner(userId);
    if (!existing) throw new Error('世界行创建后回读失败（owner_id 冲突但记录不存在）');
    return existing;
  }

  /**
   * 换 seed = 开一块全新荒地。
   * 只在"重开一局"里用；正常流程里 seed 只在世界创建时写一次。
   */
  async setSeed(worldId: string, seed: number): Promise<void> {
    await this.db.query(`UPDATE worlds SET seed = $2, updated_at = now() WHERE id = $1`, [worldId, seed]);
  }

  /** 写存档；返回库中实际的 UTF-8 字节数（不是字符串长度，payload 里有中文） */
  async writePayload(worldId: string, payload: string): Promise<number> {
    const { rows } = await this.db.query<{ octet_length: number | null }>(
      `UPDATE worlds SET save_payload = $2, updated_at = now()
          WHERE id = $1
          RETURNING octet_length(save_payload) AS octet_length`,
      [worldId, escapePayload(payload)]
    );
    const bytes = rows[0]?.octet_length;
    if (bytes === null || bytes === undefined) {
      throw new Error(`存档写入没有命中世界行：world=${worldId}`);
    }
    return Number(bytes);
  }

  async readPayload(worldId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ save_payload: string | null }>(
      `SELECT save_payload FROM worlds WHERE id = $1`,
      [worldId]
    );
    const stored = rows[0]?.save_payload;
    return stored === null || stored === undefined ? null : unescapePayload(stored);
  }

  /** 只清 payload，保留世界行与 seed：读档路径靠这个区分"没有档"和"没有世界" */
  async clearPayload(worldId: string): Promise<void> {
    await this.db.query(`UPDATE worlds SET save_payload = NULL, updated_at = now() WHERE id = $1`, [worldId]);
  }
}

/**
 * Postgres 版 SaveStore（实现 game 侧的接口，不新造一套）。
 *
 * slot 语义：M1 只有单槽自动档（SAVE_SLOT_AUTO = 'auto'），一个世界行就是一条存档。
 * 其它 slot 直接抛错——**不能**默默写到同一个世界行，那样多槽位上线时
 * 会表现为"存档互相覆盖"，比报错难查十倍。
 */
export class PgSaveStore implements SaveStore {
  constructor(
    private readonly repo: WorldRepository,
    private readonly worldId: string
  ) {}

  async put(slot: string, payload: string): Promise<number> {
    this.expectSlot(slot);
    return this.repo.writePayload(this.worldId, payload);
  }

  async get(slot: string): Promise<string | null> {
    this.expectSlot(slot);
    return this.repo.readPayload(this.worldId);
  }

  async keys(): Promise<string[]> {
    // game 侧的 hasAnySave() 就是靠这里返回空/非空来判断"要不要读档"
    const payload = await this.repo.readPayload(this.worldId);
    return payload ? [SAVE_SLOT_AUTO] : [];
  }

  async remove(slot: string): Promise<void> {
    this.expectSlot(slot);
    await this.repo.clearPayload(this.worldId);
  }

  private expectSlot(slot: string): void {
    if (slot !== SAVE_SLOT_AUTO) {
      throw new Error(`PgSaveStore 目前只支持槽位 "${SAVE_SLOT_AUTO}"，收到 "${slot}"`);
    }
  }
}

/** 与 createCore 自生成 seed 同分布 */
export function randomSeed(): number {
  return SEED_MIN + Math.floor(Math.random() * SEED_SPAN);
}

interface WorldRowDto {
  id: string;
  owner_id: string;
  /** int8 在 node-postgres 里是 string */
  seed: string | number;
  has_save: boolean;
}

function toWorldRow(dto: WorldRowDto): WorldRow {
  const seed = Number(dto.seed);
  if (!Number.isFinite(seed) || seed <= 0) {
    throw new Error(`库里的 seed 不合法：${String(dto.seed)}`);
  }
  return { id: dto.id, ownerId: dto.owner_id, seed, hasSave: dto.has_save };
}
