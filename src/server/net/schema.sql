-- ============================================================================
-- M1 权威数据模型（docs/multiplayer.md §4 M1、AGENTS.md §39）
--
-- 三条硬约束都落在结构上，而不是靠代码自觉：
--   1. seed 是**列**（worlds.seed bigint not null）。今天浏览器把它放在
--      localStorage['ecovillage.worldSeed']，换设备就等于换一张地图。
--      M1 的"云存档"意义全在这一列上。
--   2. 会话 token 就是 sessions.id，带 expires_at，没有"永久"这一档；
--      user_id 上 ON DELETE CASCADE，删号即断会话。
--   3. 一账号一世界（worlds.owner_id UNIQUE）。M2 才把它换成成员表。
--
-- 幂等：全份文件可在每次启动整体重放（全部 IF NOT EXISTS），所以不需要迁移工具。
-- 要改列时请另开 0002_xxx.sql 追加到 db.ts 的清单里，别在本文件里就地改——
-- 已建好的表不会被 CREATE TABLE IF NOT EXISTS 更新，改动会静默不生效。
--
-- citext 用来让账号名大小写不敏感（"Tom" 与 "tom" 是同一个号）。
-- 托管库（RDS/Supabase 一类）若不授权 CREATE EXTENSION citext，
-- 替代写法是 text 列 + CREATE UNIQUE INDEX ON users (lower("user"))，
-- 届时 auth.ts 里所有按 "user" 查询的地方都不用动。
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS citext;

-- 账号：pass_hash 是 scrypt$N$r$p$<saltHex>$<hashHex> 自描述串，参数变了也能验。
-- 这一列永远不进日志、不进任何响应体。
CREATE TABLE IF NOT EXISTS users (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "user"     citext      NOT NULL UNIQUE,
  pass_hash  text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 会话：token 即主键，所以按 token 查会话走 PK 索引，不再另建索引。
-- 过期行由服务端定时清（sessions_expires_at_idx 让清理是范围扫描而不是全表）。
CREATE TABLE IF NOT EXISTS sessions (
  id         text        PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx    ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

-- 世界：save_payload 存的是 SaveSystem 已经编码好的整串（明文头 + gzip+base64 体），
-- text 列即可——编码/压缩/版本判断都在 src/game/systems/SaveSystem.ts 里，服务端不重做一遍。
-- 新开局的 payload 实测 ~855 KB，所以只在连接/重连时下发全量，稳态走差量。
CREATE TABLE IF NOT EXISTS worlds (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid        NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  seed         bigint      NOT NULL,
  save_payload text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
