import { itemCount, ownsItem, recordPurchase } from '../../core/economy.js';
import { nextFreeBoundary } from '../../core/freebies.js';
import { markNoticeRead, nextPendingNotice, shopGoodFor, unlockedItems } from '../../core/progression.js';
import { resolveSetCascade } from '../../core/sets.js';
import { variationForWeek, weekKeyFor } from '../../core/variation.js';
import { defaultNicknameForSeq } from '../../platform/account.js';
import { MENU_PREF_FIELDS } from '../../platform/storage.js';
import { applyLook } from '../render/look.js';
import { BGM_BY_SHOP_ID, soundscapeKeyFor } from '../sfx/soundscape.js';
import {
  defaultSelection,
  hasLockedAppearance,
  normalizeSelection,
  profileStardust,
  refreshMenuArt,
  renderMenuChips,
  restoreSelection,
} from '../render/menu.js';
import { renderStarMap, starMapState } from '../render/starmap.js';
import { createMenuDemo } from './menu-demo.js';

const NOTICE_COPY = Object.freeze({
  unlockables: Object.freeze({ title: '还有新内容可解锁' }),
  star_map: Object.freeze({ title: '星图怎么玩' }),
});

/** @param {any} profile @returns {number} 累计完成局数（含时间到；坏数据按 0） */
function profileTotalGames(profile) {
  const value = profile && profile.stats && typeof profile.stats === 'object' ? profile.stats.totalGames : 0;
  return Number.isInteger(value) && value > 0 ? value : 0;
}

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

// 券类即时购买后整体重渲染，第二次物理点击会落到新按钮：按商品短暂冷却防双击重复扣款
const TICKET_PURCHASE_COOLDOWN_MS = 450;

/**
 * 菜单场景：难度/系列/卡背池从 content/ 清单渲染；界面固定星穹典雅。
 * 第二步主表单只配置自由对局（系列→卡背→布局→难度→变体→开始），页头为星图入口（只进星图页）；
 * 星图页五页签（星轨/成就墙/解锁图鉴/星尘商店/变奏），星轨按章节展示关卡节点
 * （锁定/可挑战/已通关+星级），点击已解锁关直接开局，锁定关弹出详情卡；自由对局行为保持原样。
 * 昵称入 AccountAdapter（昵称即用），开局由组装层创建 Core 对局。
 * @param {{
 *   doc: Document,
 *   els: Record<string, any>,
 *   manifests: ReturnType<typeof import('../../content/loader.js').parseManifests>,
 *   art: Parameters<typeof renderMenuChips>[5],
 *   account: ReturnType<typeof import('../../platform/account.js').createAccountAdapter>,
 *   storage?: ReturnType<typeof import('../../platform/storage.js').createStorageAdapter>,
 *   sfx: ReturnType<typeof import('../sfx/audio.js').createSfx>,
 *   effects?: ReturnType<typeof import('../anim/effects.js').createEffects>,
 *   onStart: (selection: { difficulty: string, series: string, back: string, variant: string, layout: string }) => void,
 *   onStartLevel?: (levelKey: string, selection: { difficulty: string, series: string, back: string, variant: string, layout: string }) => void,
 *   onSoundscapeChange?: (soundscapeKey: string) => void,
 *   onSeriesChange?: (series: string) => void,
 *   ensureSeriesArt?: (seriesKey: string) => Promise<any>,
 *   onReminderTrigger?: (trigger: { returnTrigger: boolean, starMapEntry: boolean, noticeOpen: boolean }) => void,
 *   onReminderDismiss?: () => void,
 *   onProfileSaved?: (prevProfile: any, profile: any, saved: boolean) => void,
 *   onRequestVariation?: (variation?: any) => void,
 *   onRequestTrial?: (entry: { type: 'series' | 'back', key: string, label: string }) => void,
 *   onPurchaseFailed?: () => void,
 *   onPreviewBgm?: (item: any) => boolean,
 *   previewBgmId?: () => string | null,
 *   onSelectBgm?: (item: any) => boolean,
 *   selectedBgmId?: () => string | null,
 *   onFreeBoundary?: () => void,
 *   now?: () => Date,
 *   timers?: typeof defaultTimers,
 *   rand?: () => number,
 *   defaultNickname?: string,
 *   isNicknameLocked?: () => boolean,
 * }} options
 */
export function createMenuScene({ doc, els, manifests, art, account, storage, sfx, effects = null, defaultNickname: initialDefaultNickname, onStart, onStartLevel, onSoundscapeChange, onSeriesChange, ensureSeriesArt, onReminderTrigger, onReminderDismiss, onProfileSaved, onRequestVariation, onRequestTrial, onPurchaseFailed, onPreviewBgm, previewBgmId, onSelectBgm = null, selectedBgmId = null, onFreeBoundary = null, isNicknameLocked = null, historyNav = null, loadLeaderboard = null, loadLocalLeaderboard = null, now = () => new Date(), timers = defaultTimers, rand = Math.random }) {
  const loadProfile = () => (storage && typeof storage.loadProfile === 'function' ? storage.loadProfile() : null);
  const showToast = (/** @type {string} */ text) => {
    try {
      if (effects && typeof effects.toast === 'function') effects.toast(doc, text);
    } catch {
      // toast 失败不影响选择
    }
  };
  const nowMs = () => {
    try {
      const value = now();
      if (value instanceof Date) return value.getTime();
      return typeof value === 'number' ? value : Date.now();
    } catch {
      return Date.now();
    }
  };
  let freeTimerId = null;
  const menuVisible = () => Boolean(els.menu && !els.menu.classList.contains('hidden'));
  function clearFreeTimer() {
    if (freeTimerId === null) return;
    try {
      if (timers && typeof timers.clearTimeout === 'function') timers.clearTimeout(freeTimerId);
      else clearTimeout(freeTimerId);
    } catch {
      // 清理失败忽略
    }
    freeTimerId = null;
  }
  function scheduleFreeTimer() {
    clearFreeTimer();
    if (!menuVisible() || (doc && doc.hidden === true)) return;
    let boundary = null;
    try {
      boundary = nextFreeBoundary(manifests, nowMs());
    } catch {
      boundary = null;
    }
    if (boundary === null) return;
    const delay = Math.max(0, boundary - nowMs());
    const setTimer = timers && typeof timers.setTimeout === 'function' ? timers.setTimeout : setTimeout;
    freeTimerId = setTimer(() => {
      freeTimerId = null;
      if (!menuVisible() || (doc && doc.hidden === true)) return;
      handleFreeBoundaryTick();
    }, delay);
  }
  function handleFreeBoundaryTick() {
    if (!menuVisible()) return;
    if (typeof onFreeBoundary === 'function') {
      try {
        onFreeBoundary();
      } catch {
        // 刷新失败不影响界面
      }
    }
    if (step === 2 && mode === 'free') {
      render();
    } else {
      scheduleFreeTimer();
    }
  }
  const shopItemIds = (manifests.shop || []).map((item) => item.id);
  const permanentShopIds = new Set((manifests.shop || []).filter((item) => item && item.category !== 'ticket').map((item) => item.id));
  /** 本机新购未用永久物品 id（独立键 mm_v2_new_items，仅本地、不同步）；只认当前清单里的永久商品。 */
  function newShopItemIds() {
    try {
      const ids = storage && typeof storage.loadNewItems === 'function' ? storage.loadNewItems() : [];
      return Array.isArray(ids) ? ids.filter((id) => permanentShopIds.has(id)) : [];
    } catch {
      return [];
    }
  }
  function saveNewShopItemIds(ids) {
    try {
      if (storage && typeof storage.saveNewItems === 'function') storage.saveNewItems(ids);
    } catch {
      // 标记写失败不影响购买与选择
    }
  }
  function markNewShopItem(id) {
    if (!permanentShopIds.has(id)) return;
    const ids = newShopItemIds();
    if (ids.includes(id)) return;
    saveNewShopItemIds([...ids, id]);
  }
  function clearNewShopItem(id) {
    const ids = newShopItemIds();
    if (!ids.includes(id)) return false;
    saveNewShopItemIds(ids.filter((entry) => entry !== id));
    return true;
  }
  function clearNewShopItemForSelection(field, key) {
    if (field !== 'series' && field !== 'back') return;
    const ids = newShopItemIds();
    if (ids.length === 0) return;
    const shop = manifests.shop || [];
    const matched = ids.filter((id) => {
      const item = shop.find((entry) => entry && entry.id === id);
      return Boolean(item && item.category === field && item.target === key);
    });
    if (matched.length === 0) return;
    saveNewShopItemIds(ids.filter((id) => !matched.includes(id)));
  }
  function hasNewSkinItem() {
    const ids = newShopItemIds();
    if (ids.length === 0) return false;
    const shop = manifests.shop || [];
    return ids.some((id) => {
      const item = shop.find((entry) => entry && entry.id === id);
      return Boolean(item && item.category === 'skin');
    });
  }
  const initialProfile = loadProfile();
  let observedTotalGames = profileTotalGames(initialProfile);
  let noticeEligible = false;
  function loadStoredPrefs() {
    try {
      return storage && typeof storage.loadMenuPrefs === 'function' ? storage.loadMenuPrefs() : null;
    } catch {
      return null;
    }
  }
  /** 原始/最近一次写入的本机偏好；用于保留因锁定/非法而会话内回退的字段原值。 @type {Record<string, any> | null} */
  let storedPrefs = loadStoredPrefs();
  let selection = restoreSelection(manifests, storedPrefs, initialProfile, nowMs());
  let lastSoundscape = soundscapeKeyFor(manifests, selection); // 初始渲染不触发预览音，只在切换系列/卡背改变音景时播一遍
  let lastSeries = selection.series;
  let nicknameExplicit = false;
  let defaultNickname = typeof initialDefaultNickname === 'string' && initialDefaultNickname.trim() !== ''
    ? initialDefaultNickname.trim()
    : defaultNicknameForSeq(null);
  const initialProfileNickname = initialProfile && typeof initialProfile.nickname === 'string' ? initialProfile.nickname.trim() : '';
  if (initialProfileNickname !== '') {
    nicknameExplicit = true;
    account.login(initialProfileNickname);
  }
  let renderedDust = profileStardust(initialProfile);
  let step = 1;
  /** @type {'free' | 'levels'} */
  let mode = 'free';
  /** @type {string | null} */
  let activeNotice = null;
  /** @type {{ type: 'series' | 'back', key: string, label: string, unlockLevel?: string } | null} */
  let trialChoiceEntry = null;
  const sessionReadNotices = new Set();
  /** @type {Set<string>} */
  const ticketPurchaseCooldown = new Set();
  const demo = createMenuDemo({
    doc,
    boardEl: els.demoBoard,
    art,
    timers,
    rand,
    getSeriesPool: () => {
      const unlocked = new Set(unlockedItems(loadProfile(), manifests, nowMs()).series);
      return Object.keys(manifests.series)
        .filter((key) => unlocked.has(key))
        .map((key) => ({ key, ...manifests.series[key] }));
    },
  });

  /** @param {string} seriesKey */
  const seriesEntry = (seriesKey) => ({ key: seriesKey, ...manifests.series[seriesKey] });

  /**
   * 用户显式点选后写本机偏好：只更新被点选的字段（可多个，如系列联动卡背），其余字段保留原始偏好（锁定/非法回退值不覆盖原值）；
   * 非选牌字段（bgm/starmapTheme）取当前存储值，避免面板/曲目入口改过的字段被旧基线覆盖；overrides 覆盖同份偏好字段（如联动 BGM）；
   * 写失败不抛错不打断游戏。 @param {string | string[]} pickedFields @param {Record<string, string>} [overrides]
   */
  function persistSelection(pickedFields, overrides) {
    const selectionFields = new Set(['series', 'back', 'difficulty', 'variant', 'layout']);
    const picked = new Set(Array.isArray(pickedFields) ? pickedFields : [pickedFields]);
    /** @type {Record<string, string>} */
    const next = { ...selection };
    if (storedPrefs) {
      for (const field of MENU_PREF_FIELDS) {
        if (picked.has(field) || !selectionFields.has(field)) continue;
        const saved = storedPrefs[field];
        if (typeof saved === 'string' && saved !== selection[field]) next[field] = saved;
      }
    }
    const fresh = loadStoredPrefs();
    const external = fresh || storedPrefs;
    if (external) {
      for (const field of MENU_PREF_FIELDS) {
        if (selectionFields.has(field)) continue;
        const saved = external[field];
        if (typeof saved === 'string' && saved.trim() !== '') next[field] = saved;
      }
    }
    if (overrides && typeof overrides === 'object') {
      for (const field of MENU_PREF_FIELDS) {
        if (typeof overrides[field] === 'string') next[field] = overrides[field];
      }
    }
    // 无论写入是否成功都更新内存基线：写失败（配额满/存储不可写）时仍记住用户的显式选择，
    // 避免后续点选把先前的显式选择误当作回退值而保留回旧值；存储层写失败本身已静默返回 false。
    storedPrefs = next;
    try {
      if (storage && typeof storage.saveMenuPrefs === 'function') storage.saveMenuPrefs(next);
    } catch {
      // 注入存储抛错也不打断点选
    }
  }

  function hideNoticeModal() {
    if (els.noticeModal) {
      els.noticeModal.classList.add('hidden');
      delete els.noticeModal.dataset.notice;
    }
    activeNotice = null;
    if (historyNav) historyNav.close('notice');
  }

  function pendingNoticeId() {
    const id = nextPendingNotice(loadProfile());
    return id && !sessionReadNotices.has(id) ? id : null;
  }

  function showPendingNotice() {
    if (!noticeEligible || activeNotice) return;
    if (!els.noticeModal || !els.menu || els.menu.classList.contains('hidden') || step !== 2) return;
    const id = pendingNoticeId();
    if (!id || !NOTICE_COPY[id]) {
      noticeEligible = false;
      return;
    }
    noticeEligible = false; // 每局回菜单最多弹一条，其余阶段留到之后的局
    activeNotice = id;
    els.noticeModal.dataset.notice = id;
    if (els.noticeTitle) els.noticeTitle.textContent = NOTICE_COPY[id].title;
    els.noticeModal.classList.remove('hidden');
    if (historyNav) historyNav.push('notice', () => closeNotice());
    if (els.noticeOkBtn && typeof els.noticeOkBtn.focus === 'function') els.noticeOkBtn.focus();
  }

  function markActiveNoticeRead() {
    const id = activeNotice;
    if (!id) return;
    sessionReadNotices.add(id);
    hideNoticeModal();
    const prev = loadProfile();
    if (prev && storage && typeof storage.saveProfile === 'function') {
      const next = markNoticeRead(prev, id);
      let saved = false;
      try {
        saved = storage.saveProfile(next);
      } catch {
        saved = false;
      }
      if (saved && typeof onProfileSaved === 'function') onProfileSaved(prev, next, saved);
    }
    showPendingNotice();
  }

  /** 星图节点开局路径：沿用当前外观选择、无昵称自动提交。 @param {any} level */
  function startLevelFromMap(level) {
    sfx.init();
    sfx.click();
    if (!account.getUser()) commitNickname();
    if (onStartLevel) onStartLevel(level.key, { ...selection });
  }

  /**
   * 星尘商店实际扣款落盘：券买后即入库存；系列/卡背永久商品仅未拥有时可买。
   * 账本 recordPurchase → 保存成功才更新；失败不显示已扣。 @param {any} item
   */
  function purchaseItem(item) {
    const failed = () => {
      if (typeof onPurchaseFailed === 'function') onPurchaseFailed();
      return false;
    };
    if (!item || !item.available || !storage) return false;
    if (item.category === 'ticket' && ticketPurchaseCooldown.has(item.id)) return false;
    if (typeof storage.getDeviceId !== 'function' || typeof storage.saveProfile !== 'function') return false;
    const prev = loadProfile();
    if (!prev) return false;
    if (item.category === 'ticket') {
      if (item.effect === 'trial' && !hasLockedAppearance(manifests, prev, nowMs())) return false;
      if (item.effect !== 'variation' && item.effect !== 'trial') return false;
    } else if (item.category === 'series' || item.category === 'back') {
      if (!item.target || ownsItem(prev.economy, item.id)) return false;
    } else if (item.category === 'bgm') {
      if (!Object.hasOwn(BGM_BY_SHOP_ID, item.id) || ownsItem(prev.economy, item.id)) return false;
    } else if (item.category === 'skin') {
      if (ownsItem(prev.economy, item.id)) return false;
    } else {
      return false;
    }
    let economy;
    try {
      economy = recordPurchase(prev.economy, storage.getDeviceId(), item.id, item.price, shopItemIds);
    } catch {
      return failed();
    }
    const next = { ...prev, economy };
    let saved = false;
    try {
      saved = storage.saveProfile(next);
    } catch {
      saved = false;
    }
    if (!saved) return failed();
    if (item.category === 'ticket') {
      ticketPurchaseCooldown.add(item.id);
      timers.setTimeout(() => {
        ticketPurchaseCooldown.delete(item.id);
      }, TICKET_PURCHASE_COOLDOWN_MS);
    } else {
      // 永久物品购买成功记入本机「新购未用」标记（券不标）
      markNewShopItem(item.id);
      refreshNickUi();
    }
    if (typeof onProfileSaved === 'function') onProfileSaved(prev, next, saved);
    return true;
  }

  function currentVariation() {
    try {
      const value = now();
      const ms = value instanceof Date ? value.getTime() : Number(value);
      return variationForWeek(manifests, weekKeyFor(ms));
    } catch {
      return null;
    }
  }

  let starMapController = null;

  /** 返回/恢复页签：走当前渲染实例的无历史切页签入口，避免旧闭包操作已卸载 DOM。 */
  function showStarTab(tab) {
    if (starMapController && typeof starMapController.activateTab === 'function') {
      starMapController.activateTab(tab);
      return;
    }
    renderStarMapView(tab);
  }

  function destroyStarMapView() {
    if (starMapController && typeof starMapController.destroy === 'function') starMapController.destroy();
    starMapController = null;
  }

  function renderStarMapView(initialTab, focusLevelKey, codexFilter, initialChapter) {
    if (!els.starMap) return;
    destroyStarMapView();
    scheduleFreeTimer();
    const variation = currentVariation();
    const variationRecords = storage && typeof storage.loadVariationRecords === 'function'
      ? storage.loadVariationRecords()
      : {};
    starMapController = renderStarMap(doc, els, manifests, loadProfile(), (level) => {
      startLevelFromMap(level);
    }, {
      timers,
      initialTab,
      focusLevelKey,
      loadLeaderboard: typeof loadLeaderboard === 'function' ? loadLeaderboard : null,
      loadLocalLeaderboard: typeof loadLocalLeaderboard === 'function' ? loadLocalLeaderboard : null,
      codexFilter,
      initialChapter,
      art,
      ensureSeriesArt,
      variation,
      variationRecords,
      now,
      historyNav,
      onTabChange: (from, to) => {
        if (!historyNav || !to || from === to) return;
        historyNav.push('starTab', () => showStarTab(from));
      },
      onTryUnlock: (entry) => tryUnlockEntry(entry),
      onTrialAppearance: (entry) => {
        openTrialChoice(entry);
      },
      loadProfile: () => loadProfile(),
      onBuyItem: (item) => {
        if (!item) return false;
        return purchaseItem(item);
      },
      onPreviewBgm,
      previewBgmId,
      onSelectBgm,
      selectedBgmId,
      onStartVariation: (entry) => {
        if (typeof onRequestVariation === 'function') onRequestVariation(entry);
      },
      onShopDetailOpen: (item) => {
        if (!item || item.category === 'ticket') return;
        if (clearNewShopItem(item.id)) refreshNickUi();
      },
    }) || null;
  }

  /** 星图界面标准/明亮切换后重绘当前星图（保留当前页签、章节与图鉴筛选；明亮模式需重算标签避让布局）。 */
  function onStarmapThemeChanged() {
    if (mode !== 'levels' || step !== 2 || !els.starMap) return;
    const tab = starMapController && typeof starMapController.getTab === 'function' ? starMapController.getTab() : undefined;
    const filter = starMapController && typeof starMapController.getCodexFilter === 'function' ? starMapController.getCodexFilter() : undefined;
    const chapter = starMapController && typeof starMapController.getChapter === 'function' ? starMapController.getChapter() : undefined;
    renderStarMapView(tab, undefined, filter, chapter);
  }

  /** 页头星图入口：只展示累计星数/全通并进入星图页（不直接开局也保留下一关供 aria 说明）。 @param {any} profile */
  function renderHomeStarEntry(profile) {
    if (!els.homeStarEntry) return;
    const state = starMapState(manifests, profile);
    const nextIndex = state.levels.findIndex((level, index) => state.unlocked[index] && state.starsByKey[level.key] === 0);
    const nextLevel = nextIndex >= 0 ? state.levels[nextIndex] : null;
    const clearedCount = state.levels.filter((level) => state.starsByKey[level.key] > 0).length;
    const levelSummary = `已通关 ${clearedCount}/${state.levels.length} 关`;
    if (els.homeStarEntry.textContent !== '游玩星图') els.homeStarEntry.textContent = '游玩星图';
    els.homeStarEntry.setAttribute('aria-label', nextLevel
      ? `打开星图关卡 · 下一关 ${nextLevel.key}「${nextLevel.name}」 · ${levelSummary}`
      : `打开星图关卡 · 星图已全通 · ${levelSummary}`);
  }

  /** 卡背横滑容器：把当前/聚焦的卡背滚入可见区（只调横向 scrollLeft，不滚动面板）。 @param {any} chipEl */
  function revealBackChip(chipEl) {
    const picker = els.backPicker;
    if (!picker || !chipEl) return;
    if (typeof picker.getBoundingClientRect !== 'function' || typeof chipEl.getBoundingClientRect !== 'function') return;
    const pr = picker.getBoundingClientRect();
    const cr = chipEl.getBoundingClientRect();
    if (!pr.width) return;
    if (cr.left >= pr.left && cr.right <= pr.right) return;
    picker.scrollLeft = Math.max(0, picker.scrollLeft + (cr.left + cr.width / 2) - (pr.left + pr.width / 2));
  }

  function revealSelectedBack() {
    for (const box of [els.backChips, els.zodiacBackChips]) {
      if (!box || !box.children) continue;
      const found = Array.from(box.children).find((c) => c.dataset && c.dataset.v === selection.back);
      if (found) {
        revealBackChip(found);
        return;
      }
    }
  }

  /** 里程碑弹层：默认收起，点页头里程碑胶囊打开；关闭/遮罩/Esc/关闭按钮返回触发胶囊。 @param {boolean} open @param {boolean} [restoreFocus] */
  let starSummaryDocBound = false;
  function onStarSummaryDocKeydown(event) {
    if (!event || !els.starSummary || !els.starSummary.classList.contains('is-open')) return;
    if (event.key === 'Escape') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      setStarSummary(false, true);
      return;
    }
    if (event.key !== 'Tab') return;
    const close = els.starSummaryClose;
    if (close && typeof close.focus === 'function') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      close.focus();
    }
  }
  function bindStarSummaryDoc(bind) {
    if (!doc || typeof doc.addEventListener !== 'function' || typeof doc.removeEventListener !== 'function') return;
    if (bind && !starSummaryDocBound) {
      doc.addEventListener('keydown', onStarSummaryDocKeydown);
      starSummaryDocBound = true;
    } else if (!bind && starSummaryDocBound) {
      doc.removeEventListener('keydown', onStarSummaryDocKeydown);
      starSummaryDocBound = false;
    }
  }

  function setStarSummary(open, restoreFocus = false) {
    if (!els.starSummary || !els.starInfoBtn) return;
    const wasOpen = els.starSummary.classList.contains('is-open');
    els.starSummary.classList.toggle('is-open', open);
    els.starSummary.setAttribute('aria-hidden', String(!open));
    els.starInfoBtn.setAttribute('aria-expanded', String(open));
    if (doc.body && doc.body.classList) doc.body.classList.toggle('star-summary-open', open);
    bindStarSummaryDoc(open);
    if (open && !wasOpen && historyNav) historyNav.push('starSummary', () => setStarSummary(false, true));
    if (!open && wasOpen && historyNav) historyNav.close('starSummary');
    if (open) {
      const target = els.starSummaryClose || els.starSummary;
      if (typeof target.focus === 'function') target.focus();
    } else if (restoreFocus && typeof els.starInfoBtn.focus === 'function') {
      els.starInfoBtn.focus();
    }
  }

  /** 按当前步骤与模式切换可见区块（自由选牌 / 星图关卡 / 第一步昵称）。 */
  function applyView() {
    const inStep2 = step === 2;
    els.menu.dataset.mode = inStep2 ? mode : 'free';
    els.menuStep2.classList.toggle('hidden', !inStep2 || mode !== 'free');
    if (els.levelsView) els.levelsView.classList.toggle('hidden', !inStep2 || mode !== 'levels');
    if (inStep2 && mode === 'levels') return;
    setStarSummary(false);
  }

  /** @param {1 | 2} next */
  function showStep(next) {
    step = next;
    if (next === 1) {
      if (activeNotice) hideNoticeModal();
      noticeEligible = false;
      if (typeof onReminderDismiss === 'function') onReminderDismiss();
    }
    els.menuStep1.classList.toggle('hidden', next !== 1);
    els.menu.dataset.step = String(next);
    applyView();
  }

  /** @param {'free' | 'levels'} next */
  function setMode(next) {
    mode = next === 'levels' ? 'levels' : 'free';
    applyView();
    if (mode === 'levels' && step === 2) renderStarMapView();
    else if (mode === 'free' && step === 2) {
      destroyStarMapView();
      render();
    }
  }

  /** 档案码已绑定后昵称只读展示（不可修改，除非未来另行加入修改昵称道具）。 */
  function isLocked() {
    try {
      return typeof isNicknameLocked === 'function' && Boolean(isNicknameLocked());
    } catch {
      return false;
    }
  }

  function refreshNickUi() {
    const user = account.getUser();
    const name = user ? user.nickname : defaultNickname;
    const first = Array.from(name)[0] || '玩';
    if (els.nickShow && els.nickShow.textContent !== name) els.nickShow.textContent = name;
    if (els.nickAvatar && els.nickAvatar.textContent !== first) els.nickAvatar.textContent = first;
    if (els.starNickShow && els.starNickShow.textContent !== name) els.starNickShow.textContent = name;
    if (els.starNickAvatar && els.starNickAvatar.textContent !== first) els.starNickAvatar.textContent = first;
    const skinNew = hasNewSkinItem();
    for (const chip of [els.playerChip, els.starPlayerChip]) {
      if (!chip) continue;
      if (chip.classList) chip.classList.toggle('has-new', skinNew);
      const title = `玩家：${name}`;
      if (chip.title !== title) chip.title = title;
      chip.setAttribute('aria-label', `当前玩家 ${name}，点击打开玩家面板` + (skinNew ? '（有新购买的皮肤）' : ''));
    }
    if (els.nickHint) els.nickHint.textContent = `昵称会显示在本机排行榜 · 创建档案码时必填并随码同步 · 留空用「${defaultNickname}」`;
  }

  /** 访问序号异步到达：更新默认名显示/提示；显式昵称不被覆盖。 @param {string} name */
  function setDefaultNickname(name) {
    if (typeof name !== 'string' || name.trim() === '') return;
    const previous = defaultNickname;
    defaultNickname = name.trim();
    const user = account.getUser();
    if (!nicknameExplicit && user && user.nickname === previous) account.login('');
    refreshNickUi();
  }

  /** 写入/清除档案内昵称（随档案码同步；写失败不抛错，不改变进度）。 @param {string} name */
  function writeProfileNickname(name) {
    const prev = loadProfile();
    const current = prev && typeof prev.nickname === 'string' ? prev.nickname.trim() : '';
    if (current === name) return true;
    if (!name && current === '') return true;
    if (!prev || !storage || typeof storage.saveProfile !== 'function') return false;
    const next = { ...prev };
    if (name) next.nickname = name;
    else delete next.nickname;
    let saved = false;
    try {
      saved = storage.saveProfile(next);
    } catch {
      saved = false;
    }
    return saved;
  }

  /** 以档案内 nickname 为准同步展示名（恢复/换码/对账后调用）；已绑定无昵称回退默认，未绑定保留会话昵称。 */
  function syncNicknameFromProfile() {
    const profile = loadProfile();
    const stored = profile && typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
    if (stored !== '') {
      nicknameExplicit = true;
      account.login(stored);
      if (els.nick) els.nick.value = stored;
    } else if (isLocked()) {
      nicknameExplicit = false;
      if (account.getUser() !== null) account.login('');
      if (els.nick) els.nick.value = '';
    } else if (!nicknameExplicit) {
      if (els.nick) els.nick.value = '';
    }
    refreshNickUi();
  }

  function commitNickname() {
    if (isLocked()) {
      syncNicknameFromProfile();
      const user = account.getUser() || account.login(profileNickname() || '');
      refreshNickUi();
      return user;
    }
    const raw = typeof els.nick.value === 'string' ? els.nick.value : '';
    const text = raw.trim();
    nicknameExplicit = text !== '';
    const user = account.login(raw);
    refreshNickUi();
    return user;
  }

  /** 玩家面板保存昵称：空白恢复默认（非显式），非空即显式；写入档案并同步第一步输入框与两处玩家胶囊。 */
  function saveNickname(raw) {
    if (isLocked()) {
      syncNicknameFromProfile();
      return { explicit: nicknameExplicit, displayName: account.displayName(), locked: true };
    }
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text === '') {
      nicknameExplicit = false;
      if (els.nick) els.nick.value = '';
      account.login('');
    } else {
      nicknameExplicit = true;
      const user = account.login(text);
      if (els.nick) els.nick.value = user.nickname;
    }
    const saved = writeProfileNickname(text);
    refreshNickUi();
    return { explicit: nicknameExplicit, displayName: account.displayName(), saved };
  }

  /** 档案内已同步昵称（无则空）。 */
  function profileNickname() {
    const profile = loadProfile();
    return profile && typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
  }

  function nextFromNick() {
    commitNickname();
    showStep(2);
    render();
    if (mode === 'levels') renderStarMapView();
    scheduleFreeTimer();
  }

  function render() {
    const profile = loadProfile();
    renderedDust = profileStardust(profile);
    renderHomeStarEntry(profile);
    selection = normalizeSelection(manifests, selection, profile, nowMs());
    if (selection.series !== lastSeries) {
      lastSeries = selection.series;
      if (onSeriesChange) onSeriesChange(selection.series);
    }
    renderMenuChips(doc, els, manifests, selection, (field, key) => {
      sfx.init();
      sfx.click();
      const pickedProfile = loadProfile();
      const pickedNow = nowMs();
      const pickedFields = [field];
      const overrides = {};
      const skipped = [];
      let nextSelection = { ...selection, [field]: key };
      let cascadeBgmItem = null;
      if (field === 'series') {
        const cascade = resolveSetCascade(manifests, key, pickedProfile, pickedNow);
        if (cascade) {
          if (cascade.back) {
            if (cascade.back.available) {
              nextSelection.back = cascade.back.key;
              pickedFields.push('back');
            } else {
              skipped.push(`「${cascade.back.name}」未拥有，已保留当前卡背`);
            }
          }
          if (cascade.bgm) {
            if (cascade.bgm.available) {
              overrides.bgm = cascade.bgm.key;
              cascadeBgmItem = (manifests.shop || []).find((item) => item && item.id === cascade.bgm.itemId) || null;
            } else {
              skipped.push(`「${cascade.bgm.name}」未拥有，已保留当前音乐`);
            }
          }
        }
      }
      selection = normalizeSelection(manifests, nextSelection, pickedProfile, pickedNow);
      persistSelection(pickedFields, overrides);
      if (cascadeBgmItem && typeof onSelectBgm === 'function') {
        try {
          onSelectBgm(cascadeBgmItem);
        } catch {
          // 联动曲目失败不影响选择
        }
      }
      clearNewShopItemForSelection(field, key);
      for (const message of skipped) showToast(message);
      render();
    }, art, profile, newShopItemIds(), nowMs());
    applyLook(doc, manifests, selection);
    revealSelectedBack();
    demo.setSeries(seriesEntry(selection.series));
    const soundscapeKey = soundscapeKeyFor(manifests, selection);
    if (soundscapeKey !== lastSoundscape) {
      lastSoundscape = soundscapeKey;
      if (onSoundscapeChange) onSoundscapeChange(soundscapeKey);
    }
    scheduleFreeTimer();
  }

  function startFromMenu() {
    sfx.init();
    sfx.click();
    if (!account.getUser()) commitNickname();
    onStart({ ...selection });
  }

  /** @param {any} entry @returns {boolean} 是否立即开局 */
  function applyUnlockEntry(entry) {
    const prev = selection;
    selection = normalizeSelection(manifests, { ...selection, [entry.type]: entry.key }, loadProfile(), nowMs());
    if (MENU_PREF_FIELDS.some((field) => selection[field] !== prev[field])) {
      persistSelection(entry.type);
    }
    clearNewShopItemForSelection(entry.type, entry.key);
    if (entry.type === 'series') {
      if (mode !== 'free') {
        mode = 'free';
        applyView();
      }
      if (step === 1) showStep(2);
      render();
      return false;
    }
    render();
    return true;
  }

  /** 解锁图鉴「去试试」：系列切到该项回选牌页，难度/变体切到该项直接开局。 @param {any} entry */
  function tryUnlockEntry(entry) {
    sfx.init();
    sfx.click();
    const started = applyUnlockEntry(entry);
    if (started) {
      startFromMenu();
      return true;
    }
    return false;
  }

  els.nickNextBtn.addEventListener('click', () => {
    sfx.init();
    sfx.click();
    nextFromNick();
  });
  els.nick.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') nextFromNick();
  });
  function closeTrialChoice() {
    trialChoiceEntry = null;
    if (els.trialChoiceLayer) els.trialChoiceLayer.classList.add('hidden');
    if (historyNav) historyNav.close('trialChoice');
  }

  /**
   * 锁定外观选择层（关卡锁定系列 / 奖励卡背 / 商店在售系列与卡背共用）：
   * 去原解锁处或商店购买 / 用体验券玩一局（持有 N）/ 无券时导航去商店。
   * @param {{ type: 'series' | 'back', key: string, label: string, unlockLevel?: string }} entry
   */
  function openTrialChoice(entry) {
    if (!els.trialChoiceLayer || !entry) return false;
    const profile = loadProfile();
    const held = itemCount(profile ? profile.economy : null, 'trial_ticket');
    const isBack = entry.type === 'back';
    const shopGood = shopGoodFor(manifests, entry.type === 'series' ? 'series' : 'back', entry.key);
    const shopLevelCleared = !shopGood || !shopGood.requireLevel
      || Boolean(profile && profile.levels && profile.levels[shopGood.requireLevel]
        && Number(profile.levels[shopGood.requireLevel].stars) >= 1);
    const gatedShop = Boolean(shopGood && !shopLevelCleared);
    trialChoiceEntry = { ...entry, shopGood, gatedShop };
    let unlockDesc = `通关 ${entry.unlockLevel || ''} 解锁`;
    if (gatedShop) {
      unlockDesc = `通关 ${shopGood.requireLevel} 解锁`;
    } else if (shopGood) {
      unlockDesc = `在星尘商店花 ${shopGood.price} 星尘永久解锁`;
    } else if (isBack) {
      const milestone = manifests.levels.milestones.find((ms) => ms.rewardBack === entry.key);
      unlockDesc = milestone ? `累计 ${milestone.stars} 星解锁` : '累计星数解锁';
    }
    const shopUnlock = Boolean(shopGood && !gatedShop);
    if (els.trialChoiceTitle) els.trialChoiceTitle.textContent = (shopUnlock ? '获得' : '解锁') + `「${entry.label}」`;
    if (els.trialChoiceDesc) {
      els.trialChoiceDesc.textContent = `${unlockDesc}，或用 1 张体验券试玩一局。`;
    }
    if (els.trialChoiceUnlockBtn) {
      els.trialChoiceUnlockBtn.textContent = gatedShop
        ? '去关卡解锁'
        : (shopUnlock ? '去商店购买' : (isBack ? '去星图解锁' : '去关卡解锁'));
      const unlockAria = gatedShop
        ? `去第 ${shopGood.requireLevel} 关解锁`
        : (shopUnlock
          ? `去星尘商店购买${entry.label}`
          : (isBack ? '去星图累积星数解锁' : `去第 ${entry.unlockLevel} 关解锁`));
      els.trialChoiceUnlockBtn.setAttribute('aria-label', unlockAria);
    }
    if (els.trialChoiceTrialBtn) {
      els.trialChoiceTrialBtn.textContent = `用体验券玩一局（持有 ${held}）`;
      els.trialChoiceTrialBtn.disabled = held < 1;
      els.trialChoiceTrialBtn.setAttribute('aria-disabled', String(held < 1));
      els.trialChoiceTrialBtn.setAttribute('aria-label', `用体验券玩一局，持有 ${held} 张`);
    }
    if (els.trialChoiceShopBtn) {
      els.trialChoiceShopBtn.classList.toggle('hidden', shopUnlock || held >= 1);
    }
    const trialWasOpen = !els.trialChoiceLayer.classList.contains('hidden');
    els.trialChoiceLayer.classList.remove('hidden');
    if (!trialWasOpen && historyNav) historyNav.push('trialChoice', () => closeTrialChoice());
    const focusTarget = held >= 1 ? els.trialChoiceTrialBtn : els.trialChoiceUnlockBtn;
    if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
    return true;
  }

  if (els.trialChoiceUnlockBtn) {
    els.trialChoiceUnlockBtn.addEventListener('click', () => {
      const entry = trialChoiceEntry;
      if (!entry) return;
      closeTrialChoice();
      if (entry.gatedShop) openStarMap('trail', entry.shopGood.requireLevel);
      else if (entry.shopGood) openStarMap('shop');
      else openStarMap('trail', entry.type === 'back' ? undefined : entry.unlockLevel);
    });
  }
  if (els.trialChoiceTrialBtn) {
    els.trialChoiceTrialBtn.addEventListener('click', () => {
      const entry = trialChoiceEntry;
      if (!entry || els.trialChoiceTrialBtn.disabled) return;
      sfx.init();
      sfx.click();
      closeTrialChoice();
      if (typeof onRequestTrial === 'function') {
        onRequestTrial({ type: entry.type, key: entry.key, label: entry.label });
      }
    });
  }
  if (els.trialChoiceShopBtn) {
    els.trialChoiceShopBtn.addEventListener('click', () => {
      closeTrialChoice();
      openStarMap('shop');
    });
  }
  if (els.trialChoiceCancelBtn) els.trialChoiceCancelBtn.addEventListener('click', closeTrialChoice);
  if (els.trialChoiceLayer) {
    els.trialChoiceLayer.addEventListener('click', (event) => {
      if (event && event.target === els.trialChoiceLayer) closeTrialChoice();
    });
    els.trialChoiceLayer.addEventListener('keydown', (event) => {
      if (!event || event.key !== 'Escape') return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      closeTrialChoice();
    });
  }

  /** @param {any} el @param {any} node */
  function containsNode(el, node) {
    if (!el || !node) return false;
    if (node === el) return true;
    if (typeof el.contains === 'function') return el.contains(node);
    let cur = node.parentNode;
    while (cur) {
      if (cur === el) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  /** 切到星图页后若焦点仍留在已隐藏的选牌页或 body，落到星图页可见返回按钮。 */
  function focusStarMapIfFocusLost() {
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== doc.documentElement) {
      if (containsNode(els.levelsView, active)) return;
      const fromFree = containsNode(els.menuStep2, active) || active === els.homeStarEntry;
      if (!fromFree) return;
    }
    if (els.starMapBackBtn && typeof els.starMapBackBtn.focus === 'function') els.starMapBackBtn.focus();
  }

  /** @param {string} [tab] 星图页签：trail / achievements / codex / shop / variation @param {string} [focusLevelKey] 定位并打开该关详情 @param {string} [codexFilter] 解锁图鉴类目筛选 */
  function openStarMap(tab, focusLevelKey, codexFilter) {
    sfx.init();
    sfx.click();
    if (step !== 2) nextFromNick();
    const wasLevels = mode === 'levels';
    const prevTab = els.levelsView && els.levelsView.dataset ? els.levelsView.dataset.tab : '';
    mode = 'levels';
    applyView();
    setStarSummary(false);
    if (historyNav) {
      if (!wasLevels) historyNav.push('starMap', () => setMode('free'));
      else if (tab && tab !== prevTab) historyNav.push('starTab', () => showStarTab(prevTab || 'trail'));
    }
    renderStarMapView(tab, focusLevelKey, codexFilter);
    focusStarMapIfFocusLost();
    if (typeof onReminderDismiss === 'function') onReminderDismiss();
    if (typeof onReminderTrigger === 'function') {
      onReminderTrigger({ returnTrigger: false, starMapEntry: true, noticeOpen: Boolean(activeNotice) });
    }
  }

  function leaveStarMap() {
    setMode('free');
    if (historyNav) historyNav.close('starMap');
  }
  if (els.starInfoBtn) {
    els.starInfoBtn.addEventListener('click', () => {
      sfx.init();
      sfx.click();
      setStarSummary(true);
    });
  }
  if (els.starSummaryClose) {
    els.starSummaryClose.addEventListener('click', () => setStarSummary(false, true));
  }
  if (els.starSummary) {
    els.starSummary.addEventListener('click', (event) => {
      if (event && event.target === els.starSummary) setStarSummary(false, true);
    });
    els.starSummary.addEventListener('keydown', (event) => {
      if (!event) return;
      if (event.key === 'Escape') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        setStarSummary(false, true);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = [els.starSummaryClose]
        .filter((el) => el && typeof el.focus === 'function');
      if (focusables.length === 0) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      focusables[0].focus();
    });
  }
  if (els.homeStarEntry) {
    els.homeStarEntry.addEventListener('click', () => openStarMap());
  }
  if (els.homeShopEntry) {
    els.homeShopEntry.addEventListener('click', () => openStarMap('shop'));
  }
  if (els.homeLeaderboardEntry) {
    els.homeLeaderboardEntry.addEventListener('click', () => openStarMap('leaderboard'));
  }
  if (els.backPicker) {
    els.backPicker.addEventListener('focusin', (event) => {
      const target = event && event.target;
      if (target && target.dataset && typeof target.dataset.v === 'string') revealBackChip(target);
    });
  }
  if (els.starMapBackBtn) {
    els.starMapBackBtn.addEventListener('click', () => {
      sfx.init();
      sfx.click();
      if (typeof onReminderDismiss === 'function') onReminderDismiss();
      leaveStarMap();
    });
  }
  for (const id of ['lockMoreDiff', 'lockMoreVariant', 'lockMoreSeries', 'lockMoreBack']) {
    const btn = els[id];
    if (!btn) continue;
    btn.addEventListener('click', () => {
      openStarMap('codex', undefined, btn.dataset.filter);
    });
  }

  els.startBtn.addEventListener('click', () => {
    startFromMenu();
  });

  const closeNotice = () => {
    if (!activeNotice) return;
    sfx.init();
    sfx.click();
    markActiveNoticeRead();
  };
  if (els.noticeCloseBtn) els.noticeCloseBtn.addEventListener('click', closeNotice);
  if (els.noticeOkBtn) els.noticeOkBtn.addEventListener('click', closeNotice);
  if (els.noticeModal) {
    els.noticeModal.addEventListener('click', (event) => {
      if (event && event.target === els.noticeModal) closeNotice();
    });
    els.noticeModal.addEventListener('keydown', (event) => {
      if (!event || event.key !== 'Escape') return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      closeNotice();
    });
  }
  if (els.noticeUnlockBtn) {
    els.noticeUnlockBtn.addEventListener('click', () => {
      if (!activeNotice) return;
      markActiveNoticeRead();
      openStarMap('codex');
    });
  }
  if (els.noticeMapBtn) {
    els.noticeMapBtn.addEventListener('click', () => {
      if (!activeNotice) return;
      markActiveNoticeRead();
      openStarMap('trail');
    });
  }

  render();
  refreshNickUi();

  return {
    /** @param {'free' | 'levels'} [nextMode] @param {{ tab?: string, focusLevelKey?: string | null, pick?: { type: string, key: string } }} [options] 返回菜单时定位到自由选牌或星图页 */
    show(nextMode, options) {
      if (nextMode === 'levels' || nextMode === 'free') mode = nextMode;
      const pick = options && options.pick;
      if (pick && (pick.type === 'series' || pick.type === 'back') && typeof pick.key === 'string' && pick.key) {
        const prev = selection;
        selection = normalizeSelection(manifests, { ...selection, [pick.type]: pick.key }, loadProfile(), nowMs());
        if (selection[pick.type] !== prev[pick.type]) persistSelection(pick.type);
      }
      const currentGames = profileTotalGames(loadProfile());
      noticeEligible = currentGames > observedTotalGames;
      observedTotalGames = currentGames;
      const completedGame = noticeEligible;
      syncNicknameFromProfile();
      const user = account.getUser();
      els.nick.value = user && nicknameExplicit ? user.nickname : '';
      refreshNickUi();
      showStep(user || isLocked() ? 2 : 1);
      render();
      if (user && mode === 'levels') renderStarMapView(options && options.tab, options && options.focusLevelKey);
      els.menu.classList.remove('hidden');
      revealSelectedBack();
      showPendingNotice();
      demo.show(seriesEntry(selection.series));
      scheduleFreeTimer();
      if (completedGame && typeof onReminderTrigger === 'function') {
        onReminderTrigger({ returnTrigger: true, starMapEntry: mode === 'levels', noticeOpen: Boolean(activeNotice) });
      }
    },
    hide() {
      els.menu.classList.add('hidden');
      clearFreeTimer();
      destroyStarMapView();
      if (activeNotice) hideNoticeModal();
      closeTrialChoice();
      noticeEligible = false;
      if (typeof onReminderDismiss === 'function') onReminderDismiss();
      demo.hide();
    },
    /** 关键节点说明弹窗是否正在展示（提醒互斥用）。 */
    isNoticeOpen() {
      return Boolean(activeNotice);
    },
    /** 页面隐藏/可见同步给装饰牌局与限免定时器（菜单本身被对局隐藏时不受影响）。 @param {boolean} hidden */
    setPageHidden(hidden) {
      demo.setSuspended(hidden);
      if (hidden) clearFreeTimer();
      else if (menuVisible()) handleFreeBoundaryTick();
    },
    getSelection() {
      return { ...selection };
    },
    /** 商店实际扣款落盘（详情层与券卡购买共用）。 @param {any} item */
    purchaseItem(item) {
      return purchaseItem(item);
    },
    getStep() {
      return step;
    },
    /** 玩家面板昵称输入框预填值：显式昵称（含第一步已填）才预填，默认昵称留空。 */
    getNicknameEditValue() {
      const typed = typeof els.nick.value === 'string' ? els.nick.value.trim() : '';
      if (nicknameExplicit) return typed || account.displayName();
      return typed;
    },
    /** 玩家面板昵称提示：未绑定说明必填与同步；已绑定说明只读。 */
    nicknamePanelHint(bound = false) {
      return bound
        ? '随档案码同步 · 不可修改'
        : '创建档案码时必填，随档案码同步';
    },
    /** 玩家面板保存昵称（空白恢复默认，非空即显式并写入档案）。 */
    saveNickname(raw) {
      return saveNickname(raw);
    },
    /** 已绑定后只读展示的昵称（档案昵称优先）。 */
    getDisplayNickname() {
      return profileNickname() || account.displayName();
    },
    /** 玩家是否显式填过昵称（留空使用默认「玩家+序号」不算）。 */
    hasExplicitNickname() {
      return nicknameExplicit || Boolean(els.nick && typeof els.nick.value === 'string' && els.nick.value.trim() !== '');
    },
    /** 访问序号异步返回后更新默认昵称显示（不覆盖显式昵称）。 @param {string} name */
    setDefaultNickname(name) {
      setDefaultNickname(name);
    },
    /** 提交第一步输入框昵称（含显式状态），供挑战应战等外部入口复用。 */
    commitNickname() {
      return commitNickname();
    },
    /** 跨设备恢复成功后刷新当前菜单视图（解锁 chip/未解锁计数/星图页/档案昵称）。 */
    refreshProfile() {
      syncNicknameFromProfile();
      if (mode === 'levels' && step === 2) {
        const currentTab = els.levelsView && els.levelsView.dataset ? els.levelsView.dataset.tab : undefined;
        renderStarMapView(currentTab);
        return;
      }
      render();
    },
    /** 刷新两处玩家按钮的新购皮肤角标（购买/选用/打开详情清标记后调用）。 */
    refreshPlayerNewDots() {
      refreshNickUi();
    },
    /** 星图界面标准/明亮切换后重绘当前星图（保留页签/章节/筛选）。 */
    onStarmapThemeChanged() {
      onStarmapThemeChanged();
    },
    /** 自己成绩上传成功后立即刷新当前排行榜页签（不在排行榜页签时无操作）。 */
    refreshLeaderboard() {
      if (starMapController && typeof starMapController.getTab === 'function' && starMapController.getTab() === 'leaderboard') {
        return starMapController.refreshLeaderboard();
      }
      return false;
    },
    /** @returns {'free' | 'levels'} */
    getMode() {
      return mode;
    },
    /** 回到选牌页并同步移除星图历史记录（外部入口/返回键用）。 */
    leaveStarMap() {
      leaveStarMap();
    },
    /** 图案懒加载到达后就地刷新缩略图/预览/演示牌局（不重建按钮）；传入系列 key 时仅刷新该系列。 @param {string} [seriesKey] */
    refresh(seriesKey) {
      const profile = loadProfile();
      if (profileStardust(profile) !== renderedDust) {
        render();
        return;
      }
      const activeKey = refreshMenuArt(doc, els, manifests, selection, art, seriesKey, profile, nowMs());
      if (!seriesKey || seriesKey === activeKey) demo.refresh();
      renderHomeStarEntry(profile);
    },
  };
}
