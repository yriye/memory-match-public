import { esc, inlineSvg } from './html.js';
import { staticBackSvg } from './look.js';
import { ZODIAC_FIGURES } from './zodiac-figures.js';
import { milestoneProgress, profileLevelStars, totalLevelStars } from '../../core/levels.js';
import { itemCount, ownsItem } from '../../core/economy.js';
import { isFreeActive, nextFreeBoundary } from '../../core/freebies.js';
import { freeDetailText, freeDisplay } from './freebie.js';
import { unlockEntries, unlockedItems, zodiacBacks } from '../../core/progression.js';
import { effectiveMemorizeSeconds } from '../../core/state.js';
import { mulberry32 } from '../../core/rng.js';
import { variationForWeek, weekKeyFor } from '../../core/variation.js';
import { renderAchievementsWall } from './achievements.js';
import { hasLockedAppearance, profileStardust, unlockCardContent } from './menu.js';
import { hasSeriesArt, sampleArts } from './art.js';
import { renderLeaderboardHtml, LEADERBOARD_VIEWS } from './leaderboard.js';
import { LEADERBOARD_POLL_MS } from '../../platform/leaderboard.js';

const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
const CODEX_SAMPLE_COUNT = 4;
const STAR_TABS = Object.freeze([
  { key: 'trail', label: '星轨', icon: 'star', tabId: 'smTabTrail', panelId: 'smPanelTrail' },
  { key: 'achievements', label: '成就墙', icon: 'trophy', tabId: 'smTabAchievements', panelId: 'smPanelAchievements' },
  { key: 'codex', label: '解锁图鉴', icon: 'book', tabId: 'smTabCodex', panelId: 'smPanelCodex' },
  { key: 'shop', label: '星尘商店', icon: 'bag', tabId: 'smTabShop', panelId: 'smPanelShop' },
  { key: 'variation', label: '变奏', icon: 'dice', tabId: 'smTabVariation', panelId: 'smPanelVariation' },
]);
/** 排行榜入口在星图页头玩家按钮左侧（不占页签）。 */
const LEADERBOARD_TAB = Object.freeze({ key: 'leaderboard', label: '排行榜', icon: 'ranking', tabId: 'starLeaderboardEntry', panelId: 'smPanelLeaderboard' });
const STAR_VIEWS = Object.freeze([...STAR_TABS, LEADERBOARD_TAB]);
const VB_ICONS = Object.freeze({
  star: '<path d="M12 2.6l2.6 6.8 6.8 2.6-6.8 2.6L12 21.4l-2.6-6.8L2.6 12l6.8-2.6z"/>',
  sparkle: '<path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1L12 21.5l-2.1-7.4L2.5 12l7.4-2.1z" fill="currentColor" stroke="none"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16zM4 19a2.5 2.5 0 0 1 2.5-2.5H20"/>',
  bag: '<path d="M6 8h12l1 12H5L6 8zM9 8V6a3 3 0 0 1 6 0v2"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1" fill="currentColor" stroke="none"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  arrowRight: '<path d="M5 12h13M13 6l6 6-6 6"/>',
  chevronRight: '<path d="M9 6l6 6-6 6"/>',
  play: '<path d="M8 5l11 7-11 7V5z" fill="currentColor" stroke="none"/>',
  target: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  shuffle: '<path d="M4 7h3.5l9 10H20M4 17h3.5l9-10H20M17 4l3 3-3 3M17 14l3 3-3 3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  music: '<path d="M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>',
  ticket: '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1.5a2.5 2.5 0 0 0 0 5V16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1.5a2.5 2.5 0 0 0 0-5V8z"/><path d="M14 8v1M14 12v1M14 16v1"/>',
  /** Lucide guitar（ISC） */
  guitar: '<path d="m11.9 12.1 4.514-4.514"/><path d="M20.1 2.3a1 1 0 0 0-1.4 0l-1.114 1.114A2 2 0 0 0 17 4.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 17.828 7h1.344a2 2 0 0 0 1.414-.586L21.7 5.3a1 1 0 0 0 0-1.4z"/><path d="m6 16 2 2"/><path d="M8.23 9.85A3 3 0 0 1 11 8a5 5 0 0 1 5 5 3 3 0 0 1-1.85 2.77l-.92.38A2 2 0 0 0 12 18a4 4 0 0 1-4 4 6 6 0 0 1-6-6 4 4 0 0 1 4-4 2 2 0 0 0 1.85-1.23z"/>',
  ranking: '<path d="M4 20v-9M10 20V5M16 20v-6M22 20H2"/>',
  /** 自绘琴键线性图标 */
  piano: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16M7 4v7h4M13 4v7h4"/>',
  /** 自绘太阳线性图标（明亮皮肤） */
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/>',
});
/** 内联线性 SVG 图标（导航/按钮/结构图标统一，不混用 emoji）；guitar 取自 Lucide Icons（ISC，© Lucide Contributors）。 */
function vbIcon(name, cls = '') {
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${VB_ICONS[name] || ''}</svg>`;
}
const STARDUST_ICON = '✨';
const SHOP_CATEGORY_LABELS = Object.freeze({ back: '牌背', bgm: '背景音乐', series: '牌面系列', skin: '皮肤', ticket: '券' });
const isPermanentShopGood = (item) => Boolean(item.available && (item.category === 'bgm' || item.category === 'skin' || (item.target && (item.category === 'series' || item.category === 'back'))));
const shopIconHtml = (manifests, item, art) => {
  const back = item.category === 'back' && item.target && manifests.backs[item.target];
  if (back && back.svg) return inlineSvg(staticBackSvg(back.svg));
  const series = item.category === 'series' && item.target && manifests.series ? manifests.series[item.target] : null;
  if (series && art && hasSeriesArt(series, art)) {
    const sample = sampleArts(series, art, 1)[0];
    if (sample && sample.v) return inlineSvg(sample.v);
  }
  if (item.category === 'ticket') return vbIcon(item.effect === 'variation' ? 'dice' : 'ticket');
  if (item.category === 'bgm') return vbIcon(item.icon && Object.hasOwn(VB_ICONS, item.icon) ? item.icon : 'music');
  if (item.category === 'skin') return vbIcon(item.icon && Object.hasOwn(VB_ICONS, item.icon) ? item.icon : 'sun');
  return esc(item.icon);
};
const shopCardOpenHtml = (manifests, item, art, held) => {
  const category = SHOP_CATEGORY_LABELS[item.category] || item.category;
  return '<span class="shop-head">' +
    '<span class="shop-ico" aria-hidden="true">' + shopIconHtml(manifests, item, art) + '</span>' +
    '<span class="shop-tag">' + esc(category) + '</span>' +
    '</span>' +
    '<b class="shop-name">' + esc(item.name) + '</b>' +
    '<span class="shop-price"><span class="shop-price-mark" aria-hidden="true">✦</span> ' + item.price + ' 星尘</span>' +
    (held === null ? '' : '<span class="shop-held">持有 ' + held + '</span>');
};
const codexShopOpenHtml = (manifests, item, art) => {
  const category = SHOP_CATEGORY_LABELS[item.category] || item.category;
  return '<span class="cx-ico" aria-hidden="true">' + shopIconHtml(manifests, item, art) + '</span>' +
    '<span class="cx-title"><b class="cx-name">' + esc(item.name) + '</b>' +
    '<span class="cx-tag">' + esc(category) + '</span></span>';
};
const CODEX_FILTERS = Object.freeze([
  { key: 'all', label: '全部' },
  { key: 'difficulty', label: '难度' },
  { key: 'variant', label: '变体' },
  { key: 'series', label: '系列' },
  { key: 'back', label: '卡背' },
]);

/**
 * 星图状态（纯计算）：各关历史最高星、解锁状态、累计星数 / 总星数、里程碑进度。
 * 第 1 关默认解锁；第 N 关解锁 = 第 N-1 关历史最高星 ≥ 1；未通关/坏数据按 0 星。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ levels?: Record<string, { stars?: number, bestScore?: number, bestUsed?: number }>, title?: string } | null | undefined} profile
 * @returns {{ levels: readonly any[], starsByKey: Record<string, number>, unlocked: boolean[], total: number, max: number, milestone: ReturnType<typeof milestoneProgress> }}
 */
export function starMapState(manifests, profile) {
  const levels = manifests.levels.levels;
  const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
  /** @type {Record<string, number>} */
  const starsByKey = {};
  for (const level of levels) {
    starsByKey[level.key] = profileLevelStars(Object.hasOwn(raw, level.key) ? raw[level.key] : null);
  }
  const total = totalLevelStars(levels, profile);
  const unlocked = levels.map((level, index) => index === 0 || starsByKey[levels[index - 1].key] >= 1);
  const preferredTitle = profile && typeof profile.title === 'string' ? profile.title : undefined;
  const milestone = milestoneProgress(manifests.levels.milestones, total, preferredTitle);
  return { levels, starsByKey, unlocked, total, max: levels.length * 3, milestone };
}

/**
 * 关卡对应星宿信息（星图详情、下关标签、通关星宿卡共用）：星名/别名/星等/宫位与一段星宿说明。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {any} level
 * @returns {{ chapterKey: string, chapterName: string, glyph: string, latin: string, label: string, alias: string, mag: number, order: number, brightest: boolean, lore: string } | null}
 */
export function levelStarInfo(manifests, level) {
  if (!level) return null;
  const chapter = manifests.levels.chapters.find((entry) => entry.key === level.chapter);
  const constellation = chapter && chapter.constellation ? chapter.constellation : null;
  const star = constellation && Array.isArray(constellation.stars)
    ? constellation.stars[level.order - 1]
    : null;
  if (!chapter || !constellation || !star) return null;
  const label = star.label || star.name || `第 ${level.order} 星`;
  const cjk = /[\u3400-\u9fff]/.test(label);
  let alias = star.name && star.name !== label ? star.name : '';
  // 附加主星目录代号（如 δ Tau）：name 为「专名 · δ Tau」时辅助名只留专名，避免重复
  if (!cjk && alias.endsWith(` · ${label}`)) alias = alias.slice(0, -(label.length + 3)).trim();
  const minMag = Math.min(...constellation.stars.map((entry) => entry.mag));
  const brightest = constellation.stars.length > 1 && star.mag === minMag;
  const tagline = typeof constellation.tagline === 'string' ? constellation.tagline.replace(/[。.!！]+$/u, '') : '';
  const lore = tagline ? `${tagline}。` : '';
  return {
    chapterKey: chapter.key,
    chapterName: chapter.name,
    glyph: constellation.glyph || '✦',
    latin: constellation.latin || '',
    label,
    cjk,
    alias,
    mag: star.mag,
    order: level.order,
    brightest,
    lore,
  };
}

/** @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests @param {any} level */
function difficultyLabelOf(manifests, level) {
  const entry = manifests.difficulties[level.difficulty];
  return entry && entry.label ? entry.label : level.difficulty;
}

/** @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests @param {any} level */
function variantTextOf(manifests, level) {
  if (!Array.isArray(level.variants) || level.variants.length === 0) return '无变体';
  return level.variants.map((/** @type {string} */ key) => {
    const entry = manifests.variants[key];
    return entry && entry.label ? entry.label : key;
  }).join(' + ');
}

/**
 * 关卡简报（开始确认弹窗与奖励预览共用）：有效难度/局时/记忆/限错、变体说明、星级阈值、
 * 同章下一关与跨章解锁、本关首通解锁项与专属牌背、下一里程碑。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {any} level
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 */
export function levelBrief(manifests, level, profile) {
  const info = levelStarInfo(manifests, level);
  const diffEntry = manifests.difficulties[level.difficulty] || {};
  const tuned = {
    ...diffEntry,
    ...(level.tuning && level.tuning.memorize !== undefined ? { memorize: level.tuning.memorize } : {}),
    ...(level.tuning && level.tuning.round !== undefined ? { round: level.tuning.round } : {}),
  };
  const variants = (Array.isArray(level.variants) ? level.variants : []).map((/** @type {string} */ key) => {
    const entry = manifests.variants[key];
    const label = entry && entry.label ? entry.label : key;
    let desc = '';
    if (entry) {
      try {
        desc = unlockCardContent(manifests, { type: 'variant', key, label }).desc;
      } catch {
        desc = '';
      }
    }
    return {
      key,
      label,
      desc,
      rule: entry ? entry.rule : '',
      params: entry ? entry.params : null,
    };
  });
  let memorize = Number.isFinite(tuned.memorize) ? tuned.memorize : 0;
  try {
    memorize = effectiveMemorizeSeconds(tuned, variants.map((variant) => ({
      key: variant.key,
      rule: variant.rule,
      params: variant.params,
    })));
  } catch {
    // 保留 tuned.memorize 兜底
  }
  const maxMistakes = level.tuning && level.tuning.maxMistakes !== undefined ? level.tuning.maxMistakes : null;
  const levels = manifests.levels.levels;
  const index = levels.findIndex((/** @type {any} */ entry) => entry.key === level.key);
  const nextGlobal = index >= 0 && index + 1 < levels.length ? levels[index + 1] : null;
  const nextLevel = nextGlobal && nextGlobal.chapter === level.chapter ? nextGlobal : null;
  const chapterLast = !nextLevel;
  const nextChapter = nextGlobal
    ? manifests.levels.chapters.find((/** @type {any} */ chapter) => chapter.key === nextGlobal.chapter) || null
    : null;
  const unlocks = unlockEntries(manifests)
    .filter((entry) => entry.unlockLevel === level.key)
    .map((entry) => ({ type: entry.type, key: entry.key, label: entry.label }));
  const backs = zodiacBacks(manifests)
    .filter((entry) => entry.unlockLevel === level.key)
    .map((entry) => ({ key: entry.key, label: entry.name }));
  const milestone = milestoneProgress(
    manifests.levels.milestones,
    totalLevelStars(levels, profile),
    profile && typeof profile.title === 'string' ? profile.title : undefined,
  );
  return {
    level,
    info,
    chapterName: info ? info.chapterName : '',
    glyph: info ? info.glyph : '✦',
    starLabel: info ? info.label : '',
    diffLabel: difficultyLabelOf(manifests, level),
    pairs: Number.isFinite(tuned.pairs) ? tuned.pairs : 0,
    cols: Number.isFinite(tuned.cols) ? tuned.cols : 0,
    round: Number.isFinite(tuned.round) ? tuned.round : 0,
    memorize,
    maxMistakes,
    limitText: maxMistakes === null ? '不限' : `${maxMistakes} 次`,
    variants,
    variantText: variantTextOf(manifests, level),
    star2: level.star2,
    star3: level.star3,
    chapterLast,
    nextLevel,
    nextGlobal,
    nextChapterName: nextChapter ? nextChapter.name : '',
    unlocks,
    backs,
    milestone,
    cleared: levelCleared(profile, level.key),
  };
}

/**
 * 关卡开始确认弹窗视图：约束限制为主视觉、奖励小字；所有清单文案做 HTML 转义。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {any} level
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 */
export function levelStartView(manifests, level, profile) {
  const brief = levelBrief(manifests, level, profile);
  const title = `第 ${level.key} 关「${level.name}」`;
  const kicker = (brief.chapterName ? `${brief.chapterName} ${brief.glyph} · ` : '') + `第 ${level.order} 星`;
  const starText = brief.starLabel ? `星宿 · ${brief.starLabel}` : '';
  const limitNote = brief.maxMistakes === null
    ? '翻错或选择超时只扣分，不会判负'
    : `翻错或选择超时都会记 1 次失误，累计 ${brief.maxMistakes} 次即失败`;
  const variantHtml = brief.variants.length === 0
    ? '<p class="ls-variant-empty">无变体</p>'
    : brief.variants.map((variant) =>
      `<p class="ls-variant"><b>${esc(variant.label)}</b><span>${esc(variant.desc)}</span></p>`).join('');
  const limitClass = brief.maxMistakes === null ? 'ls-limit is-free' : 'ls-limit is-limited';
  const constraintsHtml =
    '<span class="ls-sec-lead">关卡限制</span>' +
    `<div class="${limitClass}">` +
    '<span class="ls-limit-k">限错</span>' +
    `<b class="ls-limit-v">${esc(brief.limitText)}</b>` +
    `<span class="ls-limit-note">${esc(limitNote)}</span>` +
    '</div>' +
    '<div class="ls-rows">' +
    `<p class="ls-row"><span>局时</span><b>${brief.round} 秒</b></p>` +
    `<p class="ls-row"><span>记忆</span><b>${brief.memorize} 秒</b></p>` +
    `<p class="ls-row"><span>牌组</span><b>${brief.pairs} 对 × ${brief.cols} 列</b></p>` +
    `<p class="ls-row"><span>难度</span><b>${esc(brief.diffLabel)}</b></p>` +
    '</div>' +
    '<div class="ls-variants"><span class="ls-sec-k">变体</span>' + variantHtml + '</div>' +
    (() => {
      const bestStars = levelBestStars(profile, level.key);
      const goal = (n, text) => {
        const done = bestStars >= n;
        return `<span class="ls-goal${done ? ' is-gold is-done' : ''}"${done ? ` aria-label="${n}★ ${text}（已达成）"` : ''}>` +
          `<b>${n}★</b><span>${text}</span></span>`;
      };
      return '<div class="ls-goals-wrap"><span class="ls-sec-k">星级目标' +
        (bestStars > 0 ? ` <em class="ls-goals-best">最高 ${bestStars}★</em>` : '') + '</span>' +
        '<div class="ls-goals" role="group" aria-label="星级目标">' +
        goal(1, '通关') + goal(2, `≥${brief.star2} 分`) + goal(3, `≥${brief.star3} 分`) +
        '</div></div>';
    })();

  const rewardLines = [];
  if (brief.nextGlobal) {
    if (brief.chapterLast) {
      const chapterName = brief.nextChapterName ? `「${esc(brief.nextChapterName)}」` : '';
      rewardLines.push(brief.cleared
        ? `已通关 · 新星座${chapterName}已解锁`
        : `解锁新星座${chapterName} · 第 ${esc(brief.nextGlobal.key)} 关「${esc(brief.nextGlobal.name)}」`);
    } else {
      rewardLines.push(brief.cleared
        ? `已通关 · 下一关「${esc(brief.nextGlobal.name)}」已解锁`
        : `首通解锁下一关「${esc(brief.nextLevel.name)}」`);
    }
  } else {
    rewardLines.push(brief.cleared ? '已通关 · 星图全通' : '点亮整张星图');
  }
  for (const entry of brief.unlocks) {
    const typeLabel = entry.type === 'series' ? '牌面系列' : entry.type === 'difficulty' ? '难度' : '变体';
    rewardLines.push(`${brief.cleared ? '已解锁' : '解锁'}${typeLabel}「${esc(entry.label)}」`);
  }
  for (const back of brief.backs) {
    rewardLines.push(`${brief.cleared ? '已解锁' : '解锁'}星座专属牌背「${esc(back.label)}」`);
  }
  const rewardsHtml =
    '<span class="ls-sec-k ls-rewards-k">本关奖励</span>' +
    '<ul class="ls-reward-list">' + rewardLines.map((line) => `<li>${line}</li>`).join('') + '</ul>';

  return {
    ...brief,
    title,
    kicker,
    starText,
    constraintsHtml,
    rewardsHtml,
    confirmLabel: brief.cleared ? '再次挑战' : '开始挑战',
  };
}

/** @param {any} profile @param {string} levelKey */
function levelBestStars(profile, levelKey) {
  const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
  return profileLevelStars(Object.hasOwn(raw, levelKey) ? raw[levelKey] : null);
}

/** @param {any} profile @param {string} levelKey */
function levelCleared(profile, levelKey) {
  return levelBestStars(profile, levelKey) >= 1;
}

/** @param {any} profile @param {string} levelKey */
function bestRecordOf(profile, levelKey) {
  const raw = profile && profile.levels && typeof profile.levels === 'object' ? profile.levels : {};
  const entry = Object.hasOwn(raw, levelKey) ? raw[levelKey] : null;
  if (!entry || typeof entry !== 'object') return null;
  const score = Number.isFinite(entry.bestScore) && entry.bestScore >= 0 ? entry.bestScore : null;
  const used = Number.isFinite(entry.bestUsed) && entry.bestUsed >= 0 ? entry.bestUsed : null;
  if (score === null && used === null) return null;
  return { score, used };
}

const PLOT_W = 274;
const PLOT_H = 170;

/** 章节内所有主星（关卡星 + 主星连线图附加主星）按 id 索引。 @param {any} constellation */
function constellationStarById(constellation) {
  const byId = new Map();
  for (const star of constellation.stars) byId.set(star.id, star);
  const extra = constellation.figure && Array.isArray(constellation.figure.stars) ? constellation.figure.stars : [];
  for (const star of extra) byId.set(star.id, star);
  return byId;
}

/** 星名辅助注：西式全名与中文星官名不同时展示（目录代号已去重）； @param {any} star */
function starAliasOf(star) {
  const label = star.label || star.name || '';
  const cjk = /[\u3400-\u9fff]/.test(label);
  let alias = star.name && star.name !== label ? star.name : '';
  if (!cjk && alias.endsWith(` · ${label}`)) alias = alias.slice(0, -(label.length + 3)).trim();
  return alias;
}

/** 星图常驻标注文案：统一用中文星官名（如娄宿三）；目录代号星保留代号。 @param {any} star */
function figureStarText(star) {
  return star.label || String(star.name || '').split('·')[0].trim();
}

/** 星团标注文案（如 Pleiades → 昴星团）。 @param {any} cluster */
function clusterLabelText(cluster) {
  return cluster && cluster.label === 'Pleiades' ? '昴星团' : (cluster && cluster.label) || '';
}

/** 粗略估算星窗画布像素尺寸（仅用于标签避让预留目标胶囊实际 px 占位；未知视口回退 274×170 画布）。 */
function estimatePlotBoxPx(vw, vh, isPhone, isWide) {
  if (!(vw > 0)) return { w: 274, h: 170 };
  const rail = isPhone ? 0 : vw <= 979 ? 76 : 80;
  const padL = isPhone ? 0 : vw <= 979 ? 14 : 18;
  const padR = isPhone ? 0 : vw <= 979 ? 16 : 22;
  const contentW = Math.max(120, vw - rail - padL - padR - (isWide ? 340 : 0));
  const stageH = isPhone
    ? Math.max(300, Math.min(520, Math.min((vh || 720) - 338, vw * 170 / 274 + 260)))
    : isWide
      ? Math.max(340, Math.min(620, (vh || 900) - 300))
      : (vh > 0 && vh <= 560 && vw > vh)
        ? Math.max(230, Math.min(320, vh - 240))
        : Math.max(320, Math.min(720, (vh || 1024) - 300));
  const plotW = Math.max(120, Math.min(isPhone ? contentW : contentW - 2, stageH * 274 / 170));
  return { w: plotW, h: plotW * 170 / 274 };
}

/** 0117 星等分档星核基准直径（px）：亮星 14 / 中等 9 / 暗星 5.6 或 4.4；手机与横屏矮视口由 CSS 再 ×0.8。 @param {number} mag */
function starCoreInfo(mag) {
  if (mag <= 1.5) return { tier: 'bright', base: 14 };
  if (mag <= 2.6) return { tier: 'mid', base: 9 };
  if (mag <= 3.5) return { tier: 'faint', base: 5.6 };
  return { tier: 'faint', base: 4.4 };
}

/**
 * 0117 星轨连线三态：两端已通关金实线 / 已通关↔下一关青流动虚线 / 其余灰蓝虚线。
 * @param {any} constellation
 * @param {readonly any[]} chapterLevels
 * @param {readonly string[]} nodeStates
 * @param {string | null} primaryNextKey
 */
function constellationLinesHtml(constellation, chapterLevels, nodeStates, primaryNextKey) {
  const byId = constellationStarById(constellation);
  /** @type {Record<string, string>} */
  const stateByStar = {};
  let targetStarId = null;
  for (let i = 0; i < chapterLevels.length; i += 1) {
    const star = constellation.stars[chapterLevels[i].order - 1];
    if (!star) continue;
    stateByStar[star.id] = nodeStates[i];
    if (chapterLevels[i].key === primaryNextKey && nodeStates[i] === 'open') targetStarId = star.id;
  }
  const sx = (/** @type {number} */ v) => r2(v / 100 * PLOT_W);
  const sy = (/** @type {number} */ v) => r2(v / 100 * PLOT_H);
  const segs = [];
  let routeDot = '';
  for (const [a, b] of constellation.lines) {
    const pa = byId.get(a);
    const pb = byId.get(b);
    if (!pa || !pb) continue;
    const sa = stateByStar[a];
    const sb = stateByStar[b];
    const aNext = Boolean(targetStarId && a === targetStarId);
    const bNext = Boolean(targetStarId && b === targetStarId);
    let cls = 'is-locked';
    if (sa === 'cleared' && sb === 'cleared') cls = 'is-cleared';
    else if ((sa === 'cleared' && bNext) || (sb === 'cleared' && aNext)) {
      cls = 'is-guide';
      if (!routeDot) {
        const from = sa === 'cleared' && bNext ? pa : pb;
        const to = sa === 'cleared' && bNext ? pb : pa;
        routeDot = `<span class="sm-route-dot" aria-hidden="true" style="--rx1:${from.x}%;--ry1:${from.y}%;--rx2:${to.x}%;--ry2:${to.y}%"></span>`;
      }
    }
    segs.push(`<line class="sm-seg ${cls}" x1="${sx(pa.x)}" y1="${sy(pa.y)}" x2="${sx(pb.x)}" y2="${sy(pb.y)}"/>`);
  }
  return (
    `<svg class="sm-trail-svg" data-kind="constellation" viewBox="0 0 ${PLOT_W} ${PLOT_H}" preserveAspectRatio="none" aria-hidden="true">` +
    `<g class="sm-lines-g">${segs.join('')}</g>` +
    '</svg>' +
    routeDot
  );
}

/**
 * 0117/0143 星名标注布局（纯逻辑，可单测）：固定标注保留定稿位置，其余 16 方向多半径自动避让（细引导线），
 * 目标点星名只由节点上的「下一关 · 星宿名」胶囊显示一次；手机标签可超出画布上下各 8 单位。
 * 明亮模式（scale>1、avoidFixed）按放大字号比例放大碰撞框与搜索半径，与「下一关」胶囊或已放固定标签相撞的
 * 固定星名标签改走自适应避让（带引导线）；scale=1 且 avoidFixed=false 时与标准模式布局完全一致。
 * @param {any} constellation
 * @param {readonly any[]} chapterLevels
 * @param {readonly string[]} nodeStates
 * @param {string | null} primaryNextKey
 * @param {{ isPhone?: boolean, plotPx?: { w?: number, h?: number } | null, scale?: number, avoidFixed?: boolean }} [options]
 */
export function computeStarLabelLayout(constellation, chapterLevels, nodeStates, primaryNextKey, options = {}) {
  const W = 100;
  const H = 62;
  const isPhone = Boolean(options.isPhone);
  const plotPx = options.plotPx;
  const scale = Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1;
  const avoidFixed = Boolean(options.avoidFixed);
  const plotW = plotPx && plotPx.w > 0 ? plotPx.w : 274;
  const hUnitPx = (plotPx && plotPx.h > 0 ? plotPx.h : 170) / H;
  const wUnitPx = plotW / W;
  const byId = constellationStarById(constellation);
  const keyByStar = new Map();
  const stateByStar = {};
  for (let i = 0; i < chapterLevels.length; i += 1) {
    const star = constellation.stars[chapterLevels[i].order - 1];
    if (!star) continue;
    keyByStar.set(star.id, chapterLevels[i].key);
    stateByStar[star.id] = nodeStates[i];
  }
  const targetLevel = primaryNextKey ? chapterLevels.find((level) => level.key === primaryNextKey) : null;
  const targetStar = targetLevel ? constellation.stars[targetLevel.order - 1] : null;
  /** @type {{x1:number,x2:number,y1:number,y2:number}[]} */
  const occupied = [];
  const labels = [];
  const leaders = [];
  const boxAt = (/** @type {number} */ px, /** @type {number} */ py, /** @type {string} */ kind, /** @type {string} */ text) => {
    const w = Math.max(4, text.length * 3.55 + 2.6) * scale;
    const halfH = 2.45 * scale;
    const x1 = kind === 'start' ? px : kind === 'end' ? px - w : px - w / 2;
    return { x1, x2: x1 + w, y1: py - halfH, y2: py + halfH };
  };
  const hit = (/** @type {any} */ a, /** @type {any} */ b) =>
    !(a.x2 <= b.x1 || a.x1 >= b.x2 || a.y2 <= b.y1 || a.y1 >= b.y2);
  const add = (/** @type {any} */ s, /** @type {number} */ px, /** @type {number} */ py, /** @type {string} */ kind, /** @type {string} */ cls, /** @type {boolean} */ fixed, /** @type {any} */ box) => {
    const key = keyByStar.get(s.id) || null;
    labels.push({ starId: s.id, key, text: figureStarText(s), px, py, kind, cls, fixed, box });
  };
  let targetBox = null;
  if (targetStar) {
    const tx = targetStar.x / 100 * W;
    const ty = targetStar.y / 100 * H;
    const tag = `下一关 · ${figureStarText(targetStar)}`;
    const fontPx = isPhone ? 10.5 : 11;
    const halfPx = ((tag.length * fontPx * 0.95 + 18) / 2 + 2) * scale;
    const half = halfPx / wUnitPx;
    // 胶囊实际像素位置相对星心：手机下方 +16..+36px，平板/宽屏上方 -36..-16px（含 20px 高）；明亮模式随字号放大碰撞框
    targetBox = {
      x1: tx - half,
      x2: tx + half,
      y1: ty + (isPhone ? 14 : -38) * scale / hUnitPx,
      y2: ty + (isPhone ? 38 : -14) * scale / hUnitPx,
    };
    occupied.push(targetBox);
  }
  const yMin = isPhone ? -8 : 1.5;
  const yMax = isPhone ? H + 8 : H - 1.5;
  let clusterInfo = null;
  const cluster = constellation.figure && constellation.figure.cluster ? constellation.figure.cluster : null;
  if (cluster) {
    const c = cluster;
    const clusterText = clusterLabelText(c);
    const labelTop = r2(c.y - c.r * W / H - 1.4);
    // 碰撞盒与自动标签同坐标系（W=100/H=62 归一化），视觉位置仍沿用旧百分比
    const clusterLabelPy = (labelTop / 100) * H;
    const clusterBox = boxAt((c.x / 100) * W, clusterLabelPy, 'mid', clusterText);
    occupied.push(clusterBox);
    clusterInfo = { text: clusterText, x: c.x, y: c.y, r: c.r, labelTop, box: clusterBox };
  }
  const fixed = new Set();
  const displacedFixed = new Set();
  const figureLabels = constellation.figure && Array.isArray(constellation.figure.labels) ? constellation.figure.labels : [];
  for (const lab of figureLabels) {
    const s = byId.get(lab.id);
    if (!s) continue;
    if (targetStar && s.id === targetStar.id) {
      fixed.add(s.id);
      continue;
    }
    const px = (s.x + lab.dx) / 100 * W;
    const py = (s.y + lab.dy) / 100 * H;
    const kind = lab.dx < 0 ? 'end' : lab.dx > 0 ? 'start' : 'mid';
    const box = boxAt(px, py, kind, figureStarText(s));
    if (avoidFixed && occupied.some((o) => hit(box, o))) {
      displacedFixed.add(s.id);
      continue;
    }
    fixed.add(s.id);
    occupied.push(box);
    const st = stateByStar[s.id] || 'locked';
    add(s, px, py, kind, `is-fixed is-${st}`, true, box);
  }
  const dirs = [];
  for (let a = 0; a < 16; a += 1) dirs.push([Math.cos(a * Math.PI / 8), Math.sin(a * Math.PI / 8)]);
  const radii = (isPhone
    ? [4.2, 5.4, 6.8, 8.2, 9.8, 11.4, 13, 14.8, 16.6, 18.4]
    : [4.2, 5.4, 6.8, 8.2, 9.8, 11.4, 13]).map((rad) => rad * scale);
  for (const level of chapterLevels) {
    const star = constellation.stars[level.order - 1];
    if (!star || (targetStar && star.id === targetStar.id) || fixed.has(star.id)) continue;
    const st = stateByStar[star.id] || 'locked';
    const sx = star.x / 100 * W;
    const sy = star.y / 100 * H;
    const text = figureStarText(star);
    const cands = [];
    for (const rad of radii) {
      for (const [dx, dy] of dirs) {
        const px = sx + dx * rad;
        const py = sy + dy * rad;
        const kind = dx > 0.4 ? 'start' : dx < -0.4 ? 'end' : 'mid';
        const box = boxAt(px, py, kind, text);
        if (box.x1 < 1.5 || box.x2 > W - 1.5 || box.y1 < yMin || box.y2 > yMax) continue;
        let score = rad * 2 + Math.abs(dy) * 1.4;
        for (const o of occupied) if (hit(box, o)) score += 1000;
        for (const other of constellation.stars) {
          const ox = other.x;
          const oy = other.y / 100 * H;
          if (ox > box.x1 - 1 && ox < box.x2 + 1 && oy > box.y1 - 1.1 && oy < box.y2 + 1.1) score += 70;
        }
        cands.push({ px, py, kind, box, score, dist: rad });
      }
    }
    if (cands.length === 0) continue;
    cands.sort((a, b) => a.score - b.score);
    const best = cands[0];
    occupied.push(best.box);
    add(star, best.px, best.py, best.kind, `sm-node-name is-${st}`, false, best.box);
    if (best.dist > 5.2 * scale || displacedFixed.has(star.id)) {
      const x2 = best.kind === 'start' ? best.box.x1 : best.kind === 'end' ? best.box.x2 : (best.box.x1 + best.box.x2) / 2;
      const y2 = sy < best.box.y1 ? best.box.y1 : sy > best.box.y2 ? best.box.y2 : (sy + best.box.y1 + best.box.y2) / 3;
      leaders.push(`<line class="sm-label-leader" x1="${sx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`);
    }
  }
  return { cluster: clusterInfo, labels, leaders, targetBox, scale };
}

/**
 * 0117/0143 星名标注 HTML：由 computeStarLabelLayout 生成，标签带 data-level-key 可点按打开所属关卡。
 * @param {any} constellation
 * @param {readonly any[]} chapterLevels
 * @param {readonly string[]} nodeStates
 * @param {string | null} primaryNextKey
 * @param {boolean} isPhone
 * @param {{ w?: number, h?: number } | null} plotPx
 * @param {number} [labelScale]
 * @param {boolean} [avoidFixed]
 */
function constellationLabelsHtml(constellation, chapterLevels, nodeStates, primaryNextKey, isPhone, plotPx, labelScale = 1, avoidFixed = false) {
  const W = 100;
  const H = 62;
  const layout = computeStarLabelLayout(constellation, chapterLevels, nodeStates, primaryNextKey, {
    isPhone, plotPx, scale: labelScale, avoidFixed,
  });
  const clusterParts = [];
  if (layout.cluster) {
    const c = layout.cluster;
    clusterParts.push(`<span class="sm-fig-cluster" style="left:${c.x}%;top:${c.y}%;width:${r2(c.r * 2)}%" aria-hidden="true"></span>`);
    clusterParts.push(`<span class="sm-fig-cluster-label sm-fig-label map-label is-fixed is-locked mid" style="left:${c.x}%;top:${c.labelTop}%">${esc(c.text)}</span>`);
  }
  const labels = layout.labels.map((l) =>
    `<span class="sm-fig-label map-label ${l.cls} ${l.kind}"${l.key ? ` data-level-key="${esc(l.key)}"` : ''} ` +
    `style="left:${(l.px / W * 100).toFixed(2)}%;top:${(l.py / H * 100).toFixed(2)}%">${esc(l.text)}</span>`,
  );
  const leaders = layout.leaders;
  const leaderSvg = leaders.length > 0
    ? `<svg class="sm-leaders sm-leader-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${leaders.join('')}</svg>`
    : '';
  return clusterParts.join('') + leaderSvg + labels.join('');
}

/** 0117 星图背景：克制的星云底 + 稀疏微星（确定性伪随机）。 @param {any} chapter */
function mapBgHtml(chapter) {
  let seed = 2166136261 >>> 0;
  for (const ch of String(chapter.key)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  const rand = mulberry32(seed);
  let dots = '';
  for (let i = 0; i < 46; i += 1) {
    const px = (rand() * 100).toFixed(1);
    const py = (rand() * 100).toFixed(1);
    const s = (0.8 + rand() * 1.3).toFixed(1);
    const op = 0.25 + rand() * 0.5;
    // 缓慢随机闪烁：确定性伪随机给出独立时长/负延迟相位/暗点，不额外消耗星位随机序列
    const dur = (5.2 + ((i * 7 + 3) % 11) * 0.48).toFixed(2);
    const delay = (-(((i * 13 + 5) % 19) * 0.7)).toFixed(2);
    const lo = (op * (0.18 + ((i * 5 + 1) % 9) * 0.035)).toFixed(2);
    // 约 1/4 微星按十二宫配色规范的星色混辅色微染
    const tint = i % 4 === 0 ? ' class="tint"' : '';
    dots += `<i${tint} style="left:${px}%;top:${py}%;width:${s}px;height:${s}px;--tw-o:${op.toFixed(2)};--tw-lo:${lo};--tw-d:${dur}s;--tw-delay:${delay}s"></i>`;
  }
  // 少许稍快闪烁的微星（2.2–3.5 秒周期），为夜空加一点灵动节奏
  for (let i = 0; i < 6; i += 1) {
    const px = (rand() * 100).toFixed(1);
    const py = (rand() * 100).toFixed(1);
    const s = (0.9 + rand() * 0.9).toFixed(1);
    const op = 0.4 + rand() * 0.3;
    const dur = (2.2 + ((i * 3 + 1) % 5) * 0.32).toFixed(2);
    const delay = (-(((i * 7 + 2) % 11) * 0.5)).toFixed(2);
    const lo = (op * (0.12 + (i % 3) * 0.06)).toFixed(2);
    dots += `<i class="is-fast" style="left:${px}%;top:${py}%;width:${s}px;height:${s}px;--tw-o:${op.toFixed(2)};--tw-lo:${lo};--tw-d:${dur}s;--tw-delay:${delay}s"></i>`;
  }
  // 偶发流星：每章 3 条不同起点/周期/相位的缓慢流星（约 14–24 秒循环，单次略过 1.1–1.9 秒）
  let meteors = '';
  for (let i = 0; i < 3; i += 1) {
    const left = (4 + rand() * 28).toFixed(1);
    const top = (2 + rand() * 24).toFixed(1);
    const dur = (14 + rand() * 10).toFixed(1);
    const delay = (-rand() * Number(dur)).toFixed(1);
    meteors += `<span class="sm-meteor" aria-hidden="true" style="left:${left}%;top:${top}%;--mt-d:${dur}s;--mt-delay:${delay}s"></span>`;
  }
  return `${dots}${meteors}<i class="nebula n1"></i><i class="nebula n2"></i>`;
}

/**
 * 星座连线背后隐约可见的宫位线稿：PhyloPic CC0 真实轮廓（金牛 / 螃蟹 / 双人），
 * 淡紫渐变/描边叠加在星座连线背后，作为星窗背景，不压过星点与标签。
 * @param {any} chapter
 */
function zodiacFigureSvg(chapter) {
  const zodiac = chapter.constellation ? chapter.constellation.zodiac : 0;
  const key = String(chapter.key).replace(/[^a-z0-9_]/gi, '');
  const names = { 1: 'aries', 2: 'taurus', 3: 'gemini', 4: 'cancer' };
  const name = names[zodiac];
  const figure = name ? ZODIAC_FIGURES[name] : null;
  if (!figure) return '';
  const paths = figure.paths.map((/** @type {any} */ p) =>
    `<path${p.spark ? ' class="sm-fig-spark"' : ''}${p.transform ? ` transform="${p.transform}"` : ''}${p.stroke ? ` stroke="${p.stroke}"` : ''} d="${p.d}"/>`,
  ).join('');
  const box = figure.viewBox.split(' ').map(Number);
  const fill = Boolean(figure.fill);
  const gradient = fill
    ? `<linearGradient id="smFig-${key}" x1="0" y1="0" x2="1" y2="1">`
    : `<linearGradient id="smFig-${key}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${box[2]}" y2="${box[3]}">`;
  const stops = fill
    // 双子填充剪影保留原「双生双色交错」：主色 → 辅色两段渐变（青柠 ↔ 风信紫），不折返成三段
    ? '<stop offset="0" style="stop-color:var(--sm-accent,#D2E67C)" stop-opacity=".95"/>' +
      '<stop offset="1" style="stop-color:var(--sm-accent-2,#B9A7FF)" stop-opacity=".85"/>'
    : '<stop offset="0" style="stop-color:var(--sm-accent,#c0adff)" stop-opacity=".95"/>' +
      '<stop offset=".55" style="stop-color:var(--sm-accent-2,#6fe1ff)" stop-opacity=".85"/>' +
      '<stop offset="1" style="stop-color:var(--sm-accent,#c0adff)" stop-opacity=".85"/>';
  return (
    `<svg class="sm-bg-figure map-figure" data-figure="${name}" viewBox="${figure.viewBox}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">` +
    '<defs>' +
    gradient +
    stops +
    '</linearGradient>' +
    '</defs>' +
    `<g class="sm-figure-art${fill ? ' is-fill' : ''}" ${fill ? `fill="url(#smFig-${key})" stroke="none"` : `stroke="url(#smFig-${key})" fill="none"`}>${paths}</g>` +
    '</svg>'
  );
}

/**
 * 渲染星图页：五页签（星轨 / 成就墙 / 解锁图鉴 / 星尘商店 / 变奏）、章节 SVG 星轨与节点、
 * 节点详情卡、已解锁节点轻量 tooltip、总览双预览条、解锁图鉴、星尘商店与每周变奏面板。
 * 点击已解锁节点回调 onPick(level)；锁定节点点击/长按/Enter 弹出详情卡。
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ levels?: Record<string, { stars?: number, bestScore?: number, bestUsed?: number }>, title?: string, economy?: any } | null | undefined} profile
 * @param {(level: any, node: any) => void} onPick
 * @param {{
 *   initialTab?: string,
 *   focusLevelKey?: string,
 *   art?: Record<string, any>,
 *   ensureSeriesArt?: (seriesKey: string) => Promise<any>,
 *   onTryUnlock?: (entry: { type: string, key: string, label: string, unlockLevel: string }) => void,
 *   onTrialAppearance?: (entry: { type: 'series' | 'back', key: string, label: string, unlockLevel?: string }) => void,
 *   codexFilter?: string,
 *   onBuyItem?: (item: any) => boolean,
 *   onShopDetailOpen?: (item: any) => void,
 *   onPreviewBgm?: (item: any) => boolean,
 *   previewBgmId?: () => string | null,
 *   onSelectBgm?: (item: any) => boolean,
 *   selectedBgmId?: () => string | null,
 *   loadProfile?: () => any,
 *   variation?: any,
 *   variationRecords?: Record<string, any>,
 *   now?: () => Date,
 *   onStartVariation?: (variation: any) => void,
 *   loadLeaderboard?: () => Promise<{ ok: boolean, boards?: any, totals?: any, myRanks?: any }>,
 *   loadLocalLeaderboard?: () => { boards?: any, totals?: any },
 * }} [options]
 */
export function renderStarMap(doc, els, manifests, profile, onPick, options = {}) {
  const state = starMapState(manifests, profile);
  const milestone = state.milestone;
  const win = doc.defaultView || null;
  const viewportWidth = win && Number.isFinite(win.innerWidth) ? win.innerWidth : 0;
  const viewportHeight = win && Number.isFinite(win.innerHeight) ? win.innerHeight : 0;
  const isPhone = viewportWidth > 0 && viewportWidth < 640;
  const isWide = viewportWidth >= 980;
  const plotPx = estimatePlotBoxPx(viewportWidth, viewportHeight, isPhone, isWide);
  const body = doc.body || null;
  const starmapBright = Boolean(body && body.dataset && body.dataset.starmapTheme === 'bright');
  const labelScale = starmapBright ? 1.3 : 1;
  const avoidFixedLabels = starmapBright;
  if (body && body.classList && typeof body.classList.remove === 'function') body.classList.remove('star-detail-open', 'shop-detail-open');
  const dust = profileStardust(profile);
  if (els.starProgress) els.starProgress.textContent = `${state.total}/${state.max}`;
  if (els.starProgressBar) {
    const pct = state.max > 0 ? Math.round((state.total / state.max) * 100) : 0;
    els.starProgressBar.style.width = pct + '%';
    if (els.starProgressWrap) {
      els.starProgressWrap.setAttribute('aria-valuemax', String(state.max));
      els.starProgressWrap.setAttribute('aria-valuenow', String(state.total));
    }
  }
  if (els.starDustChip) {
    els.starDustChip.innerHTML = vbIcon('sparkle', 'ico-spark') + `<b>${dust}</b><small>星尘</small>`;
    els.starDustChip.setAttribute('aria-label', `星尘余额 ${dust}`);
  }
  const nextMilestoneSuffix = milestone.next
    ? `${milestone.next.stars} 星「${milestone.next.name}」还差 ${milestone.remaining} 星`
    : null;
  const totalCount = manifests.levels.milestones.length;
  const achievedCount = manifests.levels.milestones.filter((ms) => state.total >= ms.stars).length;
  const currentTitle = milestone.currentTitleMilestone ? milestone.currentTitleMilestone.name : '暂无';
  if (els.starMilestone) {
    els.starMilestone.textContent = nextMilestoneSuffix
      ? `下一里程碑：${nextMilestoneSuffix}`
      : `全部里程碑已达成 · ${state.max} 星圆满`;
  }
  if (els.starTitles) {
    const current = milestone.currentTitleMilestone;
    const chips = milestone.unlocked.length > 0
      ? milestone.unlocked.map((entry) => {
        const on = current && current.title === entry.title ? ' is-current' : '';
        return '<span class="sm-title-chip' + on + '">' + esc(entry.name) + '</span>';
      }).join('')
      : '<span class="sm-title-empty">暂无</span>';
    els.starTitles.innerHTML =
      '<span class="sm-title-cur">当前展示称号：<b>' + (current ? esc(current.name) : '暂无') + '</b></span>' +
      '<span class="sm-title-list"><span class="sm-title-label">已解锁称号</span>' + chips + '</span>';
  }
  if (els.starMilestoneNotice) {
    const latest = milestone.latest;
    if (latest) {
      els.starMilestoneNotice.textContent = `里程碑「${latest.name}」已达成 · ${latest.text}`;
      els.starMilestoneNotice.classList.remove('hidden');
    } else {
      els.starMilestoneNotice.textContent = '';
      els.starMilestoneNotice.classList.add('hidden');
    }
  }
  // 页头里程碑胶囊：手机只留图标 + 名称 + 还差 N ★ + ›（CSS 隐藏「下一里程碑」前缀）
  if (els.starInfoBtn) {
    if (milestone.next) {
      const nextName = milestone.next.name;
      els.starInfoBtn.innerHTML =
        vbIcon('trophy', 'ms-chip-ico') +
        `<span class="ms-chip-label">下一里程碑 <b>${esc(nextName)}</b></span>` +
        `<em>还差 ${milestone.remaining} ★</em>` +
        vbIcon('chevronRight', 'ms-chip-chev');
      els.starInfoBtn.setAttribute('aria-label', `查看里程碑与称号 · 下一里程碑「${nextName}」还差 ${milestone.remaining} 星`);
    } else {
      els.starInfoBtn.innerHTML =
        vbIcon('trophy', 'ms-chip-ico') +
        '<span class="ms-chip-label"><b>已全部达成</b></span>' +
        vbIcon('chevronRight', 'ms-chip-chev');
      els.starInfoBtn.setAttribute('aria-label', `查看里程碑与称号 · 全部 ${totalCount} 项里程碑已达成`);
    }
  }
  // 里程碑弹层摘要 + 5 行（星数 / 称号或奖励卡背 + 缩略 / 状态）
  if (els.starSummaryStats) {
    els.starSummaryStats.innerHTML =
      `<span>当前称号 <b class="gold">${esc(currentTitle)}</b></span>` +
      `<span>已达成 <b>${achievedCount}</b> / ${totalCount}</span>`;
  }
  if (els.starMilestoneList) {
    els.starMilestoneList.innerHTML = manifests.levels.milestones.map((ms) => {
      const done = state.total >= ms.stars;
      const isNext = !done && milestone.next && milestone.next.stars === ms.stars;
      const cls = done ? 'is-done' : isNext ? 'is-next' : 'is-future';
      const back = ms.rewardBack && manifests.backs ? manifests.backs[ms.rewardBack] : null;
      const backName = back ? back.name : ms.rewardBack;
      const rewardText = back ? `奖励卡背「${esc(backName)}」` : '称号';
      const thumb = back && back.svg ? `<span class="ms-thumb" aria-hidden="true">${inlineSvg(staticBackSvg(back.svg))}</span>` : '';
      const stateText = done
        ? `${vbIcon('check', 'ms-check')}已达成`
        : isNext
          ? `还差 ${ms.stars - state.total} ★`
          : `累计 ${ms.stars} ★`;
      return `<li class="ms-row ${cls}">` +
        `<span class="ms-num"><b>${ms.stars}</b><small>★</small></span>` +
        `<span class="ms-info"><b class="ms-name">${esc(ms.name)}</b><span>${rewardText}</span></span>` +
        thumb +
        `<span class="ms-state">${stateText}</span></li>`;
    }).join('');
  }
  if (els.starMapHint) {
    els.starMapHint.textContent = '';
    els.starMapHint.classList.remove('show');
    els.starMapHint.classList.add('hidden');
  }
  const root = els.starMap;
  if (!root) return;

  const codexArt = options && options.art ? options.art : null;
  const readFreebieNow = () => {
    try {
      const value = options && typeof options.now === 'function' ? options.now() : Date.now();
      if (value instanceof Date) return value.getTime();
      if (typeof value === 'number') return value;
    } catch {
      // 回退无效时间
    }
    return Number.NaN;
  };
  let freebieNow = readFreebieNow();
  const ensureSeriesArt = options && typeof options.ensureSeriesArt === 'function' ? options.ensureSeriesArt : null;
  const onTryUnlock = options && typeof options.onTryUnlock === 'function' ? options.onTryUnlock : null;
  const onTrialAppearance = options && typeof options.onTrialAppearance === 'function' ? options.onTrialAppearance : null;
  const onBuyItem = options && typeof options.onBuyItem === 'function' ? options.onBuyItem : null;
  const onShopDetailOpen = options && typeof options.onShopDetailOpen === 'function' ? options.onShopDetailOpen : null;
  const onPreviewBgm = options && typeof options.onPreviewBgm === 'function' ? options.onPreviewBgm : null;
  const previewBgmId = options && typeof options.previewBgmId === 'function' ? options.previewBgmId : () => null;
  const onSelectBgm = options && typeof options.onSelectBgm === 'function' ? options.onSelectBgm : null;
  const selectedBgmId = options && typeof options.selectedBgmId === 'function' ? options.selectedBgmId : () => null;
  const loadLiveProfile = options && typeof options.loadProfile === 'function' ? options.loadProfile : null;
  const onStartVariation = options && typeof options.onStartVariation === 'function' ? options.onStartVariation : null;
  let variationNow = options && options.variation ? options.variation : null;
  if (!variationNow) {
    try {
      const nowValue = options && typeof options.now === 'function' ? options.now() : new Date();
      const ms = nowValue instanceof Date ? nowValue.getTime() : Number(nowValue);
      variationNow = variationForWeek(manifests, weekKeyFor(ms));
    } catch {
      variationNow = null;
    }
  }
  const variationRecords = options && options.variationRecords && typeof options.variationRecords === 'object'
    ? options.variationRecords
    : {};
  const codexRequested = new Set();
  const codexFailed = new Set();
  const shopSampleRequested = new Set();
  const shopSampleFailed = new Set();
  const shopThumbRequested = new Set();
  const entries = unlockEntries(manifests);
  const nextMilestoneText = nextMilestoneSuffix
    ? `下一星数里程碑：${nextMilestoneSuffix}`
    : `下一星数里程碑：全部已达成`;
  const overviewText =
    `累计星数 ${state.total} / ${state.max} · 星尘 ${dust} · 当前称号 ${currentTitle} · ${nextMilestoneText}`;

  if (typeof doc.removeEventListener === 'function' && root.__starDetailDocKeyHandler) {
    doc.removeEventListener('keydown', root.__starDetailDocKeyHandler);
    root.__starDetailDocKeyHandler = null;
  }
  root.replaceChildren();
  const overview = els.starOverview || (() => {
    const el = doc.createElement('p');
    el.id = 'starOverview';
    el.className = 'sm-overview sr-only';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    return el;
  })();
  overview.textContent = overviewText;
  if (!els.starOverview) root.appendChild(overview);

  const globalIndex = new Map(state.levels.map((level, index) => [level.key, index]));
  const nextIndex = state.levels.findIndex((level, index) => state.unlocked[index] && state.starsByKey[level.key] === 0);
  const primaryNextIndex = nextIndex >= 0 ? nextIndex : state.levels.length - 1;
  const nextLevel = nextIndex >= 0 ? state.levels[nextIndex] : null;
  const primaryNextKey = nextLevel ? nextLevel.key : null;
  const defaultChapter = state.levels[primaryNextIndex]
    ? state.levels[primaryNextIndex].chapter
    : manifests.levels.chapters[0].key;
  const requestedChapter = options && manifests.levels.chapters.some((chapter) => chapter.key === options.initialChapter)
    ? options.initialChapter
    : null;
  let activeChapterKey = requestedChapter || defaultChapter;
  let activeTab = options && STAR_VIEWS.some((tab) => tab.key === options.initialTab) ? options.initialTab : 'trail';
  const historyNav = options && options.historyNav ? options.historyNav : null;
  const onTabChange = options && typeof options.onTabChange === 'function' ? options.onTabChange : null;
  let codexFilter = options && CODEX_FILTERS.some((filter) => filter.key === options.codexFilter)
    ? options.codexFilter
    : 'all';
  let detailTrigger = null;
  let selectedDetailKey = null;
  let detailDocKeyHandler = null;
  let shopDetailTrigger = null;
  let shopDetailTriggerClass = 'shop-open';
  let shopDetailItemId = null;
  let shopDetailOpen = false;
  let shopDetailOrigin = 'shop';
  let shopDetailDocKeyHandler = null;
  const freeTimeoutHost = options && options.timers
    && typeof options.timers.setTimeout === 'function' && typeof options.timers.clearTimeout === 'function'
    ? options.timers
    : null;
  let freeRefreshTimer = null;

  function findDescendantsByClass(rootEl, cls, out = []) {
    if (!rootEl) return out;
    if (rootEl.classList && rootEl.classList.contains(cls)) out.push(rootEl);
    for (const child of rootEl.children || []) findDescendantsByClass(child, cls, out);
    return out;
  }

  function collectFocusables(rootEl) {
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (node.tagName === 'BUTTON' && !node.disabled) out.push(node);
      for (const child of node.children || []) walk(child);
    };
    walk(rootEl);
    return out;
  }

  function containsNode(rootEl, node) {
    let current = node;
    while (current) {
      if (current === rootEl) return true;
      current = current.parentNode;
    }
    return false;
  }

  const chapterButtons = /** @type {Record<string, any>} */ ({});
  const chapterSections = /** @type {Record<string, any>} */ ({});
  const tabButtons = /** @type {Record<string, any>} */ ({});
  const panels = /** @type {Record<string, any>} */ ({});
  const chapterNodeRefs = /** @type {Record<string, { node: any, level: any, index: number }[]>} */ ({});
  const nodeByKey = new Map();

  function hideTip() {
    if (tip) {
      tip.textContent = '';
      tip.classList.add('hidden');
    }
  }
  let tip = null;
  function showTip(level, stars, star, stateLabel) {
    if (!tip) return;
    const diffLabel = difficultyLabelOf(manifests, level);
    const variantText = variantTextOf(manifests, level);
    const alias = starAliasOf(star);
    tip.textContent =
      `${star.label}${alias ? `（${alias}）` : ''} · 星等 ${star.mag.toFixed(2)} · ` +
      `${level.key}「${level.name}」· ${stateLabel} · ${diffLabel} · ${variantText} · 最高 ${stars}★`;
    tip.classList.remove('hidden');
  }

  function applyTab() {
    for (const def of STAR_TABS) {
      const btn = tabButtons[def.key];
      if (btn) {
        const on = def.key === activeTab;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
      }
      const panel = panels[def.key];
      if (panel) panel.classList.toggle('hidden', def.key !== activeTab);
    }
    if (panels.leaderboard) panels.leaderboard.classList.toggle('hidden', activeTab !== 'leaderboard');
    if (els.starShopEntry) {
      const onShop = activeTab === 'shop';
      els.starShopEntry.classList.toggle('is-active', onShop);
      els.starShopEntry.setAttribute('aria-pressed', String(onShop));
    }
    if (els.starLeaderboardEntry) {
      const onLeaderboard = activeTab === 'leaderboard';
      els.starLeaderboardEntry.classList.toggle('is-active', onLeaderboard);
      els.starLeaderboardEntry.setAttribute('aria-pressed', String(onLeaderboard));
    }
    root.dataset.tab = activeTab;
    if (els.levelsView && els.levelsView.dataset) els.levelsView.dataset.tab = activeTab;
  }

  /** 无历史记录的页签激活（返回/恢复页签用）。 */
  function activateTab(next) {
    if (!STAR_VIEWS.some((tab) => tab.key === next)) return;
    activeTab = next;
    hideDetail();
    hideShopDetail(false);
    hideTip();
    applyTab();
    if (activeTab === 'trail' && isWide) ensureContext();
    if (activeTab === 'codex') {
      ensureCodexSamples();
      ensureShopThumbArt();
    }
    if (activeTab === 'shop') ensureShopThumbArt();
    if (activeTab === 'leaderboard') {
      renderLeaderboardPanel();
      void refreshLeaderboard();
      startLeaderboardPolling();
    } else {
      stopLeaderboardPolling();
    }
  }

  function setActiveTab(next) {
    if (!STAR_VIEWS.some((tab) => tab.key === next)) return;
    if (activeTab === next) return;
    const prev = activeTab;
    activateTab(next);
    if (onTabChange) onTabChange(prev, next);
  }

  const chapterInfos = manifests.levels.chapters.map((chapter) => {
    const chapterLevels = state.levels.filter((level) => level.chapter === chapter.key);
    const chapterStars = chapterLevels.reduce((sum, level) => sum + state.starsByKey[level.key], 0);
    const litCount = chapterLevels.filter((level) => state.starsByKey[level.key] > 0).length;
    const firstLevel = chapterLevels[0];
    const firstIndex = firstLevel ? globalIndex.get(firstLevel.key) : 0;
    const locked = Boolean(firstLevel) && !state.unlocked[firstIndex] && state.starsByKey[firstLevel.key] === 0;
    const unlockLevel = locked && firstIndex > 0 ? state.levels[firstIndex - 1].key : null;
    return { chapter, chapterLevels, chapterStars, litCount, locked, unlockLevel };
  });
  let mapMeta = null;

  function applyChapter() {
    for (const chapter of manifests.levels.chapters) {
      const btn = chapterButtons[chapter.key];
      const section = chapterSections[chapter.key];
      const on = chapter.key === activeChapterKey;
      if (btn) {
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', String(on));
      }
      if (section) section.classList.toggle('hidden', !on);
    }
    const info = chapterInfos.find((ci) => ci.chapter.key === activeChapterKey);
    if (mapMeta && info) {
      mapMeta.innerHTML =
        `<b>${esc(info.chapter.name)}</b>` +
        `<span>已通关 ${info.litCount}/${info.chapterLevels.length} 关</span>`;
    }
  }

  function switchChapter(offset) {
    const keys = manifests.levels.chapters.map((chapter) => chapter.key);
    const at = keys.indexOf(activeChapterKey);
    if (at < 0) return;
    const nextKey = keys[(at + offset + keys.length) % keys.length];
    if (nextKey === activeChapterKey) return;
    activeChapterKey = nextKey;
    selectedDetailKey = null;
    hideDetail();
    hideTip();
    applyChapter();
    if (isWide) ensureContext();
    const btn = chapterButtons[nextKey];
    if (btn && typeof btn.focus === 'function') btn.focus();
  }

  /** @param {any} event */
  function handleArrow(event) {
    if (!event || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return false;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    switchChapter(event.key === 'ArrowRight' ? 1 : -1);
    return true;
  }

  // 外壳：左侧导航栏（平板/宽屏）/ 底部 5 页签（手机），沿用既有 tablist 状态机与键盘方向键
  const rail = doc.createElement('aside');
  rail.className = 'vb-rail';
  rail.setAttribute('aria-label', '星图导航');
  const brand = doc.createElement('div');
  brand.className = 'vb-brand';
  brand.innerHTML = `<span class="vb-brand-mark">${vbIcon('sparkle')}</span><span>星图</span>`;
  rail.appendChild(brand);

  const tabsWrap = doc.createElement('div');
  tabsWrap.className = 'sm-tabs';
  tabsWrap.setAttribute('role', 'tablist');
  tabsWrap.setAttribute('aria-label', '星图页面');
  rail.appendChild(tabsWrap);

  for (const def of STAR_TABS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'sm-tab';
    btn.id = def.tabId;
    btn.dataset.tab = def.key;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-controls', def.panelId);
    btn.setAttribute('aria-selected', 'false');
    btn.setAttribute('aria-label', def.label + '页签');
    btn.setAttribute('tabindex', '0');
    btn.innerHTML = vbIcon(def.icon) + `<span>${esc(def.label)}</span>`;
    btn.addEventListener('click', () => setActiveTab(def.key));
    btn.addEventListener('keydown', (event) => {
      if (!event) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End') {
        const at = STAR_TABS.findIndex((tab) => tab.key === def.key);
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const nextAt = event.key === 'Home' ? 0
          : event.key === 'End' ? STAR_TABS.length - 1
            : (at + (forward ? 1 : -1) + STAR_TABS.length) % STAR_TABS.length;
        const nextDef = STAR_TABS[nextAt];
        if (typeof event.preventDefault === 'function') event.preventDefault();
        setActiveTab(nextDef.key);
        const nextBtn = tabButtons[nextDef.key];
        if (nextBtn && typeof nextBtn.focus === 'function') nextBtn.focus();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        setActiveTab(def.key);
      }
    });
    tabButtons[def.key] = btn;
    tabsWrap.appendChild(btn);
  }
  const railFoot = doc.createElement('div');
  railFoot.className = 'vb-rail-foot';
  railFoot.setAttribute('aria-hidden', 'true');
  railFoot.innerHTML = 'STAR<br>ATLAS';
  rail.appendChild(railFoot);
  root.appendChild(rail);

  const panelsWrap = doc.createElement('div');
  panelsWrap.className = 'sm-panels';
  root.appendChild(panelsWrap);

  const trailPanel = doc.createElement('div');
  trailPanel.className = 'sm-panel sm-panel-trail';
  trailPanel.id = 'smPanelTrail';
  trailPanel.setAttribute('role', 'tabpanel');
  trailPanel.setAttribute('aria-labelledby', 'smTabTrail');
  panels.trail = trailPanel;
  panelsWrap.appendChild(trailPanel);

  const mapCard = doc.createElement('div');
  mapCard.className = 'vb-map-card';
  trailPanel.appendChild(mapCard);
  const mapHead = doc.createElement('div');
  mapHead.className = 'vb-map-head';
  const chapterTabs = doc.createElement('div');
  chapterTabs.className = 'sm-chapter-tabs';
  chapterTabs.setAttribute('role', 'group');
  chapterTabs.setAttribute('aria-label', '章节切换');
  mapHead.appendChild(chapterTabs);
  mapMeta = doc.createElement('div');
  mapMeta.className = 'vb-map-meta';
  mapHead.appendChild(mapMeta);
  mapCard.appendChild(mapHead);

  for (const { chapter, chapterLevels, chapterStars, litCount, locked, unlockLevel } of chapterInfos) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'sm-chapter-tab' + (chapter.key === defaultChapter ? ' is-current-chapter' : '') + (locked ? ' is-locked' : '');
    btn.dataset.chapter = chapter.key;
    btn.dataset.locked = String(locked);
    btn.setAttribute('aria-pressed', 'false');
    const glyph = chapter.constellation && chapter.constellation.glyph ? chapter.constellation.glyph : '';
    const latin = chapter.constellation ? chapter.constellation.latin : '';
    btn.setAttribute('aria-label', locked
      ? `${chapter.name}（${latin}），未解锁，通关 ${unlockLevel} 解锁`
      : `${chapter.name}（${latin}），已通关 ${litCount}/${chapterLevels.length} 关`);
    const currentBadge = chapter.key === defaultChapter ? '<span class="sm-ct-badge ct-now">当前</span>' : '';
    const metaHtml = locked
      ? `<span class="ct-meta-long">${vbIcon('lock', 'ct-lock')}通关 ${esc(unlockLevel)} 解锁</span><span class="ct-meta-short">通关 ${esc(unlockLevel)}</span>`
      : `<span class="ct-meta-long">已通关 ${litCount}/${chapterLevels.length} 关</span><span class="ct-meta-short">已通关 ${litCount}/${chapterLevels.length}</span>`;
    btn.innerHTML =
      `<span class="sm-ct-glyph ct-glyph" aria-hidden="true">${esc(glyph)}</span>` +
      `<span class="sm-ct-body ct-body"><b class="sm-ct-name">${esc(chapter.name)}</b><small class="sm-ct-meta">${metaHtml}</small></span>` +
      currentBadge;
    btn.addEventListener('click', () => {
      if (activeChapterKey === chapter.key) return;
      activeChapterKey = chapter.key;
      selectedDetailKey = null;
      hideDetail();
      hideTip();
      applyChapter();
      if (isWide) ensureContext();
    });
    btn.addEventListener('keydown', (event) => handleArrow(event));
    chapterButtons[chapter.key] = btn;
    chapterTabs.appendChild(btn);
  }

  for (const { chapter, chapterLevels } of chapterInfos) {
    const constellation = chapter.constellation;
    const nodeStates = chapterLevels.map((level) => {
      const index = /** @type {number} */ (globalIndex.get(level.key));
      const stars = state.starsByKey[level.key];
      return stars > 0 ? 'cleared' : state.unlocked[index] ? 'open' : 'locked';
    });
    const section = doc.createElement('section');
    section.className = 'sm-chapter' + (chapter.key === activeChapterKey ? '' : ' hidden');
    section.dataset.chapter = chapter.key;
    section.dataset.zodiac = String(constellation.zodiac);
    section.setAttribute('aria-label', chapter.name);

    const stage = doc.createElement('div');
    stage.className = 'sm-stage';
    const bg = doc.createElement('div');
    bg.className = 'sm-bg';
    bg.setAttribute('aria-hidden', 'true');
    bg.innerHTML = mapBgHtml(chapter);
    stage.appendChild(bg);

    const plot = doc.createElement('div');
    plot.className = 'sm-plot';
    plot.innerHTML =
      zodiacFigureSvg(chapter) +
      constellationLinesHtml(constellation, chapterLevels, nodeStates, primaryNextKey) +
      constellationLabelsHtml(constellation, chapterLevels, nodeStates, primaryNextKey, isPhone, plotPx, labelScale, avoidFixedLabels);
    plot.addEventListener('click', (event) => {
      const target = event && event.target;
      if (!target || typeof target.closest !== 'function') return;
      const label = target.closest('.map-label');
      if (!label || !label.dataset || !label.dataset.levelKey) return;
      const key = label.dataset.levelKey;
      const idx = globalIndex.get(key);
      if (idx === undefined) return;
      openDetail(state.levels[idx], idx, nodeByKey.get(key) || null);
    });
    stage.appendChild(plot);
    const watermark = doc.createElement('span');
    watermark.className = 'sm-watermark';
    watermark.setAttribute('aria-hidden', 'true');
    watermark.textContent = constellation.latin || '';
    stage.appendChild(watermark);
    section.appendChild(stage);

    const refs = chapterNodeRefs[chapter.key] = [];
    for (let i = 0; i < chapterLevels.length; i += 1) {
      const level = chapterLevels[i];
      const star = constellation.stars[level.order - 1];
      const index = /** @type {number} */ (globalIndex.get(level.key));
      const stars = state.starsByKey[level.key];
      const unlocked = state.unlocked[index];
      const cleared = stars > 0;
      const playable = unlocked || cleared;
      const nodeState = nodeStates[i];
      const stateLabel = nodeState === 'locked' ? '未解锁' : nodeState === 'cleared' ? '已通关' : '可挑战';
      const diffLabel = difficultyLabelOf(manifests, level);
      const variantText = variantTextOf(manifests, level);
      const isNext = level.key === primaryNextKey && nodeState === 'open';
      const core = starCoreInfo(star.mag);

      const node = doc.createElement('button');
      node.type = 'button';
      node.className = 'level-node sm-node is-' + nodeState + ' tier-' + core.tier + (isNext ? ' is-next' : '');
      node.dataset.levelKey = level.key;
      node.dataset.chapter = chapter.key;
      node.dataset.state = nodeState;
      node.dataset.stars = String(stars);
      node.dataset.starId = star.id;
      node.dataset.mag = String(star.mag);
      node.dataset.target = String(isNext);
      node.setAttribute('aria-label',
        `第 ${level.key} 关「${level.name}」· ${star.label}（${star.name}，星等 ${star.mag.toFixed(2)}），${stateLabel}${stars > 0 ? '，' + stars + ' 星' : ''}，${diffLabel}难度，${variantText}，点按查看详情`);
      node.setAttribute('aria-haspopup', 'dialog');
      if (!playable) node.setAttribute('aria-disabled', 'true');
      node.style.setProperty('--sm-x', String(star.x));
      node.style.setProperty('--sm-y', String(star.y));
      node.style.setProperty('--core', `${core.base}px`);
      // 已通关星缓慢闪烁按关卡错开相位，避免整片同步呼吸
      if (cleared) node.style.setProperty('--sm-tw-delay', `${(-(index * 1.3 % 5.6)).toFixed(2)}s`);

      let satHtml = '';
      for (let s = 0; s < stars; s += 1) {
        satHtml += `<i class="sm-sat node-sat sat-${s + 1}" aria-hidden="true"></i>`;
      }
      const starCjk = /[\u3400-\u9fff]/.test(star.label || '');
      node.innerHTML =
        `<span class="sm-starwrap" aria-hidden="true"><span class="sm-target-glow"></span><span class="sm-aura node-aura"></span><span class="sm-halo node-halo"></span><span class="sm-core node-core"></span><span class="sm-ring"></span>${satHtml}</span>` +
        (isNext
          ? `<span class="sm-next-tag node-tag"><span class="sm-next-prefix">下一关 · </span><span class="${starCjk ? 'star-cn' : 'star-label-latin'}">${esc(star.label || level.name)}</span></span>`
          : '');

      node.addEventListener('click', (event) => {
        let targetKey = level.key;
        let targetNode = node;
        const x = event && event.clientX;
        const y = event && event.clientY;
        if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) {
          let best = null;
          let bestD = Infinity;
          for (const ref of refs) {
            if (typeof ref.node.getBoundingClientRect !== 'function') continue;
            const r = ref.node.getBoundingClientRect();
            const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
            if (d < bestD) {
              bestD = d;
              best = ref;
            }
          }
          if (best) {
            targetKey = best.level.key;
            targetNode = best.node;
          }
        }
        const idx = globalIndex.get(targetKey);
        if (idx === undefined) return;
        openDetail(state.levels[idx], idx, targetNode);
      });
      node.addEventListener('keydown', (event) => {
        if (handleArrow(event)) return;
        if (!event || (event.key !== 'Enter' && event.key !== ' ')) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        openDetail(level, index, node);
      });
      node.addEventListener('mouseenter', () => showTip(level, stars, star, stateLabel));
      node.addEventListener('mouseleave', hideTip);
      node.addEventListener('focus', () => showTip(level, stars, star, stateLabel));
      node.addEventListener('blur', hideTip);
      plot.appendChild(node);
      refs.push({ node, level, index });
      nodeByKey.set(level.key, node);
    }

    const dock = doc.createElement('div');
    dock.className = 'vb-dock';
    if (nextLevel && nextLevel.chapter === chapter.key) {
      const brief = levelBrief(manifests, nextLevel, profile);
      const meta = [brief.diffLabel, `${brief.round} 秒`, brief.variants.length ? brief.variants.map((v) => v.label).join(' + ') : '无变体'];
      if (brief.maxMistakes !== null) meta.push(`限错 ${brief.maxMistakes}`);
      const bar = doc.createElement('div');
      bar.className = 'next-bar';
      bar.innerHTML =
        `<div class="next-info"><span class="next-kicker">${vbIcon('play')} 下一关</span>` +
        `<b class="next-title">${esc(nextLevel.key)} ${esc(nextLevel.name)}</b>` +
        `<span class="next-star">${vbIcon('star')} ${esc(brief.starLabel || '')}</span></div>` +
        `<div class="next-meta">${meta.map((m, i) => {
          const limit = brief.maxMistakes !== null && i === meta.length - 1;
          const goal = brief.variants.length > 0 && i === 2;
          return `<span class="mini-chip${limit ? ' is-limit' : goal ? ' is-goal' : ''}">${esc(m)}</span>`;
        }).join('')}</div>`;
      const ctaBtn = doc.createElement('button');
      ctaBtn.type = 'button';
      ctaBtn.className = 'next-btn sm-cta-btn primary-cta';
      ctaBtn.dataset.action = 'next-level';
      ctaBtn.dataset.nextKey = nextLevel.key;
      ctaBtn.setAttribute('aria-label', `继续第 ${nextLevel.key} 关「${nextLevel.name}」`);
      ctaBtn.innerHTML = `<span>开始挑战</span>${vbIcon('arrowRight')}`;
      ctaBtn.addEventListener('click', () => onPick(nextLevel));
      bar.appendChild(ctaBtn);
      dock.appendChild(bar);
    } else if (!nextLevel) {
      const lastLevel = state.levels[state.levels.length - 1];
      const lastIndex = state.levels.length - 1;
      const bar = doc.createElement('div');
      bar.className = 'next-bar is-complete';
      bar.innerHTML =
        `<div class="next-info"><span class="next-kicker">${vbIcon('star')} 星图</span>` +
        `<b class="next-title">星图全通</b></div>`;
      const replayBtn = doc.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'next-btn sm-cta-btn primary-cta';
      replayBtn.dataset.action = 'replay-last';
      replayBtn.innerHTML = `<span>重玩 ${esc(lastLevel.key)} ${esc(lastLevel.name)}</span>${vbIcon('arrowRight')}`;
      replayBtn.setAttribute('aria-label', `重玩 ${lastLevel.key} ${lastLevel.name}`);
      replayBtn.addEventListener('click', () => openDetail(lastLevel, lastIndex, replayBtn));
      bar.appendChild(replayBtn);
      dock.appendChild(bar);
    } else {
      const info = chapterInfos.find((ci) => ci.chapter.key === chapter.key);
      const bar = doc.createElement('div');
      bar.className = 'next-bar is-quiet';
      bar.innerHTML =
        `<div class="next-info"><span class="next-kicker">${vbIcon('star')} ${esc(chapter.name)}</span>` +
        `<b class="next-title">已通关 ${info.litCount}/${info.chapterLevels.length} 关</b></div>`;
      const ghost = doc.createElement('button');
      ghost.type = 'button';
      ghost.className = 'next-btn is-ghost';
      ghost.dataset.action = 'goto-current';
      ghost.innerHTML = `<span>当前进度 ${esc(nextLevel.key)} ${esc(nextLevel.name)}</span>${vbIcon('arrowRight')}`;
      ghost.setAttribute('aria-label', `回到当前进度第 ${nextLevel.key} 关「${nextLevel.name}」`);
      ghost.addEventListener('click', () => {
        const targetChapter = nextLevel.chapter;
        activeChapterKey = targetChapter;
        selectedDetailKey = null;
        hideDetail();
        applyChapter();
        if (isWide) ensureContext();
        const targetTab = chapterButtons[targetChapter];
        if (targetTab && typeof targetTab.focus === 'function') targetTab.focus();
      });
      bar.appendChild(ghost);
      dock.appendChild(bar);
    }
    section.appendChild(dock);
    chapterSections[chapter.key] = section;
    mapCard.appendChild(section);
  }

  const achPanel = doc.createElement('div');
  achPanel.className = 'sm-panel sm-panel-ach hidden';
  achPanel.id = 'smPanelAchievements';
  achPanel.setAttribute('role', 'tabpanel');
  achPanel.setAttribute('aria-labelledby', 'smTabAchievements');
  panels.achievements = achPanel;
  panelsWrap.appendChild(achPanel);
  const achMount = doc.createElement('div');
  achMount.className = 'sm-ach-mount';
  achMount.id = 'starAchievements';
  achPanel.appendChild(achMount);
  renderAchievementsWall(achMount, manifests, profile);

  const codexPanel = doc.createElement('div');
  codexPanel.className = 'sm-panel sm-panel-codex hidden';
  codexPanel.id = 'smPanelCodex';
  codexPanel.setAttribute('role', 'tabpanel');
  codexPanel.setAttribute('aria-labelledby', 'smTabCodex');
  panels.codex = codexPanel;
  panelsWrap.appendChild(codexPanel);

  const shopPanel = doc.createElement('div');
  shopPanel.className = 'sm-panel sm-panel-shop hidden';
  shopPanel.id = 'smPanelShop';
  shopPanel.setAttribute('role', 'tabpanel');
  shopPanel.setAttribute('aria-labelledby', 'smTabShop');
  panels.shop = shopPanel;
  panelsWrap.appendChild(shopPanel);

  const variationPanel = doc.createElement('div');
  variationPanel.className = 'sm-panel sm-panel-variation hidden';
  variationPanel.id = 'smPanelVariation';
  variationPanel.setAttribute('role', 'tabpanel');
  variationPanel.setAttribute('aria-labelledby', 'smTabVariation');
  panels.variation = variationPanel;
  panelsWrap.appendChild(variationPanel);

  const leaderboardPanel = doc.createElement('div');
  leaderboardPanel.className = 'sm-panel sm-panel-leaderboard hidden';
  leaderboardPanel.id = 'smPanelLeaderboard';
  leaderboardPanel.setAttribute('role', 'region');
  leaderboardPanel.setAttribute('aria-labelledby', 'starLeaderboardEntry');
  panels.leaderboard = leaderboardPanel;
  panelsWrap.appendChild(leaderboardPanel);

  const loadLeaderboard = options && typeof options.loadLeaderboard === 'function' ? options.loadLeaderboard : null;
  const loadLocalLeaderboard = options && typeof options.loadLocalLeaderboard === 'function' ? options.loadLocalLeaderboard : null;
  function readLocalLeaderboard() {
    if (!loadLocalLeaderboard) return null;
    try {
      const snapshot = loadLocalLeaderboard();
      if (!snapshot || typeof snapshot !== 'object' || !snapshot.boards || typeof snapshot.boards !== 'object') return null;
      return {
        boards: snapshot.boards,
        totals: snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {},
        myRanks: null,
        source: 'local',
      };
    } catch {
      return null;
    }
  }
  let leaderboardData = readLocalLeaderboard();
  let leaderboardBoard = 'freeplay';
  let leaderboardLoading = false;
  let leaderboardError = false;
  let leaderboardPollTimer = null;
  let leaderboardRequestSeq = 0;
  const optionTimers = options && options.timers && typeof options.timers.setInterval === 'function' && typeof options.timers.clearInterval === 'function'
    ? options.timers
    : null;
  const intervalHost = optionTimers
    || (win && typeof win.setInterval === 'function' ? win : null)
    || (typeof globalThis !== 'undefined' && typeof globalThis.setInterval === 'function' ? globalThis : null);

  function renderLeaderboardPanel() {
    leaderboardPanel.innerHTML = renderLeaderboardHtml(
      manifests,
      { board: leaderboardBoard, loading: leaderboardLoading, error: leaderboardError },
      leaderboardData,
    );
  }

  function stopLeaderboardPolling() {
    if (leaderboardPollTimer !== null && intervalHost) intervalHost.clearInterval(leaderboardPollTimer);
    leaderboardPollTimer = null;
  }

  function leaderboardVisible() {
    if (activeTab !== 'leaderboard') return false;
    if (doc.hidden === true) return false;
    if (els.levelsView && els.levelsView.classList && els.levelsView.classList.contains('hidden')) return false;
    return true;
  }

  async function refreshLeaderboard() {
    if (!loadLeaderboard) {
      leaderboardError = true;
      if (!leaderboardData || leaderboardData.source === 'local') {
        const local = readLocalLeaderboard();
        if (local) leaderboardData = local;
      }
      renderLeaderboardPanel();
      return false;
    }
    const seq = ++leaderboardRequestSeq;
    if (!leaderboardData) {
      leaderboardLoading = true;
      renderLeaderboardPanel();
    }
    let result = null;
    try {
      result = await loadLeaderboard();
    } catch {
      result = null;
    }
    if (seq !== leaderboardRequestSeq) return false;
    leaderboardLoading = false;
    if (result && result.ok) {
      leaderboardData = { boards: result.boards, totals: result.totals, myRanks: result.myRanks || null, source: 'server' };
      leaderboardError = false;
    } else {
      leaderboardError = true;
      if (!leaderboardData || leaderboardData.source === 'local') {
        const local = readLocalLeaderboard();
        if (local) leaderboardData = local;
      }
    }
    renderLeaderboardPanel();
    return Boolean(result && result.ok);
  }

  function startLeaderboardPolling() {
    stopLeaderboardPolling();
    if (!intervalHost) return;
    leaderboardPollTimer = intervalHost.setInterval(() => {
      if (leaderboardVisible()) void refreshLeaderboard();
    }, LEADERBOARD_POLL_MS);
  }

  leaderboardPanel.addEventListener('click', (event) => {
    const target = event && event.target;
    const btn = target && typeof target.closest === 'function' ? target.closest('[data-lb-board]') : null;
    if (!btn) return;
    const next = btn.dataset ? btn.dataset.lbBoard : '';
    if (!LEADERBOARD_VIEWS.some((view) => view.key === next) || next === leaderboardBoard) return;
    leaderboardBoard = next;
    renderLeaderboardPanel();
  });

  function onStarmapVisibility() {
    if (doc && doc.hidden === true) {
      clearFreeRefreshTimer();
    } else {
      freebieNow = readFreebieNow();
      refreshFreebieViews();
      scheduleFreeRefreshTimer();
    }
    if (leaderboardVisible()) void refreshLeaderboard();
  }
  if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onStarmapVisibility);

  function codexSamplesHtml(seriesKey, series) {
    if (!series) return '';
    const from = series.bg ? series.bg.from : '#2b3360';
    const to = series.bg ? series.bg.to : '#1a2145';
    const frameAttr = series.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
    if (codexArt && hasSeriesArt(series, codexArt)) {
      const samples = sampleArts(series, codexArt, CODEX_SAMPLE_COUNT);
      const tiles = samples.map((sample) => {
        const bg = sample.bg || [from, to];
        const border = series.border ? `;border-color:${esc(series.border)}` : '';
        return '<span class="cx-sample"' + frameAttr + ' style="background:linear-gradient(160deg,' + esc(bg[0]) + ',' + esc(bg[1]) + ')' + border + '">' +
          '<span class="cx-sample-art" aria-hidden="true">' + sample.v + '</span></span>';
      }).join('');
      return tiles + '<p class="cx-sample-cap">样牌预览 · 仅展示，不可试玩</p>';
    }
    let tiles = '';
    for (let i = 0; i < CODEX_SAMPLE_COUNT; i += 1) {
      tiles += '<span class="cx-sample is-placeholder"' + frameAttr + ' style="background:linear-gradient(160deg,' + esc(from) + ',' + esc(to) + ')" aria-hidden="true"></span>';
    }
    const caption = codexFailed.has(seriesKey) ? '样牌预览加载失败，切换页签重试' : '样牌预览加载中…';
    return tiles + '<p class="cx-sample-cap">' + caption + '</p>';
  }

  function goToLevel(levelKey) {
    const index = state.levels.findIndex((level) => level.key === levelKey);
    if (index < 0) return;
    const prevTab = activeTab;
    activeTab = 'trail';
    activeChapterKey = state.levels[index].chapter;
    applyTab();
    applyChapter();
    if (prevTab !== 'trail' && onTabChange) onTabChange(prevTab, 'trail');
    openDetail(state.levels[index], index, null);
  }

  function shopItemGated(item) {
    return item.requireLevel !== null && !levelCleared(profile, item.requireLevel);
  }

  /**
   * 体验券入口（系列/奖励卡背/商店外观共用）：持有 ≥1 用体验券，无券直达商店页签；
   * 0119 里程碑卡可传自定义文案与附加类名（不改扣券与选择层流程）。
   * @param {any} parent
   * @param {{ type: string, key: string, label: string, unlockLevel?: string }} entry
   * @param {{ className?: string, heldLabel?: (held: number) => string }} [opts]
   */
  function appendTrialBtn(parent, entry, opts = {}) {
    const held = itemCount(profile ? profile.economy : null, 'trial_ticket');
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'cx-act cx-trial' + (opts.className ? ' ' + opts.className : '');
    btn.dataset.action = 'trial';
    btn.dataset.type = entry.type;
    btn.dataset.key = entry.key;
    if (held >= 1) {
      btn.textContent = opts.heldLabel ? opts.heldLabel(held) : `用体验券玩一局（持有 ${held}）`;
      btn.setAttribute('aria-label', `用体验券玩一局${entry.label}，持有 ${held} 张`);
      btn.addEventListener('click', () => {
        if (onTrialAppearance) {
          onTrialAppearance({
            type: entry.type,
            key: entry.key,
            label: entry.label,
            ...(entry.unlockLevel ? { unlockLevel: entry.unlockLevel } : {}),
          });
        }
      });
    } else {
      btn.textContent = '去商店买体验券';
      btn.setAttribute('aria-label', `去星尘商店购买外观体验券体验${entry.label}`);
      btn.addEventListener('click', () => setActiveTab('shop'));
    }
    parent.appendChild(btn);
  }

  function codexEntryIconHtml(entry) {
    if (entry.type === 'series') return '<span class="cx-series-stack" aria-hidden="true"><i></i><i></i><i></i></span>';
    if (entry.type === 'difficulty') return vbIcon('target');
    return vbIcon('shuffle');
  }

  function shopItemOwned(item) {
    return isPermanentShopGood(item) && ownsItem(profile ? profile.economy : null, item.id);
  }

  function bgmSelectable(item) {
    return shopItemOwned(item) || isFreeActive(manifests, item.id, freebieNow);
  }

  function codexShopOwned(item) {
    return !shopItemGated(item) && shopItemOwned(item);
  }

  /** 0119 解锁图鉴 B 星窗：头部概览 + 手机横向/平板宽屏竖排筛选 + 关卡解锁卡 + 里程碑合并卡 + 非券商店商品卡。 */
  function renderCodex(focusFilterKey) {
    const unlocked = unlockedItems(profile, manifests, freebieNow);
    const milestones = manifests.levels.milestones || [];
    const shopGoods = (manifests.shop || []).filter((item) => item.category !== 'ticket' && item.category !== 'skin');
    const isEntryUnlocked = (/** @type {any} */ entry) => entry.type === 'series'
      ? unlocked.series.includes(entry.key)
      : entry.type === 'difficulty'
        ? unlocked.difficulties.includes(entry.key)
        : unlocked.variants.includes(entry.key);
    const unlockedEntryCount = entries.filter(isEntryUnlocked).length;
    const counts = {
      all: entries.length + milestones.length + shopGoods.length,
      difficulty: entries.filter((entry) => entry.type === 'difficulty').length,
      variant: entries.filter((entry) => entry.type === 'variant').length,
      series: entries.filter((entry) => entry.type === 'series').length + shopGoods.filter((item) => item.category === 'series').length,
      back: milestones.filter((ms) => ms.rewardBack).length + shopGoods.filter((item) => item.category === 'back').length,
    };
    const ownedCountOf = (/** @type {any[]} */ list) => list.filter(codexShopOwned).length;

    codexPanel.replaceChildren();
    const wrap = doc.createElement('div');
    wrap.className = 'sm-codex cx-wrap';

    const head = doc.createElement('div');
    head.className = 'cx-mod-head';
    const headTitle = doc.createElement('div');
    headTitle.className = 'cx-mod-title';
    const heading = doc.createElement('h2');
    heading.className = 'cx-heading';
    heading.textContent = '解锁图鉴';
    const sub = doc.createElement('p');
    sub.className = 'cx-sub';
    sub.textContent = '通关关卡，解锁新玩法与外观';
    headTitle.appendChild(heading);
    headTitle.appendChild(sub);
    const stat = doc.createElement('div');
    stat.className = 'cx-mod-stat';
    stat.setAttribute('aria-label', `已解锁关卡项 ${unlockedEntryCount} / ${entries.length}`);
    stat.textContent = `已解锁关卡项 ${unlockedEntryCount}/${entries.length}`;
    head.appendChild(headTitle);
    head.appendChild(stat);
    wrap.appendChild(head);

    const layout = doc.createElement('div');
    layout.className = 'cx-layout';
    const side = doc.createElement('aside');
    side.className = 'cx-side';
    const filterBar = doc.createElement('div');
    filterBar.className = 'cx-filter';
    filterBar.setAttribute('role', 'group');
    filterBar.setAttribute('aria-label', '解锁图鉴类目筛选');
    const filterButtons = {};
    for (const filter of CODEX_FILTERS) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'cx-filter-btn' + (filter.key === codexFilter ? ' is-active' : '');
      btn.dataset.filter = filter.key;
      btn.setAttribute('aria-pressed', String(filter.key === codexFilter));
      btn.innerHTML = `${esc(filter.label)}<small>${counts[filter.key]}</small>`;
      btn.addEventListener('click', () => {
        if (codexFilter === filter.key) return;
        codexFilter = filter.key;
        renderCodex(filter.key);
      });
      filterButtons[filter.key] = btn;
      filterBar.appendChild(btn);
    }
    side.appendChild(filterBar);
    const main = doc.createElement('div');
    main.className = 'cx-main';
    let sectionCount = 0;

    const ladderEntries = entries.filter((entry) => codexFilter === 'all' || codexFilter === entry.type);
    if (ladderEntries.length > 0) {
      sectionCount += 1;
      const section = doc.createElement('section');
      section.className = 'cx-section';
      const unlockTitle = doc.createElement('h3');
      unlockTitle.className = 'cx-group-title';
      unlockTitle.textContent = '关卡解锁';
      section.appendChild(unlockTitle);

      const ladder = doc.createElement('ol');
      ladder.className = 'cx-ladder cx-grid';
      ladder.setAttribute('aria-label', '关卡解锁');
      for (const entry of ladderEntries) {
        const entryUnlocked = isEntryUnlocked(entry);
        const typeLabel = entry.type === 'series' ? '系列' : entry.type === 'difficulty' ? '难度' : '变体';
        const content = unlockCardContent(manifests, entry);
        const item = doc.createElement('li');
        item.className = 'cx-item cx-card ' + (entryUnlocked ? 'is-unlocked' : 'is-locked');
        item.dataset.type = entry.type;
        item.dataset.key = entry.key;
        item.dataset.unlockLevel = entry.unlockLevel;
        item.dataset.unlocked = String(entryUnlocked);
        if (!entryUnlocked) item.setAttribute('aria-disabled', 'true');
        item.setAttribute('aria-label',
          entry.label + '，' + typeLabel + '，通关 ' + entry.unlockLevel + ' 解锁' +
          (entryUnlocked ? '，已解锁' : '，未解锁'));
        item.innerHTML =
          '<div class="cx-head cx-top">' +
          '<span class="cx-ico" aria-hidden="true">' + codexEntryIconHtml(entry) + '</span>' +
          '<div class="cx-title"><b class="cx-name">' + esc(entry.label) + '</b>' +
          '<span class="cx-tag">' + typeLabel + '</span></div>' +
          '</div>' +
          '<p class="cx-desc">' + esc(content.desc) + '</p>';
        if (!entryUnlocked && entry.type === 'series') {
          const sampleBox = doc.createElement('div');
          sampleBox.className = 'cx-samples';
          sampleBox.dataset.series = entry.key;
          sampleBox.setAttribute('role', 'group');
          sampleBox.setAttribute('aria-label', entry.label + '样牌预览，共 ' + CODEX_SAMPLE_COUNT + ' 张，仅展示不可试玩');
          sampleBox.innerHTML = codexSamplesHtml(entry.key, manifests.series[entry.key]);
          item.appendChild(sampleBox);
        }
        const foot = doc.createElement('div');
        foot.className = 'cx-foot';
        foot.innerHTML = entryUnlocked
          ? `<span class="cx-state is-gold">${vbIcon('check')}已解锁</span>`
          : `<span class="cx-state is-violet">${vbIcon('lock')}通关 ${esc(entry.unlockLevel)} 解锁</span>`;
        if (entryUnlocked) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'cx-try';
          btn.dataset.action = 'try';
          btn.dataset.type = entry.type;
          btn.dataset.key = entry.key;
          btn.setAttribute('aria-label', '去试试' + entry.label);
          btn.textContent = '去试试 →';
          btn.addEventListener('click', () => {
            if (onTryUnlock) onTryUnlock(entry);
          });
          foot.appendChild(btn);
        } else {
          const goBtn = doc.createElement('button');
          goBtn.type = 'button';
          goBtn.className = 'cx-act cx-go-level';
          goBtn.dataset.action = 'go-level';
          goBtn.dataset.level = entry.unlockLevel;
          goBtn.setAttribute('aria-label', '去第 ' + entry.unlockLevel + ' 关');
          goBtn.textContent = '去关卡 →';
          goBtn.addEventListener('click', () => goToLevel(entry.unlockLevel));
          foot.appendChild(goBtn);
          if (entry.type === 'series') {
            appendTrialBtn(foot, { type: 'series', key: entry.key, label: entry.label, unlockLevel: entry.unlockLevel });
          }
        }
        item.appendChild(foot);
        ladder.appendChild(item);
      }
      section.appendChild(ladder);
      main.appendChild(section);
    }

    const visibleMilestones = codexFilter === 'back' ? milestones.filter((ms) => ms.rewardBack) : milestones;
    if ((codexFilter === 'all' || codexFilter === 'back') && visibleMilestones.length > 0) {
      sectionCount += 1;
      const achieved = visibleMilestones.filter((ms) => state.total >= ms.stars).length;
      const section = doc.createElement('section');
      section.className = 'cx-section';
      const rewardTitle = doc.createElement('h3');
      rewardTitle.className = 'cx-group-title';
      rewardTitle.textContent = `里程碑奖励 ${achieved}/${visibleMilestones.length}`;
      section.appendChild(rewardTitle);
      const rewardList = doc.createElement('ul');
      rewardList.className = 'cx-reward-list';
      rewardList.setAttribute('aria-label', '里程碑奖励');
      for (const ms of visibleMilestones) {
        const done = state.total >= ms.stars;
        const isNext = !done && milestone.next && milestone.next.stars === ms.stars;
        const cls = done ? 'is-done' : isNext ? 'is-next' : 'is-future';
        const back = ms.rewardBack && manifests.backs ? manifests.backs[ms.rewardBack] : null;
        const backName = back ? back.name : ms.rewardBack;
        const rewardText = back ? `奖励卡背「${esc(backName)}」` : '称号';
        const stateCls = done ? 'is-gold' : isNext ? 'is-cyan' : 'is-violet';
        const stateHtml = done
          ? `${vbIcon('check')}已达成`
          : isNext
            ? `还差 ${ms.stars - state.total} ★`
            : `累计 ${ms.stars} ★`;
        const item = doc.createElement('li');
        item.className = `cx-reward cx-ms-card ${cls}`;
        item.dataset.type = 'milestone';
        item.dataset.key = ms.title;
        item.dataset.stars = String(ms.stars);
        item.dataset.back = ms.rewardBack || '';
        item.dataset.unlocked = String(done);
        item.innerHTML =
          '<div class="cx-ms-top">' +
          `<span class="cx-ms-star"><b>${ms.stars}</b>★</span>` +
          `<span class="cx-state ${stateCls}">${stateHtml}</span>` +
          '</div>' +
          '<div class="cx-ms-body"><div class="cx-ms-info">' +
          `<b class="cx-ms-name">${esc(ms.name)}</b>` +
          `<span class="cx-ms-reward">${rewardText}</span></div>` +
          (back && back.svg ? `<span class="cx-ms-thumb" aria-hidden="true">${inlineSvg(staticBackSvg(back.svg))}</span>` : '') +
          '</div>';
        if (!done && back) {
          appendTrialBtn(item, { type: 'back', key: ms.rewardBack, label: backName }, {
            className: 'cx-ms-trial',
            heldLabel: (held) => `体验券体验 · 持有 ${held}`,
          });
        }
        rewardList.appendChild(item);
      }
      section.appendChild(rewardList);
      main.appendChild(section);
    }

    const shopItems = shopGoods.filter((item) => codexFilter === 'all' || item.category === codexFilter);
    if (shopItems.length > 0) {
      sectionCount += 1;
      const section = doc.createElement('section');
      section.className = 'cx-section';
      const shopTitle = doc.createElement('h3');
      shopTitle.className = 'cx-group-title';
      shopTitle.textContent = `商店商品 ${ownedCountOf(shopItems)}/${shopItems.length} 已拥有`;
      section.appendChild(shopTitle);
      const shopList = doc.createElement('ul');
      shopList.className = 'cx-shop-list cx-grid';
      shopList.setAttribute('aria-label', '商店商品');
      for (const item of shopItems) {
        const gated = shopItemGated(item);
        const owned = codexShopOwned(item);
        const free = freeDisplay(manifests, profile, item.id, freebieNow);
        const li = doc.createElement('li');
        li.className = 'cx-shop-item cx-card ' + (gated ? 'is-locked' : owned ? 'is-owned' : 'is-unlocked');
        li.dataset.id = item.id;
        li.dataset.category = item.category;
        li.dataset.requireLevel = item.requireLevel === null ? '' : item.requireLevel;
        li.dataset.available = String(item.available);
        li.dataset.unlocked = String(!gated);
        li.dataset.owned = String(owned);
        if (free) li.dataset.free = 'true';
        const openBtn = doc.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'cx-head cx-top shop-open';
        openBtn.dataset.action = 'open';
        openBtn.setAttribute('aria-label', `查看「${item.name}」详情`);
        openBtn.setAttribute('aria-haspopup', 'dialog');
        openBtn.innerHTML = codexShopOpenHtml(manifests, item, codexArt);
        openBtn.addEventListener('click', () => openShopDetail(item, openBtn));
        li.appendChild(openBtn);
        const foot = doc.createElement('div');
        foot.className = 'cx-foot';
        const priceHtml = `<span class="cx-price"><span class="cx-emoji" aria-hidden="true">${STARDUST_ICON}</span> ${item.price} 星尘</span>`;
        if (gated) {
          foot.innerHTML = priceHtml +
            `<span class="cx-state is-violet">${vbIcon('lock')}通关 ${esc(item.requireLevel)} 后开放购买</span>`;
          const goBtn = doc.createElement('button');
          goBtn.type = 'button';
          goBtn.className = 'cx-act cx-go-level';
          goBtn.dataset.action = 'go-level';
          goBtn.dataset.level = item.requireLevel;
          goBtn.setAttribute('aria-label', '去第 ' + item.requireLevel + ' 关');
          goBtn.textContent = '去关卡 →';
          goBtn.addEventListener('click', () => goToLevel(item.requireLevel));
          foot.appendChild(goBtn);
        } else if (owned) {
          foot.innerHTML = priceHtml + `<span class="cx-state is-gold">${vbIcon('check')}已拥有</span>`;
        } else if (item.available) {
          foot.innerHTML = priceHtml + (free
            ? `<span class="cx-state is-cyan cx-free-state" title="${esc(free.hint)}">限免中</span>`
            : '');
          const goShop = doc.createElement('button');
          goShop.type = 'button';
          goShop.className = 'cx-act cx-go-shop';
          goShop.dataset.action = 'go-shop';
          goShop.dataset.id = item.id;
          goShop.setAttribute('aria-label', `去星尘商店购买${item.name}`);
          goShop.textContent = '去商店 →';
          goShop.addEventListener('click', () => setActiveTab('shop'));
          foot.appendChild(goShop);
        } else {
          foot.innerHTML = priceHtml + `<span class="cx-state is-muted">${vbIcon('clock')}即将上架</span>`;
        }
        if (!owned && item.available && item.target && (item.category === 'series' || item.category === 'back')
          && !isFreeActive(manifests, item.id, freebieNow)) {
          appendTrialBtn(foot, { type: item.category, key: item.target, label: item.name });
        }
        li.appendChild(foot);
        shopList.appendChild(li);
      }
      section.appendChild(shopList);
      main.appendChild(section);
    }

    if (sectionCount === 0) {
      const empty = doc.createElement('p');
      empty.className = 'cx-empty';
      empty.textContent = '这个分类暂时没有内容';
      main.appendChild(empty);
    }
    layout.appendChild(side);
    layout.appendChild(main);
    wrap.appendChild(layout);
    codexPanel.appendChild(wrap);
    const focusBtn = focusFilterKey ? filterButtons[focusFilterKey] : null;
    if (focusBtn && typeof focusBtn.focus === 'function') focusBtn.focus();
  }

  function shopCardState(item, owned) {
    const stardust = profileStardust(profile);
    if (item.category === 'ticket') {
      if (item.effect === 'trial' && !hasLockedAppearance(manifests, profile, freebieNow)) {
        return { label: '暂无可体验外观', disabled: true, state: 'no-trial' };
      }
      if (stardust < item.price) return { label: '星尘不足', disabled: true, state: 'insufficient' };
      return item.available
        ? { label: '购买', disabled: false, state: 'buy' }
        : { label: '即将上架', disabled: true, state: 'soon' };
    }
    if (isPermanentShopGood(item)) {
      if (owned) return { label: '已拥有', disabled: true, state: 'owned' };
      if (stardust < item.price) return { label: '星尘不足', disabled: true, state: 'insufficient' };
      return { label: '购买', disabled: false, state: 'buy' };
    }
    // 未上架占位（或尚无购买流程的类别如 bgm）保持禁用
    return item.available
      ? { label: '购买', disabled: true, state: 'unavailable' }
      : { label: '即将上架', disabled: true, state: 'soon' };
  }

  function shopDetailState(item) {
    if (shopItemGated(item)) {
      return { label: `通关 ${item.requireLevel} 后开放购买`, disabled: true, state: 'locked' };
    }
    const view = shopCardState(item, shopItemOwned(item));
    if (view.state === 'buy' && isPermanentShopGood(item)) {
      return { ...view, label: `花费 ${item.price} 星尘购买` };
    }
    return view;
  }

  function renderShop() {
    shopPanel.replaceChildren();
    const wrap = doc.createElement('div');
    wrap.className = 'sm-shop shop-wrap';

    const head = doc.createElement('header');
    head.className = 'shop-mod-head';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'shop-mod-title';
    const heading = doc.createElement('h2');
    heading.className = 'shop-title';
    heading.textContent = '星尘商店';
    const sub = doc.createElement('p');
    sub.className = 'shop-sub';
    sub.textContent = '通关与成就获得星尘，消费后不可退款';
    titleWrap.appendChild(heading);
    titleWrap.appendChild(sub);
    const balance = doc.createElement('div');
    balance.className = 'shop-balance';
    const currentDust = profileStardust(profile);
    balance.textContent = '星尘余额 ' + currentDust;
    balance.setAttribute('aria-label', `星尘余额 ${currentDust}`);
    head.appendChild(titleWrap);
    head.appendChild(balance);
    wrap.appendChild(head);

    const visible = (manifests.shop || []).filter((item) => item.requireLevel === null || levelCleared(profile, item.requireLevel));
    if (visible.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'shop-empty';
      empty.textContent = '暂无商品';
      wrap.appendChild(empty);
    } else {
      const groups = [
        { key: 'tickets', title: '消耗券', items: visible.filter((item) => item.category === 'ticket') },
        { key: 'skins', title: '皮肤', items: visible.filter((item) => item.category === 'skin' && item.available) },
        { key: 'appearance', title: '外观', items: visible.filter((item) => item.category !== 'ticket' && item.category !== 'skin' && item.category !== 'bgm' && item.available) },
        { key: 'bgm', title: '背景音乐', items: visible.filter((item) => item.category === 'bgm' && item.available) },
        { key: 'upcoming', title: '即将上架', items: visible.filter((item) => item.category !== 'ticket' && !item.available) },
      ];
      for (const group of groups) {
        if (group.items.length === 0) continue;
        const section = doc.createElement('section');
        section.className = 'shop-group';
        section.dataset.group = group.key;
        const groupHead = doc.createElement('div');
        groupHead.className = 'shop-group-head';
        const groupTitle = doc.createElement('h3');
        groupTitle.className = 'shop-group-title';
        groupTitle.textContent = group.title;
        groupHead.appendChild(groupTitle);
        if (group.key === 'appearance') {
          const ownedCount = group.items.filter(shopItemOwned).length;
          const count = doc.createElement('span');
          count.className = 'shop-group-count';
          count.textContent = `已拥有 ${ownedCount}/${group.items.length}`;
          groupHead.appendChild(count);
        }
        section.appendChild(groupHead);
        const list = doc.createElement('ul');
        list.className = 'shop-grid shop-grid-' + group.key;
        list.setAttribute('aria-label', group.title + '商品');
        for (const item of group.items) {
          const held = item.category === 'ticket' ? itemCount(profile ? profile.economy : null, item.id) : null;
          const owned = shopItemOwned(item);
          const free = freeDisplay(manifests, profile, item.id, freebieNow);
          const view = shopCardState(item, owned);
          const card = doc.createElement('li');
          card.className = 'shop-card' + (owned ? ' is-owned' : '')
            + (view.state === 'buy' || view.state === 'owned' ? '' : ' is-' + view.state)
            + (free ? ' is-free' : '');
          card.dataset.id = item.id;
          card.dataset.category = item.category;
          card.dataset.available = String(item.available);
          card.dataset.owned = String(owned);
          card.dataset.state = view.state;
          if (free) card.dataset.free = 'true';
          const openBtn = doc.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'shop-open';
          openBtn.dataset.action = 'open';
          openBtn.setAttribute('aria-label', `查看「${item.name}」详情`);
          openBtn.setAttribute('aria-haspopup', 'dialog');
          openBtn.innerHTML = shopCardOpenHtml(manifests, item, codexArt, held);
          openBtn.addEventListener('click', () => openShopDetail(item, openBtn));
          card.appendChild(openBtn);
          if (owned) {
            const badge = doc.createElement('span');
            badge.className = 'shop-owned-badge';
            badge.setAttribute('aria-hidden', 'true');
            badge.innerHTML = vbIcon('check');
            card.appendChild(badge);
          } else if (free) {
            const badge = doc.createElement('span');
            badge.className = 'shop-free-badge';
            badge.title = free.hint;
            badge.textContent = `限免 · 至 ${free.dateLabel}`;
            card.appendChild(badge);
          }
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'shop-buy';
          btn.dataset.action = 'buy';
          btn.disabled = view.disabled;
          btn.setAttribute('aria-disabled', String(view.disabled));
          btn.textContent = view.label;
          btn.setAttribute('aria-label', item.name + ' · ' + item.price + ' 星尘 · ' + view.label);
          if (!view.disabled) {
            let purchasePending = false;
            btn.addEventListener('click', () => {
              if (purchasePending || btn.disabled) return;
              if (isPermanentShopGood(item)) {
                openShopDetail(item, btn);
                return;
              }
              if (!onBuyItem) return;
              purchasePending = true;
              let ok = false;
              try {
                ok = Boolean(onBuyItem(item));
              } catch {
                ok = false;
              }
              if (!ok) {
                purchasePending = false;
                return;
              }
              refreshAfterShopPurchase(item);
            });
          }
          card.appendChild(btn);
          list.appendChild(card);
        }
        section.appendChild(list);
        wrap.appendChild(section);
      }
    }
    shopPanel.appendChild(wrap);
  }

  function variationUsedText(usedMs) {
    const seconds = Math.round((Number.isFinite(usedMs) ? usedMs : 0) / 100) / 10;
    return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + ' 秒';
  }

  function variationRuleSummary(record) {
    const diff = manifests.difficulties[record.difficulty];
    const diffLabel = diff && diff.label ? diff.label : record.difficulty;
    const variants = Array.isArray(record.variants)
      ? record.variants.map((key) => (manifests.variants[key] && manifests.variants[key].label) || key).join(' + ')
      : '';
    const series = manifests.series[record.series] ? manifests.series[record.series].name : record.series;
    return `${diffLabel} · ${variants} · ${series}`;
  }

  function renderVariation() {
    variationPanel.replaceChildren();
    const wrap = doc.createElement('div');
    wrap.className = 'sm-variation';
    if (!variationNow) {
      const empty = doc.createElement('p');
      empty.className = 'vn-empty';
      empty.textContent = '本周变奏暂不可用';
      wrap.appendChild(empty);
      variationPanel.appendChild(wrap);
      return;
    }
    variationPanel.dataset.weekKey = variationNow.weekKey;
    const held = itemCount(profile ? profile.economy : null, 'variation_ticket');
    const diffLabel = (manifests.difficulties[variationNow.difficulty] || {}).label || variationNow.difficulty;
    const variantNames = variationNow.variants.map((key) => (manifests.variants[key] ? manifests.variants[key].label : key));
    const variantsText = variantNames.join(' + ');
    const seriesName = manifests.series[variationNow.series] ? manifests.series[variationNow.series].name : variationNow.series;
    const titleText = `${diffLabel} · ${variantsText}`;
    const el = (/** @type {string} */ tag, /** @type {string} */ cls, /** @type {string} */ text) => {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    const modHead = el('header', 'vn-mod-head');
    const titleWrap = el('div', 'vn-mod-title');
    titleWrap.appendChild(el('h2', 'vn-mod-heading', '本周变奏'));
    titleWrap.appendChild(el('p', 'vn-mod-sub', '每周一刷新 · 使用 1 张变奏券开局'));
    modHead.appendChild(titleWrap);
    modHead.appendChild(el('span', 'vn-week', variationNow.weekKey));
    wrap.appendChild(modHead);

    const card = el('section', 'vn-card');
    card.dataset.weekKey = variationNow.weekKey;
    const hero = el('div', 'vn-hero');
    const heroMain = el('div', 'vn-hero-main');
    heroMain.appendChild(el('span', 'vn-kicker', `本周变奏 · ${variationNow.weekKey}`));
    heroMain.appendChild(el('h3', 'vn-title', titleText));
    const chips = el('div', 'vn-chips');
    const chipDefs = [
      { rule: 'difficulty', label: '难度', value: diffLabel },
      { rule: 'variant', label: '变体', value: variantsText },
      { rule: 'series', label: '系列', value: seriesName },
    ];
    for (const def of chipDefs) {
      const chipEl = el('span', 'vn-chip');
      chipEl.dataset.rule = def.rule;
      chipEl.appendChild(el('span', 'vn-chip-label', def.label));
      chipEl.appendChild(el('b', 'vn-chip-value', def.value));
      chips.appendChild(chipEl);
    }
    heroMain.appendChild(chips);

    const best = variationRecords && Object.prototype.hasOwnProperty.call(variationRecords, variationNow.weekKey)
      ? variationRecords[variationNow.weekKey]
      : null;
    const bestEl = el('p', 'vn-best');
    bestEl.appendChild(el('span', 'vn-best-label', '本周最佳：'));
    if (best && typeof best === 'object') {
      bestEl.appendChild(el('b', 'vn-best-score', `${best.score} 分`));
      bestEl.appendChild(el('span', 'vn-best-time', ` · ${variationUsedText(best.usedMs)}`));
    } else {
      bestEl.appendChild(el('span', 'vn-best-none', '暂无记录'));
    }
    heroMain.appendChild(bestEl);
    hero.appendChild(heroMain);

    const ticket = el('div', 'vn-ticket');
    const ticketHead = el('div', 'vn-ticket-head');
    ticketHead.appendChild(el('span', 'vn-ticket-label', '变奏券'));
    const ticketHeld = el('span', 'vn-ticket-held');
    ticketHeld.appendChild(el('span', 'vn-ticket-held-label', '持有'));
    ticketHeld.appendChild(el('b', 'vn-count', String(held)));
    ticketHead.appendChild(ticketHeld);
    ticket.appendChild(ticketHead);

    const actions = el('div', 'vn-actions');
    const shopBtn = el('button', '', '');
    shopBtn.type = 'button';
    shopBtn.dataset.action = 'variation-shop';
    shopBtn.addEventListener('click', () => setActiveTab('shop'));
    if (held >= 1) {
      const startBtn = el('button', 'vn-start', '开始变奏局');
      startBtn.type = 'button';
      startBtn.dataset.action = 'start-variation';
      startBtn.setAttribute('aria-label', '开始本周变奏局');
      startBtn.addEventListener('click', () => {
        if (onStartVariation) onStartVariation(variationNow);
      });
      actions.appendChild(startBtn);
      shopBtn.className = 'vn-shop';
      shopBtn.textContent = '去商店';
      shopBtn.setAttribute('aria-label', '去商店购买变奏券');
    } else {
      shopBtn.className = 'vn-shop-main';
      shopBtn.textContent = '去商店买变奏券 →';
      shopBtn.setAttribute('aria-label', '去商店买变奏券');
    }
    actions.appendChild(shopBtn);
    ticket.appendChild(actions);
    if (held < 1) ticket.appendChild(el('p', 'vn-ticket-note', '需要 1 张变奏券 · 持有 0'));
    hero.appendChild(ticket);
    card.appendChild(hero);
    wrap.appendChild(card);

    const history = el('section', 'vn-history-wrap');
    history.appendChild(el('h3', 'vn-history-title', '历史周记录'));
    const historyEntries = Object.entries(variationRecords || {})
      .filter(([weekKey, record]) => weekKey !== variationNow.weekKey && record && typeof record === 'object')
      .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    if (historyEntries.length === 0) {
      history.appendChild(el('p', 'vn-empty', '还没有历史记录'));
    } else {
      const list = el('ul', 'vn-history');
      list.setAttribute('aria-label', '历史周记录');
      for (const [weekKey, record] of historyEntries) {
        const li = el('li', 'vn-record');
        li.dataset.weekKey = weekKey;
        li.appendChild(el('span', 'vn-record-week', weekKey));
        li.appendChild(el('span', 'vn-record-rule', variationRuleSummary(record)));
        li.appendChild(el('span', 'vn-record-score', `${record.score} 分 · ${variationUsedText(record.usedMs)}`));
        list.appendChild(li);
      }
      history.appendChild(list);
    }
    wrap.appendChild(history);
    variationPanel.appendChild(wrap);
  }

  function refreshCodexAfterSamples() {
    const active = typeof doc.activeElement === 'object' && doc.activeElement ? doc.activeElement : null;
    const filterKey = active && active.dataset && active.dataset.filter === codexFilter ? codexFilter : undefined;
    renderCodex(filterKey);
  }

  function ensureCodexSamples() {
    if (!ensureSeriesArt) return;
    const unlocked = unlockedItems(profile, manifests, freebieNow);
    for (const entry of entries) {
      if (entry.type !== 'series' || unlocked.series.includes(entry.key)) continue;
      const series = manifests.series[entry.key];
      if (!series || (codexArt && hasSeriesArt(series, codexArt))) continue;
      if (codexRequested.has(entry.key)) continue;
      codexRequested.add(entry.key);
      codexFailed.delete(entry.key);
      let task;
      try {
        task = ensureSeriesArt(entry.key);
      } catch {
        codexRequested.delete(entry.key);
        codexFailed.add(entry.key);
        refreshCodexAfterSamples();
        continue;
      }
      Promise.resolve(task).then(() => {
        if (!(codexArt && hasSeriesArt(series, codexArt))) {
          codexRequested.delete(entry.key);
          codexFailed.add(entry.key);
        } else {
          codexFailed.delete(entry.key);
        }
        refreshCodexAfterSamples();
      }, () => {
        codexRequested.delete(entry.key);
        codexFailed.add(entry.key);
        refreshCodexAfterSamples();
      });
    }
  }

  const detailBackdrop = doc.createElement('div');
  detailBackdrop.className = 'sm-detail-backdrop hidden';
  detailBackdrop.id = 'starMapDetailBackdrop';
  detailBackdrop.setAttribute('aria-hidden', 'true');
  detailBackdrop.addEventListener('click', () => hideDetail(true));
  root.appendChild(detailBackdrop);

  const detail = doc.createElement('div');
  detail.className = 'sm-detail hidden';
  detail.id = 'starMapDetail';
  detail.setAttribute('role', 'dialog');
  detail.setAttribute('aria-modal', 'true');
  detail.setAttribute('aria-label', '关卡详情');
  trailPanel.appendChild(detail);

  tip = doc.createElement('div');
  tip.className = 'sm-tip hidden';
  tip.id = 'starMapTip';
  tip.setAttribute('role', 'tooltip');
  root.appendChild(tip);

  function updateBodyLock() {
    if (!body || !body.classList) return;
    const open = !detail.classList.contains('hidden') && !isWide && activeTab === 'trail';
    body.classList.toggle('star-detail-open', open);
  }

  function releaseDetailDocEsc() {
    if (detailDocKeyHandler && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('keydown', detailDocKeyHandler);
    }
    detailDocKeyHandler = null;
    if (root.__starDetailDocKeyHandler) root.__starDetailDocKeyHandler = null;
  }

  function detailEscBlocked() {
    if (els.menu && els.menu.classList && els.menu.classList.contains('hidden')) return true;
    for (const id of ['levelStartLayer', 'result', 'levelReward', 'profileCodePanel', 'profileConfirmLayer', 'profileCodeModal', 'ticketConfirmLayer', 'trialChoiceLayer', 'noticeModal']) {
      const el = typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
      if (el && el.classList && !el.classList.contains('hidden')) return true;
    }
    const summary = typeof doc.getElementById === 'function' ? doc.getElementById('starSummary') : null;
    return Boolean(summary && summary.classList && summary.classList.contains('is-open'));
  }

  function ensureDetailDocEsc() {
    if (detailDocKeyHandler || typeof doc.addEventListener !== 'function') return;
    detailDocKeyHandler = (event) => {
      if (!event || event.key !== 'Escape') return;
      if (!detail.parentNode) {
        releaseDetailDocEsc();
        return;
      }
      if (detail.classList.contains('hidden') || detailEscBlocked()) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      hideDetail(true);
    };
    doc.addEventListener('keydown', detailDocKeyHandler);
    root.__starDetailDocKeyHandler = detailDocKeyHandler;
  }

  /** @param {boolean} [restoreFocus] */
  function hideDetail(restoreFocus = false) {
    if (!detail) return;
    const trigger = detailTrigger;
    detailTrigger = null;
    if (isWide && activeTab === 'trail') {
      selectedDetailKey = null;
      showDefaultDetail();
      if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus();
      return;
    }
    selectedDetailKey = null;
    detail.classList.add('hidden');
    detail.classList.remove('is-open');
    detailBackdrop.classList.add('hidden');
    detail.innerHTML = '';
    detail.dataset.levelKey = '';
    releaseDetailDocEsc();
    updateBodyLock();
    if (historyNav) historyNav.close('levelDetail');
    if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus();
  }

  detail.addEventListener('keydown', (event) => {
    if (!event || event.key !== 'Escape') return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    hideDetail(true);
  });
  detail.addEventListener('click', (event) => {
    const target = event && event.target;
    if (!target || typeof target.closest !== 'function') return;
    const back = target.closest('.sm-detail-back-next');
    if (!back || !nextLevel) return;
    const idx = /** @type {number} */ (globalIndex.get(nextLevel.key));
    openDetail(nextLevel, idx, detail, { context: true });
  });

  function showDefaultDetail() {
    if (!isWide || activeTab !== 'trail') return;
    let level = null;
    let index = -1;
    if (selectedDetailKey) {
      const selectedIndex = globalIndex.get(selectedDetailKey);
      if (selectedIndex !== undefined && state.levels[selectedIndex] && state.levels[selectedIndex].chapter === activeChapterKey) {
        level = state.levels[selectedIndex];
        index = selectedIndex;
      }
    }
    if (!level && nextLevel) {
      level = nextLevel;
      index = /** @type {number} */ (globalIndex.get(nextLevel.key));
    }
    if (!level) {
      for (let i = state.levels.length - 1; i >= 0; i -= 1) {
        if (state.levels[i].chapter === activeChapterKey) {
          level = state.levels[i];
          index = i;
          break;
        }
      }
    }
    if (!level || index < 0) return;
    openDetail(level, index, null, { context: true });
  }

  function ensureContext() {
    if (!isWide || activeTab !== 'trail') return;
    if (detail.dataset.levelKey) return;
    showDefaultDetail();
  }

  function openDetail(level, index, trigger, opts = {}) {
    if (!detail) return;
    const isContext = Boolean(opts && opts.context);
    const detailWasHidden = detail.classList.contains('hidden') || !detail.dataset.levelKey;
    if (!isContext) selectedDetailKey = level.key;
    detailTrigger = trigger || null;
    const prev = index > 0 ? state.levels[index - 1] : null;
    const brief = levelBrief(manifests, level, profile);
    const info = brief.info;
    const levelStarValue = state.starsByKey[level.key];
    const cleared = levelStarValue > 0;
    const playable = Boolean(state.unlocked[index]) || cleared;
    const detailState = cleared ? 'cleared' : playable ? 'open' : 'locked';
    const detailStateText = cleared ? '已通关' : playable ? '可挑战' : '未解锁';
    const statePillText = cleared ? `已通关 ${levelStarValue}★` : playable ? '可挑战' : '未解锁';
    const best = bestRecordOf(profile, level.key);
    const bestScore = best && best.score !== null ? `${best.score} 分` : '—';
    const bestUsed = best && best.used !== null ? `用时 ${best.used} 秒` : '暂无记录';
    const variants = brief.variants;
    const hasShadow = variants.some((variant) => variant.key === 'shadow');
    const limitNote = brief.maxMistakes === null ? '失误只扣分' : '达到即失败';
    const glyph = info ? info.glyph : '✦';
    const chapterName = info ? info.chapterName : brief.chapterName;
    detail.dataset.levelKey = level.key;
    detail.dataset.source = playable ? 'playable' : 'locked';
    detail.dataset.state = detailState;
    detail.dataset.chapter = level.chapter;
    detail.setAttribute('aria-label', `关卡详情 · ${level.key} ${level.name}${info ? ' · ' + info.label : ''} · ${detailStateText}`);
    if (isWide) detail.removeAttribute('aria-modal');
    else detail.setAttribute('aria-modal', 'true');

    const rewardLines = [];
    const rewardDone = cleared ? '已解锁 · ' : '';
    if (brief.nextLevel) rewardLines.push(['下一关', `${rewardDone}${brief.nextLevel.key} ${brief.nextLevel.name}`]);
    if (brief.unlocks.length > 0) rewardLines.push(['解锁', `${rewardDone}${brief.unlocks.map((entry) => entry.label).join('、')}`]);
    if (brief.backs.length > 0) rewardLines.push(['星图', `${rewardDone}${chapterName.replace('座', '')}专属牌背`]);
    if (milestone.next) rewardLines.push(['里程碑', `${milestone.next.name} · 还差 ${milestone.remaining} ★`]);
    else rewardLines.push(['里程碑', '全部达成']);

    const variantHtml = variants.length > 0
      ? `<div class="detail-row sm-detail-variants"><span class="row-label">变体</span><div class="detail-variants">` +
        variants.map((variant) => `<p><b>${esc(variant.label)}</b><span>${esc(variant.desc)}</span></p>`).join('') +
        '</div></div>'
      : '';
    const rewardHtml = `<div class="detail-row sm-detail-rewards"><span class="row-label">本关奖励</span><div class="reward-list">` +
      rewardLines.map(([keyLabel, value]) => `<p><span>${esc(keyLabel)}</span><b>${esc(value)}</b></p>`).join('') +
      '</div></div>';
    const lockedHtml = detailState === 'locked' && prev
      ? `<p class="sm-detail-lock detail-lock">${vbIcon('lock')}<span>通关 ${esc(prev.key)} ${esc(prev.name)} 后解锁</span></p>`
      : '';
    const showBackToNext = isWide && !isContext && nextLevel && level.key !== nextLevel.key;
    const contextHead = isWide
      ? `<div class="vb-context-head"><span class="kicker">${isContext && nextLevel ? '下一关' : '关卡详情'}</span>` +
        (showBackToNext
          ? `<button type="button" class="sm-detail-back-next" data-action="back-next" aria-label="返回下一关 ${esc(nextLevel.key)} ${esc(nextLevel.name)}">${vbIcon('arrowRight')}<span>返回下一关</span></button>`
          : '') +
        '</div>'
      : '';
    const starRow = info
      ? '<span class="sm-detail-starname detail-star">' +
        `<span class="sm-detail-glyph detail-glyph" aria-hidden="true">${esc(glyph)}</span>` +
        `<span class="sm-detail-star-primary star-cn${info.cjk ? '' : ' is-latin'}">${esc(info.label)}</span>` +
        (info.alias ? `<span class="sm-detail-star-latin">${esc(info.alias)}</span>` : '') +
        '</span>'
      : '';

    detail.innerHTML =
      contextHead +
      '<div class="sm-detail-inner detail">' +
      '<div class="detail-head sm-detail-head">' +
      '<div class="detail-head-main">' +
      `<span class="detail-kicker sm-detail-kicker">${esc(chapterName)} · 第 ${level.order} 关</span>` +
      `<span class="sm-detail-title">${esc(level.key)} ${esc(level.name)}</span>` +
      starRow +
      '</div>' +
      `<span class="sm-detail-state is-${detailState} state-pill">${statePillText}</span>` +
      '</div>' +
      '<div class="sm-detail-stats detail-stats">' +
      `<div class="stat-cell sm-stat-cell"><span>限错</span><b>${esc(brief.limitText)}</b><small>${limitNote}</small></div>` +
      `<div class="stat-cell sm-stat-cell"><span>局时</span><b>${brief.round} 秒</b><small>${brief.pairs} 对 × ${brief.cols} 列</small></div>` +
      `<div class="stat-cell sm-stat-cell"><span>记忆</span><b>${brief.memorize} 秒</b><small>${hasShadow ? '暗影变体' : '开局前记忆'}</small></div>` +
      `<div class="stat-cell sm-stat-cell"><span>最佳</span><b>${esc(bestScore)}</b><small>${esc(bestUsed)}</small></div>` +
      '</div>' +
      variantHtml +
      (() => {
        const goal = (n, text) => {
          const done = levelStarValue >= n;
          return `<span class="goal${done ? ' is-gold is-done' : ''}"${done ? ` aria-label="${n}★ ${text}（已达成）"` : ''}>` +
            `<b>${n}★</b> ${text}</span>`;
        };
        return '<div class="detail-row sm-detail-goals"><span class="row-label">星级目标' +
          (levelStarValue > 0 ? ` <em class="goal-best">最高 ${levelStarValue}★</em>` : '') + '</span>' +
          '<div class="star-goals">' +
          goal(1, '通关') + goal(2, `≥${level.star2} 分`) + goal(3, `≥${level.star3} 分`) +
          '</div></div>';
      })() +
      rewardHtml +
      lockedHtml +
      '</div>';

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sm-detail-close';
    closeBtn.dataset.action = 'close';
    closeBtn.setAttribute('aria-label', '关闭关卡详情');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => hideDetail(true));
    detail.appendChild(closeBtn);

    if (playable) {
      const startBtn = doc.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'sm-detail-start is-' + detailState;
      startBtn.dataset.action = 'start';
      startBtn.dataset.state = detailState;
      startBtn.innerHTML = `<span>${cleared ? '再次挑战' : '开始挑战'}</span><i aria-hidden="true">→</i>`;
      startBtn.setAttribute('aria-label', `${cleared ? '再次挑战' : '开始挑战'}第 ${level.key} 关「${level.name}」`);
      startBtn.addEventListener('click', () => onPick(level, trigger || detail));
      detail.appendChild(startBtn);
    } else if (prev) {
      const prevBtn = doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'sm-detail-prev';
      prevBtn.dataset.action = 'prev';
      prevBtn.dataset.levelKey = prev.key;
      prevBtn.innerHTML = `<span>先看前置 ${esc(prev.key)} ${esc(prev.name)}</span>${vbIcon('arrowRight')}`;
      prevBtn.setAttribute('aria-label', `查看前置关卡 ${prev.key} ${prev.name}`);
      prevBtn.addEventListener('click', () => openDetail(prev, index - 1, detailTrigger || detail));
      detail.appendChild(prevBtn);
    }

    detail.classList.remove('hidden');
    detail.classList.add('is-open');
    if (isWide) detailBackdrop.classList.add('hidden');
    else detailBackdrop.classList.remove('hidden');
    ensureDetailDocEsc();
    hideTip();
    updateBodyLock();
    if (!isContext && !isWide && detailWasHidden && historyNav) {
      historyNav.push('levelDetail', () => hideDetail(true));
    }
    if (!isWide && typeof closeBtn.focus === 'function') closeBtn.focus();
  }

  const shopDetailLayer = doc.createElement('div');
  shopDetailLayer.id = 'shopDetailLayer';
  shopDetailLayer.className = 'shop-detail-layer hidden';
  shopDetailLayer.setAttribute('role', 'dialog');
  shopDetailLayer.setAttribute('aria-modal', 'true');
  shopDetailLayer.setAttribute('aria-labelledby', 'shopDetailTitle');
  shopDetailLayer.addEventListener('click', (event) => {
    if (event && event.target === shopDetailLayer) hideShopDetail(true);
  });
  root.appendChild(shopDetailLayer);

  function ensureShopDetailDocKeys() {
    if (shopDetailDocKeyHandler || typeof doc.addEventListener !== 'function') return;
    shopDetailDocKeyHandler = (event) => {
      if (!event || !shopDetailOpen) return;
      if (event.key === 'Escape') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        hideShopDetail(true);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = collectFocusables(shopDetailLayer);
      if (focusables.length === 0) return;
      const current = focusables.indexOf(doc.activeElement);
      const nextIndex = event.shiftKey
        ? (current <= 0 ? focusables.length - 1 : current - 1)
        : (current < 0 || current === focusables.length - 1 ? 0 : current + 1);
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      focusables[nextIndex].focus();
    };
    doc.addEventListener('keydown', shopDetailDocKeyHandler);
  }

  function releaseShopDetailDocKeys() {
    if (shopDetailDocKeyHandler && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('keydown', shopDetailDocKeyHandler);
    }
    shopDetailDocKeyHandler = null;
  }

  function shopDetailFocusMode() {
    const active = doc.activeElement;
    if (!active || !containsNode(shopDetailLayer, active)) return 'none';
    return active.classList && active.classList.contains('shop-detail-buy') ? 'primary' : 'close';
  }

  function shopDetailSamplesHtml(seriesKey, series) {
    const from = series.bg ? series.bg.from : '#2b3360';
    const to = series.bg ? series.bg.to : '#1a2145';
    const frameAttr = series.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
    if (codexArt && hasSeriesArt(series, codexArt)) {
      const samples = sampleArts(series, codexArt, 3);
      const tiles = samples.map((sample) => {
        const bg = sample.bg || [from, to];
        const border = series.border ? `;border-color:${esc(series.border)}` : '';
        return '<span class="sd-sample"' + frameAttr + ' style="background:linear-gradient(160deg,' + esc(bg[0]) + ',' + esc(bg[1]) + ')' + border + '">' +
          '<span class="sd-sample-art" aria-hidden="true">' + sample.v + '</span></span>';
      }).join('');
      return { html: tiles, caption: '样牌预览 · 仅展示，不可试玩', state: 'ready' };
    }
    let tiles = '';
    for (let i = 0; i < 3; i += 1) {
      tiles += '<span class="sd-sample is-placeholder"' + frameAttr + ' style="background:linear-gradient(160deg,' + esc(from) + ',' + esc(to) + ')" aria-hidden="true"></span>';
    }
    if (shopSampleFailed.has(seriesKey)) {
      return { html: tiles, caption: '样牌预览加载失败，关闭重试', state: 'failed' };
    }
    return { html: tiles, caption: '样牌预览加载中…', state: 'loading' };
  }

  function refreshOpenShopDetailForSamples(seriesKey) {
    if (!shopDetailOpen || !shopDetailItemId) return;
    const item = (manifests.shop || []).find((entry) => entry.id === shopDetailItemId);
    if (!item || item.category !== 'series' || item.target !== seriesKey) return;
    paintShopDetail(item, { focus: shopDetailFocusMode() });
  }

  function ensureShopSamples(seriesKey) {
    if (!ensureSeriesArt) return;
    const series = manifests.series[seriesKey];
    if (!series || (codexArt && hasSeriesArt(series, codexArt))) return;
    if (shopSampleFailed.has(seriesKey)) return;
    if (shopSampleRequested.has(seriesKey)) return;
    shopSampleRequested.add(seriesKey);
    shopSampleFailed.delete(seriesKey);
    let task;
    try {
      task = ensureSeriesArt(seriesKey);
    } catch {
      shopSampleRequested.delete(seriesKey);
      shopSampleFailed.add(seriesKey);
      refreshOpenShopDetailForSamples(seriesKey);
      return;
    }
    Promise.resolve(task).then(() => {
      if (!(codexArt && hasSeriesArt(series, codexArt))) {
        shopSampleRequested.delete(seriesKey);
        shopSampleFailed.add(seriesKey);
      } else {
        shopSampleFailed.delete(seriesKey);
        refreshShopThumbs();
      }
      refreshOpenShopDetailForSamples(seriesKey);
    }, () => {
      shopSampleRequested.delete(seriesKey);
      shopSampleFailed.add(seriesKey);
      refreshOpenShopDetailForSamples(seriesKey);
    });
  }

  function refreshShopThumbs() {
    const itemById = (/** @type {string} */ id) => (manifests.shop || []).find((entry) => entry.id === id);
    for (const card of findDescendantsByClass(shopPanel, 'shop-card')) {
      const item = itemById(card.dataset.id);
      const open = findDescendantsByClass(card, 'shop-open')[0];
      if (!item || !open || item.category !== 'series') continue;
      const held = item.category === 'ticket' ? itemCount(profile ? profile.economy : null, item.id) : null;
      open.innerHTML = shopCardOpenHtml(manifests, item, codexArt, held);
    }
    for (const card of findDescendantsByClass(codexPanel, 'cx-shop-item')) {
      const item = itemById(card.dataset.id);
      const open = findDescendantsByClass(card, 'shop-open')[0];
      if (!item || !open || item.category !== 'series') continue;
      open.innerHTML = codexShopOpenHtml(manifests, item, codexArt);
    }
  }

  function ensureShopThumbArt() {
    if (!ensureSeriesArt || !codexArt) return;
    for (const item of manifests.shop || []) {
      if (item.category !== 'series' || !item.target) continue;
      const series = manifests.series[item.target];
      if (!series || hasSeriesArt(series, codexArt) || shopThumbRequested.has(item.target)) continue;
      shopThumbRequested.add(item.target);
      let task;
      try {
        task = ensureSeriesArt(item.target);
      } catch {
        shopThumbRequested.delete(item.target);
        continue;
      }
      Promise.resolve(task).then(() => {
        shopThumbRequested.delete(item.target);
        if (hasSeriesArt(series, codexArt)) refreshShopThumbs();
      }, () => {
        shopThumbRequested.delete(item.target);
      });
    }
  }

  function paintShopDetail(item, opts = {}) {
    const focusMode = opts && opts.focus ? opts.focus : 'none';
    shopDetailLayer.replaceChildren();
    const category = SHOP_CATEGORY_LABELS[item.category] || item.category;
    const view = shopDetailState(item);
    shopDetailLayer.dataset.itemId = item.id;
    shopDetailLayer.dataset.category = item.category;
    shopDetailLayer.dataset.state = view.state;

    const card = doc.createElement('div');
    card.className = 'shop-detail-card';

    const head = doc.createElement('div');
    head.className = 'shop-detail-head';
    const headMain = doc.createElement('div');
    headMain.className = 'shop-detail-head-main';
    const tag = doc.createElement('span');
    tag.className = 'shop-detail-tag';
    tag.textContent = category;
    const title = doc.createElement('h2');
    title.id = 'shopDetailTitle';
    title.className = 'shop-detail-title';
    title.textContent = item.name;
    headMain.appendChild(tag);
    headMain.appendChild(title);
    head.appendChild(headMain);
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'shop-detail-close';
    closeBtn.dataset.action = 'close';
    closeBtn.setAttribute('aria-label', '关闭商品详情');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => hideShopDetail(true));
    head.appendChild(closeBtn);
    card.appendChild(head);

    const preview = doc.createElement('div');
    preview.className = 'shop-detail-preview is-' + item.category;
    if (item.category === 'series' && item.target && manifests.series[item.target]) {
      const series = manifests.series[item.target];
      const from = series.bg ? series.bg.from : '#2b3360';
      const to = series.bg ? series.bg.to : '#1a2145';
      preview.style.setProperty('--sd-bg-a', from);
      preview.style.setProperty('--sd-bg-b', to);
      preview.style.setProperty('--sd-glow', series.border || from);
      const samplesBox = doc.createElement('div');
      samplesBox.className = 'sd-samples';
      samplesBox.setAttribute('aria-hidden', 'true');
      const sampleView = shopDetailSamplesHtml(item.target, series);
      samplesBox.innerHTML = sampleView.html;
      preview.appendChild(samplesBox);
      const cap = doc.createElement('p');
      cap.className = 'sd-sample-cap';
      cap.textContent = sampleView.caption;
      preview.appendChild(cap);
      preview.dataset.samples = sampleView.state;
      preview.setAttribute('role', 'img');
      preview.setAttribute('aria-label', `${item.name}样牌预览，${sampleView.caption}`);
    } else if (item.category === 'back' && item.target && manifests.backs[item.target] && manifests.backs[item.target].svg) {
      const back = manifests.backs[item.target];
      const stage = doc.createElement('div');
      stage.className = 'sd-back-stage';
      const backEl = doc.createElement('div');
      backEl.className = 'sd-back';
      backEl.setAttribute('role', 'img');
      backEl.setAttribute('aria-label', `${item.name}牌背预览`);
      backEl.innerHTML = inlineSvg(back.svg);
      stage.appendChild(backEl);
      preview.appendChild(stage);
    } else {
      const ticket = doc.createElement('div');
      ticket.className = 'sd-ticket' + (item.available ? '' : ' is-soon');
      const icon = doc.createElement('span');
      icon.className = 'sd-ticket-ico';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = shopIconHtml(manifests, item, codexArt);
      ticket.appendChild(icon);
      if (item.category === 'bgm' && item.available) {
        if (onPreviewBgm || (onSelectBgm && bgmSelectable(item))) {
          const actions = doc.createElement('div');
          actions.className = 'sd-bgm-actions';
          let paintPlay = null;
          if (onPreviewBgm) {
            const playBtn = doc.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'shop-detail-play';
            playBtn.dataset.action = 'preview';
            paintPlay = (playing) => {
              playBtn.setAttribute('aria-pressed', String(playing));
              playBtn.textContent = playing ? '■ 停止试听' : '▶ 试听';
              playBtn.setAttribute('aria-label', (playing ? '停止试听「' : '试听「') + item.name + '」');
            };
            paintPlay(previewBgmId() === item.id);
            playBtn.addEventListener('click', () => {
              paintPlay(Boolean(onPreviewBgm(item)));
            });
            actions.appendChild(playBtn);
          }
          if (onSelectBgm && bgmSelectable(item)) {
            const useBtn = doc.createElement('button');
            useBtn.type = 'button';
            useBtn.className = 'shop-detail-use';
            useBtn.dataset.action = 'select';
            const paintUse = (current) => {
              useBtn.classList.toggle('is-current', current);
              useBtn.setAttribute('aria-pressed', String(current));
              useBtn.disabled = current;
              useBtn.textContent = current ? '当前使用中' : '设为当前曲目';
              useBtn.setAttribute('aria-label', current ? `「${item.name}」正在使用` : `设为当前曲目「${item.name}」`);
            };
            paintUse(selectedBgmId() === item.id);
            useBtn.addEventListener('click', () => {
              if (useBtn.disabled) return;
              let ok = false;
              try {
                ok = Boolean(onSelectBgm(item));
              } catch {
                ok = false;
              }
              if (!ok) return;
              if (paintPlay) paintPlay(false);
              paintUse(true);
            });
            actions.appendChild(useBtn);
          }
          ticket.appendChild(actions);
        }
      }
      if (item.category === 'ticket') {
        const held = doc.createElement('span');
        held.className = 'shop-held sd-held';
        held.textContent = '持有 ' + itemCount(profile ? profile.economy : null, item.id);
        ticket.appendChild(held);
      } else if (!item.available) {
        const soon = doc.createElement('span');
        soon.className = 'sd-soon';
        soon.textContent = '即将上架';
        ticket.appendChild(soon);
      }
      preview.appendChild(ticket);
    }
    card.appendChild(preview);

    const desc = doc.createElement('p');
    desc.className = 'shop-detail-desc';
    desc.textContent = item.description || '';
    card.appendChild(desc);

    const free = freeDisplay(manifests, profile, item.id, freebieNow);
    if (free) {
      const freeNote = doc.createElement('p');
      freeNote.className = 'shop-detail-free';
      freeNote.textContent = freeDetailText(free.dateLabel);
      card.appendChild(freeNote);
    }

    const note = doc.createElement('p');
    note.className = 'shop-detail-note';
    if (item.category === 'ticket') {
      note.textContent = item.effect === 'variation'
        ? '购买后立即计入持有数；每局消耗 1 张，对局中途退出不退还。'
        : '购买后立即计入持有数；在星图 → 解锁图鉴中选中未解锁外观后使用；每张仅覆盖自由挑战单局外观，不永久解锁。';
    } else if (item.category === 'skin') {
      note.textContent = view.state === 'owned'
        ? '已拥有「' + item.name + '」！更换步骤：点击右上角玩家头像 → 打开「我的配置」→ 在「界面风格」里点「明亮」，全站界面立即换成明亮浅色皮肤。'
        : '购买后解锁「明亮」：点击右上角玩家头像 → 打开「我的配置」→ 在「界面风格」里点「明亮」，全站界面立即换成明亮浅色皮肤。';
    } else if (isPermanentShopGood(item)) {
      const kind = item.category === 'series' ? '牌面系列' : item.category === 'bgm' ? '背景音乐' : '卡背';
      note.textContent = `永久解锁${kind}「${item.name}」，购买后不可退款。`;
    } else {
      note.textContent = '敬请期待，暂未开放购买。';
    }
    card.appendChild(note);

    const foot = doc.createElement('div');
    foot.className = 'shop-detail-foot';
    const price = doc.createElement('span');
    price.className = 'shop-detail-price';
    price.innerHTML = '<span class="shop-price-mark" aria-hidden="true">✦</span> ' + item.price + ' 星尘';
    foot.appendChild(price);
    const buyBtn = doc.createElement('button');
    buyBtn.type = 'button';
    buyBtn.className = 'shop-detail-buy'
      + (view.state === 'owned' ? ' is-owned' : view.state === 'insufficient' ? ' is-insufficient' : view.state === 'locked' ? ' is-locked' : '');
    buyBtn.dataset.action = 'buy';
    buyBtn.dataset.state = view.state;
    buyBtn.disabled = view.disabled;
    buyBtn.setAttribute('aria-disabled', String(view.disabled));
    buyBtn.textContent = view.label;
    buyBtn.setAttribute('aria-label', `${item.name} · ${item.price} 星尘 · ${view.label}`);
    if (!view.disabled && onBuyItem) {
      let purchasePending = false;
      buyBtn.addEventListener('click', () => {
        if (purchasePending || buyBtn.disabled) return;
        purchasePending = true;
        let ok = false;
        try {
          ok = Boolean(onBuyItem(item));
        } catch {
          ok = false;
        }
        if (!ok) {
          purchasePending = false;
          return;
        }
        refreshAfterShopPurchase(item);
      });
    }
    foot.appendChild(buyBtn);
    card.appendChild(foot);

    shopDetailLayer.appendChild(card);
    if (focusMode === 'primary' && typeof buyBtn.focus === 'function') {
      if (!buyBtn.disabled) buyBtn.focus();
      else if (typeof closeBtn.focus === 'function') closeBtn.focus();
    } else if (focusMode === 'close' && typeof closeBtn.focus === 'function') {
      closeBtn.focus();
    }
    if (item.category === 'series' && item.target) ensureShopSamples(item.target);
  }

  function findShopTriggerButton(itemId, cls, origin) {
    if (!itemId) return null;
    const panels = origin === 'codex' ? [codexPanel, shopPanel] : [shopPanel, codexPanel];
    for (const panel of panels) {
      for (const cardCls of ['shop-card', 'cx-shop-item']) {
        for (const card of findDescendantsByClass(panel, cardCls)) {
          if (!card.dataset || card.dataset.id !== itemId) continue;
          const preferred = findDescendantsByClass(card, cls)[0];
          if (preferred && !preferred.disabled) return preferred;
          const fallback = findDescendantsByClass(card, 'shop-open')[0];
          if (fallback) return fallback;
        }
      }
    }
    return null;
  }

  function openShopDetail(item, trigger) {
    if (!item) return;
    if (onShopDetailOpen) {
      try {
        onShopDetailOpen(item);
      } catch {
        // 角标清除失败不影响打开详情
      }
    }
    const wasOpen = shopDetailOpen;
    shopDetailTrigger = trigger || null;
    shopDetailTriggerClass = trigger && trigger.classList && trigger.classList.contains('shop-buy') ? 'shop-buy' : 'shop-open';
    if (trigger && containsNode(codexPanel, trigger)) shopDetailOrigin = 'codex';
    else if (trigger && containsNode(shopPanel, trigger)) shopDetailOrigin = 'shop';
    else shopDetailOrigin = activeTab === 'codex' ? 'codex' : 'shop';
    shopDetailItemId = item.id;
    shopDetailOpen = true;
    shopDetailLayer.classList.remove('hidden');
    if (body && body.classList) body.classList.add('shop-detail-open');
    ensureShopDetailDocKeys();
    if (!wasOpen && historyNav) historyNav.push('shopDetail', () => hideShopDetail(true));
    paintShopDetail(item, { focus: 'primary' });
  }

  function hideShopDetail(restoreFocus = false) {
    const wasOpen = shopDetailOpen;
    const itemId = shopDetailItemId;
    const trigger = shopDetailTrigger;
    const triggerCls = shopDetailTriggerClass;
    const origin = shopDetailOrigin;
    if (wasOpen && itemId) {
      const item = (manifests.shop || []).find((entry) => entry.id === itemId);
      if (item && item.category === 'series' && item.target && shopSampleFailed.has(item.target)) {
        shopSampleFailed.delete(item.target);
      }
    }
    shopDetailOpen = false;
    shopDetailItemId = null;
    shopDetailTrigger = null;
    if (wasOpen && onPreviewBgm) onPreviewBgm(null);
    releaseShopDetailDocKeys();
    shopDetailLayer.classList.add('hidden');
    shopDetailLayer.replaceChildren();
    if (body && body.classList) body.classList.remove('shop-detail-open');
    if (historyNav) historyNav.close('shopDetail');
    if (restoreFocus && wasOpen) {
      const stillAttached = trigger && !trigger.disabled && (containsNode(shopPanel, trigger) || containsNode(codexPanel, trigger));
      let target = stillAttached ? trigger : null;
      if (!target) target = findShopTriggerButton(itemId, triggerCls, origin);
      if (target && typeof target.focus === 'function') target.focus();
    }
  }

  function syncDustChip() {
    if (!els.starDustChip) return;
    const value = profileStardust(profile);
    els.starDustChip.innerHTML = vbIcon('sparkle', 'ico-spark') + '<b>' + value + '</b><small>星尘</small>';
    els.starDustChip.setAttribute('aria-label', `星尘余额 ${value}`);
  }

  function clearFreeRefreshTimer() {
    if (freeRefreshTimer !== null && freeTimeoutHost) freeTimeoutHost.clearTimeout(freeRefreshTimer);
    freeRefreshTimer = null;
  }

  function refreshFreebieViews() {
    if (!codexPanel || !shopPanel) return;
    renderCodex();
    renderShop();
    if (shopDetailOpen && shopDetailItemId) {
      const item = (manifests.shop || []).find((entry) => entry && entry.id === shopDetailItemId);
      if (item) paintShopDetail(item, { focus: 'none' });
    }
  }

  function scheduleFreeRefreshTimer() {
    clearFreeRefreshTimer();
    if (!freeTimeoutHost) return;
    if (doc && doc.hidden === true) return;
    const boundary = nextFreeBoundary(manifests, freebieNow);
    if (boundary === null) return;
    freeRefreshTimer = freeTimeoutHost.setTimeout(() => {
      freeRefreshTimer = null;
      if (doc && doc.hidden === true) return;
      freebieNow = readFreebieNow();
      refreshFreebieViews();
      scheduleFreeRefreshTimer();
    }, Math.max(0, boundary - freebieNow));
  }

  function refreshAfterShopPurchase(item) {
    if (loadLiveProfile) {
      try {
        const next = loadLiveProfile();
        if (next) profile = next;
      } catch {
        // 读取失败时沿用当前档案，下次打开星图再同步
      }
    }
    renderShop();
    renderCodex();
    syncDustChip();
    if (shopDetailOpen && shopDetailItemId === item.id) {
      paintShopDetail(item, { focus: shopDetailFocusMode() });
    }
  }

  const focusIndex = options && typeof options.focusLevelKey === 'string'
    ? state.levels.findIndex((level) => level.key === options.focusLevelKey)
    : -1;
  if (focusIndex >= 0) activeChapterKey = state.levels[focusIndex].chapter;
  if (els.starShopEntry) {
    if (els.starShopEntry.__starShopClick) els.starShopEntry.removeEventListener('click', els.starShopEntry.__starShopClick);
    const onStarShopClick = () => setActiveTab('shop');
    els.starShopEntry.__starShopClick = onStarShopClick;
    els.starShopEntry.addEventListener('click', onStarShopClick);
  }
  if (els.starLeaderboardEntry) {
    if (els.starLeaderboardEntry.__starLeaderboardClick) els.starLeaderboardEntry.removeEventListener('click', els.starLeaderboardEntry.__starLeaderboardClick);
    const onStarLeaderboardClick = () => setActiveTab('leaderboard');
    els.starLeaderboardEntry.__starLeaderboardClick = onStarLeaderboardClick;
    els.starLeaderboardEntry.addEventListener('click', onStarLeaderboardClick);
  }
  renderCodex();
  renderShop();
  renderVariation();
  renderLeaderboardPanel();
  applyTab();
  applyChapter();
  scheduleFreeRefreshTimer();
  if (activeTab === 'codex') {
    ensureCodexSamples();
    ensureShopThumbArt();
  }
  if (activeTab === 'shop') ensureShopThumbArt();
  if (activeTab === 'leaderboard') {
    void refreshLeaderboard();
    startLeaderboardPolling();
  }
  if (focusIndex >= 0) openDetail(state.levels[focusIndex], focusIndex, null);
  else if (isWide && activeTab === 'trail') ensureContext();
  return {
    activateTab,
    getTab: () => activeTab,
    getChapter: () => activeChapterKey,
    getCodexFilter: () => codexFilter,
    refreshLeaderboard,
    destroy() {
      stopLeaderboardPolling();
      clearFreeRefreshTimer();
      leaderboardRequestSeq += 1;
      if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onStarmapVisibility);
    },
  };
}
