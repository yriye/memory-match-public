import {
  clearChallengeManualField,
  isLevelResult,
  renderLevelReward,
  renderResult,
  resetChallengeCopyView,
  resultStarCount,
} from '../render/result.js';
import { copyText } from '../clipboard.js';
import { createInviteQrToggle } from '../invite.js';

/** @typedef {import('../challenge.js').ChallengePayload} ChallengePayload */

/** 结算仪式感节奏：每颗已获星间隔 180ms、单星回弹 280ms（3 星总 640ms ≤ 0.8s）；提示条约 0.6s 后淡入。 */
export const RESULT_CEREMONY = Object.freeze({
  STAR_STEP_MS: 180,
  STAR_POP_MS: 280,
  NOTICE_DELAY_MS: 600,
});

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

/** @param {Record<string, any>} els */
function prefersReducedMotion(els) {
  const doc = els.result && els.result.ownerDocument;
  const view = doc && doc.defaultView;
  const mm = (view && typeof view.matchMedia === 'function' && view.matchMedia.bind(view))
    || (typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia.bind(globalThis) : null);
  try {
    return !!(mm && mm('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

/**
 * 终局展示场景：游戏结束仍停留在原界面（牌桌可见），在牌局下方展示概览数据与按钮。
 * 通关时持续飘落彩纸并逐星；时间到时切惜败态（无星、无最佳、无彩纸，主按钮文字化「再来一局」）。
 * 关卡通关额外显示「下一关」主按钮（最后一关为「返回星图」）与星图进度提示；按钮始终立即可点。
 * 「详情」弹出计分明细与本机 Top10 弹窗，关闭弹窗不清空概览/彩纸。
 * 再来一局、返回菜单或再次开局时清空彩纸、关闭弹窗并复位全部仪式状态。
 * @param {{
 *   els: Record<string, any>,
 *   onAgain: () => void,
 *   onMenu: () => void,
 *   onNext?: (nextLevelKey: string) => void,
 *   onOpenShop?: () => void,
 *   createChallengeUrl?: (payload: ChallengePayload) => { ok: boolean, url?: string, reason?: string },
 *   sfx?: ReturnType<typeof import('../sfx/audio.js').createSfx>,
 *   effects?: ReturnType<typeof import('../anim/effects.js').createEffects>,
 *   timers?: typeof defaultTimers,
 *   manifests?: ReturnType<typeof import('../../content/loader.js').parseManifests>,
 *   art?: any,
 *   ensureSeriesArt?: (seriesKey: string) => Promise<any>,
 * }} options
 */
export function createResultScene({ els, onAgain, onMenu, onNext, onOpenShop, createChallengeUrl, sfx, effects, timers = defaultTimers, manifests = null, art = null, ensureSeriesArt = null, historyNav = null }) {
  /** @type {Set<any>} */
  const pending = new Set();
  const rewardHandledKeyEvents = new WeakSet();
  /** @type {((event: any) => void) | null} */
  let rewardDocKeyHandler = null;
  let detailOpen = false;
  /** @type {any} */
  let detailReturnFocus = null;
  /** 关卡奖励界面主按钮的下一关：章节末关为 null（主按钮返回星图） */
  /** @type {string | null} */
  let rewardNextKey = null;
  let rewardVisible = false;
  /** @type {Record<string, any> | null} */
  let rewardData = null;
  /** @type {Set<string>} */
  const rewardArtTried = new Set();
  /** @type {ChallengePayload | null} */
  let challengePayload = null;
  let challengeMode = 'share';
  /** @type {ReturnType<typeof createInviteQrToggle> | null} */
  let qrToggle = null;

  /** @param {() => void} fn @param {number} ms */
  function schedule(fn, ms) {
    const id = timers.setTimeout(() => {
      pending.delete(id);
      fn();
    }, ms);
    pending.add(id);
  }

  /** @param {boolean} open */
  function setDetail(open) {
    const wasOpen = detailOpen;
    if (open && !wasOpen) {
      detailReturnFocus = (rewardVisible && els.lrDetailBtn) || els.detailBtn || null;
    }
    detailOpen = open;
    els.result.classList.toggle('hidden', !open);
    els.detailBtn.classList.toggle('open', open);
    els.detailBtn.setAttribute('aria-expanded', String(open));
    els.detailBtn.title = open ? '收起详情' : '查看详情';
    els.detailLabel.textContent = open ? '收起' : '详情';
    if (els.lrDetailBtn) {
      els.lrDetailBtn.classList.toggle('open', open);
      els.lrDetailBtn.setAttribute('aria-expanded', String(open));
      els.lrDetailBtn.title = open ? '收起明细' : '查看明细';
      els.lrDetailBtn.textContent = open ? '收起明细' : '查看明细';
    }
    if (open && !wasOpen && historyNav) historyNav.push('resultDetail', () => setDetail(false));
    if (!open && wasOpen && historyNav) historyNav.close('resultDetail');
    if (open) {
      if (els.detailCloseBtn && typeof els.detailCloseBtn.focus === 'function') els.detailCloseBtn.focus();
    } else if (wasOpen) {
      const target = detailReturnFocus;
      detailReturnFocus = null;
      if (target && typeof target.focus === 'function') target.focus();
    }
  }

  function placeChallenge(slot) {
    if (!els.rChallenge || !slot) return;
    if (els.rChallenge.parentNode !== slot) slot.appendChild(els.rChallenge);
  }

  /** 重绘关卡奖励界面；牌面系列图案缺失时按需加载后仅刷新奖励区。 */
  function drawLevelReward(data, rewardsOnly = false) {
    const missing = renderLevelReward(els, data, { manifests, art, rewardsOnly });
    if (rewardsOnly || typeof ensureSeriesArt !== 'function') return;
    for (const key of missing) {
      if (rewardArtTried.has(key)) continue;
      rewardArtTried.add(key);
      let task;
      try {
        task = ensureSeriesArt(key);
      } catch {
        task = null;
      }
      Promise.resolve(task).catch(() => null).then(() => {
        if (rewardVisible && rewardData === data) drawLevelReward(data, true);
      });
    }
  }

  function rewardFocusables() {
    const manualField = els.rChallengeManual && els.rChallengeManual.children ? els.rChallengeManual.children[0] : null;
    return [
      els.rChallengeCopyBtn,
      qrToggle && qrToggle.button,
      manualField,
      els.rChallengeLink,
      els.lrNextBtn,
      els.lrDetailBtn,
      els.lrAgainBtn,
      els.lrMapBtn,
    ].filter((el) => el && !el.hidden && !el.classList.contains('hidden') && typeof el.focus === 'function');
  }

  /** 奖励主层 Tab 陷阱：层内与焦点落 body 时均生效；明细打开时让位给明细弹窗。 */
  function onRewardKeydown(event) {
    if (!event || event.key !== 'Tab') return;
    if (!rewardVisible || detailOpen) return;
    if (!els.levelReward || els.levelReward.classList.contains('hidden')) return;
    if (rewardHandledKeyEvents.has(event)) return;
    const focusables = rewardFocusables();
    if (focusables.length === 0) return;
    rewardHandledKeyEvents.add(event);
    const current = focusables.indexOf(event.target);
    const active = focusables.indexOf(els.levelReward.ownerDocument && els.levelReward.ownerDocument.activeElement);
    const at = current >= 0 ? current : active;
    const nextIndex = event.shiftKey
      ? (at <= 0 ? focusables.length - 1 : at - 1)
      : (at < 0 || at === focusables.length - 1 ? 0 : at + 1);
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    focusables[nextIndex].focus();
  }

  function bindRewardDocKey() {
    if (rewardDocKeyHandler) return;
    const owner = copyDocument();
    if (!owner || typeof owner.addEventListener !== 'function') return;
    rewardDocKeyHandler = onRewardKeydown;
    owner.addEventListener('keydown', rewardDocKeyHandler);
  }

  function unbindRewardDocKey() {
    if (!rewardDocKeyHandler) return;
    const owner = copyDocument();
    if (owner && typeof owner.removeEventListener === 'function') owner.removeEventListener('keydown', rewardDocKeyHandler);
    rewardDocKeyHandler = null;
  }

  /** @returns {Document | null} */
  function copyDocument() {
    const owner = els.result && els.result.ownerDocument;
    return owner || null;
  }

  if (els.rChallengeQrSlot && copyDocument()) {
    qrToggle = createInviteQrToggle({ doc: copyDocument(), url: '', label: '挑战邀请二维码', size: 180 });
    if (qrToggle && qrToggle.element) els.rChallengeQrSlot.appendChild(qrToggle.element);
    if (qrToggle && qrToggle.button) {
      qrToggle.button.addEventListener('click', () => {
        if (!qrToggle.isExpanded()) return;
        const panel = qrToggle.panel;
        const scroller = panel && typeof panel.closest === 'function' ? panel.closest('.lr-card, .result-panel') : null;
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
      });
    }
  }

  let copyToken = 0;

  /** 复制/分享成功：清空手动回退控件并写入反馈。 */
  function finishChallengeCopySuccess(message) {
    if (els.rChallengeCopyMsg) els.rChallengeCopyMsg.textContent = message;
    if (els.rChallengeLink) {
      els.rChallengeLink.value = '';
      els.rChallengeLink.classList.add('hidden');
    }
    clearChallengeManualField(els);
  }

  /** 生成当前挑战/回战链接；失败返回 null。 */
  function buildCurrentChallengeUrl() {
    if (!challengePayload) return null;
    try {
      const built = typeof createChallengeUrl === 'function' ? createChallengeUrl(challengePayload) : null;
      return built && built.ok && typeof built.url === 'string' ? built.url : null;
    } catch {
      return null;
    }
  }

  /** 更新二维码地址；无链接或生成失败时隐藏二维码入口。 */
  function syncChallengeQr() {
    if (!qrToggle) return;
    qrToggle.setUrl(buildCurrentChallengeUrl() || '');
  }

  /** 取消在途复制反馈并复位手动链接框与二维码（重开/隐藏/重定向结算时调用）。 */
  function resetChallengeCopy() {
    copyToken += 1;
    resetChallengeCopyView(els);
    if (qrToggle) qrToggle.setUrl('');
  }

  /** 生成并复制当前挑战/回战链接；失败时展示可手动复制的文本，不中断结算。 */
  async function copyChallengeLink() {
    const url = buildCurrentChallengeUrl();
    if (!url) {
      if (els.rChallengeCopyMsg) els.rChallengeCopyMsg.textContent = '链接生成失败，请重试';
      return;
    }
    const token = ++copyToken;
    const copied = await copyText(url, copyDocument());
    if (token !== copyToken) return;
    if (copied) {
      finishChallengeCopySuccess(challengeMode === 'compare' ? '回战链接已复制' : '挑战链接已复制');
      return;
    }
    if (els.rChallengeCopyMsg) els.rChallengeCopyMsg.textContent = '复制失败，请手动复制下方链接';
    if (els.rChallengeLink) {
      els.rChallengeLink.value = url;
      els.rChallengeLink.classList.remove('hidden');
      if (typeof els.rChallengeLink.focus === 'function') els.rChallengeLink.focus();
      if (typeof els.rChallengeLink.select === 'function') els.rChallengeLink.select();
    }
  }

  /** 让下方概览与按钮在可滚动游戏区中完整露出（不依赖底栏遮挡）。 */
  function revealDock() {
    if (typeof els.resultDock.scrollIntoView !== 'function') return;
    try {
      els.resultDock.scrollIntoView({ block: 'nearest' });
    } catch {
      els.resultDock.scrollIntoView();
    }
  }

  /** 通关加 result-open 收紧牌桌给下方概览留位；惜败加 result-loss 让概览浮在牌桌上、不挪动牌桌。 */
  function setResultOpen(open, win) {
    const doc = els.result && els.result.ownerDocument;
    const body = doc && doc.body;
    if (!body || !body.classList) return;
    body.classList.toggle('result-open', open && win);
    body.classList.toggle('result-loss', open && !win);
  }

  /** 取消仪式定时器、清空持续彩纸、关闭详情弹窗并复位动画类（关闭/再来一局/重开结算时调用）。 */
  function reset() {
    for (const id of pending) timers.clearTimeout(id);
    pending.clear();
    unbindRewardDocKey();
    rewardVisible = false;
    rewardData = null;
    rewardNextKey = null;
    rewardArtTried.clear();
    for (const el of [els.levelReward, els.result]) {
      if (el && el.dataset) delete el.dataset.starmapOrigin;
    }
    if (els.levelReward) els.levelReward.classList.add('hidden');
    if (els.lrStars) els.lrStars.classList.remove('playing');
    if (els.lrBest) els.lrBest.classList.remove('show');
    if (els.lrRewards) els.lrRewards.innerHTML = '';
    if (els.lrNote) {
      els.lrNote.textContent = '';
      els.lrNote.classList.add('hidden');
    }
    if (els.lrNextBtn) els.lrNextBtn.textContent = '';
    if (els.lrMapBtn) els.lrMapBtn.classList.remove('hidden');
    detailReturnFocus = null;
    els.rStars.classList.remove('playing');
    els.rBest.classList.remove('show');
    els.resultDock.classList.remove('is-loss');
    els.result.classList.remove('is-loss');
    if (els.rHarvest) els.rHarvest.classList.add('hidden');
    if (els.rHarvestDust) els.rHarvestDust.textContent = '';
    if (els.rHarvestBalance) {
      els.rHarvestBalance.textContent = '';
      els.rHarvestBalance.classList.add('hidden');
    }
    if (els.rLevelStar) {
      els.rLevelStar.classList.add('hidden');
      els.rLevelStar.innerHTML = '';
    }
    if (els.rVariationShopBtn) els.rVariationShopBtn.classList.add('hidden');
    if (els.rChallenge) els.rChallenge.classList.add('hidden');
    els.againBtn.disabled = false;
    challengePayload = null;
    challengeMode = 'share';
    resetChallengeCopy();
    setDetail(false);
    els.cfLayer.replaceChildren();
  }

  els.againBtn.addEventListener('click', () => {
    if (els.againBtn.disabled) return;
    onAgain();
  });
  els.menuBtn.addEventListener('click', () => onMenu());
  if (els.rVariationShopBtn) {
    els.rVariationShopBtn.addEventListener('click', () => {
      if (typeof onOpenShop === 'function') onOpenShop();
    });
  }
  els.detailBtn.addEventListener('click', () => setDetail(true));
  els.detailCloseBtn.addEventListener('click', () => setDetail(false));
  if (els.lrDetailBtn) els.lrDetailBtn.addEventListener('click', () => setDetail(true));
  if (els.lrAgainBtn) els.lrAgainBtn.addEventListener('click', () => onAgain());
  if (els.lrMapBtn) els.lrMapBtn.addEventListener('click', () => onMenu());
  if (els.levelReward) els.levelReward.addEventListener('keydown', onRewardKeydown);
  if (els.lrNextBtn) {
    els.lrNextBtn.addEventListener('click', () => {
      if (rewardNextKey) {
        if (onNext) onNext(rewardNextKey);
      } else {
        onMenu();
      }
    });
  }
  if (els.rChallengeCopyBtn) {
    els.rChallengeCopyBtn.addEventListener('click', () => {
      void copyChallengeLink();
    });
  }
  els.result.addEventListener('click', (/** @type {any} */ e) => {
    if (e && e.target === els.result) setDetail(false);
  });
  /** 明细弹窗打开期间在 document 上监听：即使点击弹窗内非聚焦文字使焦点落回 body，Esc/Tab 仍由弹窗接管。 */
  function onResultDocKeydown(/** @type {any} */ event) {
    if (!event || !detailOpen) return;
    if (event.key === 'Escape') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      setDetail(false);
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = [els.detailCloseBtn]
      .filter((el) => el && !el.classList.contains('hidden') && typeof el.focus === 'function');
    if (focusables.length === 0) return;
    const current = focusables.indexOf(event.target);
    const active = focusables.indexOf(els.result.ownerDocument && els.result.ownerDocument.activeElement);
    const at = current >= 0 ? current : active;
    const nextIndex = event.shiftKey
      ? (at <= 0 ? focusables.length - 1 : at - 1)
      : (at < 0 || at === focusables.length - 1 ? 0 : at + 1);
    if (typeof event.preventDefault === 'function') event.preventDefault();
    focusables[nextIndex].focus();
  }
  const resultDoc = els.result && els.result.ownerDocument;
  if (resultDoc && typeof resultDoc.addEventListener === 'function') {
    resultDoc.addEventListener('keydown', onResultDocKeydown);
  }

  return {
    /** @param {Parameters<typeof renderResult>[1] & { bestNotice?: string, nextLevelKey?: string | null }} data */
    show(data) {
      reset();
      const info = data.challenge;
      challengePayload = info && info.replyPayload ? info.replyPayload : null;
      challengeMode = info && info.mode === 'compare' ? 'compare' : 'share';
      const win = Boolean(data.win);
      els.resultDock.classList.toggle('is-loss', !win);
      els.result.classList.toggle('is-loss', !win);
      renderResult(els, data);
      const isLevel = isLevelResult(data);
      for (const el of [els.levelReward, els.result]) {
        if (el && el.dataset) {
          if (isLevel) el.dataset.starmapOrigin = 'true';
          else delete el.dataset.starmapOrigin;
        }
      }
      const isVariation = Boolean(data.variation);
      const isLevelWin = win && isLevel;
      const isFreeWin = win && !isLevel && !isVariation;
      placeChallenge(isLevelWin ? els.levelRewardChallenge : els.resultChallengeSlot);
      syncChallengeQr();

      const reduced = prefersReducedMotion(els);
      if (isLevelWin) {
        const chapterLast = Boolean(data.chapterLast) || !data.nextLevelKey;
        rewardVisible = true;
        rewardData = data;
        rewardNextKey = chapterLast ? null : data.nextLevelKey || null;
        bindRewardDocKey();
        drawLevelReward(data);
        setResultOpen(false, false);
        els.resultDock.classList.add('hidden');
        els.levelReward.classList.remove('hidden');
        if (els.lrNextBtn && typeof els.lrNextBtn.focus === 'function') els.lrNextBtn.focus();
        const notice = data.bestNotice || '';
        const count = resultStarCount(data);
        if (!reduced && effects) effects.celebrationConfetti(els.cfLayer);
        if (reduced) {
          if (notice) {
            els.rBest.classList.add('show');
            if (els.lrBest) els.lrBest.classList.add('show');
          }
          return;
        }
        if (count > 0) {
          els.rStars.classList.add('playing');
          if (els.lrStars) els.lrStars.classList.add('playing');
          if (sfx) sfx.star(0);
          for (let i = 1; i < count; i++) {
            schedule(() => {
              if (sfx) sfx.star(i);
            }, i * RESULT_CEREMONY.STAR_STEP_MS);
          }
        }
        if (notice) {
          schedule(() => {
            els.rBest.classList.add('show');
            if (els.lrBest) els.lrBest.classList.add('show');
          }, RESULT_CEREMONY.NOTICE_DELAY_MS);
        }
        return;
      }

      setResultOpen(true, win);
      els.resultDock.classList.remove('hidden');
      // 时间到（未通关）：惜败概览浮在牌桌上，不生成彩纸、不逐星、不提示个人最佳。
      if (!win) return;
      revealDock();

      if (isFreeWin && !reduced && els.rHarvestDust) {
        const dust = data.harvest && Number.isFinite(data.harvest.stardust)
          ? Math.max(0, Math.floor(data.harvest.stardust))
          : 0;
        if (dust > 0) {
          els.rHarvestDust.textContent = '本局 +0 星尘';
          const steps = 6;
          const stepMs = 40;
          for (let i = 1; i <= steps; i += 1) {
            schedule(() => {
              const value = i === steps ? dust : Math.round((dust * i) / steps);
              els.rHarvestDust.textContent = '本局 +' + value + ' 星尘';
            }, i * stepMs);
          }
        }
      }
      if (!reduced && effects) effects.celebrationConfetti(els.cfLayer);
      const notice = data.bestNotice || '';
      if (reduced) {
        if (notice) {
          els.rBest.classList.add('show');
          revealDock();
        }
        return;
      }

      const count = resultStarCount(data);
      if (count > 0) {
        els.rStars.classList.add('playing');
        if (sfx) sfx.star(0);
        for (let i = 1; i < count; i++) {
          schedule(() => {
            if (sfx) sfx.star(i);
          }, i * RESULT_CEREMONY.STAR_STEP_MS);
        }
      }
      if (notice) {
        schedule(() => {
          els.rBest.classList.add('show');
          revealDock();
        }, RESULT_CEREMONY.NOTICE_DELAY_MS);
      }
    },
    hide() {
      reset();
      setResultOpen(false, false);
      els.resultDock.classList.add('hidden');
    },
  };
}
