/**
 * StorageAdapter（适配器接口）：排行榜读写 + 本机成长档案 + 关卡独立榜。
 * 计分 v2 启用后单局榜按难度×变体 Top10 隔离，
 * 分数降序、同分用时升序；经典键 mm_v2_<难度>，变体键 mm_v2_<难度>_<变体>，
 * 旧 mm_v1_* 记录不迁移、不读取、不改写。日期格式 YYYY-MM-DD HH:mm。
 * 关卡榜键 mm_v2_level_<关卡key>，与自由对局榜完全隔离；
 * 成长档案键 mm_v2_profile（版本化 v4，可选 nickname 随档案码同步，不含头像/账号/凭据，余额由 economy 账本派生）。
 * 本机随机 deviceId 存独立键 mm_v2_device_id，不进档案同步对象。
 * 选牌本机偏好存独立键 mm_v2_menu_prefs（白名单字段，不进档案/同步对象；旧存档 uiTheme 字段忽略；含星图界面 starmapTheme）。
 * 存储后端由调用方注入（浏览器 Web Storage 与测试假存储同接口）。
 */
import { DEVICE_ID_PATTERN, emptyEconomy, normalizeEconomy, sanitizeEconomy } from '../core/economy.js';

export const BOARD_KEY_PREFIX = 'mm_v2_';
export const BOARD_LIMIT = 10;
export const LEVEL_BOARD_KEY_PREFIX = 'mm_v2_level_';
export const PROFILE_KEY = 'mm_v2_profile';
export const PROFILE_VERSION = 4;
export const DEVICE_ID_KEY = 'mm_v2_device_id';
export const VARIATION_RECORDS_KEY = 'mm_v2_variation_records';
export const MENU_PREFS_KEY = 'mm_v2_menu_prefs';
export const MENU_PREF_FIELDS = Object.freeze(['series', 'back', 'difficulty', 'variant', 'layout', 'bgm', 'starmapTheme']);
export const NEW_ITEMS_KEY = 'mm_v2_new_items';
const DEVICE_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEVICE_ID_LENGTH = 12;

/**
 * 本机选牌偏好（七字段白名单，含已购曲目选择 bgm、星图界面 starmapTheme；缺字段/坏字段含旧 uiTheme 忽略；
 * starmapTheme 仅接受 classic / bright，其余按未设置处理即 classic）。
 * @typedef {{ series?: string, back?: string, difficulty?: string, variant?: string, layout?: string, bgm?: string, starmapTheme?: 'classic' | 'bright' }} MenuPrefs
 */

/**
 * 注入的存储后端接口（浏览器 Web Storage 与测试假存储同形）。
 * @typedef {Object} StorageBackend
 * @property {(key: string) => string | null} getItem
 * @property {(key: string, value: string) => void} setItem
 */

/**
 * 排行榜记录（字段与 demo endGame/pushBoard 一致，新增 variant）。
 * @typedef {Object} BoardRecord
 * @property {string} name 昵称
 * @property {string} diff 难度 key
 * @property {string} variant 变体 key（经典为 classic）
 * @property {number} score 分数
 * @property {number} used 用时（秒）
 * @property {number} attempts 尝试次数
 * @property {number} matched 已配对数
 * @property {number} pairs 总对数
 * @property {number} combo 最高连击
 * @property {number} misses 失误 + 超时次数
 * @property {string} date 日期 YYYY-MM-DD HH:mm
 * @property {number} grade 评级 0..3
 */

/**
 * 入榜输入：日期由适配器在写入时生成；variant 缺省按 classic。
 * @typedef {Omit<BoardRecord, 'date' | 'variant'> & { variant?: string }} BoardRecordInput
 */

/** 单关历史最佳（星级 1..3，历史最高只升不降）。 @typedef {{ stars: number, bestScore: number, bestUsed: number }} LevelProgress */
/**
 * 累计统计：games/wins/matches/maxCombo 仅通关计入（既有语义不动）；
 * 总星尘余额由 economy 账本派生（v4 起不再有 stats.stardust）；
 * totalGames 含时间到；totalWins 通关数；hardWins 挑战难度通关数；
 * stardustDay? 本机日期 YYYY-MM-DD（本机每日星尘计数用，仅本机不同步）；stardustDayGained? 当日已计入星尘；
 * seriesPlayed/seriesWins/variantWins 为按系列/变体累计计数（键→非负整数）。
 * @typedef {{ games: number, wins: number, matches: number, maxCombo: number, totalGames: number, totalWins: number, hardWins: number, stardustDay?: string, stardustDayGained?: number, seriesPlayed: Record<string, number>, seriesWins: Record<string, number>, variantWins: Record<string, number> }} ProfileStats
 */
/** 已解锁成就集合（成就 id → 达成序号，非负整数）。 @typedef {Record<string, number>} AchievementSet */
/**
 * 本机成长档案 v4：可选 nickname（非空字符串，创建档案码时必填、随档案码同步且之后只读），不含头像/账号 ID/凭据等身份字段。
 * economy 为按设备单调累计的星尘账本；notices 为已读说明 id 列表（可选；仅非空时写入，随档案码快照同步）。
 * @typedef {{ version: 4, nickname?: string, levels: Record<string, LevelProgress>, stats: ProfileStats, economy: { devices: Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }> }, achievements: AchievementSet, title?: string, notices?: string[] }} Profile
 */

/**
 * @typedef {Object} StorageAdapter
 * @property {(diff: string, variant?: string) => BoardRecord[]} loadBoard 读某难度×变体榜（旧记录缺 variant 按 classic；坏数据返回 []）
 * @property {(record: BoardRecordInput) => number} saveRecord 写入并返回榜内名次（0 起，未进 Top10 为 -1）
 * @property {(levelKey: string) => BoardRecord[]} loadLevelBoard 读某关独立 Top10 榜（坏数据返回 []）
 * @property {(levelKey: string, record: BoardRecordInput) => number} saveLevelRecord 写入关卡榜并返回名次（仅通关成绩调用）
 * @property {() => Profile} loadProfile 读成长档案（坏 JSON/未知版本/非法字段降级安全）
 * @property {(profile: Profile) => boolean} saveProfile 写成长档案（写失败返回 false 不抛错）
 * @property {() => string} getDeviceId 读取本机 deviceId，缺失/非法时生成并落独立键 mm_v2_device_id（不进档案/同步对象）
 * @property {() => Record<string, any>} loadVariationRecords 读本机变奏记录（坏数据清洗丢弃，不参与档案码同步）
 * @property {(record: any) => any} saveVariationRecord 写本周变奏记录（仅通关成绩；同周取更优、历史周保留）
 * @property {() => MenuPrefs | null} loadMenuPrefs 读本机选牌偏好（坏 JSON/非对象/非字符串字段忽略不抛错；独立键 mm_v2_menu_prefs）
 * @property {(prefs: MenuPrefs) => boolean} saveMenuPrefs 写本机选牌偏好（只写白名单字段；写失败返回 false 不抛错；不触碰档案/其他键）
 * @property {() => string[]} loadNewItems 读新购永久物品 id 列表（独立键 mm_v2_new_items，仅本机、不同步；坏数据返回 []）
 * @property {(ids: string[]) => boolean} saveNewItems 写新购永久物品 id 列表（去重清洗；写失败返回 false 不抛错）
 */

/**
 * 生成本机随机 deviceId（12 位小写字母数字，非加密随机即可）。
 * @param {() => number} random
 * @returns {string}
 */
export function generateDeviceId(random = Math.random) {
  let out = '';
  for (let i = 0; i < DEVICE_ID_LENGTH; i += 1) {
    const raw = Number(random());
    const value = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, Math.abs(raw))) : 0;
    out += DEVICE_ID_ALPHABET[Math.floor(value * DEVICE_ID_ALPHABET.length)];
  }
  return out;
}

/** @param {Date} date */
function formatDate(date) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

const NUMERIC_FIELDS = /** @type {const} */ (['score', 'used', 'attempts', 'matched', 'pairs', 'combo', 'misses', 'grade']);
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STAT_FIELDS = /** @type {const} */ (['games', 'wins', 'matches', 'maxCombo', 'totalGames', 'totalWins', 'hardWins']);
const STAT_MAP_FIELDS = /** @type {const} */ (['seriesPlayed', 'seriesWins', 'variantWins']);
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_KEY_PATTERN = DAY_PATTERN;

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** 本机偏好字段值校验：非空字符串；starmapTheme 仅接受 classic / bright。 */
function validMenuPrefValue(field, value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  if (field === 'starmapTheme') return value === 'classic' || value === 'bright';
  return true;
}

/**
 * 宽松清洗本机选牌偏好：只保留白名单字段的合法非空字符串（starmapTheme 仅 classic/bright）；坏 JSON/非对象/无合法字段返回 null。
 * @param {string | null} raw
 * @returns {MenuPrefs | null}
 */
function sanitizeMenuPrefs(raw) {
  if (typeof raw !== 'string') return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const record = /** @type {Record<string, any>} */ (parsed);
  /** @type {Record<string, string>} */
  const out = {};
  for (const field of MENU_PREF_FIELDS) {
    const value = record[field];
    if (validMenuPrefValue(field, value)) out[field] = value;
  }
  return Object.keys(out).length > 0 ? /** @type {MenuPrefs} */ (out) : null;
}

/**
 * 清洗本机新购标记：仅保留去重后的非空字符串（最多 64 项），坏 JSON/非数组返回 []。
 * @param {string | null} raw
 * @returns {string[]}
 */
function sanitizeNewItems(raw) {
  if (typeof raw !== 'string') return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out = [];
  const seen = new Set();
  for (const value of parsed) {
    if (typeof value !== 'string' || value.trim() === '' || RESERVED_KEYS.has(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= 64) break;
  }
  return out;
}

/**
 * @param {string} diff
 * @param {string} [variant]
 * @returns {string}
 */
function boardKey(diff, variant = 'classic') {
  if (typeof diff !== 'string' || diff.trim() === '') {
    throw new TypeError('difficulty key must be a non-empty string');
  }
  if (typeof variant !== 'string' || variant.trim() === '') {
    throw new TypeError('variant key must be a non-empty string');
  }
  return variant === 'classic' ? BOARD_KEY_PREFIX + diff : BOARD_KEY_PREFIX + diff + '_' + variant;
}

/** @param {string} levelKey */
function levelBoardKey(levelKey) {
  if (typeof levelKey !== 'string' || levelKey.trim() === '' || RESERVED_KEYS.has(levelKey)) {
    throw new TypeError('level key must be a non-empty string');
  }
  return LEVEL_BOARD_KEY_PREFIX + levelKey;
}

/** @returns {ProfileStats} 空 v4 统计对象（新对象）。 */
function emptyStats() {
  return {
    games: 0,
    wins: 0,
    matches: 0,
    maxCombo: 0,
    totalGames: 0,
    totalWins: 0,
    hardWins: 0,
    seriesPlayed: {},
    seriesWins: {},
    variantWins: {},
  };
}

/** @returns {Profile} 空档案 v4（新对象，调用方可直接修改再保存）。 */
function emptyProfile() {
  return {
    version: PROFILE_VERSION,
    levels: {},
    stats: emptyStats(),
    economy: emptyEconomy(),
    achievements: {},
  };
}

/** @param {unknown} value */
function validScore(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** @param {string} key */
function validMapKey(key) {
  return key.trim() !== '' && !RESERVED_KEYS.has(key);
}

/** 周 key 必须是合法的周一日期 YYYY-MM-DD（变奏记录本机键）。 @param {unknown} value */
function isMondayWeekKey(value) {
  if (typeof value !== 'string' || !WEEK_KEY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day && date.getUTCDay() === 1;
}

/**
 * 严格校验变奏记录字段（规格预留未来全服榜字段，仅保存通关成绩）。
 * @param {unknown} input
 */
function normalizeVariationRecord(input) {
  if (!isPlainObject(input)) throw new TypeError('variation record must be an object');
  const record = /** @type {Record<string, any>} */ (input);
  if (!isMondayWeekKey(record.weekKey)) throw new TypeError('variation record weekKey must be a Monday YYYY-MM-DD');
  if (typeof record.difficulty !== 'string' || record.difficulty.trim() === '' || RESERVED_KEYS.has(record.difficulty)) {
    throw new TypeError('variation record difficulty must be a non-empty string');
  }
  if (!Array.isArray(record.variants) || record.variants.length !== 2
    || record.variants.some((key) => typeof key !== 'string' || key.trim() === '' || RESERVED_KEYS.has(key))
    || record.variants[0] === record.variants[1]) {
    throw new TypeError('variation record variants must be two distinct non-empty strings');
  }
  if (typeof record.series !== 'string' || record.series.trim() === '' || RESERVED_KEYS.has(record.series)) {
    throw new TypeError('variation record series must be a non-empty string');
  }
  if (!Number.isInteger(record.seed) || record.seed < 0 || record.seed > 0xffffffff) {
    throw new RangeError('variation record seed must be a uint32');
  }
  if (typeof record.score !== 'number' || !Number.isFinite(record.score) || record.score < 0) {
    throw new RangeError('variation record score must be a finite number >= 0');
  }
  if (!Number.isInteger(record.usedMs) || record.usedMs < 0) {
    throw new RangeError('variation record usedMs must be a non-negative integer');
  }
  if (record.win !== true) throw new RangeError('variation record win must be true');
  return {
    weekKey: record.weekKey,
    difficulty: record.difficulty,
    variants: [record.variants[0], record.variants[1]],
    series: record.series,
    seed: record.seed,
    score: record.score,
    usedMs: record.usedMs,
    win: true,
  };
}

/** 宽松清洗本机变奏记录表：坏 JSON/非法项丢弃。 @param {string | null} raw */
function sanitizeVariationRecords(raw) {
  if (typeof raw !== 'string') return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isPlainObject(parsed)) return {};
  /** @type {Record<string, any>} */
  const out = {};
  for (const [weekKey, value] of Object.entries(/** @type {Record<string, any>} */ (parsed))) {
    if (RESERVED_KEYS.has(weekKey)) continue;
    try {
      const record = normalizeVariationRecord(value);
      if (record.weekKey === weekKey) out[weekKey] = record;
    } catch {
      // 单条坏记录丢弃，保留其余历史周
    }
  }
  return out;
}

/**
 * 读取档案时宽松清洗：只保留白名单字段，非法关卡条目丢弃，非法统计字段归零；
 * economy 宽松清洗（非法设备/数值/物品项丢弃）；身份字段与其他未知字段一律丢弃。
 * @param {unknown} raw
 * @param {Iterable<string> | null} [ticketIds] economy.bought/used 的 itemId 白名单（content/shop.json 的商品 id：券与永久商品；参数名为兼容保留）
 * @returns {Profile}
 */
export function sanitizeProfile(raw, ticketIds = []) {
  if (!isPlainObject(raw)) return emptyProfile();
  const record = /** @type {Record<string, any>} */ (raw);
  if (record.version !== PROFILE_VERSION) return emptyProfile();
  /** @type {Profile} */
  const profile = emptyProfile();
  if (typeof record.nickname === 'string' && record.nickname.trim() !== '') {
    profile.nickname = record.nickname.trim();
  }
  if (isPlainObject(record.levels)) {
    for (const [key, value] of Object.entries(record.levels)) {
      if (key.trim() === '' || RESERVED_KEYS.has(key) || !isPlainObject(value)) continue;
      const entry = /** @type {Record<string, any>} */ (value);
      if (!Number.isInteger(entry.stars) || entry.stars < 1 || entry.stars > 3) continue;
      if (!validScore(entry.bestScore) || !validScore(entry.bestUsed)) continue;
      profile.levels[key] = Object.freeze({
        stars: entry.stars,
        bestScore: entry.bestScore,
        bestUsed: entry.bestUsed,
      });
    }
  }
  if (isPlainObject(record.stats)) {
    const stats = /** @type {Record<string, any>} */ (record.stats);
    for (const field of STAT_FIELDS) {
      const value = stats[field];
      if (Number.isInteger(value) && value >= 0) profile.stats[field] = value;
    }
    if (typeof stats.stardustDay === 'string' && DAY_PATTERN.test(stats.stardustDay.trim())
      && Number.isInteger(stats.stardustDayGained) && stats.stardustDayGained >= 0) {
      profile.stats.stardustDay = stats.stardustDay.trim();
      profile.stats.stardustDayGained = stats.stardustDayGained;
    }
    for (const field of STAT_MAP_FIELDS) {
      const value = stats[field];
      if (!isPlainObject(value)) continue;
      for (const [key, count] of Object.entries(value)) {
        if (!validMapKey(key) || !Number.isInteger(count) || count < 0) continue;
        profile.stats[field][key] = /** @type {number} */ (count);
      }
    }
  }
  profile.economy = sanitizeEconomy(record.economy, ticketIds);
  if (isPlainObject(record.achievements)) {
    for (const [id, order] of Object.entries(record.achievements)) {
      if (!validMapKey(id) || !Number.isInteger(order) || order < 0) continue;
      profile.achievements[id] = /** @type {number} */ (order);
    }
  }
  if (Array.isArray(record.notices)) {
    /** @type {string[]} */
    const notices = [];
    for (const value of record.notices) {
      if (typeof value !== 'string' || value.trim() === '' || notices.includes(value)) continue;
      notices.push(value);
    }
    // 排序规范化，保证档案码合并/相等比较与写入顺序无关
    notices.sort();
    if (notices.length > 0) profile.notices = notices;
  }
  if (typeof record.title === 'string' && record.title.trim() !== '') {
    profile.title = record.title.trim();
  }
  return profile;
}

/**
 * 写入档案前严格校验并只输出白名单字段（不持久化头像/账号/凭据）。
 * @param {unknown} input
 * @param {Iterable<string> | null} [ticketIds]
 * @returns {Profile}
 */
function normalizeProfile(input, ticketIds = []) {
  if (!isPlainObject(input)) throw new TypeError('profile must be an object');
  const record = /** @type {Record<string, any>} */ (input);
  if (record.version !== PROFILE_VERSION) throw new RangeError(`profile.version must be ${PROFILE_VERSION}`);
  if (!isPlainObject(record.levels)) throw new TypeError('profile.levels must be an object');
  if (!isPlainObject(record.stats)) throw new TypeError('profile.stats must be an object');
  /** @type {Record<string, LevelProgress>} */
  const levels = {};
  for (const [key, value] of Object.entries(record.levels)) {
    if (key.trim() === '' || RESERVED_KEYS.has(key)) throw new TypeError('profile level key must be a non-empty string');
    if (!isPlainObject(value)) throw new TypeError(`profile.levels.${key} must be an object`);
    const entry = /** @type {Record<string, any>} */ (value);
    if (!Number.isInteger(entry.stars) || entry.stars < 1 || entry.stars > 3) {
      throw new TypeError(`profile.levels.${key}.stars must be an integer 1..3`);
    }
    if (!validScore(entry.bestScore) || !validScore(entry.bestUsed)) {
      throw new TypeError(`profile.levels.${key} best scores must be finite numbers >= 0`);
    }
    levels[key] = Object.freeze({ stars: entry.stars, bestScore: entry.bestScore, bestUsed: entry.bestUsed });
  }
  /** @type {ProfileStats} */
  const stats = emptyStats();
  for (const field of STAT_FIELDS) {
    const value = record.stats[field];
    if (value === undefined) continue;
    if (!Number.isInteger(value) || value < 0) {
      throw new TypeError(`profile.stats.${field} must be a non-negative integer`);
    }
    stats[field] = value;
  }
  if (record.stats.stardustDay !== undefined) {
    const value = record.stats.stardustDay;
    if (typeof value !== 'string' || !DAY_PATTERN.test(value.trim())) {
      throw new TypeError('profile.stats.stardustDay must be YYYY-MM-DD');
    }
    const gained = record.stats.stardustDayGained;
    if (!Number.isInteger(gained) || gained < 0) {
      throw new TypeError('profile.stats.stardustDayGained must be a non-negative integer');
    }
    stats.stardustDay = value.trim();
    stats.stardustDayGained = gained;
  } else if (record.stats.stardustDayGained !== undefined) {
    throw new TypeError('profile.stats.stardustDay is required when stardustDayGained is set');
  }
  for (const field of STAT_MAP_FIELDS) {
    const value = record.stats[field];
    if (value === undefined) continue;
    if (!isPlainObject(value)) throw new TypeError(`profile.stats.${field} must be an object`);
    const counts = /** @type {Record<string, number>} */ (value);
    for (const [key, count] of Object.entries(counts)) {
      if (!validMapKey(key)) throw new TypeError(`profile.stats.${field} key must be a non-empty string`);
      if (!Number.isInteger(count) || count < 0) {
        throw new TypeError(`profile.stats.${field}.${key} must be a non-negative integer`);
      }
      stats[field][key] = count;
    }
  }
  const economy = record.economy === undefined
    ? emptyEconomy()
    : normalizeEconomy(record.economy, ticketIds);
  /** @type {AchievementSet} */
  const achievements = {};
  if (record.achievements !== undefined) {
    if (!isPlainObject(record.achievements)) throw new TypeError('profile.achievements must be an object');
    const unlocked = /** @type {Record<string, any>} */ (record.achievements);
    for (const [id, order] of Object.entries(unlocked)) {
      if (!validMapKey(id)) throw new TypeError('profile.achievements key must be a non-empty string');
      if (!Number.isInteger(order) || order < 0) {
        throw new TypeError(`profile.achievements.${id} must be a non-negative integer`);
      }
      achievements[id] = order;
    }
  }
  /** @type {string[] | undefined} */
  let notices;
  if (record.notices !== undefined) {
    if (!Array.isArray(record.notices)) throw new TypeError('profile.notices must be an array');
    notices = [];
    for (const value of record.notices) {
      if (typeof value !== 'string' || value.trim() === '') {
        throw new TypeError('profile.notices entries must be non-empty strings');
      }
      if (!notices.includes(value)) notices.push(value);
    }
    notices.sort();
  }
  /** @type {Profile} */
  const profile = { version: PROFILE_VERSION, levels, stats, economy, achievements };
  if (record.nickname !== undefined) {
    if (typeof record.nickname !== 'string' || record.nickname.trim() === '') {
      throw new TypeError('profile.nickname must be a non-empty string');
    }
    profile.nickname = record.nickname.trim();
  }
  if (record.title !== undefined) {
    if (typeof record.title !== 'string' || record.title.trim() === '') {
      throw new TypeError('profile.title must be a non-empty string');
    }
    profile.title = record.title.trim();
  }
  if (notices !== undefined && notices.length > 0) profile.notices = notices;
  return profile;
}

/**
 * 创建 StorageAdapter（P1 本地榜实现）。
 * ticketIds 为 economy.bought/used 的 itemId 白名单（content/shop.json 全部商品 id：券 + 永久商品），默认空。
 * @param {{ backend: StorageBackend, now?: () => Date, ticketIds?: Iterable<string>, random?: () => number }} options
 * @returns {StorageAdapter}
 */
export function createStorageAdapter(options) {
  const { backend, now = () => new Date(), ticketIds = [], random = Math.random } = options || {};
  if (!backend || typeof backend.getItem !== 'function' || typeof backend.setItem !== 'function') {
    throw new TypeError('storage backend with getItem/setItem is required');
  }
  if (typeof now !== 'function') throw new TypeError('now must be a function returning a Date');
  if (typeof random !== 'function') throw new TypeError('random must be a function returning a number');
  const allowedTickets = Array.isArray(ticketIds) ? ticketIds : ticketIds && typeof ticketIds[Symbol.iterator] === 'function' ? [...ticketIds] : null;
  if (allowedTickets === null) throw new TypeError('ticketIds must be iterable');

  /**
   * @param {string} key
   * @returns {BoardRecord[]}
   */
  function readRecords(key) {
    let raw;
    try {
      raw = backend.getItem(key);
    } catch {
      return [];
    }
    if (raw == null) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((record) => record && typeof record === 'object' && !Array.isArray(record))
        .slice(0, BOARD_LIMIT)
        .map((record) => {
          const variantValue = typeof record.variant === 'string' && record.variant.trim() !== ''
            ? record.variant
            : 'classic';
          return { ...record, variant: variantValue };
        });
    } catch {
      return [];
    }
  }

  /**
   * @param {string} diff
   * @param {string} [variant]
   */
  function readBoard(diff, variant = 'classic') {
    return readRecords(boardKey(diff, variant));
  }

  /**
   * @param {BoardRecordInput} input
   * @returns {BoardRecord}
   */
  function normalizeRecord(input) {
    if (!input || typeof input !== 'object') throw new TypeError('record must be an object');
    if (typeof input.name !== 'string' || input.name.trim() === '') {
      throw new TypeError('record.name must be a non-empty string');
    }
    if (typeof input.diff !== 'string' || input.diff.trim() === '') {
      throw new TypeError('record.diff must be a non-empty string');
    }
    const variant = input.variant === undefined ? 'classic' : input.variant;
    if (typeof variant !== 'string' || variant.trim() === '') {
      throw new TypeError('record.variant must be a non-empty string');
    }
    for (const field of NUMERIC_FIELDS) {
      if (!Number.isFinite(input[field]) || input[field] < 0) {
        throw new TypeError(`record.${field} must be a finite number >= 0`);
      }
    }
    if (!Number.isInteger(input.grade) || input.grade > 3) {
      throw new TypeError('record.grade must be an integer 0..3');
    }
    const date = now();
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    return {
      name: input.name.trim(),
      diff: input.diff,
      variant,
      score: input.score,
      used: input.used,
      attempts: input.attempts,
      matched: input.matched,
      pairs: input.pairs,
      combo: input.combo,
      misses: input.misses,
      date: formatDate(date),
      grade: input.grade,
    };
  }

  /**
   * @param {string} key
   * @param {BoardRecord} stored
   * @returns {number}
   */
  function pushRecord(key, stored) {
    const arr = readRecords(key);
    arr.push(stored);
    arr.sort((a, b) => b.score - a.score || a.used - b.used);
    const top = arr.slice(0, BOARD_LIMIT);
    try {
      backend.setItem(key, JSON.stringify(top));
    } catch {
      // demo 同款容错：存储写失败不打断结算
    }
    return top.indexOf(stored);
  }

  /** @returns {Profile} */
  function loadProfile() {
    let raw;
    try {
      raw = backend.getItem(PROFILE_KEY);
    } catch {
      return emptyProfile();
    }
    if (raw == null) return emptyProfile();
    let parsed;
    let reset = false;
    try {
      parsed = JSON.parse(raw);
      reset = !isPlainObject(parsed) || /** @type {Record<string, any>} */ (parsed).version !== PROFILE_VERSION;
    } catch {
      reset = true;
    }
    const profile = reset ? emptyProfile() : sanitizeProfile(parsed, allowedTickets);
    if (reset) {
      // 旧档/坏档案按空新档重置并写回 v4（不迁移、不继承）；写回失败不抛错
      try {
        backend.setItem(PROFILE_KEY, JSON.stringify(profile));
      } catch {
        // 存储不可写时仍返回空新档
      }
    }
    return profile;
  }

  /** @param {Profile} profile @returns {boolean} */
  function saveProfile(profile) {
    const normalized = normalizeProfile(profile, allowedTickets);
    try {
      backend.setItem(PROFILE_KEY, JSON.stringify(normalized));
      return true;
    } catch {
      // 存储不可写时本次不保存，不打断结算
      return false;
    }
  }

  /** @returns {Record<string, any>} 本机变奏记录（独立键 mm_v2_variation_records，不参与档案码同步） */
  function loadVariationRecords() {
    let raw = null;
    try {
      raw = backend.getItem(VARIATION_RECORDS_KEY);
    } catch {
      raw = null;
    }
    return sanitizeVariationRecords(raw);
  }

  /**
   * 保存本关/本周变奏成绩：只有通关成绩可写；同周分数高者优、同分 usedMs 小者优；历史周保留。
   * @param {unknown} record
   * @returns {any} 该周当前最佳记录
   */
  function saveVariationRecord(record) {
    const candidate = normalizeVariationRecord(record);
    const records = loadVariationRecords();
    const existing = Object.hasOwn(records, candidate.weekKey) ? records[candidate.weekKey] : null;
    const better = !existing
      || candidate.score > existing.score
      || (candidate.score === existing.score && candidate.usedMs < existing.usedMs);
    if (!better) return existing;
    records[candidate.weekKey] = candidate;
    try {
      backend.setItem(VARIATION_RECORDS_KEY, JSON.stringify(records));
    } catch {
      // 本机记录写失败不打断结算
    }
    return candidate;
  }

  /** @returns {MenuPrefs | null} 本机选牌偏好（独立键，不触碰档案/其他键） */
  function loadMenuPrefs() {
    let raw = null;
    try {
      raw = backend.getItem(MENU_PREFS_KEY);
    } catch {
      return null;
    }
    return sanitizeMenuPrefs(raw);
  }

  /** @param {MenuPrefs} prefs @returns {boolean} 只写白名单字段；写失败返回 false 不抛错 */
  function saveMenuPrefs(prefs) {
    if (!isPlainObject(prefs)) return false;
    const record = /** @type {Record<string, any>} */ (prefs);
    /** @type {Record<string, string>} */
    const out = {};
    for (const field of MENU_PREF_FIELDS) {
      const value = record[field];
      if (validMenuPrefValue(field, value)) out[field] = value;
    }
    // 没有任何合法字段时不写空对象覆盖已有偏好
    if (Object.keys(out).length === 0) return false;
    try {
      backend.setItem(MENU_PREFS_KEY, JSON.stringify(out));
      return true;
    } catch {
      return false;
    }
  }

  /** @returns {string[]} 新购永久物品 id 列表（独立键 mm_v2_new_items，仅本机、不同步） */
  function loadNewItems() {
    let raw = null;
    try {
      raw = backend.getItem(NEW_ITEMS_KEY);
    } catch {
      return [];
    }
    return sanitizeNewItems(raw);
  }

  /** @param {string[]} ids @returns {boolean} 写失败返回 false 不抛错 */
  function saveNewItems(ids) {
    if (!Array.isArray(ids)) return false;
    const cleaned = sanitizeNewItems(JSON.stringify(ids));
    try {
      backend.setItem(NEW_ITEMS_KEY, JSON.stringify(cleaned));
      return true;
    } catch {
      return false;
    }
  }

  /** @returns {string} 本机 deviceId（缺失/非法时生成并落独立键；不进档案白名单） */
  function getDeviceId() {
    let raw = null;
    try {
      raw = backend.getItem(DEVICE_ID_KEY);
    } catch {
      raw = null;
    }
    if (typeof raw === 'string' && DEVICE_ID_PATTERN.test(raw)) return raw;
    const id = generateDeviceId(random);
    try {
      backend.setItem(DEVICE_ID_KEY, id);
    } catch {
      // 写失败仍返回可用 id，下次读取会重新生成
    }
    return id;
  }

  return Object.freeze({
    /** @param {string} diff @param {string} [variant] */
    loadBoard(diff, variant) {
      return readBoard(diff, variant);
    },

    /** @param {BoardRecordInput} record */
    saveRecord(record) {
      const stored = normalizeRecord(record);
      return pushRecord(boardKey(stored.diff, stored.variant), stored);
    },

    /** @param {string} levelKey */
    loadLevelBoard(levelKey) {
      return readRecords(levelBoardKey(levelKey));
    },

    /** @param {string} levelKey @param {BoardRecordInput} record */
    saveLevelRecord(levelKey, record) {
      const key = levelBoardKey(levelKey);
      const stored = normalizeRecord(record);
      return pushRecord(key, stored);
    },

    loadProfile,

    /** @param {Profile} profile */
    saveProfile,

    getDeviceId,

    loadVariationRecords,

    saveVariationRecord,

    loadMenuPrefs,

    saveMenuPrefs,

    loadNewItems,

    saveNewItems,
  });
}
