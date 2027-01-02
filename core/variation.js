/**
 * 每周变奏纯函数（ADR-0022 / 票 0067）：UTC+8 周一 00:00 周界、351 组合确定性题目与牌序 seed。
 * 零 DOM / 零 Node 依赖；不改清单与 v2 计分常量，不读写存储。
 * 组合空间 = 3 难度（清单顺序）× 9 个不同 rule 变体对（5 变体任取 2 且 rule 不同）× 13 系列。
 */

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const TZ_OFFSET = 8 * HOUR_MS;
/** 2026-01-05 00:00:00 UTC+8（周一）对应的真实 UTC 毫秒。 */
const EPOCH_MS = Date.UTC(2026, 0, 5) - TZ_OFFSET;
const CYCLE = 351;
const WEEK_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DIFFICULTY_COUNT = 3;
const PAIR_COUNT = 9;
const SERIES_COUNT = 13;

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {number} n */
function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * 真实 UTC 毫秒 → 该时刻所在周（UTC+8 周一 00:00 换周）的周 key `YYYY-MM-DD`。
 * @param {number} nowMs
 * @returns {string}
 */
export function weekKeyFor(nowMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('nowMs must be a finite number');
  }
  const shifted = nowMs + TZ_OFFSET;
  const localDayMs = Math.floor(shifted / DAY_MS) * DAY_MS;
  const dayOfWeek = new Date(localDayMs).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(localDayMs - daysSinceMonday * DAY_MS);
  return `${String(monday.getUTCFullYear()).padStart(4, '0')}-${pad2(monday.getUTCMonth() + 1)}-${pad2(monday.getUTCDate())}`;
}

/**
 * 校验周 key（必须是合法的周一日期）并算出周序号与周起始时间。
 * @param {string} weekKey
 */
function parseWeekKey(weekKey) {
  if (typeof weekKey !== 'string' || !WEEK_KEY_PATTERN.test(weekKey)) {
    throw new TypeError('weekKey must be a YYYY-MM-DD Monday date');
  }
  const [year, month, day] = weekKey.split('-').map(Number);
  const local = new Date(0);
  local.setUTCHours(0, 0, 0, 0);
  local.setUTCFullYear(year, month - 1, day);
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day) {
    throw new RangeError(`weekKey "${weekKey}" is not a valid date`);
  }
  if (local.getUTCDay() !== 1) {
    throw new RangeError(`weekKey "${weekKey}" must be a Monday`);
  }
  const weekStartMs = local.getTime() - TZ_OFFSET;
  return { weekKey, weekIndex: Math.floor((weekStartMs - EPOCH_MS) / WEEK_MS) };
}

/**
 * 读取清单分组并校验非空；缺失明确抛错。
 * @param {Record<string, any>} manifests
 * @param {'difficulties' | 'series' | 'variants'} name
 */
function readManifestGroup(manifests, name) {
  const group = manifests[name];
  if (!isPlainObject(group)) {
    throw new TypeError(`manifests.${name} is required`);
  }
  const keys = Object.keys(group);
  if (keys.length === 0) throw new RangeError(`manifests.${name} must not be empty`);
  return keys;
}

/**
 * FNV-1a 32 位哈希：由周 key 字符串确定性派生牌序 seed。
 * @param {string} text
 * @returns {number}
 */
function hashSeed(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * 按周 key 生成当周变奏题目（冻结对象）：
 * idx = ((weekIndex * 137 + 17) % 351 + 351) % 351；
 * 难度 = diff[idx % 3]，变体对 = pairs[floor(idx / 3) % 9]，系列 = series[floor(idx / 27) % 13]。
 * 系列池 = 清单中除商店在售系列（category: "series" 且 available: true 的 target）以外的 13 个系列。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {string} weekKey
 */
export function variationForWeek(manifests, weekKey) {
  if (!isPlainObject(manifests)) throw new TypeError('manifests is required');
  const parsed = parseWeekKey(weekKey);

  const difficulties = readManifestGroup(manifests, 'difficulties');
  if (difficulties.length !== DIFFICULTY_COUNT) {
    throw new RangeError(`manifests.difficulties must define exactly ${DIFFICULTY_COUNT} entries`);
  }
  // 每周变奏池冻结为 13 个非商店系列：商店在售系列（如黄道十二宫）不进免费变奏题，351 周期不变
  const shopSeries = new Set((Array.isArray(manifests.shop) ? manifests.shop : [])
    .filter((item) => item && item.available && item.category === 'series' && item.target)
    .map((item) => item.target));
  const series = readManifestGroup(manifests, 'series').filter((key) => !shopSeries.has(key));
  if (series.length !== SERIES_COUNT) {
    throw new RangeError(`manifests.series must define exactly ${SERIES_COUNT} entries`);
  }
  const variantKeys = readManifestGroup(manifests, 'variants');
  for (const key of variantKeys) {
    const entry = manifests.variants[key];
    if (!isPlainObject(entry) || typeof entry.rule !== 'string' || entry.rule.trim() === '') {
      throw new RangeError(`manifests.variants.${key}.rule must be a non-empty string`);
    }
  }
  /** @type {[string, string][]} */
  const pairs = [];
  for (let i = 0; i < variantKeys.length; i += 1) {
    for (let j = i + 1; j < variantKeys.length; j += 1) {
      const a = variantKeys[i];
      const b = variantKeys[j];
      if (manifests.variants[a].rule !== manifests.variants[b].rule) pairs.push([a, b]);
    }
  }
  if (pairs.length !== PAIR_COUNT) {
    throw new RangeError(`manifests.variants must yield exactly ${PAIR_COUNT} valid variant pairs (got ${pairs.length})`);
  }

  const idx = (((parsed.weekIndex * 137 + 17) % CYCLE) + CYCLE) % CYCLE;
  const difficulty = difficulties[idx % 3];
  const pair = pairs[Math.floor(idx / 3) % 9];
  const seriesKey = series[Math.floor(idx / 27) % 13];
  return Object.freeze({
    weekKey: parsed.weekKey,
    weekIndex: parsed.weekIndex,
    difficulty,
    variants: Object.freeze([pair[0], pair[1]]),
    series: seriesKey,
    seed: hashSeed(parsed.weekKey),
  });
}
