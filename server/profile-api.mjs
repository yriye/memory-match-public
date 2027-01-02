/**
 * 封测期档案码与联机房间服务（零依赖单文件，仅 Node 内建模块：node:http / node:crypto / node:fs/promises / node:path / node:url）。
 * 服务端用 node:crypto 随机生成 4 位档案码并在 create 201 一次性返回，只存 HMAC 永不存明文；联机房间仅存内存、不写 store.json。
 * 仅监听 127.0.0.1，服务端运行要求 Node ≥18（仅使用 node:crypto，不依赖 globalThis.crypto）。
 */
import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
/** 默认 store.json 路径（server/data/store.json）。 */
export const DEFAULT_STORE_PATH = path.join(MODULE_DIR, 'data', 'store.json');
/** 单条快照信封最大 UTF-8 字节数。 */
export const MAX_SNAPSHOT_BYTES = 32768;
/** 封测档案总数上限。 */
export const MAX_PROFILES = 5000;
/** 每个档案服务器保留的逐局游戏记录上限（超出淘汰最旧）。 */
export const RECORDS_LIMIT = 1000;
/** 服务器排行榜公开返回的名次上限（内部保留全部上榜玩家用于「我的名次」）。 */
export const LEADERBOARD_LIMIT = 100;
/** 服务器排行榜榜单键（自由局 / 星图 / 联机对战）。 */
export const LEADERBOARD_BOARDS = Object.freeze(['freeplay', 'starmap', 'room']);
/** 游戏记录模式键。 */
export const RECORD_MODES = Object.freeze(['freeplay', 'level', 'variation', 'room', 'challenge']);
/** 玩家最高记录模式键（星图关卡复用 mode=level 的整体最高分）。 */
export const BEST_MODES = Object.freeze(['freeplay', 'level', 'variation', 'room', 'challenge']);
const MODE_TO_BOARD = Object.freeze({ freeplay: 'freeplay', level: 'starmap', room: 'room' });
const RECORD_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;
const RECORD_END_REASONS = Object.freeze(['clear', 'time', 'mistakes', 'quit']);
const RECORD_COMMON_KEYS = Object.freeze(['id', 'mode', 'playedAt', 'win', 'endReason', 'score', 'usedMs', 'mistakes', 'attempts', 'maxCombo', 'matched', 'pairs']);
const RECORD_MODE_KEYS = Object.freeze({
  freeplay: ['difficulty', 'variant', 'series', 'back', 'layout', 'trial'],
  level: ['levelKey', 'difficulty', 'variant', 'stars'],
  variation: ['weekKey', 'difficulty', 'variant', 'series'],
  room: ['difficulty', 'variant', 'players'],
  challenge: ['version', 'levelKey', 'difficulty', 'variant', 'stars'],
});
const BOARD_ENTRY_KEYS = Object.freeze(['profileId', 'nickname', 'score', 'usedMs', 'playedAt', 'difficulty', 'variant', 'series', 'back', 'layout', 'levelKey', 'stars', 'players', 'mistakes', 'maxCombo']);
/** 档案码字符集（31 个，去易混 i/l/o/0/1）。 */
export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** 档案码长度。 */
export const CODE_LENGTH = 4;
/** 单次 create 撞码时服务端内部重试生成上限。 */
const MAX_CODE_ATTEMPTS = 16;

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CODE_REGEX = new RegExp(`^[a-hjkmnp-z2-9]{${CODE_LENGTH}}$`);
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const PROFILE_KEYS = ['code_ver', 'code_hmac', 'snapshot', 'schema_ver', 'rev', 'created_at', 'updated_at'];
const MAX_BODY_BYTES = 1_000_000;

const MSG_RESTORE_INVALID = '档案码无效或暂不可用，请核对后重试';
const MSG_CREATE_CONFLICT = '生成失败，请重试';
const MSG_BAD_REQUEST = '请求参数无效';
const MSG_BODY_INVALID = '请求体无效';
const MSG_PAYLOAD_TOO_LARGE = '请求过大';
const MSG_UNAUTHORIZED = '未授权';
const MSG_NOT_FOUND = '接口不存在';
const MSG_METHOD_NOT_ALLOWED = '请求方法不允许';
const MSG_RATE_LIMITED = '操作太频繁，请稍后再试';
const MSG_UNAVAILABLE = '服务暂不可用';
const MSG_INTERNAL = '服务暂不可用，请稍后重试';
const MSG_PROFILES_FULL = '封测名额已满';

const ROUTES = {
  '/api/ping': ['GET'],
  '/api/v1/profile/create': ['POST'],
  '/api/v1/profile/restore': ['POST'],
  '/api/v1/profile/me': ['GET', 'PUT'],
  '/api/v1/profile/records': ['GET', 'POST'],
  '/api/v1/leaderboard': ['GET'],
  '/api/v1/visit': ['POST'],
  '/api/v1/room/create': ['POST'],
  '/api/v1/room/join': ['POST'],
  '/api/v1/room/sync': ['POST'],
  '/api/v1/room/settings': ['POST'],
  '/api/v1/room/start': ['POST'],
  '/api/v1/room/result': ['POST'],
  '/api/v1/room/leave': ['POST'],
  '/api/v1/room/rematch': ['POST'],
};

const DEFAULT_CONTENT_DIR = path.join(MODULE_DIR, '..', 'content');
const ROOM_LAYOUTS = new Set(['random', 'classic', 'fan', 'stagger']);
const ROOM_SETTING_KEYS = ['difficulty', 'variant', 'series', 'back', 'layout'];
const ROOM_OPTIONAL_SETTING_KEYS = ['bgm'];
const ROOM_SETTING_ALL_KEYS = new Set([...ROOM_SETTING_KEYS, ...ROOM_OPTIONAL_SETTING_KEYS]);
const ROOM_SETTING_DEFAULTS = Object.freeze({ bgm: 'auto' });
const ROOM_RESULT_KEYS = ['win', 'score', 'usedMs', 'matched', 'pairs', 'mistakes', 'attempts', 'maxCombo', 'endReason'];
const ROOM_END_REASONS = new Set(['clear', 'time', 'mistakes', 'quit']);
const MAX_ROOMS = 2000;
const MAX_ROOM_CODE_SPACE = 10000;
const MAX_ROOM_MEMBERS = 4;
const MAX_ROOM_CODE_ATTEMPTS = 50;
const ROOM_START_DELAY_MS = 3000;
const ROOM_DEADLINE_GRACE_MS = 30_000;
const ROOM_LATE_RESULT_WINDOW_MS = 60_000;
const ROOM_ONLINE_WINDOW_MS = 20_000;
const ROOM_REMATCH_WINDOW_MS = 15_000;
const ROOM_LOBBY_TTL_MS = 30 * 60_000;
const ROOM_ENDED_TTL_MS = 10 * 60_000;
const ROOM_SWEEP_INTERVAL_MS = 1000;
const ROOM_SWEEP_BATCH_SIZE = 256;

const DEFAULT_ROOM_RATE_LIMIT = {
  createPerMinute: 10,
  joinPerMinute: 30,
  otherPerMinute: 600,
  windowMs: 60_000,
};

const MSG_ROOM_NOT_FOUND = '房间不存在或已结束';
const MSG_ROOM_FULL = '房间已满';
const MSG_ROOM_STARTED = '对局已开始，无法加入';
const MSG_ROOM_BAD_CODE = '房间码格式无效';
const MSG_ROOM_BAD_NAME = '昵称无效';
const MSG_ROOM_AUTH = '房间身份无效';
const MSG_ROOM_HOST_ONLY = '只有房主可以操作';
const MSG_ROOM_NOT_LOBBY = '当前阶段无法修改设置';
const MSG_ROOM_START_MIN = '至少需要 2 人才能开始';
const MSG_ROOM_START_STATE = '当前阶段无法开始';
const MSG_ROOM_BAD_SETTINGS = '房间设置无效';
const MSG_ROOM_NOT_PLAYING = '当前阶段无法提交成绩';
const MSG_ROOM_BAD_RESULT = '成绩无效';
const MSG_ROOM_NOT_ENDED = '当前阶段无法再来一局';
const MSG_ROOM_BUSY = '房间服务繁忙，请稍后再试';

const DEFAULT_RATE_LIMIT = {
  codePerMinute: 5,
  codePerHour: 30,
  profilePerMinute: 60,
  minuteMs: 60_000,
  hourMs: 3_600_000,
};

// 桶数达到阈值且新建桶时按窗口节流做全量过期清理（不每请求扫描）；另有硬上限防止极端伪造 IP 导致内存无限增长。
const RATE_LIMIT_PRUNE_THRESHOLD = 1024;
const MAX_RATE_LIMIT_BUCKETS = 8192;

/**
 * 创建联机房间专用的内存滑动窗口限流器（独立于档案限流桶；不落盘、不记 IP；重启即清空）。
 * @param {{ now: () => number, limits: { createPerMinute: number, joinPerMinute: number, otherPerMinute: number, windowMs: number } }} options
 * @returns {{ take: (kind: 'create' | 'join' | 'other', ip: string) => { allowed: boolean, retryAfterSec?: number }, bucketCount: () => number }} `bucketCount` 仅供测试观察过期清理
 */
export function createRoomRateLimiter({ now, limits }) {
  const buckets = new Map();
  const kindLimits = {
    create: limits.createPerMinute,
    join: limits.joinPerMinute,
    other: limits.otherPerMinute,
  };
  const windowMs = limits.windowMs;
  const isBucketExpired = (bucket, t) => {
    for (const stamps of Object.values(bucket)) {
      if (stamps.length && t - stamps[stamps.length - 1] < windowMs) return false;
    }
    return true;
  };
  let lastPruneAt = -Infinity;
  const pruneExpired = (t) => {
    for (const [ip, bucket] of buckets) {
      if (isBucketExpired(bucket, t)) buckets.delete(ip);
    }
  };
  function take(kind, ip) {
    const t = now();
    let bucket = buckets.get(ip);
    if (!bucket) {
      // 每 windowMs 最多全量清理一次（阈值以下不扫描），避免每请求全表扫描
      if (buckets.size >= RATE_LIMIT_PRUNE_THRESHOLD && t - lastPruneAt >= windowMs) {
        lastPruneAt = t;
        pruneExpired(t);
      }
      if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      bucket = { create: [], join: [], other: [] };
      buckets.set(ip, bucket);
    }
    const stamps = bucket[kind];
    while (stamps.length && t - stamps[0] >= windowMs) stamps.shift();
    if (stamps.length >= kindLimits[kind]) {
      const wait = stamps[0] + windowMs - t;
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(wait / 1000)) };
    }
    stamps.push(t);
    return { allowed: true };
  }
  return { take, bucketCount: () => buckets.size };
}

export function createRateLimiter({ now, limits }) {
  const buckets = new Map();
  function isExpired(bucket, t) {
    const hourCutoff = t - limits.hourMs;
    for (const stamp of bucket.code) if (stamp > hourCutoff) return false;
    const minuteCutoff = t - limits.minuteMs;
    for (const stamp of bucket.profile) if (stamp > minuteCutoff) return false;
    return true;
  }
  let lastPruneAt = -Infinity;
  const pruneExpired = (t) => {
    for (const [ip, bucket] of buckets) {
      if (isExpired(bucket, t)) buckets.delete(ip);
    }
  };
  function take(kind, ip) {
    const t = now();
    let bucket = buckets.get(ip);
    if (!bucket) {
      // 每 minuteMs 最多全量清理一次（阈值以下不扫描），避免每请求全表扫描
      if (buckets.size >= RATE_LIMIT_PRUNE_THRESHOLD && t - lastPruneAt >= limits.minuteMs) {
        lastPruneAt = t;
        pruneExpired(t);
      }
      if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      bucket = { code: [], profile: [] };
      buckets.set(ip, bucket);
    }
    const stamps = bucket[kind];
    if (kind === 'code') {
      while (stamps.length && t - stamps[0] >= limits.hourMs) stamps.shift();
      let minuteStart = 0;
      while (minuteStart < stamps.length && t - stamps[minuteStart] >= limits.minuteMs) minuteStart += 1;
      const minuteCount = stamps.length - minuteStart;
      const waits = [];
      if (minuteCount >= limits.codePerMinute) {
        waits.push(stamps[minuteStart] + limits.minuteMs - t);
      }
      if (stamps.length >= limits.codePerHour) {
        waits.push(stamps[0] + limits.hourMs - t);
      }
      if (waits.length) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(Math.min(...waits) / 1000)) };
      }
      stamps.push(t);
      return { allowed: true };
    }
    while (stamps.length && t - stamps[0] >= limits.minuteMs) stamps.shift();
    if (stamps.length >= limits.profilePerMinute) {
      const wait = stamps[0] + limits.minuteMs - t;
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(wait / 1000)) };
    }
    stamps.push(t);
    return { allowed: true };
  }
  return { take, bucketCount: () => buckets.size };
}

/**
 * 解析真实客户端 IP：直连 socket 为 loopback（本机 Caddy 反代）时取 X-Forwarded-For 首跳，否则用 socket 地址（忽略 XFF）。
 * @param {string | undefined} remoteAddress
 * @param {string | string[] | undefined} forwardedFor
 * @returns {string}
 */
export function resolveRealIp(remoteAddress, forwardedFor) {
  const addr = typeof remoteAddress === 'string' ? remoteAddress : '';
  if (!LOOPBACK.has(addr)) return addr;
  const raw = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor;
  const first = typeof raw === 'string' ? raw.split(',')[0].trim() : '';
  return first || addr;
}

/**
 * 归一化档案码：trim、转小写、去空白与连字符；不做 o→0 / i→1 纠正猜测。
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeCode(input) {
  if (typeof input !== 'string') return '';
  return input.trim().toLowerCase().replace(/[\s-]+/g, '');
}

/**
 * 校验已归一化的 4 位档案码。
 * @param {unknown} code
 * @returns {boolean}
 */
export function isValidCode(code) {
  return typeof code === 'string' && code.length === CODE_LENGTH && CODE_REGEX.test(code);
}

/**
 * 服务端随机生成 4 位档案码：逐字节拒绝采样保证均匀（byte >= 248 重抽，否则 byte % 31 取字符）。
 * 默认随机源 node:crypto randomBytes；可注入仅用于测试，生产路径固定默认。
 * @param {(size: number) => Uint8Array} [randomBytesImpl]
 * @returns {string}
 */
export function generateProfileCode(randomBytesImpl = randomBytes) {
  if (typeof randomBytesImpl !== 'function') throw new TypeError('randomBytes 实现缺失');
  /** @type {string[]} */
  const chars = [];
  while (chars.length < CODE_LENGTH) {
    const bytes = randomBytesImpl(CODE_LENGTH);
    for (let i = 0; i < bytes.length && chars.length < CODE_LENGTH; i += 1) {
      const byte = bytes[i];
      if (byte >= 248) continue;
      chars.push(CODE_ALPHABET[byte % CODE_ALPHABET.length]);
    }
  }
  return chars.join('');
}

/**
 * 计算档案码 HMAC-SHA256（存储与查询只保留该值，永不存明文码）。
 * @param {string} pepper
 * @param {string} normalizedCode
 * @returns {string} 64 位小写 hex
 */
export function computeCodeHmac(pepper, normalizedCode) {
  return createHmac('sha256', pepper).update(normalizedCode, 'utf8').digest('hex');
}

/**
 * 服务端随机生成 4 位数字房间码：逐字节拒绝采样（byte >= 250 重抽，否则 byte % 10 取数字）。
 * @param {(size: number) => Uint8Array} [randomBytesImpl]
 * @returns {string}
 */
export function generateRoomCode(randomBytesImpl = randomBytes) {
  if (typeof randomBytesImpl !== 'function') throw new TypeError('randomBytes 实现缺失');
  const digits = [];
  while (digits.length < 4) {
    const bytes = randomBytesImpl(4);
    for (let i = 0; i < bytes.length && digits.length < 4; i += 1) {
      const byte = bytes[i];
      if (byte >= 250) continue;
      digits.push(String(byte % 10));
    }
  }
  return digits.join('');
}

/**
 * 派生 syncToken：`profileId.HMAC-SHA256(syncPepper, profileId)`。
 * @param {string} syncPepper
 * @param {string} profileId
 * @returns {string}
 */
export function deriveSyncToken(syncPepper, profileId) {
  const signature = createHmac('sha256', syncPepper).update(profileId, 'utf8').digest('hex');
  return `${profileId}.${signature}`;
}

/**
 * 校验 syncToken 签名（timingSafeEqual 等时比较）；非法格式或签名不符返回 null。
 * @param {string} syncPepper
 * @param {unknown} token
 * @returns {string | null} 通过时返回 profileId
 */
export function verifySyncToken(syncPepper, token) {
  if (typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const profileId = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!HEX32.test(profileId) || !HEX64.test(signature)) return null;
  const expected = createHmac('sha256', syncPepper).update(profileId, 'utf8').digest('hex');
  const actualBuf = Buffer.from(signature, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length) return null;
  return timingSafeEqual(actualBuf, expectedBuf) ? profileId : null;
}

function readBearer(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIsoTimestamp(value) {
  if (typeof value !== 'string') return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  try {
    return new Date(ms).toISOString() === value;
  } catch {
    return false;
  }
}

/**
 * 快照信封 JSON 的 UTF-8 字节数。
 * @param {unknown} snapshot
 * @returns {number}
 */
export function snapshotByteLength(snapshot) {
  return Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
}

/**
 * 校验快照信封 `{ schemaVer: 2, payload: { version: 3 | 4, ... } }` 且不超过 32KB。
 * 同时接受 v3（旧客户端过渡）与 v4（账本档案），其余版本拒绝。
 * @param {unknown} snapshot
 * @returns {boolean}
 */
export function isValidSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return false;
  if (snapshot.schemaVer !== 2) return false;
  if (!isPlainObject(snapshot.payload)) return false;
  const version = snapshot.payload.version;
  if (version !== 3 && version !== 4) return false;
  return snapshotByteLength(snapshot) <= MAX_SNAPSHOT_BYTES;
}

/**
 * 启动/写盘前校验 store.json 整体结构、字段白名单、HMAC 唯一性与时间格式；非法抛错（绝不覆盖原文件）。
 * @param {unknown} data
 * @returns {void}
 */
export function validateStoreData(data) {
  if (!isPlainObject(data)) throw new Error('store.json 结构非法：根必须为对象');
  const rootKeys = Object.keys(data);
  const extraRoot = rootKeys.some((key) => key !== 'profiles' && key !== 'visit_count');
  if (extraRoot || !isPlainObject(data.profiles)) {
    throw new Error('store.json 结构非法：根仅允许 profiles（必需，纯对象）与可选 visit_count');
  }
  if ('visit_count' in data && (!Number.isSafeInteger(data.visit_count) || data.visit_count < 0)) {
    throw new Error('store.json 结构非法：visit_count 必须为非负安全整数');
  }
  const seenHmac = new Set();
  for (const [id, profile] of Object.entries(data.profiles)) {
    if (!HEX32.test(id)) throw new Error('store.json 结构非法：档案 id 格式无效');
    if (!isPlainObject(profile)) throw new Error('store.json 结构非法：档案必须为对象');
    const keys = Object.keys(profile);
    if (keys.length !== PROFILE_KEYS.length || PROFILE_KEYS.some((key) => !(key in profile))) {
      throw new Error('store.json 结构非法：档案字段不完整或含多余字段');
    }
    if (profile.code_ver !== 1) throw new Error('store.json 结构非法：code_ver 必须为 1');
    if (typeof profile.code_hmac !== 'string' || !HEX64.test(profile.code_hmac)) {
      throw new Error('store.json 结构非法：code_hmac 必须为 64 位小写 hex');
    }
    if (seenHmac.has(profile.code_hmac)) throw new Error('store.json 结构非法：code_hmac 重复');
    seenHmac.add(profile.code_hmac);
    if (!isValidSnapshot(profile.snapshot)) throw new Error('store.json 结构非法：snapshot 信封非法或超限');
    if (profile.schema_ver !== 2) throw new Error('store.json 结构非法：schema_ver 必须为 2');
    if (!Number.isInteger(profile.rev) || profile.rev < 1) throw new Error('store.json 结构非法：rev 必须为正整数');
    if (!isIsoTimestamp(profile.created_at)) throw new Error('store.json 结构非法：created_at 必须为 ISO 时间');
    if (!isIsoTimestamp(profile.updated_at)) throw new Error('store.json 结构非法：updated_at 必须为 ISO 时间');
  }
}

/**
 * 读取并校验 store.json；文件不存在返回空 `{ profiles: {}, visit_count: 0 }`，旧 store 缺 visit_count 按 0 补齐，损坏/非法抛错。
 * @param {string} [storePath]
 * @returns {Promise<{ profiles: Record<string, any>, visit_count: number }>}
 */
export async function loadStore(storePath = DEFAULT_STORE_PATH) {
  let text;
  try {
    text = await readFile(storePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { profiles: {}, visit_count: 0 };
    throw new Error('store.json 读取失败');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('store.json 已损坏：JSON 无法解析');
  }
  validateStoreData(data);
  return { ...data, visit_count: data.visit_count ?? 0 };
}

/**
 * 原子写 store.json：串行临时文件 → fsync → chmod 600 → rename；失败清理临时文件并抛出。
 * 写盘始终带 visit_count（缺失按 0）。
 * @param {string} storePath
 * @param {{ profiles: Record<string, any>, visit_count?: number }} data
 * @returns {Promise<void>}
 */
export async function writeStoreAtomic(storePath, data) {
  validateStoreData(data);
  const normalized = 'visit_count' in data ? data : { ...data, visit_count: 0 };
  const dir = path.dirname(storePath);
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.store-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
  let handle;
  try {
    handle = await open(tmp, 'w', 0o600);
    await handle.writeFile(JSON.stringify(normalized), 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await chmod(tmp, 0o600);
    await rename(tmp, storePath);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // 忽略关闭失败
      }
    }
    try {
      await unlink(tmp);
    } catch {
      // 临时文件可能尚未创建
    }
    throw err;
  }
}

/**
 * 规范化逐局游戏记录（字段白名单 + 范围校验）；非法返回 null。
 * 最高记录种子与普通记录共用同一校验，种子还要求 win === true（调用方判断）。
 * @param {unknown} input
 * @returns {Record<string, any> | null}
 */
export function normalizeGameRecord(input) {
  if (!isPlainObject(input)) return null;
  const mode = input.mode;
  if (typeof mode !== 'string' || !RECORD_MODES.includes(mode)) return null;
  const allowed = new Set([...RECORD_COMMON_KEYS, ...RECORD_MODE_KEYS[mode]]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return null;
  }
  const { id, playedAt, win, endReason, score, usedMs, mistakes, attempts, maxCombo, matched, pairs } = input;
  if (typeof id !== 'string' || !RECORD_ID_REGEX.test(id)) return null;
  if (!isIsoTimestamp(playedAt)) return null;
  if (typeof win !== 'boolean') return null;
  if (typeof endReason !== 'string' || !RECORD_END_REASONS.includes(endReason)) return null;
  const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (
    !inRange(score, 0, 100000) ||
    !inRange(usedMs, 0, 86400000) ||
    !inRange(mistakes, 0, 10000) ||
    !inRange(attempts, 0, 100000) ||
    !inRange(maxCombo, 0, 1000) ||
    !inRange(matched, 0, 1000) ||
    !inRange(pairs, 1, 1000)
  ) {
    return null;
  }
  const out = { id, mode, playedAt, win, endReason, score, usedMs, mistakes, attempts, maxCombo, matched, pairs };
  for (const key of ['difficulty', 'variant', 'series', 'back', 'layout', 'levelKey', 'weekKey']) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string' || input[key].length < 1 || input[key].length > 64) return null;
    out[key] = input[key];
  }
  if (out.weekKey !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(out.weekKey)) return null;
  if (input.trial !== undefined) {
    if (typeof input.trial !== 'boolean') return null;
    out.trial = input.trial;
  }
  if (input.stars !== undefined) {
    if (!inRange(input.stars, 0, 3)) return null;
    out.stars = input.stars;
  }
  if (input.players !== undefined) {
    if (!inRange(input.players, 2, 4)) return null;
    out.players = input.players;
  }
  if (input.version !== undefined) {
    if (input.version !== 1 && input.version !== 2) return null;
    out.version = input.version;
  }
  if (mode === 'freeplay') {
    if (!out.difficulty || !out.variant || !out.series || !out.back) return null;
  } else if (mode === 'level') {
    if (!out.levelKey || !out.difficulty || out.stars === undefined) return null;
  } else if (mode === 'variation') {
    if (!out.weekKey || !out.difficulty) return null;
  } else if (mode === 'room') {
    if (!out.difficulty || !out.variant || out.players === undefined) return null;
  } else if (mode === 'challenge') {
    if (out.version === undefined) return null;
    if (out.version === 1 && !out.levelKey) return null;
    if (out.version === 2 && !out.difficulty) return null;
  }
  return out;
}

/** 最高记录比较：分数高者优，同分用时短者优。 */
export function isBetterGameRecord(candidate, current) {
  if (!current) return true;
  if (candidate.score !== current.score) return candidate.score > current.score;
  return candidate.usedMs < current.usedMs;
}

/**
 * 记录/最高记录/排行榜文件路径（均位于 store.json 同目录，测试临时 store 自动隔离）。
 * @param {string} storePath
 */
export function recordsDirFor(storePath) {
  return path.join(path.dirname(storePath), 'records');
}
export function profileRecordsFile(storePath, profileId) {
  if (!HEX32.test(profileId)) throw new Error('档案 id 无效');
  return path.join(recordsDirFor(storePath), `${profileId}.ndjson`);
}
export function profileBestsFile(storePath, profileId) {
  if (!HEX32.test(profileId)) throw new Error('档案 id 无效');
  return path.join(recordsDirFor(storePath), `${profileId}.bests.json`);
}
export function leaderboardsPathFor(storePath) {
  return path.join(path.dirname(storePath), 'leaderboards.json');
}

async function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);
  let handle;
  try {
    handle = await open(tmp, 'w', 0o600);
    await handle.writeFile(JSON.stringify(data), 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await chmod(tmp, 0o600);
    await rename(tmp, filePath);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // 忽略关闭失败
      }
    }
    try {
      await unlink(tmp);
    } catch {
      // 临时文件可能尚未创建
    }
    throw err;
  }
}

/** 读取档案逐局记录（文件不存在返回 []；损坏抛错，绝不静默丢数据）。 */
export async function loadProfileRecords(storePath, profileId) {
  const file = profileRecordsFile(storePath, profileId);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw new Error('records 文件读取失败');
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error('records 文件损坏：JSON 无法解析');
    }
    const record = normalizeGameRecord(parsed);
    if (!record) throw new Error('records 文件损坏：记录非法');
    out.push(record);
  }
  return out;
}

/** 读取档案最高记录（文件不存在返回 {}；损坏抛错）。 */
export async function loadProfileBests(storePath, profileId) {
  const file = profileBestsFile(storePath, profileId);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return {};
    throw new Error('bests 文件读取失败');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('bests 文件损坏：JSON 无法解析');
  }
  if (!isPlainObject(parsed) || parsed.version !== 1 || !isPlainObject(parsed.bests)) {
    throw new Error('bests 文件损坏：结构非法');
  }
  const out = {};
  for (const [mode, value] of Object.entries(parsed.bests)) {
    if (!BEST_MODES.includes(mode)) throw new Error('bests 文件损坏：模式非法');
    const record = normalizeGameRecord(value);
    if (!record || record.mode !== mode || record.win !== true) throw new Error('bests 文件损坏：记录非法');
    out[mode] = record;
  }
  return out;
}

function normalizeBoardEntry(input) {
  if (!isPlainObject(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== BOARD_ENTRY_KEYS.length || BOARD_ENTRY_KEYS.some((key) => !(key in input))) return null;
  const { profileId, nickname, score, usedMs, playedAt, mistakes, maxCombo } = input;
  if (typeof profileId !== 'string' || !HEX32.test(profileId)) return null;
  if (typeof nickname !== 'string' || nickname.length < 1 || nickname.length > 20) return null;
  if (!Number.isInteger(score) || score < 0 || score > 100000) return null;
  if (!Number.isInteger(usedMs) || usedMs < 0 || usedMs > 86400000) return null;
  if (!isIsoTimestamp(playedAt)) return null;
  if (!Number.isInteger(mistakes) || mistakes < 0 || mistakes > 10000) return null;
  if (!Number.isInteger(maxCombo) || maxCombo < 0 || maxCombo > 1000) return null;
  for (const key of ['difficulty', 'variant', 'series', 'back', 'layout', 'levelKey']) {
    if (typeof input[key] !== 'string' || input[key].length > 64) return null;
  }
  if (!Number.isInteger(input.stars) || input.stars < 0 || input.stars > 3) return null;
  if (!Number.isInteger(input.players) || input.players < 0 || input.players > 4) return null;
  return { ...input };
}

function compareBoardEntries(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  if (left.usedMs !== right.usedMs) return left.usedMs - right.usedMs;
  if (left.playedAt !== right.playedAt) return left.playedAt < right.playedAt ? -1 : 1;
  return left.profileId < right.profileId ? -1 : left.profileId > right.profileId ? 1 : 0;
}

/** 读取排行榜文件（不存在返回三张空榜；损坏抛错）。 */
export async function loadLeaderboards(storePath) {
  const empty = { freeplay: [], starmap: [], room: [] };
  let text;
  try {
    text = await readFile(leaderboardsPathFor(storePath), 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return empty;
    throw new Error('leaderboards 文件读取失败');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('leaderboards 文件损坏：JSON 无法解析');
  }
  if (!isPlainObject(parsed) || parsed.version !== 1 || !isPlainObject(parsed.boards)) {
    throw new Error('leaderboards 文件损坏：结构非法');
  }
  const rootKeys = Object.keys(parsed);
  if (rootKeys.length !== 2 || !('version' in parsed) || !('boards' in parsed)) {
    throw new Error('leaderboards 文件损坏：含多余字段');
  }
  const boardKeys = Object.keys(parsed.boards);
  if (boardKeys.length !== LEADERBOARD_BOARDS.length || LEADERBOARD_BOARDS.some((key) => !(key in parsed.boards))) {
    throw new Error('leaderboards 文件损坏：榜单键非法');
  }
  const out = { freeplay: [], starmap: [], room: [] };
  for (const board of LEADERBOARD_BOARDS) {
    const list = parsed.boards[board];
    if (!Array.isArray(list)) throw new Error('leaderboards 文件损坏：榜单非法');
    const seen = new Set();
    for (const item of list) {
      const entry = normalizeBoardEntry(item);
      if (!entry || seen.has(entry.profileId)) throw new Error('leaderboards 文件损坏：条目非法');
      seen.add(entry.profileId);
      out[board].push(entry);
    }
    out[board].sort(compareBoardEntries);
  }
  return out;
}

export async function writeLeaderboardsAtomic(storePath, boards) {
  await writeJsonAtomic(leaderboardsPathFor(storePath), { version: 1, boards });
}

/** 删除某档案的记录与最高记录文件（不存在忽略）。 */
export async function removeProfileRecordFiles(storePath, profileId) {
  for (const file of [profileRecordsFile(storePath, profileId), profileBestsFile(storePath, profileId)]) {
    try {
      await unlink(file);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
}

/** 把若干档案从排行榜全部榜单移除并原子写回（不存在 leaderboards 文件时忽略）。 */
export async function removeProfilesFromLeaderboards(storePath, profileIds) {
  const ids = new Set(profileIds);
  if (ids.size === 0) return;
  let text;
  try {
    text = await readFile(leaderboardsPathFor(storePath), 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw new Error('leaderboards 文件读取失败');
  }
  const boards = await loadLeaderboards(storePath);
  let changed = false;
  for (const board of LEADERBOARD_BOARDS) {
    const before = boards[board].length;
    boards[board] = boards[board].filter((entry) => !ids.has(entry.profileId));
    if (boards[board].length !== before) changed = true;
  }
  if (changed) await writeLeaderboardsAtomic(storePath, boards);
}

function sendJson(res, status, body, headers = {}) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks = [];
    const finish = (outcome) => {
      if (done) return;
      done = true;
      resolve(outcome);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        finish({ ok: false, status: 413, error: MSG_PAYLOAD_TOO_LARGE });
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      if (size === 0) {
        finish({ ok: false, status: 400, error: MSG_BODY_INVALID });
        return;
      }
      try {
        finish({ ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        finish({ ok: false, status: 400, error: MSG_BODY_INVALID });
      }
    });
    req.on('error', () => finish({ ok: false, status: 400, error: MSG_BODY_INVALID }));
    req.on('aborted', () => finish({ ok: false, status: 400, error: MSG_BODY_INVALID }));
  });
}

function createWriteQueue() {
  let tail = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.then(
      () => {},
      () => {},
    );
    return run;
  };
}

function normalizeRoomCode(input) {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/\s+/g, '');
}

function isValidRoomCode(code) {
  return typeof code === 'string' && /^\d{4}$/.test(code);
}

function normalizeRoomNickname(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const length = Array.from(trimmed).length;
  if (length < 1 || length > 10) return null;
  return trimmed;
}

function safeTokenEqual(expected, actual) {
  if (typeof actual !== 'string') return false;
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(actual, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function loadRoomContent(contentDir) {
  const readContentJson = async (name, allowArray = false) => {
    let text;
    try {
      text = await readFile(path.join(contentDir, name), 'utf8');
    } catch {
      throw new Error(`房间内容清单读取失败：${name}`);
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`房间内容清单损坏：${name}`);
    }
    if (!isPlainObject(data) && !(allowArray && Array.isArray(data))) throw new Error(`房间内容清单非法：${name}`);
    return data;
  };
  const difficulties = await readContentJson('difficulties.json');
  const variants = await readContentJson('variants.json');
  const series = await readContentJson('series.json');
  const backs = await readContentJson('backs.json');
  const shop = await readContentJson('shop.json', true);
  if (!Array.isArray(shop)) throw new Error('房间内容清单非法：shop.json');
  const bgmKeys = new Set(['auto']);
  for (const item of shop) {
    if (isPlainObject(item) && item.category === 'bgm' && item.available === true
      && typeof item.id === 'string' && item.id !== '') {
      bgmKeys.add(item.id);
    }
  }
  for (const cfg of Object.values(difficulties)) {
    if (
      !isPlainObject(cfg) ||
      !Number.isInteger(cfg.pairs) ||
      cfg.pairs < 1 ||
      typeof cfg.memorize !== 'number' ||
      !Number.isFinite(cfg.memorize) ||
      cfg.memorize < 0 ||
      typeof cfg.round !== 'number' ||
      !Number.isFinite(cfg.round) ||
      cfg.round <= 0
    ) {
      throw new Error('房间内容清单非法：difficulties.json');
    }
  }
  for (const cfg of Object.values(variants)) {
    if (!isPlainObject(cfg)) throw new Error('房间内容清单非法：variants.json');
    if (
      cfg.rule === 'memorize' &&
      (!isPlainObject(cfg.params) ||
        typeof cfg.params.seconds !== 'number' ||
        !Number.isFinite(cfg.params.seconds) ||
        cfg.params.seconds < 0)
    ) {
      throw new Error('房间内容清单非法：variants.json');
    }
  }
  return {
    difficulties,
    variants,
    difficultyKeys: new Set(Object.keys(difficulties)),
    variantKeys: new Set(['classic', ...Object.keys(variants)]),
    seriesKeys: new Set(Object.keys(series)),
    backKeys: new Set(Object.keys(backs)),
    bgmKeys,
  };
}

function validateRoomSettings(input, content) {
  if (!isPlainObject(input)) return null;
  const keys = Object.keys(input);
  for (const key of keys) {
    if (!ROOM_SETTING_ALL_KEYS.has(key)) return null;
  }
  for (const key of ROOM_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) return null;
  }
  for (const key of keys) {
    if (typeof input[key] !== 'string') return null;
  }
  const { difficulty, variant, series, back, layout } = input;
  if (!content.difficultyKeys.has(difficulty)) return null;
  if (!content.variantKeys.has(variant)) return null;
  if (!content.seriesKeys.has(series)) return null;
  if (!content.backKeys.has(back)) return null;
  if (!ROOM_LAYOUTS.has(layout)) return null;
  const bgm = Object.prototype.hasOwnProperty.call(input, 'bgm') ? input.bgm : ROOM_SETTING_DEFAULTS.bgm;
  if (!content.bgmKeys.has(bgm)) return null;
  return { difficulty, variant, series, back, layout, bgm };
}

function validateRoomResult(input, expectedPairs) {
  if (!isPlainObject(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== ROOM_RESULT_KEYS.length || ROOM_RESULT_KEYS.some((key) => !Object.prototype.hasOwnProperty.call(input, key))) {
    return null;
  }
  const { win, score, usedMs, matched, pairs, mistakes, attempts, maxCombo, endReason } = input;
  const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (typeof win !== 'boolean') return null;
  if (!inRange(score, 0, 100000)) return null;
  if (!inRange(usedMs, 0, 86400000)) return null;
  if (!inRange(matched, 0, expectedPairs)) return null;
  if (pairs !== expectedPairs) return null;
  if (!inRange(mistakes, 0, 10000)) return null;
  if (!inRange(attempts, 0, 100000)) return null;
  if (!inRange(maxCombo, 0, expectedPairs)) return null;
  if (!ROOM_END_REASONS.has(endReason)) return null;
  return { win, score, usedMs, matched, pairs, mistakes, attempts, maxCombo, endReason };
}

/**
 * 创建档案码与联机房间 API 实例（可注入 store 路径/端口/pepper/开关/限流/时钟/日志/内容目录供测试）。
 * 启用时两个 pepper 缺失或为空拒绝启动；仅监听 127.0.0.1。
 * @param {{
 *   storePath?: string,
 *   port?: number,
 *   codePepper?: string,
 *   syncPepper?: string,
 *   enabled?: boolean | string,
 *   rateLimit?: Partial<{ codePerMinute: number, codePerHour: number, profilePerMinute: number, minuteMs: number, hourMs: number }>,
 *   now?: () => number | Date,
 *   logger?: (line: string) => void,
 *   codeGenerator?: () => string,
 *   roomCodeGenerator?: () => string,
 *   roomRateLimit?: Partial<{ createPerMinute: number, joinPerMinute: number, otherPerMinute: number, windowMs: number }>,
 *   roomSweepIntervalMs?: number,
 *   roomSweepBatchSize?: number,
 *   maxRooms?: number,
 *   roomLogSampleRate?: number,
 *   onRoomTiming?: (info: { path: string, status: number, ms: number }) => void,
 *   contentDir?: string,
 * }} [options] `codeGenerator` / `roomCodeGenerator` 仅测试注入
 * @returns {Promise<{ server: import('node:http').Server, start: () => Promise<import('node:net').AddressInfo | null>, stop: () => Promise<void>, sweepRooms: (options?: { limit?: number }) => number, roomStats: () => Record<string, number> }>}
 */
export async function createProfileApi({
  storePath = DEFAULT_STORE_PATH,
  port = 8787,
  codePepper = process.env.PROFILE_CODE_PEPPER,
  syncPepper = process.env.PROFILE_SYNC_PEPPER,
  enabled = process.env.PROFILE_SERVICE_ENABLED !== 'false',
  rateLimit = {},
  now = () => Date.now(),
  logger = (line) => console.log(line),
  codeGenerator = generateProfileCode,
  roomCodeGenerator = generateRoomCode,
  roomRateLimit = {},
  roomSweepIntervalMs = ROOM_SWEEP_INTERVAL_MS,
  roomSweepBatchSize = ROOM_SWEEP_BATCH_SIZE,
  maxRooms = MAX_ROOMS,
  roomLogSampleRate = 1,
  onRoomTiming = null,
  contentDir = DEFAULT_CONTENT_DIR,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 无效');
  if (typeof codeGenerator !== 'function') throw new TypeError('codeGenerator 必须为函数');
  if (typeof roomCodeGenerator !== 'function') throw new TypeError('roomCodeGenerator 必须为函数');
  const serviceEnabled = typeof enabled === 'string' ? enabled !== 'false' : enabled !== false;
  if (serviceEnabled) {
    if (typeof codePepper !== 'string' || codePepper.trim() === '') {
      throw new Error('PROFILE_CODE_PEPPER 缺失或为空');
    }
    if (typeof syncPepper !== 'string' || syncPepper.trim() === '') {
      throw new Error('PROFILE_SYNC_PEPPER 缺失或为空');
    }
  }

  const loaded = await loadStore(storePath);
  const loadedBoards = await loadLeaderboards(storePath);
  const state = { data: loaded, byId: new Map(), byHmac: new Map(), leaderboards: loadedBoards };
  for (const [id, profile] of Object.entries(loaded.profiles)) {
    state.byId.set(id, profile);
    state.byHmac.set(profile.code_hmac, id);
  }
  // 记录与最高记录按需读取缓存（最多 1000 条/档案），启动不加载全部记录以控制内存
  const recordsCache = new Map();
  const bestsCache = new Map();
  const enqueueWrite = createWriteQueue();
  const nowMs = () => {
    const value = now();
    return value instanceof Date ? value.getTime() : Number(value);
  };
  const limiter = createRateLimiter({ now: nowMs, limits: { ...DEFAULT_RATE_LIMIT, ...rateLimit } });
  const roomContent = serviceEnabled ? await loadRoomContent(contentDir) : null;
  const roomLimiter = createRoomRateLimiter({ now: nowMs, limits: { ...DEFAULT_ROOM_RATE_LIMIT, ...roomRateLimit } });
  const rooms = new Map();
  const roomCapacity = Number.isInteger(maxRooms) && maxRooms > 0 ? Math.min(maxRooms, MAX_ROOM_CODE_SPACE) : MAX_ROOMS;
  const roomLogRate = typeof roomLogSampleRate === 'number' && Number.isFinite(roomLogSampleRate)
    && roomLogSampleRate >= 0 && roomLogSampleRate <= 1
    ? roomLogSampleRate
    : 1;
  let roomLogCounter = 0;
  let lazyRoomChecks = 0;
  let sweepProcessedTotal = 0;
  let lastSweepProcessed = 0;

  function nowIso() {
    return new Date(nowMs()).toISOString();
  }

  function effectiveRoomPhase(room, now) {
    if (room.phase === 'playing') return now < room.startsAt ? 'countdown' : 'playing';
    return room.phase;
  }

  function roomSnapshot(room, now) {
    return {
      code: room.code,
      phase: effectiveRoomPhase(room, now),
      round: room.round,
      settings: { ...room.settings },
      seed: room.seed,
      startsAt: room.startsAt,
      deadline: room.deadline,
      hostId: room.hostId,
      participants: room.participants.map((member) => ({
        id: member.id,
        nickname: member.nickname,
        isHost: member.isHost,
        status: member.status,
        matched: member.matched,
        score: Number.isInteger(member.score) ? member.score : 0,
        result: member.result ? { ...member.result } : null,
        rank: member.rank,
      })),
    };
  }

  function findRoomMember(room, body) {
    if (typeof body.memberId !== 'string' || typeof body.token !== 'string') return null;
    const member = room.participants.find((item) => item.id === body.memberId);
    if (!member) return null;
    return safeTokenEqual(member.token, body.token) ? member : null;
  }

  function rankRoomParticipants(room) {
    const ranked = room.participants.filter((member) => member.status === 'finished' && member.result !== null);
    ranked.sort((left, right) => {
      const leftWin = left.result.win === true ? 1 : 0;
      const rightWin = right.result.win === true ? 1 : 0;
      if (leftWin !== rightWin) return rightWin - leftWin;
      if (left.result.score !== right.result.score) return right.result.score - left.result.score;
      return left.result.usedMs - right.result.usedMs;
    });
    let previousKey = null;
    let previousRank = 0;
    ranked.forEach((member, index) => {
      const key = `${member.result.win === true ? 1 : 0}|${member.result.score}|${member.result.usedMs}`;
      if (key === previousKey) {
        member.rank = previousRank;
      } else {
        member.rank = index + 1;
        previousKey = key;
        previousRank = member.rank;
      }
    });
    const lastRank = ranked.length + 1;
    for (const member of room.participants) {
      if (member.result === null || member.status !== 'finished') member.rank = lastRank;
    }
  }

  function endRoom(room, now) {
    if (room.phase === 'ended') return;
    room.phase = 'ended';
    room.endedAt = now;
    for (const member of room.participants) {
      if (member.status === 'playing') {
        member.status = 'left';
        member.result = null;
        member.rank = null;
      }
    }
    rankRoomParticipants(room);
    room.lastActivityAt = now;
  }

  function sweepRoom(room, now) {
    if (!rooms.has(room.code)) return false;
    if (room.phase === 'playing') {
      if (now >= room.deadline) endRoom(room, now);
      return true;
    }
    const ttl = room.phase === 'lobby' ? ROOM_LOBBY_TTL_MS : ROOM_ENDED_TTL_MS;
    if (now - room.lastActivityAt >= ttl) {
      rooms.delete(room.code);
      return false;
    }
    // 结算阶段至少给予从 endedAt 起算的 20s 在线窗口，且保留全部参与者（含已离开/未完成 DNF）直到 TTL/显式 leave/rematch。
    const endedBaseline = room.phase === 'ended' ? room.endedAt ?? 0 : null;
    const seenAt = (member) => (endedBaseline === null ? member.lastSeen : Math.max(member.lastSeen, endedBaseline));
    const host = room.participants.find((member) => member.isHost);
    if (!host || now - seenAt(host) > ROOM_ONLINE_WINDOW_MS) {
      rooms.delete(room.code);
      return false;
    }
    if (room.phase === 'ended') return true;
    for (let index = room.participants.length - 1; index >= 0; index -= 1) {
      const member = room.participants[index];
      if (member.isHost) continue;
      if (now - seenAt(member) > ROOM_ONLINE_WINDOW_MS) room.participants.splice(index, 1);
    }
    return true;
  }

  /** 单房间 lazy 校验：只清理/结算本次访问到的房间，不做全表扫描。 */
  function liveRoom(code, now) {
    lazyRoomChecks += 1;
    const room = rooms.get(code);
    if (!room) return null;
    return sweepRoom(room, now) ? room : null;
  }

  const sweepBatch = Number.isInteger(roomSweepBatchSize) && roomSweepBatchSize > 0 ? roomSweepBatchSize : ROOM_SWEEP_BATCH_SIZE;
  let sweepIterator = null;
  /** 有界分片 sweep：每次最多处理 limit 个房间，游标跨 tick 继续，不复制整张 Map。 */
  function sweepRoomsBounded(now, limit = sweepBatch) {
    const max = Number.isInteger(limit) && limit > 0 ? limit : sweepBatch;
    if (rooms.size === 0) {
      sweepIterator = null;
      return 0;
    }
    if (!sweepIterator) sweepIterator = rooms.values();
    let processed = 0;
    while (processed < max) {
      const next = sweepIterator.next();
      if (next.done) {
        sweepIterator = null;
        break;
      }
      processed += 1;
      const room = next.value;
      if (rooms.has(room.code)) sweepRoom(room, now);
    }
    lastSweepProcessed = processed;
    sweepProcessedTotal += processed;
    return processed;
  }

  function createRoomMember(nickname, isHost, now, existing = []) {
    const secretBytes = randomBytes(32);
    let id = secretBytes.subarray(0, 8).toString('hex');
    while (existing.some((member) => member.id === id)) id = randomBytes(8).toString('hex');
    return {
      id,
      token: secretBytes.subarray(8).toString('hex'),
      nickname,
      isHost,
      status: 'lobby',
      matched: 0,
      score: 0,
      result: null,
      rank: null,
      lastSeen: now,
      voluntaryLeft: false,
    };
  }

  async function handleCreate(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return;
    }
    const body = parsed.value;
    if (!isPlainObject(body)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    // 忽略请求体中任何 code 字段：码一律由服务端生成（不用于建档）
    const snap = body.snapshot;
    if (body.schemaVer !== 2 || !isValidSnapshot(snap) || snap.schemaVer !== 2) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const result = await enqueueWrite(async () => {
      if (state.byId.size >= MAX_PROFILES) {
        return { status: 503, body: { error: MSG_PROFILES_FULL } };
      }
      let code = '';
      let codeHmac = '';
      let generated = false;
      for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
        let candidate;
        try {
          candidate = codeGenerator();
        } catch {
          return { status: 500, body: { error: MSG_INTERNAL } };
        }
        if (!isValidCode(candidate)) {
          return { status: 500, body: { error: MSG_INTERNAL } };
        }
        const hmacValue = computeCodeHmac(codePepper, candidate);
        if (state.byHmac.has(hmacValue)) continue;
        code = candidate;
        codeHmac = hmacValue;
        generated = true;
        break;
      }
      if (!generated) {
        return { status: 409, body: { error: MSG_CREATE_CONFLICT } };
      }
      let id = randomBytes(16).toString('hex');
      while (state.byId.has(id)) id = randomBytes(16).toString('hex');
      const ts = nowIso();
      const entry = {
        code_ver: 1,
        code_hmac: codeHmac,
        snapshot: snap,
        schema_ver: 2,
        rev: 1,
        created_at: ts,
        updated_at: ts,
      };
      const nextData = { ...state.data, profiles: { ...state.data.profiles, [id]: entry } };
      try {
        await writeStoreAtomic(storePath, nextData);
      } catch {
        return { status: 500, body: { error: MSG_INTERNAL } };
      }
      state.data = nextData;
      state.byId.set(id, entry);
      state.byHmac.set(codeHmac, id);
      return {
        status: 201,
        body: { code, profileId: id, codeVer: 1, syncToken: deriveSyncToken(syncPepper, id), rev: 1 },
      };
    });
    sendJson(res, result.status, result.body);
  }

  async function handleRestore(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      if (parsed.status === 413) sendJson(res, 413, { error: parsed.error });
      else sendJson(res, 400, { error: MSG_RESTORE_INVALID });
      return;
    }
    const body = parsed.value;
    const code = isPlainObject(body) ? normalizeCode(body.code) : '';
    if (!isValidCode(code)) {
      sendJson(res, 400, { error: MSG_RESTORE_INVALID });
      return;
    }
    const profileId = state.byHmac.get(computeCodeHmac(codePepper, code));
    const profile = profileId ? state.byId.get(profileId) : undefined;
    if (!profile) {
      sendJson(res, 404, { error: MSG_RESTORE_INVALID });
      return;
    }
    sendJson(res, 200, {
      profileId,
      syncToken: deriveSyncToken(syncPepper, profileId),
      snapshot: profile.snapshot,
      rev: profile.rev,
      updatedAt: profile.updated_at,
    });
  }

  function authenticate(req) {
    const token = readBearer(req);
    if (!token) return null;
    const profileId = verifySyncToken(syncPepper, token);
    if (!profileId) return null;
    const profile = state.byId.get(profileId);
    if (!profile) return null;
    return { profileId, profile };
  }

  async function handleMe(req, res) {
    const auth = authenticate(req);
    if (!auth) {
      sendJson(res, 401, { error: MSG_UNAUTHORIZED });
      return;
    }
    if (req.method === 'GET') {
      const profile = state.byId.get(auth.profileId);
      if (!profile) {
        sendJson(res, 401, { error: MSG_UNAUTHORIZED });
        return;
      }
      sendJson(res, 200, {
        profileId: auth.profileId,
        snapshot: profile.snapshot,
        rev: profile.rev,
        updatedAt: profile.updated_at,
      });
      return;
    }
    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return;
    }
    const body = parsed.value;
    if (!isPlainObject(body)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const snap = body.snapshot;
    if (!isValidSnapshot(snap)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const result = await enqueueWrite(async () => {
      const current = state.byId.get(auth.profileId);
      if (!current) return { status: 401, body: { error: MSG_UNAUTHORIZED } };
      if (!Number.isInteger(body.baseRev) || body.baseRev !== current.rev) {
        return { status: 409, body: { rev: current.rev, snapshot: current.snapshot } };
      }
      const updated = { ...current, snapshot: snap, rev: current.rev + 1, updated_at: nowIso() };
      const nextData = { ...state.data, profiles: { ...state.data.profiles, [auth.profileId]: updated } };
      try {
        await writeStoreAtomic(storePath, nextData);
      } catch {
        return { status: 500, body: { error: MSG_INTERNAL } };
      }
      state.data = nextData;
      state.byId.set(auth.profileId, updated);
      return { status: 200, body: { rev: updated.rev } };
    });
    sendJson(res, result.status, result.body);
  }

  function cloneBoards(boards) {
    const out = {};
    for (const board of LEADERBOARD_BOARDS) out[board] = boards[board].map((entry) => ({ ...entry }));
    return out;
  }

  function profileNicknameOf(profile) {
    const payload = profile && profile.snapshot && profile.snapshot.payload;
    const raw = payload && typeof payload.nickname === 'string' ? payload.nickname.trim() : '';
    return raw === '' ? '玩家' : Array.from(raw).slice(0, 20).join('');
  }

  function boardEntryFromRecord(profileId, nickname, record) {
    return {
      profileId,
      nickname,
      score: record.score,
      usedMs: record.usedMs,
      playedAt: record.playedAt,
      difficulty: record.difficulty || '',
      variant: record.variant || '',
      series: record.series || '',
      back: record.back || '',
      layout: record.layout || '',
      levelKey: record.levelKey || '',
      stars: record.stars === undefined ? 0 : record.stars,
      players: record.players === undefined ? 0 : record.players,
      mistakes: record.mistakes,
      maxCombo: record.maxCombo,
    };
  }

  /** 按当前最高记录增量刷新三张榜（自由局 / 星图 / 联机对战），返回是否变化（不写盘）。 */
  function updateLeaderboardsInMemory(profile, profileId, bests) {
    let changed = false;
    const nickname = profileNicknameOf(profile);
    for (const board of LEADERBOARD_BOARDS) {
      const mode = board === 'starmap' ? 'level' : board;
      const record = bests[mode];
      if (!record || record.win !== true) continue;
      const list = state.leaderboards[board];
      const index = list.findIndex((entry) => entry.profileId === profileId);
      if (index >= 0 && !isBetterGameRecord(record, list[index])) continue;
      const nextEntry = boardEntryFromRecord(profileId, nickname, record);
      if (index >= 0) list.splice(index, 1);
      list.push(nextEntry);
      list.sort(compareBoardEntries);
      changed = true;
    }
    return changed;
  }

  function publicBoardEntry(entry) {
    const { profileId, ...rest } = entry;
    return rest;
  }

  async function handleProfileRecords(req, res) {
    const auth = authenticate(req);
    if (!auth) {
      sendJson(res, 401, { error: MSG_UNAUTHORIZED });
      return;
    }
    if (req.method === 'GET') {
      let recent;
      let bests;
      try {
        if (!recordsCache.has(auth.profileId)) {
          recordsCache.set(auth.profileId, await loadProfileRecords(storePath, auth.profileId));
        }
        if (!bestsCache.has(auth.profileId)) {
          bestsCache.set(auth.profileId, await loadProfileBests(storePath, auth.profileId));
        }
        recent = recordsCache.get(auth.profileId);
        bests = bestsCache.get(auth.profileId);
      } catch {
        sendJson(res, 500, { error: MSG_INTERNAL });
        return;
      }
      sendJson(res, 200, { recent: recent.slice(-10).reverse(), bests: { ...bests } });
      return;
    }
    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return;
    }
    const body = parsed.value;
    if (!isPlainObject(body)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const bodyKeys = Object.keys(body);
    if (bodyKeys.some((key) => key !== 'records' && key !== 'bests')) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const rawRecords = body.records === undefined ? [] : body.records;
    const rawBests = body.bests === undefined ? [] : body.bests;
    if (!Array.isArray(rawRecords) || !Array.isArray(rawBests) || rawRecords.length > 50 || rawBests.length > BEST_MODES.length) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    if (rawRecords.length === 0 && rawBests.length === 0) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const incomingRecords = [];
    for (const raw of rawRecords) {
      const record = normalizeGameRecord(raw);
      if (!record) {
        sendJson(res, 400, { error: MSG_BAD_REQUEST });
        return;
      }
      incomingRecords.push(record);
    }
    const seedBests = [];
    for (const raw of rawBests) {
      const record = normalizeGameRecord(raw);
      if (!record || record.win !== true) {
        sendJson(res, 400, { error: MSG_BAD_REQUEST });
        return;
      }
      seedBests.push(record);
    }
    const result = await enqueueWrite(async () => {
      const current = state.byId.get(auth.profileId);
      if (!current) return { status: 401, body: { error: MSG_UNAUTHORIZED } };
      let existing;
      let bests;
      try {
        if (!recordsCache.has(auth.profileId)) {
          recordsCache.set(auth.profileId, await loadProfileRecords(storePath, auth.profileId));
        }
        if (!bestsCache.has(auth.profileId)) {
          bestsCache.set(auth.profileId, await loadProfileBests(storePath, auth.profileId));
        }
        existing = recordsCache.get(auth.profileId);
        bests = { ...bestsCache.get(auth.profileId) };
      } catch {
        return { status: 500, body: { error: MSG_INTERNAL } };
      }
      const seenIds = new Set(existing.map((record) => record.id));
      const newRecords = [];
      for (const record of incomingRecords) {
        if (seenIds.has(record.id)) continue;
        seenIds.add(record.id);
        newRecords.push(record);
      }
      const combined = existing.concat(newRecords);
      const nextRecords = combined.length > RECORDS_LIMIT ? combined.slice(-RECORDS_LIMIT) : combined;
      let nextBests = { ...bests };
      for (const record of [...newRecords, ...seedBests]) {
        if (record.win !== true) continue;
        if (isBetterGameRecord(record, nextBests[record.mode])) nextBests[record.mode] = record;
      }
      if (newRecords.length > 0) {
        try {
          if (combined.length <= RECORDS_LIMIT) {
            const file = profileRecordsFile(storePath, auth.profileId);
            await mkdir(recordsDirFor(storePath), { recursive: true });
            const handle = await open(file, 'a', 0o600);
            try {
              await handle.writeFile(newRecords.map((record) => JSON.stringify(record) + '\n').join(''), 'utf8');
              await handle.sync();
            } finally {
              await handle.close();
            }
            await chmod(file, 0o600);
          } else {
            const file = profileRecordsFile(storePath, auth.profileId);
            await writeJsonAtomicLines(file, nextRecords);
          }
        } catch {
          return { status: 500, body: { error: MSG_INTERNAL } };
        }
        recordsCache.set(auth.profileId, nextRecords);
      }
      const bestsChanged = BEST_MODES.some((mode) => nextBests[mode] !== bests[mode]) || Object.keys(nextBests).length !== Object.keys(bests).length;
      if (bestsChanged) {
        try {
          await writeJsonAtomic(profileBestsFile(storePath, auth.profileId), { version: 1, bests: nextBests });
        } catch {
          return { status: 500, body: { error: MSG_INTERNAL } };
        }
        bestsCache.set(auth.profileId, nextBests);
      }
      const previousBoards = cloneBoards(state.leaderboards);
      const boardsChanged = updateLeaderboardsInMemory(current, auth.profileId, nextBests);
      if (boardsChanged) {
        try {
          await writeLeaderboardsAtomic(storePath, state.leaderboards);
        } catch {
          state.leaderboards = previousBoards;
          return { status: 500, body: { error: MSG_INTERNAL } };
        }
      }
      return {
        status: 200,
        body: { recent: nextRecords.slice(-10).reverse(), bests: { ...nextBests } },
      };
    });
    sendJson(res, result.status, result.body);
  }

  async function writeJsonAtomicLines(filePath, records) {
    const tmp = path.join(path.dirname(filePath), `.records-${process.pid}-${randomBytes(6).toString('hex')}.tmp`);
    await mkdir(path.dirname(filePath), { recursive: true });
    let handle;
    try {
      handle = await open(tmp, 'w', 0o600);
      await handle.writeFile(records.map((record) => JSON.stringify(record) + '\n').join(''), 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await chmod(tmp, 0o600);
      await rename(tmp, filePath);
    } catch (err) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          // 忽略关闭失败
        }
      }
      try {
        await unlink(tmp);
      } catch {
        // 临时文件可能尚未创建
      }
      throw err;
    }
  }

  async function handleLeaderboard(req, res) {
    let profileId = null;
    const token = readBearer(req);
    if (token) {
      const verified = verifySyncToken(syncPepper, token);
      if (verified && state.byId.has(verified)) profileId = verified;
    }
    const boards = {};
    const totals = {};
    const myRanks = profileId ? {} : null;
    for (const board of LEADERBOARD_BOARDS) {
      const list = state.leaderboards[board] || [];
      totals[board] = list.length;
      boards[board] = list.slice(0, LEADERBOARD_LIMIT).map((entry, index) => ({
        rank: index + 1,
        ...publicBoardEntry(entry),
      }));
      if (myRanks) {
        const index = list.findIndex((entry) => entry.profileId === profileId);
        myRanks[board] = index >= 0 ? index + 1 : null;
      }
    }
    sendJson(res, 200, { boards, totals, ...(myRanks ? { myRanks } : {}) });
  }

  async function handleVisit(req, res) {
    req.resume();
    const result = await enqueueWrite(async () => {
      const seq = state.data.visit_count + 1;
      if (!Number.isSafeInteger(seq)) return { status: 500, body: { error: MSG_INTERNAL } };
      const nextData = { ...state.data, visit_count: seq };
      try {
        await writeStoreAtomic(storePath, nextData);
      } catch {
        return { status: 500, body: { error: MSG_INTERNAL } };
      }
      state.data = nextData;
      return { status: 200, body: { seq } };
    });
    sendJson(res, result.status, result.body);
  }

  async function readRoomJson(req, res) {
    const bodyStarted = process.hrtime.bigint();
    const parsed = await readJsonBody(req);
    res.__roomBodyWaitMs = Number(process.hrtime.bigint() - bodyStarted) / 1e6;
    if (!parsed.ok) {
      sendJson(res, parsed.status, { error: parsed.error });
      return null;
    }
    if (!isPlainObject(parsed.value)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return null;
    }
    return parsed.value;
  }

  async function handleRoomCreate(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const nickname = normalizeRoomNickname(body.nickname);
    if (nickname === null) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_NAME });
      return;
    }
    const settings = validateRoomSettings(body.settings, roomContent);
    if (!settings) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_SETTINGS });
      return;
    }
    const now = nowMs();
    if (rooms.size >= roomCapacity) {
      sendJson(res, 503, { error: MSG_ROOM_BUSY });
      return;
    }
    let code = null;
    for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
      let candidate;
      try {
        candidate = roomCodeGenerator();
      } catch {
        sendJson(res, 500, { error: MSG_INTERNAL });
        return;
      }
      if (!isValidRoomCode(candidate)) {
        sendJson(res, 500, { error: MSG_INTERNAL });
        return;
      }
      if (!rooms.has(candidate)) {
        code = candidate;
        break;
      }
    }
    if (code === null) {
      sendJson(res, 503, { error: MSG_ROOM_BUSY });
      return;
    }
    const host = createRoomMember(nickname, true, now);
    const room = {
      code,
      phase: 'lobby',
      round: 1,
      settings,
      seed: null,
      startsAt: null,
      deadline: null,
      hostId: host.id,
      participants: [host],
      lastActivityAt: now,
      endedAt: null,
    };
    rooms.set(code, room);
    sendJson(res, 201, {
      code,
      memberId: host.id,
      token: host.token,
      serverNow: now,
      room: roomSnapshot(room, now),
    });
  }

  async function handleRoomJoin(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_CODE });
      return;
    }
    const nickname = normalizeRoomNickname(body.nickname);
    if (nickname === null) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_NAME });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room || room.phase === 'ended') {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    if (room.phase === 'playing') {
      sendJson(res, 409, { error: MSG_ROOM_STARTED });
      return;
    }
    if (room.participants.length >= MAX_ROOM_MEMBERS) {
      sendJson(res, 409, { error: MSG_ROOM_FULL });
      return;
    }
    const member = createRoomMember(nickname, false, now, room.participants);
    room.participants.push(member);
    room.lastActivityAt = now;
    sendJson(res, 200, {
      code,
      memberId: member.id,
      token: member.token,
      serverNow: now,
      room: roomSnapshot(room, now),
    });
  }

  async function handleRoomSync(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member) {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    if (member.status !== 'left' || !member.voluntaryLeft) {
      member.lastSeen = now;
      room.lastActivityAt = now;
    }
    const pairs = roomContent.difficulties[room.settings.difficulty].pairs;
    if (
      member.status === 'playing' &&
      room.phase === 'playing' &&
      isPlainObject(body.progress) &&
      Number.isInteger(body.progress.matched) &&
      body.progress.matched >= 0 &&
      body.progress.matched <= pairs
    ) {
      member.matched = body.progress.matched;
      if (
        Number.isInteger(body.progress.score) &&
        body.progress.score >= 0 &&
        body.progress.score <= 100000
      ) {
        member.score = body.progress.score;
      }
    }
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomSettings(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member || member.status === 'left') {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    if (!member.isHost) {
      sendJson(res, 403, { error: MSG_ROOM_HOST_ONLY });
      return;
    }
    if (room.phase !== 'lobby') {
      sendJson(res, 409, { error: MSG_ROOM_NOT_LOBBY });
      return;
    }
    const settings = validateRoomSettings(body.settings, roomContent);
    if (!settings) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_SETTINGS });
      return;
    }
    room.settings = settings;
    member.lastSeen = now;
    room.lastActivityAt = now;
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomStart(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member || member.status === 'left') {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    if (!member.isHost) {
      sendJson(res, 403, { error: MSG_ROOM_HOST_ONLY });
      return;
    }
    if (room.phase !== 'lobby') {
      sendJson(res, 409, { error: MSG_ROOM_START_STATE });
      return;
    }
    member.lastSeen = now;
    room.lastActivityAt = now;
    const active = room.participants.filter(
      (item) => item.status === 'lobby' && now - item.lastSeen <= ROOM_ONLINE_WINDOW_MS,
    );
    if (active.length < 2) {
      sendJson(res, 409, { error: MSG_ROOM_START_MIN });
      return;
    }
    let seed;
    try {
      seed = randomBytes(4).readUInt32BE(0);
    } catch {
      sendJson(res, 500, { error: MSG_INTERNAL });
      return;
    }
    const difficulty = roomContent.difficulties[room.settings.difficulty];
    const variant = room.settings.variant === 'classic' ? null : roomContent.variants[room.settings.variant];
    const memorizeSeconds =
      variant && variant.rule === 'memorize' ? variant.params.seconds : difficulty.memorize;
    const startsAt = now + ROOM_START_DELAY_MS;
    const deadline = startsAt + Math.round(memorizeSeconds * 1000) + Math.round(difficulty.round * 1000) + ROOM_DEADLINE_GRACE_MS;
    room.phase = 'playing';
    room.seed = seed;
    room.startsAt = startsAt;
    room.deadline = deadline;
    room.endedAt = null;
    for (const item of room.participants) {
      item.status = 'playing';
      item.matched = 0;
      item.score = 0;
      item.result = null;
      item.rank = null;
    }
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomResult(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member || member.voluntaryLeft) {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    if (member.status === 'finished' && member.result !== null) {
      member.lastSeen = now;
      room.lastActivityAt = now;
      sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
      return;
    }
    // 大延迟/迟到提交：deadline 截止被判未完成（非主动离开）的成员，在 ended 后宽限窗口内仍可补交成绩并重算排名。
    const lateWindowOpen = room.phase === 'ended'
      && member.status === 'left'
      && !member.voluntaryLeft
      && member.result === null
      && now - (room.endedAt ?? 0) <= ROOM_LATE_RESULT_WINDOW_MS;
    if (room.phase === 'playing' && now >= room.startsAt) {
      if (member.status !== 'playing') {
        sendJson(res, 403, { error: MSG_ROOM_AUTH });
        return;
      }
    } else if (!lateWindowOpen) {
      sendJson(res, 409, { error: MSG_ROOM_NOT_PLAYING });
      return;
    }
    const pairs = roomContent.difficulties[room.settings.difficulty].pairs;
    const result = validateRoomResult(body.result, pairs);
    if (!result) {
      sendJson(res, 400, { error: MSG_ROOM_BAD_RESULT });
      return;
    }
    member.result = result;
    member.status = 'finished';
    member.score = result.score;
    member.lastSeen = now;
    room.lastActivityAt = now;
    if (room.phase === 'ended') {
      rankRoomParticipants(room);
      sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
      return;
    }
    const remaining = room.participants.filter((item) => item.status !== 'left');
    if (remaining.every((item) => item.status === 'finished')) endRoom(room, now);
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomLeave(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member) {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    member.lastSeen = now;
    room.lastActivityAt = now;
    if (room.phase === 'lobby' || room.phase === 'ended') {
      if (member.isHost) {
        rooms.delete(room.code);
        sendJson(res, 200, { dissolved: true, serverNow: now });
        return;
      }
      room.participants = room.participants.filter((item) => item !== member);
      sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
      return;
    }
    if (member.status !== 'left') {
      member.status = 'left';
      member.matched = 0;
      member.score = 0;
      member.result = null;
      member.rank = null;
      member.voluntaryLeft = true;
    }
    const remaining = room.participants.filter((item) => item.status !== 'left');
    if (remaining.length === 0 || remaining.every((item) => item.status === 'finished')) endRoom(room, now);
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomRematch(req, res) {
    const body = await readRoomJson(req, res);
    if (!body) return;
    const code = normalizeRoomCode(body.code);
    if (!isValidRoomCode(code)) {
      sendJson(res, 400, { error: MSG_BAD_REQUEST });
      return;
    }
    const now = nowMs();
    const room = liveRoom(code, now);
    if (!room) {
      sendJson(res, 404, { error: MSG_ROOM_NOT_FOUND });
      return;
    }
    const member = findRoomMember(room, body);
    if (!member || member.status === 'left') {
      sendJson(res, 403, { error: MSG_ROOM_AUTH });
      return;
    }
    if (!member.isHost) {
      sendJson(res, 403, { error: MSG_ROOM_HOST_ONLY });
      return;
    }
    if (room.phase !== 'ended') {
      sendJson(res, 409, { error: MSG_ROOM_NOT_ENDED });
      return;
    }
    member.lastSeen = now;
    room.participants = room.participants.filter(
      (item) => item === member || (item.status !== 'left' && now - item.lastSeen <= ROOM_REMATCH_WINDOW_MS),
    );
    for (const item of room.participants) {
      item.status = 'lobby';
      item.matched = 0;
      item.score = 0;
      item.result = null;
      item.rank = null;
    }
    room.round += 1;
    room.phase = 'lobby';
    room.seed = null;
    room.startsAt = null;
    room.deadline = null;
    room.endedAt = null;
    room.lastActivityAt = now;
    sendJson(res, 200, { serverNow: now, room: roomSnapshot(room, now) });
  }

  async function handleRoomRequest(pathname, req, res) {
    if (pathname === '/api/v1/room/create') return handleRoomCreate(req, res);
    if (pathname === '/api/v1/room/join') return handleRoomJoin(req, res);
    if (pathname === '/api/v1/room/sync') return handleRoomSync(req, res);
    if (pathname === '/api/v1/room/settings') return handleRoomSettings(req, res);
    if (pathname === '/api/v1/room/start') return handleRoomStart(req, res);
    if (pathname === '/api/v1/room/result') return handleRoomResult(req, res);
    if (pathname === '/api/v1/room/leave') return handleRoomLeave(req, res);
    return handleRoomRematch(req, res);
  }

  async function handler(req, res) {
    const started = process.hrtime.bigint();
    const threadCpuStart = typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : null;
    let pathname = '/';
    let roomRequest = false;
    try {
      try {
        pathname = new URL(req.url || '/', 'http://localhost').pathname;
      } catch {
        pathname = '/';
      }
      roomRequest = pathname.startsWith('/api/v1/room/');
      if (!serviceEnabled) {
        sendJson(res, 503, { error: MSG_UNAVAILABLE });
        return;
      }
      const methods = ROUTES[pathname];
      if (!methods) {
        sendJson(res, 404, { error: MSG_NOT_FOUND });
        return;
      }
      if (!methods.includes(req.method)) {
        sendJson(res, 405, { error: MSG_METHOD_NOT_ALLOWED }, { Allow: methods.join(', ') });
        return;
      }
      if (pathname === '/api/v1/profile/create' || pathname === '/api/v1/profile/restore') {
        const gate = limiter.take('code', resolveRealIp(req.socket.remoteAddress, req.headers['x-forwarded-for']));
        if (!gate.allowed) {
          sendJson(res, 429, { error: MSG_RATE_LIMITED }, { 'Retry-After': String(gate.retryAfterSec) });
          return;
        }
      } else if (pathname === '/api/v1/profile/me' || pathname === '/api/v1/profile/records' || pathname === '/api/v1/visit') {
        const gate = limiter.take('profile', resolveRealIp(req.socket.remoteAddress, req.headers['x-forwarded-for']));
        if (!gate.allowed) {
          sendJson(res, 429, { error: MSG_RATE_LIMITED }, { 'Retry-After': String(gate.retryAfterSec) });
          return;
        }
      } else if (pathname.startsWith('/api/v1/room/')) {
        const kind = pathname === '/api/v1/room/create' ? 'create' : pathname === '/api/v1/room/join' ? 'join' : 'other';
        const gate = roomLimiter.take(kind, resolveRealIp(req.socket.remoteAddress, req.headers['x-forwarded-for']));
        if (!gate.allowed) {
          sendJson(res, 429, { error: MSG_RATE_LIMITED }, { 'Retry-After': String(gate.retryAfterSec) });
          return;
        }
      }
      if (pathname === '/api/ping') {
        sendJson(res, 200, { enabled: true });
      } else if (pathname === '/api/v1/profile/create') {
        await handleCreate(req, res);
      } else if (pathname === '/api/v1/profile/restore') {
        await handleRestore(req, res);
      } else if (pathname === '/api/v1/visit') {
        await handleVisit(req, res);
      } else if (pathname === '/api/v1/profile/records') {
        await handleProfileRecords(req, res);
      } else if (pathname === '/api/v1/leaderboard') {
        await handleLeaderboard(req, res);
      } else if (pathname.startsWith('/api/v1/room/')) {
        await handleRoomRequest(pathname, req, res);
      } else {
        await handleMe(req, res);
      }
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: MSG_INTERNAL });
    } finally {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      if (roomRequest && typeof onRoomTiming === 'function') {
        const bodyWaitMs = Number(res.__roomBodyWaitMs) || 0;
        let cpuMs = null;
        if (threadCpuStart && typeof process.threadCpuUsage === 'function') {
          const threadCpuNow = process.threadCpuUsage();
          cpuMs = Math.max(0, ((threadCpuNow.user - threadCpuStart.user) + (threadCpuNow.system - threadCpuStart.system)) / 1000);
        }
        try {
          onRoomTiming({
            path: pathname,
            status: res.statusCode,
            ms: Math.max(0, durationMs - bodyWaitMs),
            cpuMs,
            totalMs: Math.max(0, durationMs),
            bodyWaitMs,
          });
        } catch {
          // 观测回调失败不影响响应
        }
      }
      let shouldLog = true;
      if (roomRequest && roomLogRate < 1) {
        if (roomLogRate <= 0) shouldLog = false;
        else {
          roomLogCounter += 1;
          const step = Math.max(1, Math.round(1 / roomLogRate));
          shouldLog = roomLogCounter % step === 0;
        }
      }
      if (shouldLog) {
        try {
          logger(`${req.method} ${pathname} ${res.statusCode} ${Math.max(0, Math.round(durationMs))}ms`);
        } catch {
          // 日志失败不影响响应
        }
      }
    }
  }

  const server = createServer((req, res) => {
    void handler(req, res);
  });
  const sweepIntervalMs =
    Number.isFinite(roomSweepIntervalMs) && roomSweepIntervalMs > 0 ? roomSweepIntervalMs : ROOM_SWEEP_INTERVAL_MS;
  const sweepTimer = setInterval(() => sweepRoomsBounded(nowMs()), sweepIntervalMs);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  return {
    server,
    sweepRooms(options = {}) {
      return sweepRoomsBounded(nowMs(), options && options.limit);
    },
    roomStats() {
      return {
        rooms: rooms.size,
        maxRooms: roomCapacity,
        lastSweepProcessed,
        sweepProcessedTotal,
        lazyRoomChecks,
        roomLimiterBuckets: roomLimiter.bucketCount(),
        profileLimiterBuckets: limiter.bucketCount(),
      };
    },
    async start() {
      await new Promise((resolve, reject) => {
        const onError = (err) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
      });
      return server.address();
    },
    async stop() {
      clearInterval(sweepTimer);
      if (!server.listening) return;
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

async function main() {
  const rawPort = process.env.PORT;
  const port = rawPort === undefined || rawPort === '' ? 8787 : Number(rawPort);
  const options = { port };
  const rawMax = Number.parseInt(process.env.ROOM_MAX_ROOMS ?? '', 10);
  if (Number.isInteger(rawMax) && rawMax > 0) options.maxRooms = rawMax;
  const rawSample = Number(process.env.ROOM_LOG_SAMPLE_RATE);
  options.roomLogSampleRate = Number.isFinite(rawSample) && rawSample >= 0 && rawSample <= 1 ? rawSample : 0.01;
  const api = await createProfileApi(options);
  const addr = await api.start();
  console.log(`memory-match profile api listening on 127.0.0.1:${addr.port}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exitCode = 1;
  });
}
