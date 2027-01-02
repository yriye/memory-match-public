import { esc, inlineSvg } from './html.js';
import { hasSeriesArt, sampleArts } from './art.js';
import { CHALLENGE_VERSION_V2 } from '../challenge.js';

const DAILY_CAP_NOTE = '今日星尘已达上限（每日 12）';

/**
 * @typedef {import('../challenge.js').ChallengePayload} ChallengePayload
 * @typedef {import('../challenge.js').ChallengeResult} ChallengeResult
 * @typedef {import('../challenge.js').ChallengeComparison} ChallengeComparison
 * @typedef {{ mode: 'share', version?: 1 | 2, replyPayload: ChallengePayload }} ShareChallengeView
 * @typedef {{
 *   mode: 'compare',
 *   version?: 1 | 2,
 *   friend: { score: number, usedMs: number, stars: number },
 *   mine: ChallengeResult,
 *   comparison: ChallengeComparison,
 *   replyPayload: ChallengePayload | null,
 * }} CompareChallengeView
 * @typedef {ShareChallengeView | CompareChallengeView} ChallengeView
 */

/**
 * 个人最佳提示判定（本机同一难度×变体榜键，不区分昵称）：
 * 仅 score > 0 提示；旧榜为空 → 首次记录；本局分更高或同分用时更少 → 新个人最佳；否则不显示。
 * @param {readonly Record<string, any>[]} prevBoard 保存前读到的旧榜（已按分降序、同分用时升序）
 * @param {{ score: number, used: number }} attempt
 * @returns {'' | '✨ 首次记录' | '🎉 新个人最佳！'}
 */
export function personalBestNotice(prevBoard, attempt) {
  if (!attempt || !(attempt.score > 0)) return '';
  const best = Array.isArray(prevBoard) && prevBoard.length > 0 ? prevBoard[0] : null;
  if (!best) return '✨ 首次记录';
  const bestScore = Number.isFinite(best.score) ? best.score : -Infinity;
  const bestUsed = Number.isFinite(best.used) ? best.used : Infinity;
  if (attempt.score > bestScore || (attempt.score === bestScore && attempt.used < bestUsed)) {
    return '🎉 新个人最佳！';
  }
  return '';
}

/** @param {any} data 是否为关卡结算数据（含关卡 key）。 */
export function isLevelResult(data) {
  return Boolean(data) && typeof data.levelKey === 'string' && data.levelKey !== '';
}

/**
 * 终局展示的已获星数：关卡取 data.stars（1..3），自由对局取 data.grade；统一夹在 0..3。
 * @param {any} data
 * @returns {number}
 */
export function resultStarCount(data) {
  const awarded = data.stars !== undefined ? data.stars : data.grade;
  return Math.max(0, Math.min(3, Math.floor(Number(awarded) || 0)));
}

/**
 * @param {number} diff
 * @param {string} highLabel
 * @param {string} lowLabel
 */
function directionSuffix(diff, highLabel, lowLabel) {
  if (diff > 0) return '（' + highLabel + '）';
  if (diff < 0) return '（' + lowLabel + '）';
  return '';
}

/** @param {number} usedMs 用时文本（如 2 秒 / 2.5 秒） */
function formatUsedSeconds(usedMs) {
  const seconds = Math.round((Number.isFinite(usedMs) ? usedMs : 0) / 100) / 10;
  return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + ' 秒';
}

/**
 * 对比差值文案：主行已显示双方分数与对应评级（v1 星数 / v2 用时），
 * 差值行只额外展示 v1 星数差（我的 − 好友）；v2 无星级差返回空串只留主行。
 * @param {ChallengeComparison} comparison
 * @param {boolean} [showStars]
 */
function describeChallengeDiffs(comparison, showStars = true) {
  if (!showStars) return '';
  const stars = comparison.starsDiff;
  const signed = (/** @type {number} */ n) => (n > 0 ? '+' + n : String(n));
  return '星数差 ' + signed(stars) + directionSuffix(stars, '你更多', '你更少');
}

/**
 * 清空并隐藏分享失败时的手动复制文本域容器。
 * @param {Record<string, any>} els
 */
export function clearChallengeManualField(els) {
  if (!els.rChallengeManual) return;
  if (typeof els.rChallengeManual.replaceChildren === 'function') els.rChallengeManual.replaceChildren();
  else els.rChallengeManual.textContent = '';
  els.rChallengeManual.classList.add('hidden');
}

/**
 * 复位挑战复制反馈区域：清空提示并隐藏/清空手动链接框与分享回退文本域。
 * @param {Record<string, any>} els
 */
export function resetChallengeCopyView(els) {
  if (els.rChallengeCopyMsg) els.rChallengeCopyMsg.textContent = '';
  if (els.rChallengeLink) {
    els.rChallengeLink.value = '';
    els.rChallengeLink.classList.add('hidden');
  }
  clearChallengeManualField(els);
}

/**
 * 关卡结算的挑战面板：普通通关提供「复制挑战链接」入口；挑战应战展示本地对比与回战链接入口。
 * 文案全部走 textContent 固定模板 + 已校验数值，不 innerHTML 任何链接内容。
 * @param {Record<string, any>} els
 * @param {{ challenge?: ChallengeView | null }} data
 */
function renderChallengePanel(els, data) {
  if (!els.rChallenge) return;
  const info = data.challenge || null;
  const copyBtn = els.rChallengeCopyBtn;
  resetChallengeCopyView(els);
  if (!info) {
    els.rChallenge.classList.add('hidden');
    if (els.rChallengeMsg) els.rChallengeMsg.textContent = '';
    if (els.rChallengeDiffs) els.rChallengeDiffs.textContent = '';
    if (copyBtn) {
      copyBtn.classList.add('hidden');
      copyBtn.textContent = '复制挑战链接';
    }
    return;
  }
  els.rChallenge.classList.remove('hidden');
  const isV2 = info.version === CHALLENGE_VERSION_V2;
  const hasReply = Boolean(info.replyPayload);
  if (info.mode === 'compare') {
    const friend = info.friend;
    const mine = info.mine;
    const outcome = info.comparison.outcome === 'win'
      ? '🎉 你赢了！'
      : info.comparison.outcome === 'lose' ? '你输了' : '平局';
    if (els.rChallengeMsg) {
      els.rChallengeMsg.textContent = isV2
        ? outcome + ' 好友 ' + friend.score + ' 分 · 用时 ' + formatUsedSeconds(friend.usedMs) +
          ' · 你 ' + mine.score + ' 分' + (mine.win ? ' · 用时 ' + formatUsedSeconds(mine.usedMs) : '（未通关）')
        : outcome + ' 好友 ' + friend.score + ' 分 ' + friend.stars + ' 星 · 你 ' +
          mine.score + ' 分' + (mine.win ? ' ' + mine.stars + ' 星' : '（未通关）');
    }
    if (els.rChallengeDiffs) els.rChallengeDiffs.textContent = describeChallengeDiffs(info.comparison, !isV2);
    if (copyBtn) copyBtn.textContent = '复制回战链接';
  } else {
    if (els.rChallengeMsg) {
      els.rChallengeMsg.textContent = isV2
        ? '自由挑战：把这一局发给好友，试试同一副牌'
        : '同题挑战：把这一关发给好友，看看 TA 能不能超过你';
    }
    if (els.rChallengeDiffs) els.rChallengeDiffs.textContent = '';
    if (copyBtn) copyBtn.textContent = '复制挑战链接';
  }
  if (copyBtn) copyBtn.classList.toggle('hidden', !hasReply);
}

/**
 * 结算「探索收获」条：通关显示本局星尘、成就徽章与自由局星尘余额（纯文本，无推荐入口）；
 * 变奏局只显示新成就奖励（+2/枚）与其 +2 星尘，不显示自由局余额。
 * 不遮挡按钮；时间到惜败浮层完全不展示。
 * @param {Record<string, any>} els
 * @param {{ harvest?: { stardust?: number, newAchievements?: readonly any[], dailyCapped?: boolean } | null, profileSaved?: boolean, stardustBalance?: number, variation?: boolean }} data
 * @param {boolean} win
 */
function renderHarvest(els, data, win) {
  if (!els.rHarvest) return;
  const harvest = win && data.harvest && typeof data.harvest === 'object' ? data.harvest : null;
  const dust = harvest && Number.isFinite(harvest.stardust) && harvest.stardust > 0 ? Math.floor(harvest.stardust) : 0;
  const newAchievements = harvest && Array.isArray(harvest.newAchievements) ? harvest.newAchievements : [];
  const isVariation = Boolean(data.variation);
  const isFree = !isLevelResult(data) && !isVariation;
  const show = Boolean(harvest);
  els.rHarvest.classList.toggle('hidden', !show);
  if (!show) {
    if (els.rHarvestDust) els.rHarvestDust.textContent = '';
    if (els.rHarvestAch) els.rHarvestAch.innerHTML = '';
    if (els.rHarvestBalance) {
      els.rHarvestBalance.textContent = '';
      els.rHarvestBalance.classList.add('hidden');
    }
    if (els.rHarvestNote) {
      els.rHarvestNote.textContent = '';
      els.rHarvestNote.classList.add('hidden');
    }
    return;
  }
  if (els.rHarvestDust) {
    els.rHarvestDust.textContent = isVariation
      ? (dust > 0 ? '本局 +' + dust + ' 星尘' : '')
      : '本局 +' + dust + ' 星尘';
  }
  if (els.rHarvestAch) {
    els.rHarvestAch.innerHTML = newAchievements.map((entry) =>
      '<span class="rh-badge is-ach">' + esc(entry.icon || '') + ' ' + esc(entry.name || entry.id || '') + '</span>').join('');
  }
  if (els.rHarvestBalance) {
    if (isFree) {
      const balance = Number.isFinite(data.stardustBalance) && data.stardustBalance > 0 ? Math.floor(data.stardustBalance) : 0;
      els.rHarvestBalance.textContent = '星尘余额 ' + balance;
      els.rHarvestBalance.classList.remove('hidden');
    } else {
      els.rHarvestBalance.textContent = '';
      els.rHarvestBalance.classList.add('hidden');
    }
  }
  if (els.rHarvestNote) {
    const unsaved = data.profileSaved === false && (isFree || isVariation);
    const notes = [];
    if (unsaved) notes.push('本次进度未保存');
    if (harvest && harvest.dailyCapped === true) notes.push(DAILY_CAP_NOTE);
    els.rHarvestNote.textContent = notes.join(' · ');
    els.rHarvestNote.classList.toggle('hidden', notes.length === 0);
  }
}

/**
 * 关卡通关星宿卡：奖励（本局评价、新增星数、解锁下一关/里程碑/卡背）与星宿说明。
 * 只在关卡通关时显示；自由局与时间到惜败态隐藏。
 * @param {Record<string, any>} els @param {Record<string, any>} data @param {boolean} win @param {boolean} isLevel
 */
function renderLevelStarCard(els, data, win, isLevel) {
  const card = els.rLevelStar;
  if (!card) return;
  const info = win && isLevel ? data.levelStar : null;
  card.classList.toggle('hidden', !info);
  if (!info) {
    card.innerHTML = '';
    return;
  }
  const rating = Number.isFinite(data.stars) ? data.stars : 0;
  const gain = Number.isFinite(data.starGain) ? Math.max(0, data.starGain) : 0;
  const total = data.starTotal ?? 0;
  const max = data.starMax ?? 0;
  const chips = [];
  chips.push('<span class="rd-star-chip is-star"><i aria-hidden="true">★</i>本局评价 <b>' + rating + '★</b></span>');
  if (gain > 0) {
    chips.push('<span class="rd-star-chip is-gain"><i aria-hidden="true">✦</i>星图星数 <b>+' + gain + '★</b></span>');
    chips.push('<span class="rd-star-chip"><i aria-hidden="true">★</i>星图累计 <b>' + total + ' / ' + max + '</b></span>');
  } else {
    chips.push('<span class="rd-star-chip"><i aria-hidden="true">★</i>星图累计 <b>' + total + ' / ' + max + '</b></span>');
  }
  if (data.firstClear) {
    chips.push(data.nextLevelName
      ? '<span class="rd-star-chip is-unlock"><i aria-hidden="true">✦</i>解锁下一关 <b>「' + esc(data.nextLevelName) + '」</b></span>'
      : '<span class="rd-star-chip is-unlock"><i aria-hidden="true">✦</i><b>星图全通</b></span>');
  }
  if (Array.isArray(data.newMilestones)) {
    for (const milestone of data.newMilestones) {
      chips.push('<span class="rd-star-chip is-unlock"><i aria-hidden="true">✦</i>达成里程碑 <b>「' + esc(milestone.name) + '」</b></span>');
      if (milestone.rewardBack) {
        chips.push('<span class="rd-star-chip is-gain"><i aria-hidden="true">✦</i>解锁卡背 <b>「' + esc(milestone.rewardBackName || milestone.rewardBack) + '」</b></span>');
      }
    }
  }
  card.innerHTML =
    '<div class="rd-star-head">' +
    '<span class="rd-star-glyph" aria-hidden="true">' + esc(info.glyph) + '</span>' +
    '<div class="rd-star-title">' +
    '<span class="rd-star-kicker">' + esc(info.chapterName) + ' · 第 ' + info.order + ' 星' + (info.brightest ? ' · 本宫最亮' : '') + '</span>' +
    '<b class="rd-star-name' + (info.cjk === false ? ' is-latin' : ' star-cn') + '">' + esc(info.label) + '</b>' +
    (info.alias ? '<span class="rd-star-alias">' + esc(info.alias) + '</span>' : '') +
    '</div>' +
    '<span class="rd-star-mag">星等 ' + info.mag.toFixed(2) + '</span>' +
    '</div>' +
    (info.lore ? '<p class="rd-star-lore">' + esc(info.lore) + '</p>' : '') +
    '<div class="rd-star-rewards"><span class="rd-star-rewards-title">本关奖励</span><div class="rd-star-chips">' + chips.join('') + '</div></div>';
}

/** 奖励界面里牌面系列的抽样缩略图（图案未载入时返回占位并标记待补载）。 */
function rewardSeriesArtHtml(series, art) {
  if (!series) return { html: '<span class="lr-art-ph" aria-hidden="true">?</span>', missing: false };
  if (!art || !hasSeriesArt(series, art)) {
    return { html: '<span class="lr-art-ph">牌面加载中…</span>', missing: true };
  }
  try {
    const frameAttr = series.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
    const tiles = sampleArts(series, art, 3).map((sample) => {
      const bg = sample.bg || [series.bg ? series.bg.from : '#2b3360', series.bg ? series.bg.to : '#1a2145'];
      const border = series.border ? `;border-color:${esc(series.border)}` : '';
      return '<span class="lr-series-tile"' + frameAttr + ' style="background:linear-gradient(160deg,' + esc(bg[0]) + ',' + esc(bg[1]) + ')' + border + '">' +
        '<span class="lr-series-art" aria-hidden="true">' + sample.v + '</span></span>';
    }).join('');
    return { html: tiles, missing: false };
  } catch {
    return { html: '<span class="lr-art-ph">牌面加载中…</span>', missing: true };
  }
}

/** 奖励界面单个解锁项（牌面/卡背附图，难度/变体为纯文字）。 */
function rewardUnlockHtml(unlock, manifests, art, missing, index = 0) {
  const type = unlock && unlock.type;
  const label = unlock && unlock.label ? unlock.label : '';
  if (type === 'series') {
    const series = manifests && manifests.series ? manifests.series[unlock.key] : null;
    const artView = rewardSeriesArtHtml(series, art);
    if (artView.missing) missing.push(unlock.key);
    const displayName = label || (series && series.name) || unlock.key;
    return '<div class="lr-unlock lr-unlock-series lr-unlock-showcase" data-type="series" data-key="' + esc(unlock.key) + '" style="--lr-i:' + index + '" title="新牌面系列：' + esc(displayName) + '">' +
      '<div class="lr-unlock-art lr-series-tiles">' + artView.html + '</div>' +
      '<div class="lr-unlock-body"><span class="lr-unlock-k">新牌面系列</span>' +
      '<b class="lr-unlock-name">' + esc(displayName) + '</b>' +
      '<span class="lr-unlock-note">已加入可选牌面</span>' +
      '</div></div>';
  }
  if (type === 'back') {
    const back = manifests && manifests.backs ? manifests.backs[unlock.key] : null;
    const svg = back && back.svg ? inlineSvg(back.svg) : '';
    const frameAttr = back && back.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
    const displayName = label || (back && back.name) || unlock.key;
    return '<div class="lr-unlock lr-unlock-back lr-unlock-showcase" data-type="back" data-key="' + esc(unlock.key) + '" style="--lr-i:' + index + '" title="解锁牌背：' + esc(displayName) + '">' +
      '<div class="lr-unlock-art lr-back-art"' + frameAttr + '>' + (svg ? '<span class="lr-back-svg" aria-hidden="true">' + svg + '</span>' : '<span class="lr-art-ph" aria-hidden="true">?</span>') + '</div>' +
      '<div class="lr-unlock-body"><span class="lr-unlock-k">解锁牌背</span>' +
      '<b class="lr-unlock-name">' + esc(displayName) + '</b>' +
      (unlock.note ? '<span class="lr-unlock-note">' + esc(unlock.note) + '</span>' : '') +
      '</div></div>';
  }
  const typeLabel = type === 'difficulty' ? '新难度' : type === 'variant' ? '新变体' : '解锁内容';
  return '<div class="lr-unlock lr-unlock-plain" data-type="' + esc(type || 'other') + '" data-key="' + esc(unlock && unlock.key ? unlock.key : '') + '">' +
    '<div class="lr-unlock-body"><span class="lr-unlock-k">' + typeLabel + '</span>' +
    '<b class="lr-unlock-name">' + esc(label) + '</b></div></div>';
}

/**
 * 星图关卡通关专用奖励界面渲染（不使用通用结算条）：
 * 突出星级与奖励（星数、星尘、解锁下一关/新星座、牌面/牌背附图、里程碑、成就），
 * 明细保持按需点开 #result。返回待补载图案的牌面系列 key 列表。
 * @param {Record<string, any>} els
 * @param {Record<string, any>} data
 * @param {{ manifests?: any, art?: any, rewardsOnly?: boolean }} [options]
 * @returns {string[]}
 */
export function renderLevelReward(els, data, options = {}) {
  const manifests = options.manifests || null;
  const art = options.art || null;
  const rewardsOnly = Boolean(options.rewardsOnly);
  const missing = [];
  const win = Boolean(data.win);
  const rating = win && Number.isFinite(data.stars) ? Math.max(0, Math.min(3, Math.floor(data.stars))) : 0;
  const starGain = Number.isFinite(data.starGain) ? Math.max(0, Math.floor(data.starGain)) : 0;
  const total = data.starTotal ?? 0;
  const max = data.starMax ?? 0;
  const info = data.levelStar || null;
  if (!rewardsOnly) {
    if (els.lrTitle) els.lrTitle.textContent = '恭喜通关！';
    if (els.lrKicker) {
      els.lrKicker.textContent = info
        ? `${info.chapterName || ''} ${info.glyph || ''} · 第 ${info.order || 1} 星`.trim()
        : '星图关卡';
    }
    if (els.lrLevel) {
      els.lrLevel.textContent = `第 ${data.levelKey || ''} 关「${data.levelName || ''}」` +
        (info && info.label ? ` · ${info.label}` : '');
    }
    if (els.lrStars) {
      let stars = '';
      for (let i = 0; i < 3; i++) {
        stars += '<span class="' + (i < rating ? 'on' : 'off') + '" style="--i:' + i + '">★</span>';
      }
      els.lrStars.innerHTML = stars;
    }
    if (els.lrBest) {
      const notice = data.bestNotice || '';
      els.lrBest.textContent = notice;
      els.lrBest.classList.toggle('hidden', !notice);
    }
  }

  const harvest = data.harvest && typeof data.harvest === 'object' ? data.harvest : null;
  const dust = harvest && Number.isFinite(harvest.stardust) ? Math.max(0, Math.floor(harvest.stardust)) : 0;
  const newAchievements = harvest && Array.isArray(harvest.newAchievements) ? harvest.newAchievements : [];
  const cards = [];
  cards.push(
    '<div class="lr-r lr-r-star"><span class="lr-r-k">本关星级</span>' +
    '<b class="lr-r-v">' + rating + '★</b>' +
    '<span class="lr-r-s">' + (starGain > 0 ? '星图星数 +' + starGain + ' ★' : '星图星数已记录') + ' · 累计 ' + total + ' / ' + max + '</span></div>',
  );
  if (harvest) {
    cards.push(
      '<div class="lr-r lr-r-dust"><span class="lr-r-k">本局星尘</span>' +
      '<b class="lr-r-v">+' + dust + '</b>' +
      (harvest.dailyCapped ? '<span class="lr-r-s">今日上限</span>' : '') + '</div>',
    );
  }
  const unlocks = [];
  const showcases = [];
  if (win && data.firstClear && data.nextLevelName) {
    const isNewChapter = Boolean(data.chapterLast);
    const kicker = isNewChapter
      ? '解锁新星座' + (data.nextChapterName ? ' · ' + data.nextChapterName : '')
      : '解锁下一关';
    const name = isNewChapter
      ? `第 ${data.nextLevelKey} 关「${data.nextLevelName}」`
      : `「${data.nextLevelName}」`;
    unlocks.push(
      '<div class="lr-unlock lr-unlock-next" data-type="next">' +
      '<div class="lr-unlock-body"><span class="lr-unlock-k">' + esc(kicker) + '</span>' +
      '<b class="lr-unlock-name">' + esc(name) + '</b></div></div>',
    );
  } else if (win && data.firstClear && data.chapterLast) {
    unlocks.push(
      '<div class="lr-unlock lr-unlock-next" data-type="all-clear">' +
      '<div class="lr-unlock-body"><span class="lr-unlock-k">星图全通</span>' +
      '<b class="lr-unlock-name">点亮全部 ' + (Number(data.starMax) || 0) + ' 颗星</b></div></div>',
    );
  }
  if (win && Array.isArray(data.rewardUnlocks)) {
    for (const unlock of data.rewardUnlocks) {
      const html = rewardUnlockHtml(unlock, manifests, art, missing, showcases.length);
      if (unlock && (unlock.type === 'series' || unlock.type === 'back')) showcases.push(html);
      else unlocks.push(html);
    }
  }
  if (win && Array.isArray(data.newMilestones)) {
    for (const milestone of data.newMilestones) {
      if (!milestone || !milestone.name) continue;
      unlocks.push(
        '<div class="lr-unlock lr-unlock-milestone" data-type="milestone">' +
        '<div class="lr-unlock-body"><span class="lr-unlock-k">达成里程碑</span>' +
        '<b class="lr-unlock-name">「' + esc(milestone.name) + '」</b></div></div>',
      );
    }
  }
  if (win && newAchievements.length > 0) {
    unlocks.push(
      '<div class="lr-unlock lr-unlock-ach" data-type="achievement">' +
      '<div class="lr-unlock-body"><span class="lr-unlock-k">新成就</span>' +
      '<span class="lr-ach-list">' + newAchievements.map((entry) =>
        '<span class="rh-badge is-ach">' + esc(entry.icon || '') + ' ' + esc(entry.name || entry.id || '') + '</span>').join('') +
      '</span></div></div>',
    );
  }
  const allUnlocks = [...showcases, ...unlocks];
  if (els.lrRewards) {
    els.lrRewards.innerHTML =
      '<div class="lr-main">' + cards.join('') + '</div>' +
      (allUnlocks.length > 0 ? '<div class="lr-unlocks">' + allUnlocks.join('') + '</div>' : '');
  }
  if (!rewardsOnly) {
    if (els.lrNote) {
      const notes = [];
      if (data.profileSaved === false) notes.push('本次进度未保存');
      if (harvest && harvest.dailyCapped === true) notes.push(DAILY_CAP_NOTE);
      els.lrNote.textContent = notes.join(' · ');
      els.lrNote.classList.toggle('hidden', notes.length === 0);
    }
    const chapterLast = Boolean(data.chapterLast);
    if (els.lrNextBtn) {
      els.lrNextBtn.textContent = chapterLast ? '返回星图' : '下一关 →';
      els.lrNextBtn.setAttribute('aria-label', chapterLast
        ? '返回星图'
        : `进入下一关「${data.nextLevelName || ''}」`);
    }
    if (els.lrMapBtn) {
      els.lrMapBtn.classList.toggle('hidden', chapterLast);
    }
    if (els.lrAgainBtn) {
      els.lrAgainBtn.textContent = '↻ 再来一局';
      els.lrAgainBtn.setAttribute('aria-label', '再来一局');
    }
    if (els.lrDetailBtn) {
      els.lrDetailBtn.setAttribute('aria-expanded', 'false');
      els.lrDetailBtn.classList.remove('open');
    }
  }
  return missing;
}

/**
 * 终局概览与详情渲染：通关显示三星/个人最佳/突出得分；未通关（时间到/失误满啦，按 endReason 区分小字）只显示暖语「手还热着呢，再来一局吧」（无星无最佳、无数值）。
 * 关卡模式星行显示关卡星级（data.stars），自由对局仍显示评级（data.grade）；关卡详情榜标题为关卡榜。
 * 详情弹窗共用八项统计/计分明细/本机 Top10 榜；已获星带 --i 序号供逐星弹出；提示条无提示时隐藏不占位。
 * @param {Record<string, any>} els
 * @param {{
 *   win: boolean, endReason?: 'clear' | 'time' | 'mistakes', score: number, matched: number, pairs: number, used: number, attempts: number,
 *   maxCombo: number, mistakes: number, grade: number, bonus: number,
 *   baseSum: number, comboSum: number, pen: number,
 *   rank: number, board: readonly Record<string, any>[], difficultyLabel: string, variantLabel?: string,
 *   bestNotice?: string, stars?: number, levelKey?: string, levelName?: string,
 *   starTotal?: number, starMax?: number, nextLevelName?: string | null, profileSaved?: boolean,
 *   stardustBalance?: number,
 *   starGain?: number, firstClear?: boolean,
 *   levelStar?: { chapterName: string, glyph: string, label: string, alias?: string, mag: number, order: number, brightest?: boolean, lore: string } | null,
 *   harvest?: { stardust?: number, newAchievements?: readonly any[], dailyCapped?: boolean } | null,
 *   newMilestones?: readonly { name: string, rewardBack?: string, rewardBackName?: string }[],
 *   challenge?: ChallengeView | null,
 *   variation?: boolean, variationTickets?: number, weekKey?: string,
 * }} data
 */
export function renderResult(els, data) {
  const win = Boolean(data.win);
  const isLevel = isLevelResult(data);
  const isVariation = Boolean(data.variation);
  const mistakesLoss = !win && data.endReason === 'mistakes';
  if (els.resultDock) {
    els.resultDock.classList.toggle('is-level', isLevel);
    els.resultDock.classList.toggle('is-variation', isVariation);
  }
  if (win) els.rTitle.textContent = '🎉 完美通关！';
  else els.rTitle.innerHTML = '<span class="loss-kicker">' + (mistakesLoss ? '失误满啦' : '时间到了') +
    '</span><span class="loss-hero">可惜啦</span>';

  els.rStars.classList.toggle('hidden', !win);
  const awardedStars = win ? resultStarCount(data) : 0;
  let stars = '';
  if (win) {
    for (let i = 0; i < 3; i++) {
      const cls = i < awardedStars ? 'on' : 'off';
      stars += '<span class="' + cls + '" style="--i:' + i + '">★</span>';
    }
  }
  els.rStars.innerHTML = stars;

  const notice = win ? (data.bestNotice || '') : '';
  els.rBest.textContent = notice;
  els.rBest.classList.toggle('hidden', !notice);
  els.rBest.classList.remove('show');
  els.againBtn.textContent = '↻ 再来一局';
  const variationNoTicket = isVariation && !(Number(data.variationTickets) > 0);
  els.againBtn.disabled = variationNoTicket;
  els.againBtn.title = isVariation ? (variationNoTicket ? '变奏券不足' : '再来一局（消耗 1 张变奏券）') : '再来一局';
  els.againBtn.setAttribute('aria-label', isVariation
    ? (variationNoTicket ? '变奏券不足，去星尘商店购买' : '再来一局（消耗 1 张变奏券）')
    : '再来一局');
  if (els.rVariationShopBtn) {
    els.rVariationShopBtn.textContent = '去星尘商店';
    els.rVariationShopBtn.setAttribute('aria-label', '去星尘商店购买变奏券');
    els.rVariationShopBtn.classList.toggle('hidden', !variationNoTicket);
  }
  els.menuBtn.textContent = isVariation ? '返回变奏' : isLevel ? '返回星图' : '返回';
  els.menuBtn.title = isVariation ? '返回变奏' : isLevel ? '返回星图' : '返回菜单';
  els.menuBtn.setAttribute('aria-label', isVariation ? '返回变奏' : isLevel ? '返回星图' : '返回菜单');

  if (els.rLevelNote) {
    const showNote = win && isLevel;
    els.rLevelNote.classList.toggle('hidden', !showNote);
    if (showNote) {
      let note = '星图进度 ' + (data.starTotal ?? 0) + ' / ' + (data.starMax ?? 0);
      note += data.nextLevelName ? ' · 已解锁「' + data.nextLevelName + '」' : ' · 已抵达星图终点';
      if (Array.isArray(data.newMilestones)) {
        for (const milestone of data.newMilestones) {
          note += ' · 达成里程碑「' + milestone.name + '」';
          if (milestone.rewardBack) {
            note += ' · 解锁奖励卡背「' + (milestone.rewardBackName || milestone.rewardBack) + '」';
          }
        }
      }
      if (data.profileSaved === false) note += ' · 本次进度未保存';
      els.rLevelNote.textContent = note;
    } else {
      els.rLevelNote.textContent = '';
    }
  }

  renderLevelStarCard(els, data, win, isLevel);
  renderHarvest(els, data, win);

  /** @param {unknown} v @param {string} l */
  const keyStat = (v, l) => '<span>' + l + ' <b>' + v + '</b></span>';
  els.rSummary.innerHTML = win
    ? '<div class="rd-score"><span>总得分</span><b>' + data.score + '</b></div>' +
      '<div class="rd-facts">' +
      keyStat(data.matched + '/' + data.pairs, '配对') +
      keyStat(data.used + 's', '用时') +
      keyStat('×' + data.maxCombo, '最高连击') +
      keyStat(data.mistakes, '失误') +
      keyStat(esc(data.difficultyLabel), '难度') +
      '</div>'
    : '<div class="loss-sub">手还热着呢，再来一局吧</div>';

  const avg = data.used / Math.max(1, data.matched);
  const misses = Number.isFinite(Number(data.misses)) ? Math.max(0, Math.floor(Number(data.misses))) : Math.max(0, Math.floor(Number(data.mistakes) || 0));
  const timeouts = Number.isFinite(Number(data.timeouts)) ? Math.max(0, Math.floor(Number(data.timeouts))) : 0;
  const timeLeft = Number.isFinite(Number(data.timeLeft)) ? Math.max(0, Math.floor(Number(data.timeLeft))) : 0;
  const rate = (Number(data.score) || 0) / Math.max(1, Number(data.used) || 0);
  const matchedCount = Math.max(0, Math.floor(Number(data.matched) || 0));
  /** @param {unknown} v @param {string} l @param {string} [cls] */
  const stat = (v, l, cls) => '<div class="stat' + (cls ? ' ' + cls : '') + '"><b>' + v + '</b><span>' + l + '</span></div>';
  els.rStats.innerHTML =
    stat(data.score, '总得分', 'score') + stat(data.matched + '/' + data.pairs, '配对') +
    stat(data.used + 's', '用时') + stat(timeLeft + 's', '剩余时间') +
    stat(data.attempts, '步数') + stat('×' + data.maxCombo, '最高连击') +
    stat(data.mistakes, '失误') + stat(misses, '误翻') +
    stat(timeouts, '超时') + stat(avg.toFixed(1) + 's', '平均每对') +
    stat(rate.toFixed(1) + '/s', '每秒得分') + stat(esc(data.difficultyLabel), '难度');

  const detailRow = (label, value, cls, note) =>
    '<li class="rd-row"><span class="rd-row-k">' + label + '</span><b class="rd-row-v' + (cls ? ' ' + cls : '') + '">' + value + '</b>' +
    (note ? '<em class="rd-row-note">' + note + '</em>' : '') + '</li>';
  const infoRow = (label, value) =>
    '<li class="rd-info-row"><span class="rd-row-k">' + label + '</span><b class="rd-row-v">' + value + '</b></li>';
  const info = [];
  const modeLabel = isLevel ? '星图关卡' : isVariation ? '每周变奏'
    : data.challenge ? (data.challenge.mode === 'compare' ? '挑战应战' : '自由挑战') : '自由挑战';
  info.push(infoRow('模式', modeLabel));
  if (isLevel) {
    info.push(infoRow('关卡', '第 ' + esc(String(data.levelKey || '')) + ' 关「' + esc(String(data.levelName || '')) + '」'));
    if (win) info.push(infoRow('关卡星级', Math.max(0, Math.min(3, Math.floor(Number(data.stars) || 0))) + '★'));
    if (Number.isFinite(Number(data.starTotal)) && Number.isFinite(Number(data.starMax))) {
      const gain = Number.isFinite(Number(data.starGain)) ? Math.max(0, Math.floor(Number(data.starGain))) : 0;
      info.push(infoRow('星图星数', (gain > 0 ? '+' + gain + ' ★ · ' : '') + '累计 ' + data.starTotal + ' / ' + data.starMax));
    }
  }
  info.push(infoRow('变体', esc(data.variantLabel || '经典')));
  if (isVariation && data.weekKey) info.push(infoRow('本周周期', esc(String(data.weekKey))));
  if (data.harvest && typeof data.harvest === 'object') {
    const dust = Number.isFinite(data.harvest.stardust) ? Math.max(0, Math.floor(data.harvest.stardust)) : 0;
    info.push(infoRow('本局星尘', '+' + dust));
    const achieved = Array.isArray(data.harvest.newAchievements) ? data.harvest.newAchievements : [];
    if (achieved.length > 0) {
      info.push(infoRow('新成就', esc(achieved.length + ' 枚：' + achieved.map((entry) => entry.name || entry.id || '').join('、'))));
    }
  }
  if (!isLevel && !isVariation && !data.hideBoard && Number.isFinite(Number(data.stardustBalance))) {
    info.push(infoRow('星尘余额', String(Math.max(0, Math.floor(Number(data.stardustBalance))))));
  }
  els.rDetail.innerHTML = (win ? '' : '<p class="outcome-line">' + (mistakesLoss ? '失误满啦 · 未通关' : '时间到 · 未通关') + '</p>') +
    '<div class="rd-sub">计分明细</div>' +
    '<ul class="rd-rows">' +
    detailRow('基础分', '+' + data.baseSum, 'is-plus', '（配对 ' + matchedCount + ' 次 × 13）') +
    detailRow('连击加成', '+' + data.comboSum, 'is-plus', '（连击越高越多，单次封顶 +18）') +
    detailRow('失误', '−' + data.pen, 'is-minus', '（误翻 ' + misses + ' 次 × 2' + (timeouts > 0 ? '，超时 ' + timeouts + ' 次不扣分' : '') + '）') +
    (win
      ? '<li class="rd-row"><span class="rd-row-k">全清奖励</span><b class="rd-row-v is-plus">+' + data.bonus +
        '</b><em class="rd-row-note">（含剩余时间分：31 + 剩余 ' + timeLeft + ' 秒 × 1）</em></li>'
      : '<li class="rd-row is-none"><span class="rd-row-k">全清奖励</span><span class="rd-row-v">未全清无奖励分</span></li>') +
    '</ul>' +
    (info.length > 0 ? '<div class="rd-sub">对局信息</div><ul class="rd-rows">' + info.join('') + '</ul>' : '');

  if (isVariation || data.hideBoard) {
    els.rBoardTitle.classList.add('hidden');
    els.rBoard.classList.add('hidden');
    els.rBoardTitle.innerHTML = '';
    els.rBoard.innerHTML = '';
  } else {
    els.rBoardTitle.classList.remove('hidden');
    els.rBoard.classList.remove('hidden');
    els.rBoardTitle.innerHTML = (isLevel
      ? '关卡榜 · ' + esc(data.levelName || data.levelKey)
      : '排行榜 · ' + esc(data.difficultyLabel) +
        (data.variantLabel ? ' · ' + esc(data.variantLabel) : '')) +
      (win && data.rank >= 0 && data.rank < 3 ? ' 🔥' : '');

    let rows = '<tr><th>#</th><th>昵称</th><th>得分</th><th>用时</th><th>连击</th><th>时间</th></tr>';
    (Array.isArray(data.board) ? data.board : []).forEach((r, i) => {
      const me = i === data.rank;
      rows += '<tr class="' + (me ? 'me' : '') + '"><td class="rk">' + (i + 1) + '</td><td>' + esc(r.name) +
        (me ? '<span class="newrec">·本次</span>' : '') + '</td><td>' + r.score + '</td><td>' + r.used +
        's</td><td>×' + r.combo + '</td><td>' + esc(r.date) + '</td></tr>';
    });
    els.rBoard.innerHTML = rows;
  }

  renderChallengePanel(els, data);
}
