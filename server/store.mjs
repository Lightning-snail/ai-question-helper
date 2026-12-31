/**
 * Local store and configuration helpers for the invite-code service.
 *
 * Uses Node's built-in SQLite (Node 24+). No external runtime dependency is
 * required: copy server/config.example.json to server/config.json, fill in
 * the upstream model, and run `npm run server`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = process.env.AIQH_CONFIG
  ? path.resolve(process.env.AIQH_CONFIG)
  : path.join(REPO_ROOT, 'server', 'config.json');
export const EXAMPLE_CONFIG_PATH = path.join(REPO_ROOT, 'server', 'config.example.json');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_GROUPS = 4;
const CODE_GROUP_SIZE = 4;
const DEFAULT_TOKEN_TTL_DAYS = 30;
const DEFAULT_INVITE_DAYS = 30;
const DEFAULT_MAX_USES = 1;
const DEFAULT_DAILY_REQUESTS = 80;
const DEFAULT_DAILY_TOKENS = 200_000;
const DEFAULT_MAX_BODY_BYTES = 12 * 1024 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 300_000;

function positiveInt(value, fallback, { min = 1, max = 1_000_000 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/**
 * Load server/config.json and apply a few optional AIQH_* environment
 * overrides. Throws a readable error when the config is missing/invalid.
 */
export function loadConfig(env = process.env) {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      `找不到服务端配置：${CONFIG_PATH}\n` +
        `请先执行：cp server/config.example.json server/config.json，再填写 models。`,
    );
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (error) {
    throw new Error(`服务端配置不是合法 JSON：${error.message}`);
  }

  let rawModels;
  if (env.AIQH_MODELS_JSON) {
    try {
      rawModels = JSON.parse(env.AIQH_MODELS_JSON);
    } catch {
      throw new Error('AIQH_MODELS_JSON 不是合法 JSON 数组。');
    }
  } else if (Array.isArray(raw.models)) {
    rawModels = raw.models;
  } else if (raw.upstream && typeof raw.upstream === 'object') {
    // Backward compatibility for a v1.2 single-upstream config.
    rawModels = [raw.upstream];
  } else {
    throw new Error('配置里至少需要一个 models 项（或旧版的 upstream 项）。');
  }
  if (!Array.isArray(rawModels) || rawModels.length === 0) {
    throw new Error('models 必须是非空数组。');
  }

  const models = rawModels.map((rawModel, index) => {
    const source = rawModel && typeof rawModel === 'object' ? rawModel : {};
    const protocol = String(source.protocol || 'openai').toLowerCase();
    if (!['openai', 'anthropic'].includes(protocol)) {
      throw new Error(`models[${index}].protocol 只能是 "openai" 或 "anthropic"。`);
    }
    const id = String(source.id || source.model || `model-${index + 1}`).trim();
    const upstreamModel = String(source.model || id).trim();
    const baseUrl = String(source.baseUrl || '').trim().replace(/\/+$/, '');
    if (!id) throw new Error(`models[${index}].id 不能为空。`);
    if (!baseUrl) throw new Error(`models[${index}].baseUrl 不能为空。`);
    if (!upstreamModel) throw new Error(`models[${index}].model 不能为空。`);
    return {
      id,
      name: String(source.name || upstreamModel).trim() || upstreamModel,
      protocol,
      baseUrl,
      model: upstreamModel,
      apiKey: String(source.apiKey || '').trim(),
      vision:
        source.vision === true || String(source.vision).toLowerCase() === 'true',
      maxTokens: positiveInt(source.maxTokens, 4096, { min: 64, max: 16384 }),
    };
  });
  const seenIds = new Set();
  for (const model of models) {
    if (seenIds.has(model.id)) throw new Error(`models 中存在重复的 id：${model.id}`);
    seenIds.add(model.id);
  }

  let defaultModelId = String(
    env.AIQH_DEFAULT_MODEL_ID || raw.defaultModelId || models[0].id,
  ).trim();
  if (!seenIds.has(defaultModelId)) {
    throw new Error(`defaultModelId "${defaultModelId}" 不存在于 models 中。`);
  }

  const rawLimits = raw.limits || {};
  const inviteDefaultDays = Math.max(
    0,
    Math.trunc(
      Number(env.AIQH_INVITE_DEFAULT_DAYS ?? rawLimits.inviteDefaultDays ?? DEFAULT_INVITE_DAYS) ||
        0,
    ),
  );

  return {
    configPath: CONFIG_PATH,
    host: String(env.AIQH_HOST || raw.host || '127.0.0.1'),
    port: positiveInt(env.AIQH_PORT || raw.port, 8787, { min: 1, max: 65535 }),
    dbFile: path.resolve(
      REPO_ROOT,
      env.AIQH_DB_FILE || raw.dbFile || 'server/data/invite.sqlite',
    ),
    timezone: String(env.AIQH_TIMEZONE || raw.timezone || 'Asia/Shanghai'),
    models,
    defaultModelId,
    limits: {
      dailyRequests: positiveInt(
        env.AIQH_DAILY_REQUESTS || rawLimits.dailyRequests,
        DEFAULT_DAILY_REQUESTS,
        { min: 1, max: 1_000_000 },
      ),
      dailyTokens: positiveInt(
        env.AIQH_DAILY_TOKENS || rawLimits.dailyTokens,
        DEFAULT_DAILY_TOKENS,
        { min: 1, max: 100_000_000 },
      ),
      tokenTtlDays: positiveInt(
        env.AIQH_TOKEN_TTL_DAYS || rawLimits.tokenTtlDays,
        DEFAULT_TOKEN_TTL_DAYS,
        { min: 1, max: 3650 },
      ),
      inviteDefaultDays,
      inviteDefaultMaxUses: positiveInt(
        env.AIQH_INVITE_DEFAULT_MAX_USES || rawLimits.inviteDefaultMaxUses,
        DEFAULT_MAX_USES,
        { min: 1, max: 100_000 },
      ),
      maxBodyBytes: positiveInt(
        env.AIQH_MAX_BODY_BYTES || rawLimits.maxBodyBytes,
        DEFAULT_MAX_BODY_BYTES,
        { min: 64 * 1024, max: 64 * 1024 * 1024 },
      ),
      upstreamTimeoutMs: positiveInt(
        env.AIQH_UPSTREAM_TIMEOUT_MS || rawLimits.upstreamTimeoutMs,
        DEFAULT_UPSTREAM_TIMEOUT_MS,
        { min: 10_000, max: 3_600_000 },
      ),
    },
  };
}

export function openStore(dbFile) {
  if (dbFile !== ':memory:') {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  }
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS invite_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      code_prefix TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      max_activations INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      code_id TEXT NOT NULL REFERENCES invite_codes(id) ON DELETE CASCADE,
      install_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(code_id, install_id)
    );
    CREATE TABLE IF NOT EXISTS usage_daily (
      device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (device_id, day)
    );
    CREATE INDEX IF NOT EXISTS idx_devices_code ON devices(code_id);
  `);
  return db;
}

export function normalizeInviteCode(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function hashCode(code) {
  return crypto.createHash('sha256').update(normalizeInviteCode(code)).digest('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

export function generateInviteCode() {
  const groups = [];
  for (let g = 0; g < CODE_GROUPS; g += 1) {
    let group = '';
    for (let i = 0; i < CODE_GROUP_SIZE; i += 1) {
      group += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
    groups.push(group);
  }
  return groups.join('-');
}

export function createInvite(
  db,
  { label = '', note = '', days = DEFAULT_INVITE_DAYS, maxUses = DEFAULT_MAX_USES } = {},
) {
  const now = Date.now();
  const expiresAt = Number(days) > 0 ? now + Number(days) * 86_400_000 : null;
  const maxActivations = positiveInt(maxUses, DEFAULT_MAX_USES, {
    min: 1,
    max: 100_000,
  });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateInviteCode();
    const id = crypto.randomUUID();
    try {
      db.prepare(
        `INSERT INTO invite_codes
          (id, code_hash, code_prefix, label, note, created_at, expires_at, max_activations, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      ).run(
        id,
        hashCode(code),
        code.slice(0, 4),
        String(label || '').slice(0, 120),
        String(note || '').slice(0, 500),
        now,
        expiresAt,
        maxActivations,
      );
      return {
        id,
        code,
        codePrefix: code.slice(0, 4),
        label: String(label || ''),
        note: String(note || ''),
        createdAt: now,
        expiresAt,
        maxActivations,
        active: true,
      };
    } catch (error) {
      if (/UNIQUE|constraint/i.test(String(error?.message))) continue;
      throw error;
    }
  }
  throw new Error('生成邀请码失败，请重试。');
}

export function inviteStatus(row, now = Date.now()) {
  if (!row.active) return 'revoked';
  if (row.expires_at && row.expires_at <= now) return 'expired';
  if (Number(row.used || 0) >= Number(row.max_activations)) return 'full';
  return 'active';
}

export function listInvites(db) {
  const rows = db
    .prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM devices d WHERE d.code_id = c.id AND d.active = 1) AS used
       FROM invite_codes c
       ORDER BY c.created_at DESC`,
    )
    .all();
  return rows.map((row) => ({
    ...row,
    used: Number(row.used || 0),
    status: inviteStatus(row),
  }));
}

/** Accept an exact id, an id prefix, or the plain invite code. */
export function findInvite(db, ref) {
  const text = String(ref || '').trim();
  if (!text) return null;

  const exact = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(text);
  if (exact) return exact;

  const byCode = db
    .prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
    .get(hashCode(text));
  if (byCode) return byCode;

  if (text.length >= 3) {
    const rows = db
      .prepare('SELECT * FROM invite_codes WHERE id LIKE ? ORDER BY created_at DESC LIMIT 2')
      .all(`${text}%`);
    if (rows.length === 1) return rows[0];
    if (rows.length > 1) throw new Error('编号前缀不唯一，请多输入几位。');
  }
  return null;
}

export function revokeInvite(db, inviteId) {
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const invite = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(inviteId);
    if (!invite) throw new Error('邀请码记录不存在。');
    db.prepare('UPDATE invite_codes SET active = 0 WHERE id = ?').run(inviteId);
    db.prepare('UPDATE devices SET active = 0 WHERE code_id = ?').run(inviteId);
    db.exec('COMMIT');
    return { ...invite, active: false, revokedAt: now };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw error;
  }
}

export function dayKey(timezone = 'Asia/Shanghai', date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatTime(ms, timezone = 'Asia/Shanghai') {
  if (!ms) return '永不过期';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}
