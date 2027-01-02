import { ACHIEVEMENT_FAMILIES } from '../../content/loader.js';
import { profileLevelStars, totalLevelStars } from '../../core/levels.js';
import { CHAPTER_STARS_METRIC_PREFIX, shopGoodFor } from '../../core/progression.js';
import { esc } from './html.js';

const WALL_STATES = new WeakMap();
const WALL_BOUND = new WeakSet();

/** @param {unknown} value */
function safeInt(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) > 0 ? /** @type {number} */ (value) : 0;
}

/**
 * 从档案读取可累计成就指标的当前值；局内条件（win/连击/单局星级等）返回 null。
 * @param {string} metric
 * @param {Record<string, any> | null | undefined} profile
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @returns {number | null}
 */
function profileMetric(metric, profile, manifests) {
  if (metric.startsWith(CHAPTER_STARS_METRIC_PREFIX)) {
    const chapterKey = metric.slice(CHAPTER_STARS_METRIC_PREFIX.length);
    const levels = manifests.levels.levels.filter((level) => level.chapter === chapterKey);
    if (levels.length === 0) return null;
    const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
    let total = 0;
    for (const level of levels) {
      total += profileLevelStars(Object.hasOwn(raw, level.key) ? raw[level.key] : null);
    }
    return total;
  }
  const stats = profile && profile.stats && typeof profile.stats === 'object' ? profile.stats : {};
  if (metric === 'totalGames') return safeInt(stats.totalGames);
  if (metric === 'totalWins') return safeInt(stats.totalWins);
  if (metric === 'hardWins') return safeInt(stats.hardWins);
  if (metric === 'roundMaxCombo') return safeInt(stats.maxCombo);
  if (metric === 'roundLevelStars') {
    const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
    let best = 0;
    for (const level of manifests.levels.levels) {
      best = Math.max(best, profileLevelStars(Object.hasOwn(raw, level.key) ? raw[level.key] : null));
    }
    return best;
  }
  if (metric === 'seriesPlayedCount') {
    const played = stats.seriesPlayed && typeof stats.seriesPlayed === 'object' ? stats.seriesPlayed : {};
    let count = 0;
    for (const key of Object.keys(manifests.series)) {
      if (Number.isInteger(played[key]) && played[key] > 0) count += 1;
    }
    return count;
  }
  if (metric === 'variantWonCount') {
    const wins = stats.variantWins && typeof stats.variantWins === 'object' ? stats.variantWins : {};
    let count = 0;
    for (const key of Object.keys(manifests.variants)) {
      if (Number.isInteger(wins[key]) && wins[key] > 0) count += 1;
    }
    return count;
  }
  if (metric === 'baseSeriesWonCount') {
    const wins = stats.seriesWins && typeof stats.seriesWins === 'object' ? stats.seriesWins : {};
    let count = 0;
    for (const [key, entry] of Object.entries(manifests.series)) {
      // 基础毕业只数 11 款非星图解锁、非商店在售的常规系列（与 core/progression 同口径）
      if (entry.unlockLevel === undefined && !shopGoodFor(manifests, 'series', key)
        && Number.isInteger(wins[key]) && wins[key] > 0) count += 1;
    }
    return count;
  }
  if (metric === 'totalStars') return totalLevelStars(manifests.levels.levels, profile);
  return null;
}

/**
 * @param {Record<string, any>} condition
 * @param {Record<string, any> | null | undefined} profile
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @returns {{ current: number, target: number } | null}
 */
function conditionProgress(condition, profile, manifests) {
  if (!condition || typeof condition !== 'object') return null;
  if (Array.isArray(condition.all)) {
    for (const child of condition.all) {
      const progress = conditionProgress(child, profile, manifests);
      if (progress) return progress;
    }
    return null;
  }
  if (Array.isArray(condition.any)) {
    for (const child of condition.any) {
      const progress = conditionProgress(child, profile, manifests);
      if (progress) return progress;
    }
    return null;
  }
  if (typeof condition.metric !== 'string') return null;
  if (condition.op !== 'gte' && condition.op !== 'gt') return null;
  if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) return null;
  const current = profileMetric(condition.metric, profile, manifests);
  if (current === null) return null;
  const target = condition.op === 'gt' ? condition.value + 1 : condition.value;
  if (!(target > 0)) return null;
  return { current: Math.max(0, Math.min(current, target)), target };
}

/**
 * 成就当前进度（仅累计类显性成就；隐藏成就与局内条件不显示，避免泄露条件）。
 * @param {Record<string, any>} achievement
 * @param {Record<string, any> | null | undefined} profile
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @returns {{ current: number, target: number } | null}
 */
export function achievementProgress(achievement, profile, manifests) {
  if (!achievement || achievement.hidden === true) return null;
  return conditionProgress(achievement.condition, profile, manifests);
}

/** @param {Record<string, any>} unlockedMap @param {Record<string, any>} entry */
function isUnlockedEntry(unlockedMap, entry) {
  return Object.hasOwn(unlockedMap, entry.id);
}

/** 非隐藏成就的进度；局内条件无累计指标时回退 0/1，保持显性进度条。 */
function progressOrEmpty(entry, profile, manifests) {
  return conditionProgress(entry.condition, profile, manifests) || { current: 0, target: 1 };
}

/** @param {{ current: number, target: number }} progress */
function progressBarHtml(progress) {
  const pct = progress.target > 0
    ? Math.max(0, Math.min(100, Math.round(progress.current / progress.target * 100)))
    : 0;
  return '<span class="aw-progress"><span class="aw-bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span>' +
    '<b>' + progress.current + '/' + progress.target + '</b></span>';
}

/** @param {Record<string, any>} entry */
function rewardHtml(entry) {
  const reward = String(entry.stardustReward);
  const label = esc('达成奖励 +' + reward + ' 星尘');
  return '<span class="aw-reward" aria-label="' + label + '" title="' + label + '">+' + esc(reward) + '</span>';
}

/**
 * 0118 成就墙视图（B 星窗）：头部进度环 + 筛选 chips + 下一个目标条 + 紧凑卡片网格。
 * 仅渲染非隐藏成就的「提示」；隐藏未达成只渲染紫色线索块并显示「隐藏进度」。
 * @param {any} state
 */
function wallHtml(state) {
  const { filters, filter, unlockedMap, profile, manifests, unlockedCount, total } = state;
  const activeFilter = filters.find((item) => item.key === filter) || filters[0];
  const list = activeFilter.entries;
  const pct = total > 0 ? Math.round(unlockedCount / total * 100) : 0;

  let html = '<section class="aw-page" data-filter="' + esc(filter) + '">' +
    '<div class="aw-mod-head">' +
    '<div class="aw-mod-title"><h2 class="aw-title">成就墙</h2>' +
    '<p class="aw-sub">达成成就，每枚 +2 星尘</p></div>' +
    '<div class="aw-ring" role="progressbar" aria-label="已达成 ' + unlockedCount + ' / ' + total +
    '" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + unlockedCount +
    '" style="--p:' + pct + '"><b>' + unlockedCount + '</b><span>/ ' + total + '</span></div>' +
    '</div>';

  html += '<div class="aw-filters" role="group" aria-label="成就筛选">';
  for (const item of filters) {
    const done = item.entries.filter((entry) => isUnlockedEntry(unlockedMap, entry)).length;
    const active = item.key === filter;
    html += '<button type="button" class="aw-chip' + (active ? ' is-active' : '') +
      '" data-act="filter-ach" data-value="' + esc(item.key) + '" aria-pressed="' + active + '">' +
      '<span>' + esc(item.label) + '</span><small>' + done + '/' + item.entries.length + '</small></button>';
  }
  html += '</div>';

  const nextAch = list.find((entry) => !isUnlockedEntry(unlockedMap, entry) && entry.hidden !== true) || null;
  if (nextAch) {
    const nextProgress = progressOrEmpty(nextAch, profile, manifests);
    html += '<div class="aw-goal" data-id="' + esc(nextAch.id) + '" data-family="' + esc(nextAch.family) + '">' +
      '<span class="aw-badge aw-goal-badge" aria-hidden="true">' + esc(nextAch.icon) + '</span>' +
      '<div class="aw-goal-body">' +
      '<span class="aw-goal-kicker">下一个目标</span>' +
      '<b class="aw-goal-name">' + esc(nextAch.name) + '</b>' +
      '<p class="aw-goal-desc">' + esc(nextAch.description) + '</p>' +
      progressBarHtml(nextProgress) +
      '</div>' + rewardHtml(nextAch) + '</div>';
  }

  html += '<div class="aw-grid">';
  for (const entry of list) {
    if (entry === nextAch) continue;
    const unlocked = isUnlockedEntry(unlockedMap, entry);
    const hidden = entry.hidden === true;
    const lockedHidden = hidden && !unlocked;
    const classes = 'aw-card ' + (unlocked ? 'is-unlocked' : 'is-locked') + (hidden ? ' is-hidden' : '');
    const stateLabel = unlocked ? '✓ 已达成' : '未达成';
    const progress = unlocked
      ? { current: 1, target: 1 }
      : (!hidden ? progressOrEmpty(entry, profile, manifests) : null);
    html += '<article class="' + classes + '" data-id="' + esc(entry.id) + '" data-family="' + esc(entry.family) +
      '" data-hidden="' + (hidden ? 'true' : 'false') + '" data-unlocked="' + (unlocked ? 'true' : 'false') + '">' +
      '<div class="aw-top"><span class="aw-badge" aria-hidden="true">' + esc(entry.icon) + '</span>' +
      '<span class="aw-state">' + stateLabel + '</span></div>' +
      '<h3 class="aw-name">' + esc(entry.name) + '</h3>';
    if (lockedHidden) {
      html += '<p class="aw-hint">' + esc(entry.hint) + '</p>';
    } else {
      html += '<p class="aw-desc">' + esc(entry.description) + '</p>';
    }
    html += '<div class="aw-foot">' +
      (progress ? progressBarHtml(progress) : '<span class="aw-progress is-hidden">隐藏进度</span>') +
      rewardHtml(entry) + '</div></article>';
  }
  html += '</div></section>';
  return html;
}

/**
 * 成就墙独立渲染函数：容器元素 + manifests + profile → DOM。
 * 0118 起按 B 星窗重排：头部进度环、可换行筛选 chips、下一个目标条、精简卡片网格；
 * 所有成就派生与解锁逻辑保持不变；筛选采用容器事件委托，切分类不丢失筛选与进度状态。
 * @param {{ innerHTML: string } & Record<string, any>} container
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {Record<string, any> | null | undefined} profile
 * @returns {{ unlocked: number, total: number }}
 */
export function renderAchievementsWall(container, manifests, profile) {
  if (!container || typeof container !== 'object') throw new TypeError('container element is required');
  if (!manifests || !Array.isArray(manifests.achievements)) throw new TypeError('manifests.achievements is required');
  const achievements = manifests.achievements;
  const unlockedMap = profile && profile.achievements && typeof profile.achievements === 'object'
    ? profile.achievements
    : {};
  const unlockedCount = achievements.filter((entry) => isUnlockedEntry(unlockedMap, entry)).length;
  const familyNames = ACHIEVEMENT_FAMILIES.filter((family) =>
    achievements.some((entry) => entry.family === family));
  const filters = [
    { key: 'all', label: '全部', entries: achievements },
    ...familyNames.map((family) => ({
      key: family,
      label: family,
      entries: achievements.filter((entry) => entry.family === family),
    })),
  ];
  const previous = WALL_STATES.get(container);
  const filter = previous && filters.some((item) => item.key === previous.filter) ? previous.filter : 'all';
  const state = {
    filters, filter, unlockedMap, profile, manifests, unlockedCount, total: achievements.length,
    paint: () => { container.innerHTML = wallHtml(state); },
  };
  WALL_STATES.set(container, state);

  if (!WALL_BOUND.has(container) && typeof container.addEventListener === 'function') {
    WALL_BOUND.add(container);
    container.addEventListener('click', (/** @type {any} */ event) => {
      const current = WALL_STATES.get(container);
      if (!current) return;
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      const chip = target.closest('[data-act="filter-ach"]');
      const value = chip && chip.dataset ? chip.dataset.value : null;
      if (typeof value !== 'string' || !current.filters.some((item) => item.key === value)) return;
      if (current.filter === value) return;
      current.filter = value;
      current.paint();
      if (typeof container.querySelectorAll === 'function') {
        for (const btn of container.querySelectorAll('[data-act="filter-ach"]')) {
          if (btn.dataset && btn.dataset.value === value && typeof btn.focus === 'function') {
            btn.focus();
            break;
          }
        }
      }
    });
  }

  state.paint();
  return { unlocked: unlockedCount, total: achievements.length };
}
