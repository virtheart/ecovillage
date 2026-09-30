/**
 * 账号与会话（docs/multiplayer.md §4 M1 验收第 1 条）。
 *
 * 两条刻意的取舍：
 *  1. 口令散列用 Node 内置的 crypto.scrypt，不引 argon2：argon2 是原生模块，
 *     本项目的原则是"服务端优先零原生编译"（Dockerfile 里不该出现 node-gyp）。
 *     scrypt 同样是内存困难函数，M1 的威胁模型够用。
 *  2. 会话 token 就是 sessions.id（随机 32 字节 hex），不做 JWT 签名——
 *     所以也不需要 SESSION_SECRET 这类签名密钥：有效性由数据库那一行决定，
 *     删行即刻失效，而签名 token 反而做不到"立刻踢下线"。
 *
 * 红线：pass_hash 与原始密码都不进日志、不进返回值、不进错误消息（AGENTS.md §44）。
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { AuthCode } from '../../shared/protocol';
import { Database, describeError, isUniqueViolation } from './db';

// --- 可调项 -----------------------------------------------------------------
const HASH_TAG = 'scrypt';
/** N=16384,r=8,p=1 → 每次散列约占 16 MB 内存（128·N·r），单次约 100ms 量级 */
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELISM = 1;
const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_SALT_LENGTH = 16;
/** 显式给出内存上限，免得依赖 Node 默认值在不同小版本之间变 */
/**
 * scrypt 参数全部写进串里（`scrypt$N$r$p$<saltHex>$<hashHex>`），
 * 将来调参不会让老账号验不过——这是"自描述"的唯一目的。
 * 内存上限按 128·N·r·2 在 deriveKey 里现算，不留一个会跟参数漂移的常量。
 */
const HASH_FIELD_COUNT = 5;

const USERNAME_MIN = 3;
const USERNAME_MAX = 32;
/** 字母数字与 _ . -，外加中文：这个游戏的玩家名字不会是纯 ASCII */
const USERNAME_PATTERN = /^[A-Za-z0-9._\-\u4e00-\u9fa5]+$/;
const PASSWORD_MIN = 8;
/** 上限是为了让 scrypt 的输入长度可预期，不是安全边界 */
const PASSWORD_MAX = 128;

const SESSION_TOKEN_BYTES = 32;
/** 会话有效期：30 天（"刷新页面自动回到村庄"要能撑过周末） */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 过期行的清理周期（id 是主键，token 查询不受清理影响） */
export const SESSION_PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** 每个账号最多留几条会话：超了淘汰最旧的，防止天天换浏览器把表撑爆 */
const SESSIONS_PER_USER_MAX = 8;

/**
 * scrypt 的 Promise 包装。
 * 不用 `promisify(scrypt)`：那个写法只会选中"三参数 + 回调"那一版重载，
 * 一旦传 options（N/r/p/maxmem）TS 就报 Expected 3 arguments, but got 4，
 * 而内存参数恰恰是 scrypt 有意义的前提。
 */
function deriveKey(password: string, salt: Buffer, keyLength: number, cost: number, block: number, parallel: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      keyLength,
      { N: cost, r: block, p: parallel, maxmem: 128 * cost * block * 2 },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      }
    );
  });
}
export type AuthResult =
  | { readonly ok: true; readonly userId: string; readonly user: string; readonly token: string }
  | { readonly ok: false; readonly code: AuthCode; readonly message: string };

export type RegisterResult =
  | { readonly ok: true; readonly userId: string; readonly user: string }
  | { readonly ok: false; readonly code: AuthCode; readonly message: string };

export interface SessionIdentity {
  readonly userId: string;
  readonly user: string;
  /** 这条连接正在用的会话令牌；welcome 要原样回给客户端，它才存得下来 */
  readonly token: string;
}

/** 统一的用户输入校验：注册与登录用同一段，错误文案也一致，免得从措辞猜出账号是否存在 */
function checkShape(user: unknown, pass: unknown): AuthResult | null {
  if (typeof user !== 'string' || typeof pass !== 'string') {
    return failure('bad_input', '用户名或密码不对');
  }
  const name = user.trim();
  if (
    name.length < USERNAME_MIN ||
    name.length > USERNAME_MAX ||
    !USERNAME_PATTERN.test(name) ||
    pass.length < PASSWORD_MIN ||
    pass.length > PASSWORD_MAX
  ) {
    return failure('bad_input', `用户名 ${USERNAME_MIN}-${USERNAME_MAX} 位（字母/数字/._- 或中文），密码至少 ${PASSWORD_MIN} 位`);
  }
  return null;
}

export class AuthSystem {
  /**
   * 用户名不存在时也要花同样时间跑一次 scrypt。
   * 否则"查不到→秒回"和"查到→散列 100ms"的响应时间差就是一次免费的枚举 oracle。
   * 诱饵串用随机口令现场生成，它本身不对应任何账号。
   */
  private decoy: Promise<string> | null = null;

  constructor(
    private readonly db: Database,
    private readonly log: (message: string) => void
  ) {}

  async register(user: unknown, pass: unknown): Promise<RegisterResult> {
    const bad = checkShape(user, pass);
    if (bad) return bad;
    const name = (user as string).trim();
    const passHash = await hashPassword(pass as string);
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `INSERT INTO users ("user", pass_hash) VALUES ($1, $2) RETURNING id`,
        [name, passHash]
      );
      const id = rows[0]?.id;
      if (!id) throw new Error('插入用户后没有拿到 id');
      this.log(`注册账号：${name}`);
      return { ok: true, userId: id, user: name };
    } catch (error) {
      if (isUniqueViolation(error)) {
        // 注册场景里"名字已被占"是必须告诉用户的，这和登录时"不泄露账号是否存在"不矛盾
        return { ok: false, code: 'taken', message: '这个用户名已经被占了' };
      }
      this.log(`注册失败（数据库）：${describeError(error)}`);
      return { ok: false, code: 'server', message: '服务器暂时不可用' };
    }
  }

  /** 登录成功即发新会话；密码错误或用户名不存在都回同一个 code+message */
  async login(user: unknown, pass: unknown): Promise<AuthResult> {
    const bad = checkShape(user, pass);
    if (bad) {
      await this.verifyOrDecoy(pass);
      return failure('nope', '用户名或密码不对');
    }
    const name = (user as string).trim();
    const password = pass as string;

    let stored: { id: string; pass_hash: string } | undefined;
    try {
      const { rows } = await this.db.query<{ id: string; pass_hash: string }>(
        `SELECT id, pass_hash FROM users WHERE "user" = $1`,
        [name]
      );
      stored = rows[0];
    } catch (error) {
      this.log(`登录查询失败：${describeError(error)}`);
      return failure('server', '服务器暂时不可用');
    }

    const ok = stored
      ? await verifyPassword(password, stored.pass_hash)
      : await this.verifyOrDecoy(password);
    if (!ok || !stored) return failure('nope', '用户名或密码不对');

    const token = await this.issueSession(stored.id);
    if (!token) return failure('server', '服务器暂时不可用');
    this.log(`登录成功：${name}`);
    return { ok: true, userId: stored.id, user: name, token };
  }

  private async verifyOrDecoy(password: unknown): Promise<false> {
    if (!this.decoy) {
      this.decoy = hashPassword(randomBytes(16).toString('hex'));
    }
    // 传进来的可能根本不是字符串（畸形消息），照样要走一次散列把时间抹平
    const probe = typeof password === 'string' ? password : '';
    await verifyPassword(probe, await this.decoy).catch(() => undefined);
    return false;
  }

  /** 会话 id 就是 token；库里没有这一行（或已过期）就等于无效 */
  async issueSession(userId: string): Promise<string | null> {
    const token = randomBytes(SESSION_TOKEN_BYTES).toString('hex');
    try {
      await this.db.query(
        `INSERT INTO sessions (id, user_id, expires_at)
         VALUES ($1, $2, now() + ($3::double precision * interval '1 millisecond'))`,
        [token, userId, SESSION_TTL_MS]
      );
      await this.db.query(
        `DELETE FROM sessions WHERE user_id = $1 AND id NOT IN (
             SELECT id FROM sessions WHERE user_id = $1
              ORDER BY created_at DESC LIMIT $2
         )`,
        [userId, SESSIONS_PER_USER_MAX]
      );
      return token;
    } catch (error) {
      this.log(`会话写入失败：${describeError(error)}`);
      return null;
    }
  }

  async resolveSession(token: string): Promise<SessionIdentity | null> {
    try {
      const { rows } = await this.db.query<{ user_id: string; user: string }>(
        `SELECT s.user_id, u."user"
           FROM sessions s
           JOIN users u ON u.id = s.user_id
          WHERE s.id = $1 AND s.expires_at > now()`,
        [token]
      );
      const row = rows[0];
      return row ? { userId: row.user_id, user: row.user, token } : null;
    } catch (error) {
      this.log(`会话查询失败：${describeError(error)}`);
      return null;
    }
  }

  async pruneExpiredSessions(): Promise<void> {
    try {
      const { rowCount } = await this.db.query(`DELETE FROM sessions WHERE expires_at <= now()`);
      if (rowCount) this.log(`清理过期会话 ${rowCount} 条`);
    } catch (error) {
      this.log(`清理过期会话失败：${describeError(error)}`);
    }
  }
}

/** 自描述散列串：验的一方不需要记得当初用了什么参数 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_LENGTH);
  const derived = await deriveKey(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_COST, SCRYPT_BLOCK_SIZE, SCRYPT_PARALLELISM);
  return [
    HASH_TAG,
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELISM,
    salt.toString('hex'),
    derived.toString('hex')
  ].join('$');
}

/**
 * 校验：先按串里的参数重算，再 timingSafeEqual。
 * 任何解析问题都返回 false（当作密码不对），不抛——错误消息里可能带串内容，
 * 而那个串是散列，不该出现在任何输出通道。
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== HASH_FIELD_COUNT + 1 || parts[0] !== HASH_TAG) return false;
  const [, costText, blockText, parallelText, saltText, hashText] = parts;
  if (!costText || !blockText || !parallelText || !saltText || !hashText) return false;
  const cost = Number(costText);
  const block = Number(blockText);
  const parallel = Number(parallelText);
  if (!Number.isFinite(cost) || !Number.isFinite(block) || !Number.isFinite(parallel)) return false;
  const salt = Buffer.from(saltText, 'hex');
  const expected = Buffer.from(hashText, 'hex');
  if (salt.length === 0 || expected.length === 0) return false;
  try {
    const derived = await deriveKey(password, salt, expected.length, cost, block, parallel);
    // timingSafeEqual 对长度不同的输入会抛，所以先自己比长度
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function failure(code: AuthCode, message: string): AuthResult {
  return { ok: false, code, message };
}
