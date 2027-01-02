/**
 * 档案码跨设备同步平台层（零 DOM，仅浏览器/Node 共通全局与注入依赖，零 Node 内建、零 Web Crypto 依赖）。
 * 档案码由服务端随机生成并仅在 create 201 响应一次性返回，客户端只做归一化/校验与写入绑定；
 * 绑定信息存独立键 mm_v2_anon_binding，不写入本机成长档案白名单；
 * 同步对象仅为成长档案快照（含档案内 nickname），榜单/本机选牌偏好/身份字段不上云。
 * 网络请求只经注入/默认 fetch；用户输入码只进 restore POST 请求体，token 只进 Authorization 头。
 */

import { mergeEconomy, stardustBalance } from '../core/economy.js';
import { sanitizeProfile, PROFILE_VERSION } from './storage.js';

export const BINDING_KEY = 'mm_v2_anon_binding';
export const BINDING_VERSION = 1;
export const BACKUP_PREFIX = 'mm_v2_profile_backup_';
export const PING_TIMEOUT_MS = 1500;
export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LENGTH = 4;
export const CODE_REGEX = /^[a-hjkmnp-z2-9]{4}$/;

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STAT_FIELDS = /** @type {const} */ (['games', 'wins', 'matches', 'maxCombo', 'totalGames', 'totalWins', 'hardWins']);
const STAT_MAP_FIELDS = /** @type {const} */ (['seriesPlayed', 'seriesWins', 'variantWins']);

/**
 * 注入的 Web Storage 兼容后端（绑定与备份使用）。
 * @typedef {Object} WebStorageBackend
 * @property {(key: string) => string | null} getItem
 * @property {(key: string, value: string) => void} setItem
 * @property {(key: string) => void} [removeItem]
 * @property {(index: number) => string | null} [key]
 * @property {number} [length]
 */

/**
 * 绑定记录（独立版本号 1）。
 * @typedef {Object} ProfileBinding
 * @property {1} version
 * @property {'unbound' | 'bound'} stage
 * @property {number} promptCount 非负整数
 * @property {number} [lastPromptGames] 上次展示保存进度提醒时的累计完成局数（非负整数，仅本机）
 * @property {string} [code] 归一化后的 4 位档案码（bound 必填）
 * @property {number} [codeVer] 正整数（bound 必填）
 * @property {string} [profileId] 非空串（bound 必填）
 * @property {string} [syncToken] 非空串（bound 必填）
 * @property {number} [rev] 正整数（bound 必填）
 * @property {string} [savedAt] 最近一次同步/绑定成功的 ISO 时间
 */

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {unknown} value */
function isIsoTimestamp(value) {
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Date.parse(value));
}

/**
 * 归一化档案码：trim、转小写、去空白与连字符；不做 o→0 / i→1 等纠正猜测。
 * 与 server/profile-api.mjs 同规则。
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
  if (typeof code !== 'string' || code.length !== CODE_LENGTH) return false;
  for (const ch of code) {
    if (!CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/**
 * 实质进度判据（供恢复合并判断与 0 进度生成门槛共用）：levels 非空 || 星尘账本余额 > 0 || stats.games > 0。
 * @param {unknown} profile
 * @returns {boolean}
 */
export function hasSubstantiveProgress(profile) {
  if (!isPlainObject(profile)) return false;
  const record = /** @type {Record<string, any>} */ (profile);
  if (isPlainObject(record.levels) && Object.keys(record.levels).length > 0) return true;
  if (stardustBalance(record.economy) > 0) return true;
  const stats = isPlainObject(record.stats) ? /** @type {Record<string, any>} */ (record.stats) : {};
  if (typeof stats.games === 'number' && stats.games > 0) return true;
  return false;
}

/**
 * 合并两份本机成长档案（纯函数，不改入参，幂等，输出合法 v4 档案）。
 * levels 逐关 stars/bestScore 取 max、bestUsed 取 min；stats 累计字段逐项 max 不累加、映射字段键并集逐键 max；
 * economy 账本按 mergeEconomy 合并（同设备逐字段 max、跨设备求和派生，不复活已花星尘/已用券）；
 * achievements 并集且同 id 取较小达成序号；notices（已读说明）并集排序去重；title 取累计星数更多一侧，平局先 local 若有 title 否则 remote；
 * nickname 以 remote（云端档案）为准，remote 缺失时保留 local。
 * @param {unknown} local
 * @param {unknown} remote
 * @param {Iterable<string>} [ticketIds] economy itemId 白名单（content/shop.json 全部商品 id：券 + 永久商品；参数名为兼容保留）
 * @returns {import('./storage.js').Profile}
 */
export function mergeProfiles(local, remote, ticketIds = []) {
  const a = sanitizeProfile(local, ticketIds);
  const b = sanitizeProfile(remote, ticketIds);

  /** @type {Record<string, { stars: number, bestScore: number, bestUsed: number }>} */
  const levels = {};
  /** @type {Set<string>} */
  const levelKeys = new Set([...Object.keys(a.levels), ...Object.keys(b.levels)]);
  for (const key of levelKeys) {
    if (RESERVED_KEYS.has(key)) continue;
    const left = a.levels[key];
    const right = b.levels[key];
    if (left && right) {
      levels[key] = {
        stars: Math.max(left.stars, right.stars),
        bestScore: Math.max(left.bestScore, right.bestScore),
        bestUsed: Math.min(left.bestUsed, right.bestUsed),
      };
    } else if (left) {
      levels[key] = { stars: left.stars, bestScore: left.bestScore, bestUsed: left.bestUsed };
    } else if (right) {
      levels[key] = { stars: right.stars, bestScore: right.bestScore, bestUsed: right.bestUsed };
    }
  }

  /** @type {Record<string, any>} */
  const stats = {};
  for (const field of STAT_FIELDS) {
    stats[field] = Math.max(a.stats[field], b.stats[field]);
  }
  // 每日星尘计数仅本机（ADR-0020）：保留本机值，不取远端（缺省不写；上传/恢复/比较均剥离日字段）
  if (a.stats.stardustDay) {
    stats.stardustDay = a.stats.stardustDay;
    stats.stardustDayGained = a.stats.stardustDayGained || 0;
  }
  for (const field of STAT_MAP_FIELDS) {
    /** @type {Record<string, number>} */
    const map = {};
    const left = a.stats[field];
    const right = b.stats[field];
    /** @type {Set<string>} */
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      if (RESERVED_KEYS.has(key)) continue;
      const lv = Object.prototype.hasOwnProperty.call(left, key) ? left[key] : undefined;
      const rv = Object.prototype.hasOwnProperty.call(right, key) ? right[key] : undefined;
      if (lv !== undefined && rv !== undefined) map[key] = Math.max(lv, rv);
      else if (lv !== undefined) map[key] = lv;
      else if (rv !== undefined) map[key] = rv;
    }
    stats[field] = map;
  }

  /** @type {Record<string, number>} */
  const achievements = {};
  /** @type {Set<string>} */
  const achievementIds = new Set([...Object.keys(a.achievements), ...Object.keys(b.achievements)]);
  for (const id of achievementIds) {
    if (RESERVED_KEYS.has(id)) continue;
    const lv = Object.prototype.hasOwnProperty.call(a.achievements, id) ? a.achievements[id] : undefined;
    const rv = Object.prototype.hasOwnProperty.call(b.achievements, id) ? b.achievements[id] : undefined;
    if (lv !== undefined && rv !== undefined) achievements[id] = Math.min(lv, rv);
    else if (lv !== undefined) achievements[id] = lv;
    else if (rv !== undefined) achievements[id] = rv;
  }

  const notices = Array.from(new Set([
    ...(Array.isArray(a.notices) ? a.notices : []),
    ...(Array.isArray(b.notices) ? b.notices : []),
  ])).sort();

  const sumStars = (/** @type {typeof a} */ profile) => {
    let total = 0;
    for (const entry of Object.values(profile.levels)) total += entry.stars;
    return total;
  };
  const aStars = sumStars(a);
  const bStars = sumStars(b);
  let title;
  if (aStars > bStars) title = a.title;
  else if (bStars > aStars) title = b.title;
  else title = a.title !== undefined ? a.title : b.title;

  const economy = mergeEconomy(a.economy, b.economy, ticketIds);
  const nickname = b.nickname !== undefined ? b.nickname : a.nickname;
  /** @type {Record<string, any>} */
  const result = { version: PROFILE_VERSION, levels, stats, economy, achievements };
  if (nickname !== undefined) result.nickname = nickname;
  if (notices.length > 0) result.notices = notices;
  if (title !== undefined) result.title = title;
  return sanitizeProfile(result, ticketIds);
}

/**
 * 归一化并校验绑定记录（仅白名单字段）；非法返回 null。
 * @param {unknown} input
 * @returns {ProfileBinding | null}
 */
function normalizeBinding(input) {
  if (!isPlainObject(input)) return null;
  const record = /** @type {Record<string, any>} */ (input);
  if (record.version !== BINDING_VERSION) return null;
  if (record.stage !== 'unbound' && record.stage !== 'bound') return null;
  if (!Number.isInteger(record.promptCount) || record.promptCount < 0) return null;
  let lastPromptGames;
  if (record.lastPromptGames !== undefined) {
    if (!Number.isInteger(record.lastPromptGames) || record.lastPromptGames < 0) return null;
    lastPromptGames = record.lastPromptGames;
  }
  if (record.stage === 'unbound') {
    /** @type {ProfileBinding} */
    const unbound = { version: BINDING_VERSION, stage: 'unbound', promptCount: record.promptCount };
    if (lastPromptGames !== undefined) unbound.lastPromptGames = lastPromptGames;
    return unbound;
  }
  const code = typeof record.code === 'string' ? normalizeCode(record.code) : '';
  if (!isValidCode(code)) return null;
  if (!Number.isInteger(record.codeVer) || record.codeVer < 1) return null;
  if (typeof record.profileId !== 'string' || record.profileId.trim() === '') return null;
  if (typeof record.syncToken !== 'string' || record.syncToken.trim() === '') return null;
  if (!Number.isInteger(record.rev) || record.rev < 1) return null;
  /** @type {ProfileBinding} */
  const normalized = {
    version: BINDING_VERSION,
    stage: 'bound',
    code,
    codeVer: record.codeVer,
    profileId: record.profileId,
    syncToken: record.syncToken,
    rev: record.rev,
    promptCount: record.promptCount,
  };
  if (lastPromptGames !== undefined) normalized.lastPromptGames = lastPromptGames;
  if (record.savedAt !== undefined) {
    if (!isIsoTimestamp(record.savedAt)) return null;
    normalized.savedAt = record.savedAt;
  }
  return normalized;
}

/**
 * 只读绑定：键不存在/坏数据/字段非法/version 不符/bound 缺必填字段时返回 null（未绑定态），不写存储、不抛错。
 * @param {WebStorageBackend} storage
 * @returns {ProfileBinding | null}
 */
export function readBinding(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw;
  try {
    raw = storage.getItem(BINDING_KEY);
  } catch {
    return null;
  }
  if (raw == null) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return normalizeBinding(parsed);
}

/**
 * 写入绑定（仅白名单字段，剥离未知字段）；非法输入或存储不可写时返回 null，不抛错。
 * @param {WebStorageBackend} storage
 * @param {ProfileBinding} binding
 * @returns {ProfileBinding | null}
 */
export function writeBinding(storage, binding) {
  if (!storage || typeof storage.setItem !== 'function') return null;
  const normalized = normalizeBinding(binding);
  if (!normalized) return null;
  try {
    storage.setItem(BINDING_KEY, JSON.stringify(normalized));
    return normalized;
  } catch {
    return null;
  }
}

/** 稳定序列化（对象键排序），用于语义等价比较。 */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** 每日星尘计数严格仅本机：快照上传/云端取回/同步等价比较均剥离日字段（ADR-0020）。 */
function stripDailyFields(profile, ticketIds = []) {
  const clean = sanitizeProfile(profile, ticketIds);
  delete clean.stats.stardustDay;
  delete clean.stats.stardustDayGained;
  return clean;
}

/** 两份档案（忽略仅本机的每日星尘字段）语义等价。 */
function profilesEqual(a, b, ticketIds = []) {
  return stableStringify(stripDailyFields(a, ticketIds)) === stableStringify(stripDailyFields(b, ticketIds));
}

/** 从快照信封取清洗后的 payload（剥离仅本机日字段）；信封非法返回 null。 */
function extractCloudProfile(snapshot, ticketIds = []) {
  if (!isPlainObject(snapshot) || !isPlainObject(snapshot.payload)) return null;
  return stripDailyFields(snapshot.payload, ticketIds);
}

/**
 * 工厂返回值方法签名（供调用方固化）：
 * - ping(): Promise<boolean>
 * - getBinding(): ProfileBinding | null
 * - consumePrompt(totalGames?: number): boolean
 * - createCode(): Promise<{ status: 'created', code: string, binding: ProfileBinding } | { status: 'rate-limited', retryAfter: number | undefined } | { status: 'unavailable' } | { status: 'failed' }>
 * - restore(code): Promise<{ status: 'restored' | 'merged', merged: boolean, backedUp: boolean } | { status: 'invalid' } | { status: 'rate-limited', retryAfter: number | undefined } | { status: 'unavailable' } | { status: 'failed' }>
 * - syncNow(): Promise<{ status: 'synced', rev: number } | { status: 'unbound' } | { status: 'rate-limited', retryAfter: number | undefined } | { status: 'unavailable' } | { status: 'failed' }>
 * - reconcile(): Promise<同 syncNow>
 * - switchCode(input): Promise<{ status: 'switched', backedUp: boolean } | { status: 'unbound' } | { status: 'invalid' } | { status: 'same' } | { status: 'sync-failed', reason: 'rate-limited' | 'unavailable' | 'failed' | 'unbound', retryAfter?: number } | { status: 'rate-limited', retryAfter: number | undefined } | { status: 'unavailable' } | { status: 'failed' }>
 *   （换码语义：先同步当前绑定，成功后再只读 restore 目标码；不合并、不 PUT 目标码，写入失败回滚，回滚失败降级 unbound）
 */

/**
 * 创建档案同步客户端（零 DOM；所有依赖注入）。
 * @param {Object} options
 * @param {WebStorageBackend} options.storage Web Storage 兼容后端（绑定与备份读写）
 * @param {{ loadProfile: () => any, saveProfile: (profile: any) => boolean }} options.store 本机成长档案存储适配器
 * @param {string} [options.baseUrl] 服务基地址，默认同源相对路径 ''
 * @param {(url: string, options?: any) => Promise<any>} [options.fetchImpl] 默认 globalThis.fetch
 * @param {() => Date} [options.now] 默认 () => new Date()
 * @param {number} [options.timeoutMs] ping 超时毫秒，默认 PING_TIMEOUT_MS
 * @param {Iterable<string>} [options.ticketIds] economy itemId 白名单（content/shop.json 全部商品 id：券 + 永久商品；参数名为兼容保留）
 */
export function createProfileSync({
  storage,
  store,
  baseUrl = '',
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  timeoutMs = PING_TIMEOUT_MS,
  ticketIds = [],
} = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('storage backend with getItem/setItem is required');
  }
  if (!store || typeof store.loadProfile !== 'function' || typeof store.saveProfile !== 'function') {
    throw new TypeError('store with loadProfile/saveProfile is required');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation must be a function');
  if (typeof now !== 'function') throw new TypeError('now must be a function returning a Date');
  const allowedTickets = Array.isArray(ticketIds) ? [...ticketIds] : ticketIds && typeof ticketIds[Symbol.iterator] === 'function' ? [...ticketIds] : null;
  if (allowedTickets === null) throw new TypeError('ticketIds must be iterable');

  const base = (typeof baseUrl === 'string' ? baseUrl : '').replace(/\/+$/, '');
  const pingTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : PING_TIMEOUT_MS;

  // 串行锁：createCode/restore/switchCode/syncNow/reconcile 互斥排队（异常不卡死队列；ping 不排队）
  let taskQueue = Promise.resolve();
  function enqueue(task) {
    const result = taskQueue.then(task);
    taskQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  function nowDate() {
    const value = now();
    return value instanceof Date ? value : new Date(value);
  }

  function nowIso() {
    const date = nowDate();
    return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
  }

  function backupTimeMs() {
    const date = nowDate();
    const ms = date.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }

  function clearBackups() {
    if (typeof storage.removeItem !== 'function' || typeof storage.key !== 'function') return;
    let length = 0;
    try {
      length = Number(storage.length) || 0;
    } catch {
      return;
    }
    /** @type {string[]} */
    const keys = [];
    for (let i = 0; i < length; i += 1) {
      let key = null;
      try {
        key = storage.key(i);
      } catch {
        key = null;
      }
      if (typeof key === 'string' && key.startsWith(BACKUP_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      try {
        storage.removeItem(key);
      } catch {
        // 忽略单键清理失败
      }
    }
  }

  /** 备份本机合并前档案，保留 1 份；写入失败不抛错。 */
  function writeBackup(localProfile) {
    try {
      clearBackups();
      const key = BACKUP_PREFIX + backupTimeMs();
      storage.setItem(key, JSON.stringify(sanitizeProfile(localProfile, allowedTickets)));
      return true;
    } catch {
      return false;
    }
  }

  function degradeBinding(binding) {
    const promptCount = binding && Number.isInteger(binding.promptCount) && binding.promptCount >= 0 ? binding.promptCount : 0;
    const next = { version: BINDING_VERSION, stage: 'unbound', promptCount };
    if (binding && Number.isInteger(binding.lastPromptGames) && binding.lastPromptGames >= 0) {
      next.lastPromptGames = binding.lastPromptGames;
    }
    return writeBinding(storage, next) !== null;
  }

  /** 本机档案写入：返回 true 才算成功（返回 false 或抛错均视为失败）。 */
  function saveLocal(profile) {
    try {
      return store.saveProfile(profile) === true;
    } catch {
      return false;
    }
  }

  /** 快照信封（schemaVer 2 + 清洗后的 v4 档案，不含仅本机的每日星尘字段）。 */
  function envelope(profile) {
    return { schemaVer: 2, payload: stripDailyFields(profile, allowedTickets) };
  }

  /**
   * 统一请求：网络错返回 ok:false,status:0 不抛（调用方归 failed，不归 503 unavailable）；解析 JSON 与 Retry-After 失败不抛。
   * @returns {Promise<{ ok: boolean, status: number, data: any, retryAfter: number | undefined }>}
   */
  async function requestJson(url, options) {
    try {
      const res = await fetchImpl(url, options);
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      let retryAfter;
      try {
        const raw = res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : null;
        if (raw !== null && raw !== undefined && raw !== '') {
          const parsed = Number.parseInt(String(raw), 10);
          if (Number.isFinite(parsed) && parsed >= 0) retryAfter = parsed;
        }
      } catch {
        retryAfter = undefined;
      }
      return { ok: true, status: res.status, data, retryAfter };
    } catch {
      return { ok: false, status: 0, data: null, retryAfter: undefined };
    }
  }

  /** GET /api/ping（1.5s 默认超时，AbortController 中止并清理定时器）；任意失败一律 false，不抛出。 */
  async function ping() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), pingTimeoutMs);
    try {
      const res = await fetchImpl(`${base}/api/ping`, { method: 'GET', signal: controller.signal });
      if (!res || res.status !== 200) return false;
      let data;
      try {
        data = await res.json();
      } catch {
        return false;
      }
      return Boolean(data && data.enabled === true);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 只读绑定；缺失/坏数据返回 null（未绑定态），不写存储。 */
  function getBinding() {
    return readBinding(storage);
  }

  /**
   * 一次性主动提示预算（≤3）：首次建 unbound 并记 promptCount=1；传入当前累计完成局数时记录 lastPromptGames；
   * 已 bound 或预算用尽返回 false 不写。
   * @param {number} [totalGames]
   */
  function consumePrompt(totalGames) {
    const current = readBinding(storage);
    if (current && current.stage === 'bound') return false;
    const count = current ? current.promptCount : 0;
    if (count >= 3) return false;
    /** @type {ProfileBinding} */
    const nextBinding = { version: BINDING_VERSION, stage: 'unbound', promptCount: count + 1 };
    if (Number.isInteger(totalGames) && /** @type {number} */ (totalGames) >= 0) {
      nextBinding.lastPromptGames = /** @type {number} */ (totalGames);
    } else if (current && current.lastPromptGames !== undefined) {
      nextBinding.lastPromptGames = current.lastPromptGames;
    }
    return writeBinding(storage, nextBinding) !== null;
  }

  /**
   * 已绑定档案 PUT（乐观并发）：409 时清洗云端快照、合并并保存变化、以云端 rev 重 PUT，最多 2 次重试。
   * 返回内部状态：ok / unauthorized / rate-limited / unavailable / failed / conflict。
   */
  async function pushWithConflictRetry(token, baseRev, profile) {
    let currentProfile = sanitizeProfile(profile, allowedTickets);
    let currentBaseRev = baseRev;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const res = await requestJson(`${base}/api/v1/profile/me`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          baseRev: currentBaseRev,
          snapshot: envelope(currentProfile),
        }),
      });
      if (!res.ok) return { status: 'failed' };
      if (res.status === 200) {
        const rev = res.data && res.data.rev;
        if (!Number.isInteger(rev) || rev < 1) return { status: 'failed' };
        return { status: 'ok', rev, profile: currentProfile };
      }
      if (res.status === 401) return { status: 'unauthorized' };
      if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
      if (res.status === 503) return { status: 'unavailable' };
      if (res.status === 409) {
        const cloudRev = res.data && res.data.rev;
        const cloud = extractCloudProfile(res.data && res.data.snapshot, allowedTickets);
        if (!Number.isInteger(cloudRev) || cloudRev < 1 || cloud === null) return { status: 'failed' };
        const merged = mergeProfiles(currentProfile, cloud, allowedTickets);
        if (!profilesEqual(merged, currentProfile, allowedTickets) && !saveLocal(merged)) {
          // 本机写失败：不推进 baseRev、不重 PUT，避免本机旧档与云端 rev 错位
          return { status: 'failed' };
        }
        currentProfile = merged;
        currentBaseRev = cloudRev;
        continue;
      }
      return { status: 'failed' };
    }
    return { status: 'conflict' };
  }

  function pushFailure(push) {
    if (push.status === 'rate-limited') return { status: 'rate-limited', retryAfter: push.retryAfter };
    if (push.status === 'unavailable') return { status: 'unavailable' };
    return { status: 'failed' };
  }

  /**
   * 服务端随机发码并建档：POST 仅 { schemaVer: 2, snapshot }（不含 code）；201 须含合法 code 等字段，
   * 用服务端返回的 code 升 bound（保留 promptCount）；409 静默重试请求 ≤2 次（共 3 次，仍不带码）；
   * 429 带 retryAfter；503 归 unavailable；网络/非法响应静默 failed。
   */
  async function createCodeInner() {
    let local;
    try {
      local = sanitizeProfile(store.loadProfile(), allowedTickets);
    } catch {
      return { status: 'failed' };
    }
    const snapshot = envelope(local);
    const current = readBinding(storage);
    const promptCount = current ? current.promptCount : 0;
    const lastPromptGames = current ? current.lastPromptGames : undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const res = await requestJson(`${base}/api/v1/profile/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schemaVer: 2, snapshot }),
      });
      if (!res.ok) return { status: 'failed' };
      if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
      if (res.status === 503) return { status: 'unavailable' };
      if (res.status === 409) continue;
      if (res.status !== 201) return { status: 'failed' };
      const data = res.data;
      if (
        !isPlainObject(data) ||
        typeof data.code !== 'string' || !isValidCode(data.code) ||
        typeof data.profileId !== 'string' || data.profileId.trim() === '' ||
        typeof data.syncToken !== 'string' || data.syncToken.trim() === '' ||
        !Number.isInteger(data.codeVer) || data.codeVer < 1 ||
        !Number.isInteger(data.rev) || data.rev < 1
      ) {
        return { status: 'failed' };
      }
      const binding = writeBinding(storage, {
        version: BINDING_VERSION,
        stage: 'bound',
        code: data.code,
        codeVer: data.codeVer,
        profileId: data.profileId,
        syncToken: data.syncToken,
        rev: data.rev,
        promptCount,
        ...(lastPromptGames !== undefined ? { lastPromptGames } : {}),
        savedAt: nowIso(),
      });
      if (!binding) return { status: 'failed' };
      return { status: 'created', code: data.code, binding };
    }
    return { status: 'failed' };
  }

  /** 凭码恢复：空档直接取云；有进度先备份（保留 1 份）再合并、保存并补推（409 限次重合并）；不丢任一侧。 */
  async function restoreInner(input) {
    const code = normalizeCode(input);
    if (!isValidCode(code)) return { status: 'invalid' };
    const res = await requestJson(`${base}/api/v1/profile/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) return { status: 'failed' };
    if (res.status === 400 || res.status === 404) return { status: 'invalid' };
    if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
    if (res.status === 503) return { status: 'unavailable' };
    if (res.status !== 200) return { status: 'failed' };
    const data = res.data;
    if (
      !isPlainObject(data) ||
      typeof data.profileId !== 'string' || data.profileId.trim() === '' ||
      typeof data.syncToken !== 'string' || data.syncToken.trim() === '' ||
      !Number.isInteger(data.rev) || data.rev < 1
    ) {
      return { status: 'failed' };
    }
    const cloud = extractCloudProfile(data.snapshot, allowedTickets);
    if (cloud === null) return { status: 'failed' };

    let local;
    try {
      local = sanitizeProfile(store.loadProfile(), allowedTickets);
    } catch {
      local = sanitizeProfile(null, allowedTickets);
    }
    const current = readBinding(storage);
    const promptCount = current ? current.promptCount : 0;
    const baseBinding = {
      version: BINDING_VERSION,
      stage: 'bound',
      code,
      codeVer: 1,
      profileId: data.profileId,
      syncToken: data.syncToken,
      rev: data.rev,
      promptCount,
      ...(current && current.lastPromptGames !== undefined ? { lastPromptGames: current.lastPromptGames } : {}),
      savedAt: nowIso(),
    };

    if (!hasSubstantiveProgress(local)) {
      if (!saveLocal(cloud)) return { status: 'failed' };
      if (!writeBinding(storage, baseBinding)) return { status: 'failed' };
      return { status: 'restored', merged: false, backedUp: false };
    }

    const backedUp = writeBackup(local);
    const merged = mergeProfiles(local, cloud, allowedTickets);
    if (!saveLocal(merged)) return { status: 'failed' };
    if (!writeBinding(storage, baseBinding)) return { status: 'failed' };
    if (!profilesEqual(merged, cloud, allowedTickets)) {
      const push = await pushWithConflictRetry(data.syncToken, data.rev, merged);
      if (push.status === 'ok') {
        if (!writeBinding(storage, { ...baseBinding, rev: push.rev, savedAt: nowIso() })) {
          return { status: 'failed' };
        }
      } else if (push.status === 'unauthorized') {
        degradeBinding(baseBinding);
      }
    }
    return { status: 'merged', merged: true, backedUp };
  }

  /** 已绑定补推：未绑定不发请求；PUT Bearer + {baseRev,snapshot}；401 静默降级 unbound；409 合并重 PUT ≤2 次；其它失败静默。 */
  async function syncNowInner() {
    const binding = readBinding(storage);
    if (!binding || binding.stage !== 'bound') return { status: 'unbound' };
    let local;
    try {
      local = sanitizeProfile(store.loadProfile(), allowedTickets);
    } catch {
      return { status: 'failed' };
    }
    const push = await pushWithConflictRetry(binding.syncToken, binding.rev, local);
    if (push.status === 'ok') {
      if (!writeBinding(storage, { ...binding, rev: push.rev, savedAt: nowIso() })) {
        return { status: 'failed' };
      }
      return { status: 'synced', rev: push.rev };
    }
    if (push.status === 'unauthorized') {
      return degradeBinding(binding) ? { status: 'unbound' } : { status: 'failed' };
    }
    return pushFailure(push);
  }

  /** 启动对账：GET me Bearer；401 静默降级；本地落后合并写回不 PUT，领先/各有进度补推；合并等价不发 PUT；网络失败 failed，429/503 静默跳过。 */
  async function reconcileInner() {
    const binding = readBinding(storage);
    if (!binding || binding.stage !== 'bound') return { status: 'unbound' };
    const res = await requestJson(`${base}/api/v1/profile/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${binding.syncToken}` },
    });
    if (!res.ok) return { status: 'failed' };
    if (res.status === 401) {
      return degradeBinding(binding) ? { status: 'unbound' } : { status: 'failed' };
    }
    if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
    if (res.status === 503) return { status: 'unavailable' };
    if (res.status !== 200) return { status: 'failed' };
    const data = res.data;
    const cloudRev = data && data.rev;
    const cloud = isPlainObject(data) ? extractCloudProfile(data.snapshot, allowedTickets) : null;
    if (!Number.isInteger(cloudRev) || cloudRev < 1 || cloud === null) return { status: 'failed' };
    let local;
    try {
      local = sanitizeProfile(store.loadProfile(), allowedTickets);
    } catch {
      return { status: 'failed' };
    }
    const merged = mergeProfiles(local, cloud, allowedTickets);
    if (!profilesEqual(merged, local, allowedTickets)) {
      if (!saveLocal(merged)) return { status: 'failed' };
    }
    if (!profilesEqual(merged, cloud, allowedTickets)) {
      const push = await pushWithConflictRetry(binding.syncToken, cloudRev, merged);
      if (push.status === 'ok') {
        if (!writeBinding(storage, { ...binding, rev: push.rev, savedAt: nowIso() })) {
          return { status: 'failed' };
        }
        return { status: 'synced', rev: push.rev };
      }
      if (push.status === 'unauthorized') {
        return degradeBinding(binding) ? { status: 'unbound' } : { status: 'failed' };
      }
      return pushFailure(push);
    }
    if (!writeBinding(storage, { ...binding, rev: cloudRev, savedAt: nowIso() })) {
      return { status: 'failed' };
    }
    return { status: 'synced', rev: cloudRev };
  }

  /**
   * 共享设备换码（串行任务内执行）：先等价 syncNow 同步当前绑定（失败中止、不请求目标码），
   * 再只读 POST restore 目标码（不合并、不 PUT 目标码）直接替换本机并切绑定；
   * 保留本机每日星尘字段与 promptCount，切换前写本机备份；写入失败回滚，回滚失败降级 unbound。
   */
  async function switchCodeInner(input) {
    // 未绑定优先（不解析/不发请求/不写存储）
    const initialBinding = readBinding(storage);
    if (!initialBinding || initialBinding.stage !== 'bound') return { status: 'unbound' };
    const code = normalizeCode(input);
    if (!isValidCode(code)) return { status: 'invalid' };
    if (code === initialBinding.code) return { status: 'same' };

    // 1) 先同步当前绑定（等价 syncNow 语义，内部不排队避免自锁）
    const syncResult = await syncNowInner();
    if (syncResult.status !== 'synced') {
      if (syncResult.status === 'rate-limited') {
        return { status: 'sync-failed', reason: 'rate-limited', retryAfter: syncResult.retryAfter };
      }
      if (syncResult.status === 'unavailable') return { status: 'sync-failed', reason: 'unavailable' };
      if (syncResult.status === 'unbound') return { status: 'sync-failed', reason: 'unbound' };
      return { status: 'sync-failed', reason: 'failed' };
    }
    const bindingA = readBinding(storage);
    if (!bindingA || bindingA.stage !== 'bound') return { status: 'sync-failed', reason: 'unbound' };

    // 2) 只读目标码云端档案（不 PUT 目标码）
    const res = await requestJson(`${base}/api/v1/profile/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) return { status: 'failed' };
    if (res.status === 400 || res.status === 404) return { status: 'invalid' };
    if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
    if (res.status === 503) return { status: 'unavailable' };
    if (res.status !== 200) return { status: 'failed' };
    const data = res.data;
    if (
      !isPlainObject(data) ||
      typeof data.profileId !== 'string' || data.profileId.trim() === '' ||
      typeof data.syncToken !== 'string' || data.syncToken.trim() === '' ||
      !Number.isInteger(data.rev) || data.rev < 1
    ) {
      return { status: 'failed' };
    }
    const cloud = extractCloudProfile(data.snapshot, allowedTickets);
    if (cloud === null) return { status: 'failed' };

    // 当前本机档案（同步后的最新值）：用于备份、每日字段保留与失败回滚
    let localA;
    try {
      localA = sanitizeProfile(store.loadProfile(), allowedTickets);
    } catch {
      return { status: 'failed' };
    }
    const backedUp = writeBackup(localA);

    // 直接替换为云端档案（不合并）；保留仅本机的每日星尘字段
    const nextProfile = sanitizeProfile(cloud, allowedTickets);
    if (localA.stats.stardustDay !== undefined) {
      nextProfile.stats.stardustDay = localA.stats.stardustDay;
      nextProfile.stats.stardustDayGained = localA.stats.stardustDayGained || 0;
    }
    const nextBinding = {
      version: BINDING_VERSION,
      stage: 'bound',
      code,
      codeVer: 1,
      profileId: data.profileId,
      syncToken: data.syncToken,
      rev: data.rev,
      promptCount: bindingA.promptCount,
      ...(bindingA.lastPromptGames !== undefined ? { lastPromptGames: bindingA.lastPromptGames } : {}),
      savedAt: nowIso(),
    };

    const saved = saveLocal(nextProfile);
    if (!saved || !writeBinding(storage, nextBinding)) {
      // 任一写入失败：恢复旧绑定与旧本机档案；旧值也恢复失败则降级 unbound，避免错配
      const localRestored = saveLocal(localA);
      const bindingRestored = writeBinding(storage, bindingA) !== null;
      if (!localRestored || !bindingRestored) degradeBinding(bindingA);
      return { status: 'failed' };
    }
    return { status: 'switched', backedUp };
  }

  function createCode() {
    return enqueue(createCodeInner);
  }
  function restore(input) {
    return enqueue(() => restoreInner(input));
  }
  function switchCode(input) {
    return enqueue(() => switchCodeInner(input));
  }
  function syncNow() {
    return enqueue(syncNowInner);
  }
  function reconcile() {
    return enqueue(reconcileInner);
  }

  /**
   * 上传逐局记录与最高记录种子（已绑定）：POST /api/v1/profile/records（Bearer syncToken）；
   * 幂等按记录 id 去重；200 返回 { recent, bests }；未绑定/失败不抛出。
   */
  async function pushRecordsInner(records, bests = []) {
    const binding = readBinding(storage);
    if (!binding || binding.stage !== 'bound') return { status: 'unbound' };
    const body = {};
    if (Array.isArray(records) && records.length > 0) body.records = records;
    if (Array.isArray(bests) && bests.length > 0) body.bests = bests;
    if (!body.records && !body.bests) return { status: 'empty' };
    const res = await requestJson(`${base}/api/v1/profile/records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${binding.syncToken}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { status: 'failed' };
    if (res.status === 401) return { status: 'unauthorized' };
    if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
    if (res.status === 503) return { status: 'unavailable' };
    if (res.status !== 200 || !isPlainObject(res.data) || !Array.isArray(res.data.recent) || !isPlainObject(res.data.bests)) {
      return { status: 'failed' };
    }
    return { status: 'ok', recent: res.data.recent, bests: res.data.bests };
  }

  /** 拉取最近 10 条记录与最高记录（已绑定）：GET /api/v1/profile/records（Bearer syncToken）。 */
  async function pullRecordsInner() {
    const binding = readBinding(storage);
    if (!binding || binding.stage !== 'bound') return { status: 'unbound' };
    const res = await requestJson(`${base}/api/v1/profile/records`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${binding.syncToken}` },
    });
    if (!res.ok) return { status: 'failed' };
    if (res.status === 401) return { status: 'unauthorized' };
    if (res.status === 429) return { status: 'rate-limited', retryAfter: res.retryAfter };
    if (res.status === 503) return { status: 'unavailable' };
    if (res.status !== 200 || !isPlainObject(res.data) || !Array.isArray(res.data.recent) || !isPlainObject(res.data.bests)) {
      return { status: 'failed' };
    }
    return { status: 'ok', recent: res.data.recent, bests: res.data.bests };
  }

  function pushRecords(records, bests = []) {
    return enqueue(() => pushRecordsInner(records, bests));
  }
  function pullRecords() {
    return enqueue(pullRecordsInner);
  }

  return Object.freeze({
    ping,
    getBinding,
    consumePrompt,
    createCode,
    restore,
    switchCode,
    syncNow,
    reconcile,
    pushRecords,
    pullRecords,
  });
}
