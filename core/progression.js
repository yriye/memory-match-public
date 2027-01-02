/**
 * 探索进度纯函数：星尘产出、星图关卡解锁、本机成就判定。
 * 零 DOM / 零 Node 依赖；不改 v2 计分常量，不读写存储。
 * 档案 v4 约定的累计字段（由 platform/storage 与结算路径写入，judgeAchievements 只读）：
 *   economy.devices（星尘账本，余额由 core/economy 派生；不再有 stats.stardust）
 *   stats.totalGames / stats.totalWins / stats.hardWins
 *   stats.seriesPlayed: { [seriesKey]: 对局数 }（自由对局与关卡均计入，按局不按通关）
 *   stats.seriesWins: { [seriesKey]: 通关数 }
 *   stats.variantWins: { [variantKey]: 通关数 }
 *   achievements: { [achievementId]: 达成序号 }（键集合即已解锁集合）
 *   profile 是「本局结算前」的档案；judgeAchievements 会把本局计入累计口径后判定。
 */
import { mergeLevelProgress, profileLevelStars, totalLevelStars } from './levels.js';
import { ownsItem, recordGain, sanitizeEconomy, stardustBalance } from './economy.js';
import { isFreeActive } from './freebies.js';

const STARDUST_CAP = 40;
const CMP_OPS = Object.freeze(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);
const EQ_OPS = Object.freeze(['eq', 'ne']);
const INCLUDES_OPS = Object.freeze(['includes']);

/** 数值比较 op 白名单（content/loader 校验章节星数 metric 时共用）。 */
export const COMPARISON_OPS = CMP_OPS;

/** 章节星数 metric 前缀：chapterStars.<manifest 章节 key>。 */
export const CHAPTER_STARS_METRIC_PREFIX = 'chapterStars.';

/**
 * 成就条件可引用的 metric 白名单与取值约束（core 判定与 content/loader 校验共用）。
 * kind: integer / ratio / difficultyKey / seriesKey / variantIncludes；
 * dynamicMax 由清单加载器按当前清单规模换算上界。
 */
export const ACHIEVEMENT_METRICS = Object.freeze({
  roundWin: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, max: 1 }),
  roundMistakes: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0 }),
  roundMaxCombo: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'maxPairs' }),
  roundDifficulty: Object.freeze({ kind: 'difficultyKey', ops: EQ_OPS }),
  roundVariants: Object.freeze({ kind: 'variantIncludes', ops: INCLUDES_OPS }),
  roundSeries: Object.freeze({ kind: 'seriesKey', ops: EQ_OPS }),
  roundTimeLeftRatio: Object.freeze({ kind: 'ratio', ops: CMP_OPS }),
  roundLevelStars: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, max: 3 }),
  roundPrevLevelStars: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, max: 3 }),
  roundMatched: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'maxPairs' }),
  totalGames: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0 }),
  totalWins: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0 }),
  seriesPlayedCount: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'seriesCount' }),
  baseSeriesWonCount: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'baseSeriesCount' }),
  variantWonCount: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'variantCount' }),
  hardWins: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0 }),
  totalStars: Object.freeze({ kind: 'integer', ops: CMP_OPS, min: 0, dynamicMax: 'totalStars' }),
});

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {unknown} value @param {string} name */
function readNonNegInt(value, name) {
  if (!Number.isInteger(value) || /** @type {number} */ (value) < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
  return /** @type {number} */ (value);
}

/** @param {unknown} value @param {string} name */
function readNonNegativeNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0`);
  }
  return value;
}

/** @param {unknown} value */
function safeNonNegInt(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 0 ? /** @type {number} */ (value) : 0;
}

/** @param {unknown} value */
function safeCountMap(value) {
  return isPlainObject(value) ? /** @type {Record<string, number>} */ (value) : {};
}

/** @param {Record<string, number>} map @param {string} key */
function mapHasPositive(map, key) {
  return safeNonNegInt(Object.hasOwn(map, key) ? map[key] : 0) > 0;
}

/**
 * 规范化并校验一局结果；兼容直接传 GAME_END 事件 + 模式元数据的形状。
 * @param {unknown} result
 */
function normalizeRound(result) {
  if (!isPlainObject(result)) throw new TypeError('result must be an object');
  const raw = /** @type {Record<string, any>} */ (result);
  if (typeof raw.win !== 'boolean') throw new TypeError('result.win must be a boolean');
  const matched = readNonNegInt(raw.matched, 'result.matched');
  const maxCombo = readNonNegInt(raw.maxCombo, 'result.maxCombo');
  const misses = raw.misses === undefined ? 0 : readNonNegInt(raw.misses, 'result.misses');
  const timeouts = raw.timeouts === undefined ? 0 : readNonNegInt(raw.timeouts, 'result.timeouts');
  let mistakes;
  if (raw.misses !== undefined || raw.timeouts !== undefined) {
    mistakes = misses + timeouts;
    if (raw.mistakes !== undefined && readNonNegInt(raw.mistakes, 'result.mistakes') !== mistakes) {
      throw new RangeError('result.mistakes must equal misses + timeouts');
    }
  } else {
    mistakes = raw.mistakes === undefined ? 0 : readNonNegInt(raw.mistakes, 'result.mistakes');
  }
  if (raw.difficulty !== undefined && typeof raw.difficulty !== 'string') {
    throw new TypeError('result.difficulty must be a string');
  }
  if (raw.series !== undefined && typeof raw.series !== 'string') {
    throw new TypeError('result.series must be a string');
  }
  if (raw.levelKey !== undefined && raw.levelKey !== null && (typeof raw.levelKey !== 'string' || raw.levelKey.trim() === '')) {
    throw new TypeError('result.levelKey must be a non-empty string or null');
  }
  let variants = [];
  if (raw.variants !== undefined) {
    if (!Array.isArray(raw.variants)) throw new TypeError('result.variants must be an array');
    const seen = new Set();
    for (const key of raw.variants) {
      if (typeof key !== 'string' || key.trim() === '') {
        throw new TypeError('result.variants entries must be non-empty strings');
      }
      if (!seen.has(key)) {
        seen.add(key);
        variants.push(key);
      }
    }
  }
  let timeLeftRatio = 0;
  if (raw.timeLeftRatio !== undefined) {
    if (!Number.isFinite(raw.timeLeftRatio) || raw.timeLeftRatio < 0 || raw.timeLeftRatio > 1) {
      throw new RangeError('result.timeLeftRatio must be a number in [0, 1]');
    }
    timeLeftRatio = raw.timeLeftRatio;
  } else if (raw.timeLeft !== undefined || raw.round !== undefined) {
    if (!Number.isFinite(raw.timeLeft) || raw.timeLeft < 0) {
      throw new RangeError('result.timeLeft must be a finite number >= 0');
    }
    if (!Number.isFinite(raw.round) || raw.round <= 0) {
      throw new RangeError('result.round must be a finite number > 0');
    }
    timeLeftRatio = Math.min(1, Math.max(0, raw.timeLeft / raw.round));
  }
  const levelStars = raw.levelStars === undefined ? 0 : readNonNegInt(raw.levelStars, 'result.levelStars');
  if (levelStars > 3) throw new RangeError('result.levelStars must be an integer 0..3');
  let prevLevelStars;
  if (raw.prevLevelStars !== undefined) {
    prevLevelStars = readNonNegInt(raw.prevLevelStars, 'result.prevLevelStars');
    if (prevLevelStars > 3) throw new RangeError('result.prevLevelStars must be an integer 0..3');
  }
  const score = raw.score === undefined ? 0 : readNonNegativeNumber(raw.score, 'result.score');
  const used = raw.used === undefined ? 0 : readNonNegativeNumber(raw.used, 'result.used');
  return {
    win: raw.win,
    matched,
    maxCombo,
    mistakes,
    difficulty: raw.difficulty === undefined ? '' : raw.difficulty,
    variants,
    series: raw.series === undefined ? '' : raw.series,
    timeLeftRatio,
    levelStars,
    levelKey: typeof raw.levelKey === 'string' ? raw.levelKey : null,
    prevLevelStars,
    score,
    used,
  };
}

/** 单局星尘封顶与重复游玩每日上限（ADR-0020）。 */
export const STARDUST_ROUND_CAP = 6;
export const STARDUST_DAILY_CAP = 12;

/**
 * 单局星尘产出（ADR-0020 货币尺度，单局封顶 6）：
 * 仅通关（win）产出；全部难度基础 1（不再按难度加价）；
 * 零失误通关（mistakes===0）+1；剩余时间 ≥50%（timeLeftRatio>=0.5）+1；
 * 通关时每个 variant +1；星图关卡星级 2★ +1 / 3★ +2（1★ +0）；时间到（未通关）0。
 * @param {unknown} result
 * @returns {number}
 */
export function stardustForRound(result) {
  const round = normalizeRound(result);
  if (!round.win) return 0;
  let total = 1;
  if (round.mistakes === 0) total += 1;
  if (round.timeLeftRatio >= 0.5) total += 1;
  total += round.variants.length;
  if (round.levelStars === 2) total += 1;
  else if (round.levelStars === 3) total += 2;
  return Math.min(STARDUST_ROUND_CAP, total);
}

/**
 * 统计本局新解锁成就的星尘奖励总额（非正/非整数忽略）。
 * @param {readonly Record<string, any>[]} newAchievements
 */
function sumAchievementRewards(newAchievements) {
  let bonus = 0;
  for (const entry of newAchievements) {
    const reward = entry.stardustReward;
    if (Number.isInteger(reward) && reward > 0) bonus += reward;
  }
  return bonus;
}

/**
 * 单局后的累计统计（常规结算与变奏结算同口径；不改入参、不动日字段与 levels）。
 * @param {Record<string, any>} prevStats
 * @param {ReturnType<typeof normalizeRound>} round
 */
function buildStatsAfterRound(prevStats, round) {
  const nextStats = {
    ...prevStats,
    games: safeNonNegInt(prevStats.games) + (round.win ? 1 : 0),
    wins: safeNonNegInt(prevStats.wins) + (round.win ? 1 : 0),
    matches: safeNonNegInt(prevStats.matches) + (round.win ? round.matched : 0),
    maxCombo: round.win ? Math.max(safeNonNegInt(prevStats.maxCombo), round.maxCombo) : safeNonNegInt(prevStats.maxCombo),
    totalGames: safeNonNegInt(prevStats.totalGames) + 1,
    totalWins: safeNonNegInt(prevStats.totalWins) + (round.win ? 1 : 0),
    hardWins: safeNonNegInt(prevStats.hardWins) + (round.win && round.difficulty === 'hard' ? 1 : 0),
    seriesPlayed: { ...safeCountMap(prevStats.seriesPlayed) },
    seriesWins: { ...safeCountMap(prevStats.seriesWins) },
    variantWins: { ...safeCountMap(prevStats.variantWins) },
  };
  delete nextStats.stardust;
  if (round.series !== '') {
    nextStats.seriesPlayed[round.series] = safeNonNegInt(nextStats.seriesPlayed[round.series]) + 1;
    if (round.win) nextStats.seriesWins[round.series] = safeNonNegInt(nextStats.seriesWins[round.series]) + 1;
  }
  if (round.win) {
    for (const key of round.variants) {
      nextStats.variantWins[key] = safeNonNegInt(nextStats.variantWins[key]) + 1;
    }
  }
  return nextStats;
}

/**
 * 合并新解锁成就到已解锁集合（序号递增，不修改入参）。
 * @param {Record<string, any>} prevAchievements
 * @param {readonly Record<string, any>[]} newAchievements
 */
function mergeAchievementSet(prevAchievements, newAchievements) {
  const nextAchievements = { ...prevAchievements };
  let order = 0;
  for (const value of Object.values(prevAchievements)) {
    if (Number.isInteger(value) && value > order) order = value;
  }
  for (const entry of newAchievements) {
    order += 1;
    nextAchievements[entry.id] = order;
  }
  return nextAchievements;
}

/** @param {unknown} profile @param {string} levelKey */
function levelCleared(profile, levelKey) {
  if (!isPlainObject(profile)) return false;
  const levels = /** @type {Record<string, any>} */ (profile).levels;
  if (!isPlainObject(levels)) return false;
  return profileLevelStars(Object.hasOwn(levels, levelKey) ? levels[levelKey] : null) >= 1;
}

/**
 * 星座章节最后一关 key（从 levels.json 动态取 order 最大者；章节未实装返回 null）。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {number} zodiac 1..12
 * @returns {string | null}
 */
export function chapterLastLevel(manifests, zodiac) {
  if (!Number.isInteger(zodiac) || zodiac < 1 || zodiac > 12) return null;
  const root = manifests && manifests.levels;
  const chapters = root && Array.isArray(root.chapters) ? root.chapters : [];
  const chapter = chapters.find((entry) => entry && entry.constellation && entry.constellation.zodiac === zodiac);
  if (!chapter) return null;
  const levels = root && Array.isArray(root.levels) ? root.levels : [];
  let last = null;
  for (const level of levels) {
    if (!level || level.chapter !== chapter.key) continue;
    if (!last || level.order > last.order) last = level;
  }
  return last ? last.key : null;
}

/**
 * 已实装章节的十二宫专属牌背（按 zodiac 1..12 排序）；未实装 9 宫不返回。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 */
export function zodiacBacks(manifests) {
  const backs = manifests && isPlainObject(manifests.backs) ? manifests.backs : {};
  const entries = [];
  for (const [key, entry] of Object.entries(backs)) {
    if (!entry || !Number.isInteger(entry.unlockZodiac)) continue;
    const unlockLevel = chapterLastLevel(manifests, entry.unlockZodiac);
    if (!unlockLevel) continue;
    entries.push(Object.freeze({ key, name: entry.name, zodiac: entry.unlockZodiac, unlockLevel }));
  }
  return Object.freeze(entries.sort((a, b) => a.zodiac - b.zodiac));
}

/**
 * 当前档案已解锁的十二宫专属牌背（对应章节末关历史最高星 ≥1）。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {unknown} profile
 */
export function unlockedZodiacBacks(manifests, profile) {
  return Object.freeze(zodiacBacks(manifests).filter((entry) => levelCleared(profile, entry.unlockLevel)));
}

/**
 * 商店中当前可购买、且指向某个系列/卡背的商品条目（无则 null）。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {'series' | 'back'} category
 * @param {string} key
 */
export function shopGoodFor(manifests, category, key) {
  const shop = manifests && Array.isArray(manifests.shop) ? manifests.shop : [];
  return shop.find((item) => item && item.available && item.category === category && item.target === key) || null;
}

/**
 * 商店定向外观（系列/卡背）是否可用：已拥有，或当前处于限免窗口；不是商店商品时视为可用。
 * 可用不写入账本/档案；真实拥有判断请继续用 ownsItem。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {unknown} profile
 * @param {'series' | 'back'} category
 * @param {string} key
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function ownsShopTarget(manifests, profile, category, key, now) {
  const good = shopGoodFor(manifests, category, key);
  if (!good) return true;
  const economy = isPlainObject(profile) ? /** @type {any} */ (profile).economy : null;
  return ownsItem(economy, good.id) || isFreeActive(manifests, good.id, now);
}

/**
 * 当前档案可用的自由对局选项集合：无 unlockLevel 或对应关卡历史最高星 ≥1 即解锁；
 * 商店在售的系列还须可用（已拥有或限免生效）。
 * 经典无 variant 不在清单内，不列入 variants；返回按清单声明顺序排列的冻结数组。
 * @param {unknown} profile
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function unlockedItems(profile, manifests, now) {
  const unlockedSeries = [];
  for (const [key, entry] of Object.entries(manifests.series)) {
    if (!ownsShopTarget(manifests, profile, 'series', key, now)) continue;
    if (!entry.unlockLevel || levelCleared(profile, entry.unlockLevel)) unlockedSeries.push(key);
  }
  const unlockedDifficulties = [];
  for (const [key, entry] of Object.entries(manifests.difficulties)) {
    if (!entry.unlockLevel || levelCleared(profile, entry.unlockLevel)) unlockedDifficulties.push(key);
  }
  const unlockedVariants = [];
  for (const [key, entry] of Object.entries(manifests.variants)) {
    if (!entry.unlockLevel || levelCleared(profile, entry.unlockLevel)) unlockedVariants.push(key);
  }
  return Object.freeze({
    series: Object.freeze(unlockedSeries),
    difficulties: Object.freeze(unlockedDifficulties),
    variants: Object.freeze(unlockedVariants),
  });
}

/**
 * 全部星图解锁项（带 unlockLevel），按关卡顺序排列。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @returns {{ type: 'series' | 'difficulty' | 'variant', key: string, label: string, unlockLevel: string }[]}
 */
export function unlockEntries(manifests) {
  /** @type {{ type: 'series' | 'difficulty' | 'variant', key: string, label: string, unlockLevel: string }[]} */
  const entries = [];
  for (const [key, entry] of Object.entries(manifests.series || {})) {
    if (entry.unlockLevel) entries.push({ type: 'series', key, label: entry.name, unlockLevel: entry.unlockLevel });
  }
  for (const [key, entry] of Object.entries(manifests.difficulties || {})) {
    if (entry.unlockLevel) entries.push({ type: 'difficulty', key, label: entry.label, unlockLevel: entry.unlockLevel });
  }
  for (const [key, entry] of Object.entries(manifests.variants || {})) {
    if (entry.unlockLevel) entries.push({ type: 'variant', key, label: entry.label, unlockLevel: entry.unlockLevel });
  }
  const order = new Map((manifests.levels && Array.isArray(manifests.levels.levels) ? manifests.levels.levels : [])
    .map((level, index) => [level.key, index]));
  return entries.sort((a, b) => (order.get(a.unlockLevel) ?? 0) - (order.get(b.unlockLevel) ?? 0));
}

/** 关键节点说明阶段（按累计完成局数解锁，一条说明对应一个已读 id，随档案快照同步）。 */
export const NOTICE_STAGES = Object.freeze([
  Object.freeze({ id: 'unlockables', minGames: 2 }),
  Object.freeze({ id: 'star_map', minGames: 5 }),
]);

/** @param {unknown} profile @returns {string[]} 档案已读说明 id（非法/缺失按未读，返回新数组） */
export function readNoticesOf(profile) {
  if (!isPlainObject(profile)) return [];
  const raw = /** @type {Record<string, any>} */ (profile).notices;
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const value of raw) {
    if (typeof value !== 'string' || value.trim() === '' || out.includes(value)) continue;
    out.push(value);
  }
  return out;
}

/**
 * 下一待弹的关键节点说明 id：按累计完成局数（totalGames，含时间到）达到阶段门槛且未读。
 * 已读/未达门槛返回 null；调用方需自行控制只在完成新一局回菜单后弹出，避免启动即弹与同局连弹。
 * @param {unknown} profile
 * @returns {string | null}
 */
export function nextPendingNotice(profile) {
  if (!isPlainObject(profile)) return null;
  const stats = isPlainObject(/** @type {any} */ (profile).stats) ? /** @type {Record<string, any>} */ (/** @type {any} */ (profile).stats) : {};
  const totalGames = safeNonNegInt(stats.totalGames);
  const read = new Set(readNoticesOf(profile));
  for (const stage of NOTICE_STAGES) {
    if (totalGames >= stage.minGames && !read.has(stage.id)) return stage.id;
  }
  return null;
}

/**
 * 标记说明已读（纯函数，不修改入参）。
 * @param {Record<string, any>} profile
 * @param {string} noticeId
 * @returns {Record<string, any>}
 */
export function markNoticeRead(profile, noticeId) {
  if (!isPlainObject(profile)) throw new TypeError('profile must be an object');
  if (typeof noticeId !== 'string' || noticeId.trim() === '') throw new TypeError('noticeId must be a non-empty string');
  const notices = readNoticesOf(profile);
  if (!notices.includes(noticeId)) notices.push(noticeId);
  notices.sort();
  return { .../** @type {Record<string, any>} */ (profile), notices };
}

/**
 * 构造本局结算后的成就判定上下文：把本局计入档案累计字段，并投影关卡星数。
 * @param {ReturnType<typeof normalizeRound>} round
 * @param {Record<string, any>} profile
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 */
function buildAchievementContext(round, profile, manifests) {
  const stats = isPlainObject(profile.stats) ? /** @type {Record<string, any>} */ (profile.stats) : {};
  const seriesPlayed = safeCountMap(stats.seriesPlayed);
  const seriesWins = safeCountMap(stats.seriesWins);
  const variantWins = safeCountMap(stats.variantWins);

  const seriesKeys = Object.keys(manifests.series);
  let seriesPlayedCount = 0;
  let baseSeriesWonCount = 0;
  for (const key of seriesKeys) {
    const entry = manifests.series[key];
    if (mapHasPositive(seriesPlayed, key) || round.series === key) seriesPlayedCount += 1;
    if (entry.unlockLevel === undefined && !shopGoodFor(manifests, 'series', key)
      && (mapHasPositive(seriesWins, key) || (round.win && round.series === key))) {
      baseSeriesWonCount += 1;
    }
  }
  let variantWonCount = 0;
  for (const key of Object.keys(manifests.variants)) {
    if (mapHasPositive(variantWins, key) || (round.win && round.variants.includes(key))) variantWonCount += 1;
  }

  const profileLevels = isPlainObject(profile.levels) ? /** @type {Record<string, any>} */ (profile.levels) : {};
  const levels = manifests.levels.levels;
  const knownLevelKeys = new Set(levels.map((level) => level.key));
  let projectedLevels = profileLevels;
  if (round.win && round.levelKey && knownLevelKeys.has(round.levelKey) && round.levelStars >= 1) {
    const prevStars = profileLevelStars(profileLevels[round.levelKey]);
    if (round.levelStars > prevStars) {
      projectedLevels = {
        ...profileLevels,
        [round.levelKey]: { ...(isPlainObject(profileLevels[round.levelKey]) ? profileLevels[round.levelKey] : {}), stars: round.levelStars },
      };
    }
  }
  /** @type {Record<string, number>} */
  const chapterStars = {};
  for (const chapter of manifests.levels.chapters) chapterStars[chapter.key] = 0;
  for (const level of levels) {
    const stars = profileLevelStars(Object.hasOwn(projectedLevels, level.key) ? projectedLevels[level.key] : null);
    if (Object.hasOwn(chapterStars, level.chapter)) chapterStars[level.chapter] += stars;
  }
  const prevLevelStars = round.prevLevelStars !== undefined
    ? round.prevLevelStars
    : round.levelKey
      ? profileLevelStars(Object.hasOwn(profileLevels, round.levelKey) ? profileLevels[round.levelKey] : null)
      : 0;

  return {
    roundWin: round.win ? 1 : 0,
    roundMistakes: round.mistakes,
    roundMaxCombo: round.maxCombo,
    roundDifficulty: round.difficulty,
    roundVariants: round.variants,
    roundSeries: round.series,
    roundTimeLeftRatio: round.timeLeftRatio,
    roundLevelStars: round.levelStars,
    roundPrevLevelStars: prevLevelStars,
    roundMatched: round.matched,
    totalGames: safeNonNegInt(stats.totalGames) + 1,
    totalWins: safeNonNegInt(stats.totalWins) + (round.win ? 1 : 0),
    seriesPlayedCount,
    baseSeriesWonCount,
    variantWonCount,
    hardWins: safeNonNegInt(stats.hardWins) + (round.win && round.difficulty === 'hard' ? 1 : 0),
    totalStars: totalLevelStars(levels, { levels: projectedLevels }),
    chapterStars,
  };
}

/**
 * 读取条件 metric 的实际值（metric 白名单由清单加载器校验）。
 * @param {string} metric
 * @param {ReturnType<typeof buildAchievementContext>} context
 */
function readMetric(metric, context) {
  if (metric.startsWith(CHAPTER_STARS_METRIC_PREFIX)) {
    const chapterKey = metric.slice(CHAPTER_STARS_METRIC_PREFIX.length);
    return Object.hasOwn(context.chapterStars, chapterKey) ? context.chapterStars[chapterKey] : 0;
  }
  if (!Object.hasOwn(ACHIEVEMENT_METRICS, metric)) {
    throw new RangeError(`unknown achievement metric: ${metric}`);
  }
  return context[/** @type {keyof typeof ACHIEVEMENT_METRICS} */ (metric)];
}

/**
 * @param {unknown} actual
 * @param {string} op
 * @param {any} expected
 */
function compare(actual, op, expected) {
  if (op === 'includes') return Array.isArray(actual) && actual.includes(expected);
  if (op === 'eq') return actual === expected;
  if (op === 'ne') return actual !== expected;
  if (typeof actual !== 'number' || typeof expected !== 'number') return false;
  if (op === 'gt') return actual > expected;
  if (op === 'gte') return actual >= expected;
  if (op === 'lt') return actual < expected;
  if (op === 'lte') return actual <= expected;
  return false;
}

/**
 * 递归判定声明式条件（all / any / metric+op+value），不执行脚本、不 eval。
 * @param {Record<string, any>} condition
 * @param {ReturnType<typeof buildAchievementContext>} context
 * @returns {boolean}
 */
function evaluateCondition(condition, context) {
  if (Array.isArray(condition.all)) return condition.all.every((child) => evaluateCondition(child, context));
  if (Array.isArray(condition.any)) return condition.any.some((child) => evaluateCondition(child, context));
  return compare(readMetric(condition.metric, context), condition.op, condition.value);
}

/**
 * 判定本局新达成的本机成就（一次性、幂等；不修改 profile）：
 * 已在 profile.achievements 中的成就不再返回，调用方将返回项的 stardustReward 计入本局产出。
 * @param {unknown} roundResult
 * @param {Record<string, any>} profile 本局结算前的档案
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 */
export function judgeAchievements(roundResult, profile, manifests) {
  if (!isPlainObject(profile)) throw new TypeError('profile must be an object');
  if (!manifests || !Array.isArray(manifests.achievements)) throw new TypeError('manifests.achievements is required');
  const round = normalizeRound(roundResult);
  const context = buildAchievementContext(round, profile, manifests);
  const unlocked = isPlainObject(profile.achievements) ? profile.achievements : {};
  const newlyUnlocked = [];
  for (const achievement of manifests.achievements) {
    if (Object.hasOwn(unlocked, achievement.id)) continue;
    if (evaluateCondition(achievement.condition, context)) newlyUnlocked.push(achievement);
  }
  return Object.freeze(newlyUnlocked);
}

/**
 * 结算一局并合并进档案（纯函数，不修改入参）：
 * 星尘 = 本局基础产出（重复游玩计入每日上限 12；首次通关新关卡豁免，依 ADR-0020）+ 本局新解锁成就奖励；
 * 本局所得星尘经 recordGain 计入本机设备账本（v4 起不再写 stats.stardust），余额由账本派生。
 * 返回 dailyCapped 表示本局重复游玩基础星尘被每日上限截断（供结算提示，不改变入账）。
 * 写入 economy 账本 / totalGames（含时间到）/ totalWins / hardWins / stardustDay / stardustDayGained /
 * seriesPlayed / seriesWins / variantWins / levels 与 achievements。
 * 既有 stats.games/wins/matches/maxCombo 维持「仅通关计入」语义。
 * @param {Record<string, any>} profile 本局结算前档案
 * @param {unknown} roundResult
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {{ today?: string, deviceId?: string }} [options] today = 本机日期 YYYY-MM-DD（每日上限用；缺省不做日上限）；deviceId 缺省 'local'（单测）
 */
export function applyRoundSettlement(profile, roundResult, manifests, options) {
  if (!isPlainObject(profile)) throw new TypeError('profile must be an object');
  if (!manifests || !Array.isArray(manifests.achievements)) throw new TypeError('manifests.achievements is required');
  const round = normalizeRound(roundResult);
  const today = options && typeof options.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.today) ? options.today : '';
  const deviceId = options && typeof options.deviceId === 'string' && options.deviceId !== '' ? options.deviceId : 'local';
  const baseDust = stardustForRound(roundResult);
  const newAchievements = judgeAchievements(roundResult, profile, manifests);
  const bonus = sumAchievementRewards(newAchievements);
  const prevStats = isPlainObject(profile.stats) ? /** @type {Record<string, any>} */ (profile.stats) : {};
  const prevLevels = isPlainObject(profile.levels) ? profile.levels : {};
  const knownLevelKeys = new Set((manifests.levels && Array.isArray(manifests.levels.levels) ? manifests.levels.levels : []).map((level) => level.key));
  const prevLevel = round.levelKey && knownLevelKeys.has(round.levelKey) && isPlainObject(prevLevels[round.levelKey])
    ? prevLevels[round.levelKey]
    : null;
  const isFirstLevelClear = Boolean(round.win && round.levelKey && knownLevelKeys.has(round.levelKey) && profileLevelStars(prevLevel) === 0);
  const prevDay = typeof prevStats.stardustDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prevStats.stardustDay) ? prevStats.stardustDay : '';
  const prevDayGained = safeNonNegInt(prevStats.stardustDayGained);
  // 日期变大才重置；回拨（today < prevDay）按上一记录日继续累计，不重置
  let effectiveDay = today;
  let dayGainedBefore = 0;
  if (today) {
    if (!prevDay || today > prevDay) {
      effectiveDay = today;
      dayGainedBefore = 0;
    } else if (today === prevDay) {
      effectiveDay = today;
      dayGainedBefore = prevDayGained;
    } else {
      effectiveDay = prevDay;
      dayGainedBefore = prevDayGained;
    }
  }
  const dailyExempt = isFirstLevelClear;
  let countedBase = baseDust;
  if (today && baseDust > 0 && !dailyExempt) {
    const remaining = Math.max(0, STARDUST_DAILY_CAP - dayGainedBefore);
    countedBase = Math.min(baseDust, remaining);
  }
  const dailyCapped = Boolean(today && baseDust > 0 && !dailyExempt && countedBase < baseDust);
  const dayGainedAfter = today ? dayGainedBefore + (dailyExempt ? 0 : countedBase) : prevDayGained;
  const earnedStardust = countedBase + bonus;
  const prevEconomy = sanitizeEconomy(profile.economy);
  const nextEconomy = earnedStardust > 0 ? recordGain(prevEconomy, deviceId, earnedStardust) : prevEconomy;
  const nextStats = buildStatsAfterRound(prevStats, round);
  if (today) {
    nextStats.stardustDay = effectiveDay;
    nextStats.stardustDayGained = dayGainedAfter;
  } else if (prevDay) {
    nextStats.stardustDay = prevDay;
    nextStats.stardustDayGained = prevDayGained;
  }

  let nextLevels = { ...prevLevels };
  if (round.win && round.levelKey && round.levelStars >= 1 && knownLevelKeys.has(round.levelKey)) {
    const prevStars = profileLevelStars(prevLevel);
    const prevScore = prevLevel && Number.isFinite(prevLevel.bestScore) && prevLevel.bestScore >= 0 ? prevLevel.bestScore : null;
    const prevUsed = prevLevel && Number.isFinite(prevLevel.bestUsed) && prevLevel.bestUsed >= 0 ? prevLevel.bestUsed : null;
    nextLevels = mergeLevelProgress(
      {
        ...prevLevels,
        [round.levelKey]: {
          stars: prevStars,
          bestScore: prevScore === null ? 0 : prevScore,
          bestUsed: prevUsed === null ? Infinity : prevUsed,
        },
      },
      round.levelKey,
      { stars: round.levelStars, score: round.score, used: round.used },
    );
  }

  const prevAchievements = isPlainObject(profile.achievements) ? profile.achievements : {};
  const nextAchievements = mergeAchievementSet(prevAchievements, newAchievements);

  return Object.freeze({
    profile: { ...profile, levels: nextLevels, stats: nextStats, economy: nextEconomy, achievements: nextAchievements },
    stardust: earnedStardust,
    totalStardust: stardustBalance(nextEconomy),
    newAchievements,
    dailyCapped,
  });
}

/**
 * 变奏局结算并合并进档案（纯函数，不修改入参；ADR-0022 / 票 0067）：
 * 基础星尘强制 0（不走 stardustForRound、不碰每日上限与 stardustDay/stardustDayGained）；
 * 新达成既有成就的 stardustReward（+2/枚）经 recordGain 记入本机设备账本（deviceId 同常规结算）；
 * 统计与常规结算同口径（totalGames 含时间到，通关计 games/wins/matches/maxCombo/totalWins/hardWins/
 * seriesPlayed/seriesWins/variantWins）；不写 levels（关卡星级/里程碑/解锁不变）；
 * 关卡类成就不触发（levelStars=0 / levelKey=null）；不写自由局本机榜。
 * 返回 totalStardust 为账本派生余额。
 * @param {Record<string, any>} profile 本局结算前档案
 * @param {unknown} roundResult
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @param {{ deviceId?: string }} [options] deviceId 缺省 'local'（单测）
 */
export function applyVariationSettlement(profile, roundResult, manifests, options) {
  if (!isPlainObject(profile)) throw new TypeError('profile must be an object');
  if (!manifests || !Array.isArray(manifests.achievements)) throw new TypeError('manifests.achievements is required');
  const round = normalizeRound(roundResult);
  const deviceId = options && typeof options.deviceId === 'string' && options.deviceId !== '' ? options.deviceId : 'local';
  const judgedRound = {
    win: round.win,
    matched: round.matched,
    maxCombo: round.maxCombo,
    mistakes: round.mistakes,
    difficulty: round.difficulty,
    variants: round.variants,
    series: round.series,
    timeLeftRatio: round.timeLeftRatio,
    levelStars: 0,
    levelKey: null,
    prevLevelStars: 0,
    score: round.score,
    used: round.used,
  };
  const newAchievements = judgeAchievements(judgedRound, profile, manifests);
  const achievementStardust = sumAchievementRewards(newAchievements);
  const prevStats = isPlainObject(profile.stats) ? /** @type {Record<string, any>} */ (profile.stats) : {};
  const nextStats = buildStatsAfterRound(prevStats, round);
  const prevEconomy = sanitizeEconomy(profile.economy);
  const nextEconomy = achievementStardust > 0 ? recordGain(prevEconomy, deviceId, achievementStardust) : prevEconomy;
  const prevAchievements = isPlainObject(profile.achievements) ? profile.achievements : {};
  const nextAchievements = mergeAchievementSet(prevAchievements, newAchievements);

  return Object.freeze({
    profile: { ...profile, stats: nextStats, economy: nextEconomy, achievements: nextAchievements },
    stardust: 0,
    achievementStardust,
    totalStardust: stardustBalance(nextEconomy),
    newAchievements,
  });
}
