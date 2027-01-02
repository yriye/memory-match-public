/**
 * 关卡纯函数：理论满分与关卡星级判定（仅依赖 v2 计分常量，零 DOM / 零 Node 依赖）。
 * 关卡清单校验与 UI 结算共用同一口径。
 */
import { clearBonus, matchPoints } from './scoring.js';
import { SCORING } from './rules.js';

/**
 * @param {unknown} value
 * @param {string} name
 */
function readPositiveInteger(value, name) {
  if (!Number.isInteger(value) || /** @type {number} */ (value) < 1) {
    throw new RangeError(`${name} must be an integer >= 1`);
  }
  return /** @type {number} */ (value);
}

/**
 * @param {unknown} value
 * @param {string} name
 */
function readPositiveNumber(value, name) {
  if (!Number.isFinite(value) || /** @type {number} */ (value) <= 0) {
    throw new RangeError(`${name} must be a number > 0`);
  }
  return /** @type {number} */ (value);
}

/**
 * 解析难度与可选 tuning 的 pairs / 有效局时（tuning.round 只能收紧）。
 * @param {{ pairs: number, round: number }} difficulty
 * @param {{ round?: number } | null | undefined} tuning
 */
function resolveDifficultyAndRound(difficulty, tuning) {
  if (!difficulty || typeof difficulty !== 'object') throw new TypeError('difficulty is required');
  const pairs = readPositiveInteger(difficulty.pairs, 'difficulty.pairs');
  let round = readPositiveNumber(difficulty.round, 'difficulty.round');
  if (tuning !== undefined && tuning !== null) {
    if (typeof tuning !== 'object' || Array.isArray(tuning)) throw new TypeError('tuning must be an object');
    if (tuning.round !== undefined) round = readPositiveNumber(tuning.round, 'tuning.round');
  }
  return { pairs, round };
}

/** 满连击配对分之和（combo = 1..pairs，沿用 v2 封顶）。 @param {number} pairs */
function fullComboPairPoints(pairs) {
  let total = 0;
  for (let combo = 1; combo <= pairs; combo++) total += matchPoints(combo);
  return total;
}

/**
 * 关卡理论满分：各连击配对分之和（combo = 1..pairs，沿用 v2 封顶）+ 全清奖励。
 * 传入 tuning 时只按其 round 收紧局时重算（memorize 不影响分数）。
 * @param {{ pairs: number, round: number }} difficulty
 * @param {{ round?: number } | null} [tuning]
 * @returns {number}
 */
export function theoreticalMaxScore(difficulty, tuning) {
  const { pairs, round } = resolveDifficultyAndRound(difficulty, tuning);
  return fullComboPairPoints(pairs) + clearBonus(round);
}

/**
 * 关卡 2★/3★ 阈值：满连击配对分 + 全清基础分 + ceil(有效局时 × 25% / 50%)。
 * @param {{ pairs: number, round: number, memorize?: number }} difficulty
 * @param {{ memorize?: number, round?: number, maxMistakes?: number } | null} [tuning]
 * @returns {{ star2: number, star3: number }}
 */
export function starThresholds(difficulty, tuning) {
  const { pairs, round } = resolveDifficultyAndRound(difficulty, tuning);
  if (tuning !== undefined && tuning !== null) {
    for (const field of Object.keys(tuning)) {
      if (!['memorize', 'round', 'maxMistakes'].includes(field)) throw new RangeError(`unknown tuning field: ${field}`);
    }
    if (tuning.maxMistakes !== undefined && (!Number.isInteger(tuning.maxMistakes) || tuning.maxMistakes < 1)) {
      throw new RangeError('tuning.maxMistakes must be an integer >= 1');
    }
    if (tuning.memorize !== undefined) {
      if (!Number.isFinite(tuning.memorize) || tuning.memorize < 0) throw new RangeError('tuning.memorize must be a number >= 0');
      if (Number.isFinite(difficulty.memorize) && tuning.memorize > difficulty.memorize) {
        throw new RangeError('tuning.memorize must not exceed difficulty.memorize');
      }
    }
    if (tuning.round !== undefined && tuning.round > difficulty.round) {
      throw new RangeError('tuning.round must not exceed difficulty.round');
    }
  }
  const base = fullComboPairPoints(pairs) + SCORING.CLEAR_BASE;
  return Object.freeze({
    star2: base + Math.ceil(round * 0.25),
    star3: base + Math.ceil(round * 0.5),
  });
}

/**
 * 将一次通关的关卡星级/最佳分/最佳用时合并进 levels（纯函数，返回新 levels，只升不降）。
 * @param {Record<string, { stars: number, bestScore: number, bestUsed: number }>} levels
 * @param {string} levelKey
 * @param {{ stars: number, score: number, used: number }} result
 * @returns {Record<string, { stars: number, bestScore: number, bestUsed: number }>}
 */
export function mergeLevelProgress(levels, levelKey, result) {
  if (!levels || typeof levels !== 'object') throw new TypeError('levels must be an object');
  if (typeof levelKey !== 'string' || levelKey.trim() === '') {
    throw new TypeError('levelKey must be a non-empty string');
  }
  if (!result || typeof result !== 'object') throw new TypeError('result is required');
  const stars = readPositiveInteger(result.stars, 'result.stars');
  if (stars > 3) throw new RangeError('result.stars must be an integer 1..3');
  for (const field of ['score', 'used']) {
    if (!Number.isFinite(/** @type {Record<string, any>} */ (result)[field]) || /** @type {any} */ (result)[field] < 0) {
      throw new RangeError(`result.${field} must be a finite number >= 0`);
    }
  }
  const prev = Object.hasOwn(levels, levelKey) ? levels[levelKey] : null;
  return {
    ...levels,
    [levelKey]: {
      stars: Math.max(prev ? prev.stars : 0, stars),
      bestScore: prev ? Math.max(prev.bestScore, result.score) : result.score,
      bestUsed: prev ? Math.min(prev.bestUsed, result.used) : result.used,
    },
  };
}

/**
 * 将一次通关成绩合并进本机成长档案（纯函数，返回新档案，不修改入参）：
 * 星级/最佳分/最佳用时各取历史最优，累计统计仅通关计入（games/wins 同步 +1）。
 * @param {{ version: 1, levels: Record<string, { stars: number, bestScore: number, bestUsed: number }>, stats: { games: number, wins: number, matches: number, maxCombo: number }, title?: string }} profile
 * @param {string} levelKey
 * @param {{ stars: number, score: number, used: number, matched: number, maxCombo: number }} result
 * @returns {typeof profile}
 */
export function applyLevelWin(profile, levelKey, result) {
  if (!profile || typeof profile !== 'object' || !profile.levels || !profile.stats) {
    throw new TypeError('profile is required');
  }
  if (typeof levelKey !== 'string' || levelKey.trim() === '') {
    throw new TypeError('levelKey must be a non-empty string');
  }
  if (!result || typeof result !== 'object') throw new TypeError('result is required');
  for (const field of ['matched', 'maxCombo']) {
    if (!Number.isFinite(/** @type {Record<string, any>} */ (result)[field]) || /** @type {any} */ (result)[field] < 0) {
      throw new RangeError(`result.${field} must be a finite number >= 0`);
    }
  }
  const levels = mergeLevelProgress(profile.levels, levelKey, result);
  const stats = profile.stats;
  return {
    ...profile,
    levels,
    stats: {
      games: stats.games + 1,
      wins: stats.wins + 1,
      matches: stats.matches + result.matched,
      maxCombo: Math.max(stats.maxCombo, result.maxCombo),
    },
  };
}

/**
 * 单关档案星数：仅接受 1..3 的整数，其余（缺省/坏数据）按 0 星。
 * @param {unknown} entry
 * @returns {number}
 */
export function profileLevelStars(entry) {
  if (!entry || typeof entry !== 'object') return 0;
  const stars = /** @type {{ stars?: unknown }} */ (entry).stars;
  return Number.isInteger(stars) && /** @type {number} */ (stars) >= 1 && /** @type {number} */ (stars) <= 3
    ? /** @type {number} */ (stars)
    : 0;
}

/**
 * 累计星数 = 各关历史最高星之和（仅计清单内关卡，坏条目/未知关卡按 0 星）。
 * @param {readonly { key: string }[]} levels
 * @param {{ levels?: Record<string, { stars?: number }> } | null | undefined} profile
 * @returns {number}
 */
export function totalLevelStars(levels, profile) {
  if (!Array.isArray(levels)) throw new TypeError('levels must be an array');
  const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
  let total = 0;
  for (const level of levels) {
    total += profileLevelStars(Object.hasOwn(raw, level.key) ? raw[level.key] : null);
  }
  return total;
}

/**
 * 里程碑奖励卡背 key 集合（来自关卡清单；非奖励卡背不在其中，始终免费可选）。
 * @param {readonly { rewardBack?: string }[]} milestones
 * @returns {ReadonlySet<string>}
 */
export function milestoneRewardBacks(milestones) {
  if (!Array.isArray(milestones)) throw new TypeError('milestones must be an array');
  return new Set(milestones.map((milestone) => milestone.rewardBack).filter(Boolean));
}

/**
 * 由累计星数确定性派生里程碑进度（不存「已领」状态，无付费/随机）：
 * 达到阈值即解锁称号与奖励卡背；下一里程碑距离 = 下一阈值 - 累计星数。
 * 当前展示称号优先用 preferredTitle（需已解锁），否则回退最新已解锁里程碑。
 * milestones 由清单加载器保证按 stars 升序传入。
 * @param {readonly { stars: number, title: string, name: string, text: string, rewardBack?: string }[]} milestones
 * @param {number} totalStars
 * @param {string} [preferredTitle]
 */
export function milestoneProgress(milestones, totalStars, preferredTitle) {
  if (!Array.isArray(milestones)) throw new TypeError('milestones must be an array');
  const total = Number.isFinite(totalStars) && totalStars > 0 ? Math.floor(totalStars) : 0;
  /** @type {any[]} */
  const unlocked = [];
  /** @type {any} */
  let next = null;
  /** @type {any} */
  let latest = null;
  for (const milestone of milestones) {
    if (!milestone || typeof milestone !== 'object' || !Number.isInteger(milestone.stars) || milestone.stars < 1) {
      throw new RangeError('milestone.stars must be a positive integer');
    }
    if (total >= milestone.stars) {
      unlocked.push(milestone);
      if (!latest || milestone.stars > latest.stars) latest = milestone;
    } else if (!next || milestone.stars < next.stars) {
      next = milestone;
    }
  }
  const selected = typeof preferredTitle === 'string'
    ? unlocked.find((milestone) => milestone.title === preferredTitle) || null
    : null;
  return Object.freeze({
    total,
    unlocked: Object.freeze(unlocked),
    next,
    remaining: next ? next.stars - total : 0,
    unlockedBacks: Object.freeze(unlocked.filter((milestone) => milestone.rewardBack).map((milestone) => milestone.rewardBack)),
    latest,
    currentTitleMilestone: selected || latest,
  });
}

/**
 * 关卡星级：未通关 0 星；通关 1 星，分数达到 star2 / star3 阈值得 2 / 3 星。
 * @param {{ win: boolean, score: number }} result
 * @param {{ star2: number, star3: number }} thresholds
 * @returns {number}
 */
export function levelStars(result, thresholds) {
  if (!result || typeof result !== 'object') throw new TypeError('result is required');
  if (!thresholds || typeof thresholds !== 'object') throw new TypeError('thresholds are required');
  const star2 = readPositiveInteger(thresholds.star2, 'thresholds.star2');
  const star3 = readPositiveInteger(thresholds.star3, 'thresholds.star3');
  if (star3 <= star2) throw new RangeError('thresholds.star3 must be greater than star2');
  if (!Number.isFinite(result.score)) throw new RangeError('result.score must be a finite number');
  if (!result.win) return 0;
  if (result.score >= star3) return 3;
  if (result.score >= star2) return 2;
  return 1;
}
