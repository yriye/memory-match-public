/**
 * 规则常量集中处：计分冻结 v2（ADR-0015）、节奏参数、难度包接口。
 * 三档难度等游戏内容一律从 content/*.json 清单加载后注入，本目录不硬编码内容。
 */

/** 计分常量（ADR-0015 冻结 v2；最小自然增量 1 = 1 秒剩余时间）。 */
export const SCORING = Object.freeze({
  BASE: 13,
  COMBO_STEP: 3,
  COMBO_CAP: 18,
  MISS_PEN: 2,
  CLEAR_BASE: 31,
  CLEAR_PER_SEC: 1,
});

/** 节奏参数（毫秒），demo 实测值。 */
export const RHYTHM = Object.freeze({
  DECIDE_MS: 6000,
  JUDGE_LOCK_MS: 800,
});
