import { SCORING } from './rules.js';

/**
 * 解析变体计分覆盖：只允许 v2 六常量做非负整数部分覆盖，默认/空覆盖沿用 v2；
 * 返回冻结副本，SCORING 本尊不变。
 * @param {Record<string, number> | null | undefined} overrides
 * @returns {Readonly<typeof SCORING>}
 */
export function resolveScoring(overrides) {
  if (overrides === undefined || overrides === null) return SCORING;
  if (Object.prototype.toString.call(overrides) !== '[object Object]') {
    throw new TypeError('scoring overrides must be an object');
  }
  const entries = Object.entries(overrides);
  if (entries.length === 0) return SCORING;
  const resolved = { ...SCORING };
  for (const [key, value] of entries) {
    if (!Object.hasOwn(SCORING, key)) throw new RangeError(`unknown scoring field: ${key}`);
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`scoring.${key} must be a non-negative integer`);
    }
    resolved[key] = value;
  }
  return Object.freeze(resolved);
}

/**
 * @param {number} combo
 * @param {Readonly<typeof SCORING>} values
 */
function pointsFor(combo, values) {
  const c = Math.max(1, Math.floor(combo));
  return values.BASE + Math.min(values.COMBO_CAP, values.COMBO_STEP * (c - 1));
}

/**
 * @param {number} score
 * @param {Readonly<typeof SCORING>} values
 */
function missScoreFor(score, values) {
  return Math.max(0, score - values.MISS_PEN);
}

/**
 * @param {number} timeLeft
 * @param {Readonly<typeof SCORING>} values
 */
function bonusFor(timeLeft, values) {
  return values.CLEAR_BASE + timeLeft * values.CLEAR_PER_SEC;
}

/**
 * 第 combo 次连击（从 1 起）的配对得分：BASE + min(COMBO_CAP, COMBO_STEP × (combo − 1))。
 * @param {number} combo
 * @returns {number}
 */
export function matchPoints(combo) {
  return pointsFor(combo, SCORING);
}

/**
 * 失误扣分，总分下限 0。
 * @param {number} score
 * @returns {number}
 */
export function applyMiss(score) {
  return missScoreFor(score, SCORING);
}

/**
 * 全清奖励：CLEAR_BASE + 剩余秒 × CLEAR_PER_SEC。
 * @param {number} timeLeft 剩余秒
 * @returns {number}
 */
export function clearBonus(timeLeft) {
  return bonusFor(timeLeft, SCORING);
}

/**
 * 按解析后的计分常量生成一局用的计分函数（默认/空覆盖沿用 v2）。
 * @param {Record<string, number> | null | undefined} overrides
 */
export function createScoring(overrides) {
  const values = resolveScoring(overrides);
  return Object.freeze({
    values,
    /** @param {number} combo */
    matchPoints(combo) {
      return pointsFor(combo, values);
    },
    /** @param {number} score */
    applyMiss(score) {
      return missScoreFor(score, values);
    },
    /** @param {number} timeLeft */
    clearBonus(timeLeft) {
      return bonusFor(timeLeft, values);
    },
  });
}

/**
 * 评级：通关 3 星；未通关按配对比例（≥0.7 → 2 星，>0 → 1 星，否则 0 星）。
 * @param {{ win: boolean, matched: number, pairs: number }} result
 * @returns {number}
 */
export function gradeFor({ win, matched, pairs }) {
  if (win) return 3;
  if (matched / pairs >= 0.7) return 2;
  return matched > 0 ? 1 : 0;
}
