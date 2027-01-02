import { loadAbstractArt, loadManifests, loadSeriesArt } from '../content/browser-loader.js';
import { SCORING } from '../core/rules.js';
import { itemCount, ownsItem, recordUse, stardustBalance } from '../core/economy.js';
import { isFreeActive } from '../core/freebies.js';
import { unlockedItems, unlockedZodiacBacks, unlockEntries, applyRoundSettlement, applyVariationSettlement } from '../core/progression.js';
import { variationForWeek, weekKeyFor } from '../core/variation.js';
import { createGame, effectiveMemorizeSeconds, resolveVariant } from '../core/state.js';
import { createDeck } from '../core/shuffle.js';
import { levelStars, milestoneProgress } from '../core/levels.js';
import { mulberry32 } from '../core/rng.js';
import { createStorageAdapter } from '../platform/storage.js';
import { createAccountAdapter, defaultNicknameForSeq } from '../platform/account.js';
import { createAssetAdapter } from '../platform/asset.js';
import { createTelemetryAdapter } from '../platform/telemetry.js';
import { createProfileSync, hasSubstantiveProgress } from '../platform/profile-sync.js';
import { createGameRecordsStore, newRecordId, isBetterRecord } from '../platform/game-records.js';
import { buildLocalLeaderboard, fetchLeaderboard } from '../platform/leaderboard.js';
import { renderRecordsPanelHtml } from './render/records.js';
import { freeDisplay } from './render/freebie.js';
import { VISIT_TIMEOUT_MS, createVisitSeqLoader, readVisitSeqCache } from '../platform/visit.js';
import { hasSeriesArt, pickArts } from './render/art.js';
import { applyLook, injectLookCss } from './render/look.js';
import { showHud } from './render/hud.js';
import { LAYOUTS, availableBacks, layoutLabel, normalizeSelection, resolveLayout, restoreSelection } from './render/menu.js';
import { personalBestNotice } from './render/result.js';
import { levelStarInfo, levelStartView, starMapState } from './render/starmap.js';
import { createEffects } from './anim/effects.js';
import { createSfx } from './sfx/audio.js';
import { BGM_BY_SHOP_ID, BGM_START_DELAY_MS, HOME_BGM_KEY, createSoundscape, soundscapeKeyFor } from './sfx/soundscape.js';
import { createJuice } from './juice/juice.js';
import { CHALLENGE_LIMITS, CHALLENGE_VERSION_V2, buildChallengeUrl, buildReplyPayload, compareChallengeResults, decodeChallenge, encodeChallenge } from './challenge.js';
import { clearUrlParam, siteBaseHref } from './invite.js';
import { createNavHistory } from './nav-history.js';
import { createMemorizeScene } from './scenes/memorize.js';
import { createMenuScene } from './scenes/menu.js';
import { createPlayScene } from './scenes/play.js';
import { createResultScene } from './scenes/result.js';
import { createProfileCodeScene } from './scenes/profile-code.js';
import { createRoomScene } from './scenes/room.js';

/** @typedef {import('./challenge.js').ChallengePayload} ChallengePayload */

const ELEMENT_IDS = [
  'hud', 'tval', 'sval', 'cval', 'aval', 'mval', 'hMistakes', 'ringWrap', 'ringFg', 'bgmBtn', 'muteBtn', 'quitBtn',
  'board', 'resultDock', 'rSummary', 'rLevelNote', 'rChallenge', 'rChallengeMsg', 'rChallengeDiffs', 'rChallengeCopyBtn', 'rChallengeQrSlot', 'rChallengeManual', 'rChallengeCopyMsg', 'rChallengeLink', 'resultChallengeSlot', 'levelRewardChallenge', 'memoTip', 'memoNum', 'menu', 'nick', 'diffChips', 'variantChips', 'themeChips', 'backChips',
  'challengeBanner', 'challengeBannerText', 'challengeAcceptBtn', 'challengeIgnoreBtn',
  'startBtn', 'result', 'cfLayer', 'rTitle', 'rStars', 'rBest', 'rStats', 'againBtn', 'detailBtn', 'detailLabel', 'menuBtn',
  'rDetail', 'rBoardTitle', 'rBoard', 'detailCloseBtn', 'rDetailTitle',
  'gameBar', 'gDiff', 'gVariant', 'gSeries', 'gRemain', 'seriesPreview', 'gLevel',
  'menuStep1', 'menuStep2', 'levelsView', 'starMap', 'starProgress',
  'starProgressWrap', 'starProgressBar', 'starMapBackBtn', 'starMapHint',
  'starMilestone', 'starTitles', 'starMilestoneNotice',
  'nickNextBtn', 'playerChip', 'nickShow', 'starPlayerChip', 'starNickShow', 'starNickAvatar',
  'profileNickSection', 'profileNickInput', 'profileNickSaveBtn', 'profileNickHint', 'profileNickMsg',
  'profileStarThemeSection', 'profileStarThemeTitle', 'profileStarThemeClassic', 'profileStarThemeBright', 'profileStarThemeNote',
  'memoCount', 'buildStamp', 'demoBoard',
  'layoutChips', 'gLayout',
  'menuBgmBtn', 'menuMuteBtn',
  'levelReward', 'lrKicker', 'lrTitle', 'lrLevel', 'lrStars', 'lrBest', 'lrRewards', 'lrNote',
  'lrNextBtn', 'lrDetailBtn', 'lrAgainBtn', 'lrMapBtn',
  'levelStartLayer', 'levelStartCloseBtn', 'levelStartKicker', 'levelStartTitle', 'levelStartStar',
  'levelStartConstraints', 'levelStartRewards', 'levelStartCancelBtn', 'levelStartConfirmBtn',
];

/** 0046 渐进解锁新增元素（可选：旧假 DOM 测试夹具缺失时不阻断启动，功能按缺失元素降级）。 */
const OPTIONAL_ELEMENT_IDS = [
  'zodiacBacksTitle', 'zodiacBackChips',
  'lockMoreDiff', 'lockMoreVariant', 'lockMoreSeries', 'lockMoreBack',
  'step1ArchiveLink',
  'noticeModal', 'noticeCloseBtn', 'noticeTitle', 'noticeUnlockBtn', 'noticeMapBtn', 'noticeOkBtn',
  'saveProgressReminder', 'saveReminderSaveBtn', 'saveReminderCloseBtn',
  'rHarvest', 'rHarvestDust', 'rHarvestAch', 'rHarvestBalance', 'rHarvestNote', 'rLevelStar',
  'starOverview', 'starSummaryStats', 'starMilestoneList', 'starInfoBtn', 'starSummary', 'starSummaryClose',
  'starDustChip', 'starBgmBtn', 'starMuteBtn',
  'homeStarEntry', 'homeRoomEntry', 'backPicker',
  'homeShopEntry', 'starShopEntry', 'homeLeaderboardEntry', 'starLeaderboardEntry',
  'roomEntryPanel', 'roomEntryCloseBtn', 'roomEntryTitle', 'roomEntryDesc', 'roomEntryMsg',
  'roomCreateBtn', 'roomCodeInput', 'roomJoinBtn', 'roomEntryCreateWrap',
  'roomLobbyPanel', 'roomLobbyCloseBtn', 'roomLobbyTitle', 'roomCode', 'roomLobbyMsg',
  'roomInviteLink', 'roomCopyCodeBtn', 'roomCopyLinkBtn', 'roomQrSlot',
  'roomCopyMsg', 'roomLinkManual', 'roomMembersCount', 'roomMembers',
  'roomSettingsSummary', 'roomSettingsHost', 'roomSettingsGuest',
  'roomSettingsToggle', 'roomSettingsToggleText', 'roomSettingsBody',
  'roomSeriesChips', 'roomBackChips', 'roomLayoutChips', 'roomDiffChips', 'roomVariantChips', 'roomBgmChips', 'roomBgmGroup',
  'roomWaitHint', 'roomStartHint', 'roomLeaveBtn', 'roomStartBtn',
  'roomRoundBar', 'roomOpponents', 'roomRoundMsg', 'roomRoundRetryBtn',
  'roomWaitPanel', 'roomWaitTitle', 'roomWaitSelf', 'roomWaitList',
  'roomCountdown', 'roomCountdownNum',
  'roomResultPanel', 'roomResultTitle', 'roomResultMeta', 'roomResultMsg', 'roomResultTable',
  'roomRematchWait', 'roomRematchBtn', 'roomResultLeaveBtn',
  'roomQuitLayer', 'roomQuitText', 'roomQuitCancelBtn', 'roomQuitConfirmBtn',
  'nickHint', 'nickAvatar',
  'profileCodePanel', 'profilePanelClose', 'profilePanelTitle', 'profilePanelDesc', 'profilePanelMsg',
  'profileNickEditRow', 'profileNickValue',
  'profileUnboundView', 'profileCodeInput', 'profileCharsetHint', 'profileRestoreBtn', 'profileGenerateLink', 'profileGenerateNote',
  'profileSwitchBackBtn', 'profileGenRow', 'profileSwitchBtn',
  'profileBoundView', 'profileBoundCode', 'profileCopyBtn', 'profileCopyMsg', 'profileSyncStatus', 'profileSyncNowBtn', 'profileBoundSecondary',
  'profileConfirmLayer', 'profileConfirmText', 'profileConfirmCancelBtn', 'profileConfirmBtn',
  'profileCodeModal', 'profileCreatedTitle', 'profileCodeModalText', 'profileCreatedCode', 'profileCreatedCopyBtn', 'profileCreatedCopyMsg',
  'profileSavedCheck', 'profileSavedCheckLabel', 'profileCreatedCloseBtn',
  'ticketConfirmLayer', 'ticketConfirmTitle', 'ticketConfirmText', 'ticketConfirmBtn', 'ticketConfirmCancelBtn',
  'trialChoiceLayer', 'trialChoiceTitle', 'trialChoiceDesc', 'trialChoiceUnlockBtn', 'trialChoiceTrialBtn',
  'trialChoiceShopBtn', 'trialChoiceCancelBtn',
  'rVariationShopBtn',
  'bgmTrackBtn', 'menuBgmTrackBtn', 'starBgmTrackBtn', 'bgmTrackMenu', 'bgmTrackList',
  'profileViewSwitch', 'profileViewPlayer', 'profileViewPrefs', 'profilePlayerPane', 'profilePrefsPane',
];

/** 音效/背景音乐开关的统一线性 SVG 图标：底栏与选牌页/星图页头共用，开启与关闭形状明显不同。 */
const AUDIO_ICON_PATHS = Object.freeze({
  bgmOn: '<path d="M9 18V5l10-2v13M9 9l10-2"/><circle cx="7" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="17" cy="16" r="2" fill="currentColor" stroke="none"/>',
  bgmOff: '<path d="M9 18V5l10-2v13M9 9l10-2"/><circle cx="7" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="17" cy="16" r="2" fill="currentColor" stroke="none"/><path d="M3.5 3.5l17 17"/>',
  muteOn: '<path d="M4 9v6h4l5 4V5L8 9H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  muteOff: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
});
const audioIconSvg = (name) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${AUDIO_ICON_PATHS[name]}</svg>`;

/** 秒数展示（变奏记录 usedMs → X.X 秒）。 */
function formatUsedSeconds(usedMs) {
  const seconds = Math.round((Number.isFinite(usedMs) ? usedMs : 0) / 100) / 10;
  return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + ' 秒';
}

/** 终局分数/用时统一夹到协议范围（秒 → ms）。 @param {any} event */
function roundEventMetrics(event) {
  const score = Number.isFinite(event && event.score) ? Number(event.score) : 0;
  const used = Number.isFinite(event && event.used) ? Number(event.used) : 0;
  return {
    score: Math.min(CHALLENGE_LIMITS.scoreMax, Math.max(CHALLENGE_LIMITS.scoreMin, Math.round(score))),
    usedMs: Math.min(CHALLENGE_LIMITS.usedMsMax, Math.max(CHALLENGE_LIMITS.usedMsMin, Math.round(used * 1000))),
  };
}

const defaultTimers = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
  setInterval: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setInterval(fn, ms),
  clearInterval: (/** @type {any} */ id) => clearInterval(id),
};

/**
 * 组装层：加载内容 → 建适配器 → 建四场景 → 按 Core dispatch/事件流驱动。
 * 仅通过 game.dispatch 发指令、game.subscribe 收事件、game.getState 读只读快照。
 * @param {{
 *   doc: Document,
 *   manifests: ReturnType<typeof import('../content/loader.js').parseManifests>,
 *   art: ReturnType<typeof import('../content/loader.js').parseArt>,
 *   backend: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void },
 *   now?: () => Date,
 *   sfx?: ReturnType<typeof createSfx>,
 *   effects?: ReturnType<typeof createEffects>,
 *   timers?: typeof defaultTimers,
 *   testMode?: boolean,
 *   testRound?: number,
 *   seedFn?: () => number,
 *   extraEventSubscribers?: ((event: any, context: any) => void)[],
 *   telemetry?: ReturnType<typeof createTelemetryAdapter>,
 *   build?: { updatedAt?: string } | null,
 *   loadSeriesArt?: (seriesKey: string) => Promise<Record<string, string>>,
 *   loadAbstractArt?: () => Promise<{ templates: readonly string[], colors: readonly string[] }>,
 *   challengeParam?: string | null,
 *   roomParam?: string | null,
 *   profileSync?: ReturnType<typeof createProfileSync> | null,
 *   fetchImpl?: Function | null,
 *   visitStorage?: any,
 *   roomStorage?: any,
 *   win?: any,
 *   nav?: any,
 * }} options
 */
export function createApp(options) {
  const {
    doc,
    manifests,
    art,
    backend,
    now = () => new Date(),
    timers = defaultTimers,
    testMode = false,
    testRound,
    seedFn = () => (Math.random() * 0xffffffff) >>> 0,
    extraEventSubscribers = [],
    telemetry = createTelemetryAdapter(),
    build = null,
    loadSeriesArt: loadSeriesArtOption = null,
    loadAbstractArt: loadAbstractArtOption = null,
    challengeParam = null,
    roomParam = null,
    profileSync = null,
    fetchImpl: fetchImplOption,
    visitStorage: visitStorageOption,
    roomStorage: roomStorageOption,
    win: winOption,
    nav: navOption,
  } = options || {};
  if (!doc) throw new TypeError('document is required');
  if (!manifests || !art) throw new TypeError('manifests and art are required');
  if (!backend) throw new TypeError('storage backend is required');
  const clockMs = () => {
    try {
      const value = now();
      if (value instanceof Date) return value.getTime();
      if (typeof value === 'number') return value;
    } catch {
      // 回退本机时钟
    }
    return Date.now();
  };

  const els = /** @type {Record<string, any>} */ ({});
  for (const id of ELEMENT_IDS) {
    const el = doc.getElementById(id);
    if (!el) throw new Error(`missing element #${id}`);
    els[id] = el;
  }
  for (const id of OPTIONAL_ELEMENT_IDS) {
    const el = doc.getElementById(id);
    if (el) els[id] = el;
  }

  const sfx = options.sfx || createSfx();
  const effects = options.effects || createEffects({
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    now: timers.now,
  });
  const soundscape = createSoundscape({ sfx, timers });
  syncAudioBtns();
  const juice = createJuice({ doc, els, sfx, effects, timers });
  // 账本 bought 白名单：券记库存，系列/牌背等永久商品 bought≥1 即已拥有（同设备合并 max，不升档案版本）
  const shopItemIds = (manifests.shop || []).map((item) => item.id);
  /** 已购背景音乐曲目与本机曲目选择（独立本机偏好，不入档案/同步）。 */
  let bgmOwnedTracks = [];
  let bgmPref = 'auto';
  /** @type {'free' | 'level' | 'variation' | 'room' | 'challenge' | null} */
  let currentMode = null;
  /** @type {any} */
  let roomRound = null;
  /** @type {any} */
  let bgmTrackOpener = null;
  const storage = createStorageAdapter({ backend, now, ticketIds: shopItemIds });
  const gameRecords = createGameRecordsStore({ storage: backend });
  const BRIGHT_SKIN_ID = 'bright_skin';
  /** 本机新购永久物品标记（独立键 mm_v2_new_items，仅本地、不同步）。 */
  function isNewShopItem(id) {
    try {
      const ids = storage.loadNewItems();
      return Array.isArray(ids) && ids.includes(id);
    } catch {
      return false;
    }
  }
  function clearNewShopItem(id) {
    try {
      const ids = storage.loadNewItems();
      if (!Array.isArray(ids) || !ids.includes(id)) return false;
      storage.saveNewItems(ids.filter((entry) => entry !== id));
      return true;
    } catch {
      return false;
    }
  }
  function normalizeStarmapTheme(value) {
    return value === 'bright' ? 'bright' : 'classic';
  }
  function profileOwnsBrightSkin(profile) {
    return ownsItem(profile && profile.economy, BRIGHT_SKIN_ID);
  }
  function effectiveStarmapTheme(requested, profile) {
    return normalizeStarmapTheme(requested) === 'bright' && profileOwnsBrightSkin(profile) ? 'bright' : 'classic';
  }
  let starmapTheme = 'classic';
  try {
    const prefs = storage.loadMenuPrefs();
    starmapTheme = effectiveStarmapTheme(prefs && prefs.starmapTheme, storage.loadProfile());
  } catch {
    starmapTheme = 'classic';
  }
  function applyStarmapThemeMarker(theme) {
    const value = normalizeStarmapTheme(theme);
    for (const el of [doc.documentElement, doc.body, els.levelsView]) {
      if (el && el.dataset) el.dataset.starmapTheme = value;
    }
  }
  function setStarmapThemePref(theme) {
    const value = normalizeStarmapTheme(theme);
    if (value === 'bright') {
      let owned = false;
      try {
        owned = profileOwnsBrightSkin(storage.loadProfile());
      } catch {
        owned = false;
      }
      if (!owned) return;
    }
    starmapTheme = value;
    applyStarmapThemeMarker(value);
    try {
      const prefs = storage.loadMenuPrefs() || {};
      storage.saveMenuPrefs({ ...prefs, starmapTheme: value });
    } catch {
      // 写失败仍保留本次会话所选模式
    }
    if (value === 'bright' && clearNewShopItem(BRIGHT_SKIN_ID)) {
      try {
        if (menu && typeof menu.refreshPlayerNewDots === 'function') menu.refreshPlayerNewDots();
      } catch {
        // 角标刷新失败不影响换肤
      }
    }
    try {
      if (menu && typeof menu.onStarmapThemeChanged === 'function') menu.onStarmapThemeChanged();
    } catch {
      // 星图未打开或重绘失败不影响本次会话模式
    }
  }
  /** 档案变化（购买/恢复/换码/同步）后重新判定明亮皮肤是否可用，未拥有回退标准。 */
  function revalidateStarmapTheme(profile = null) {
    let next = 'classic';
    try {
      const prefs = storage.loadMenuPrefs();
      const current = profile || storage.loadProfile();
      next = effectiveStarmapTheme(prefs && prefs.starmapTheme, current);
    } catch {
      next = 'classic';
    }
    if (next === starmapTheme) return next;
    starmapTheme = next;
    applyStarmapThemeMarker(next);
    try {
      if (menu && typeof menu.onStarmapThemeChanged === 'function') menu.onStarmapThemeChanged();
    } catch {
      // 重绘失败不影响本次会话模式
    }
    return next;
  }
  applyStarmapThemeMarker(starmapTheme);
  bgmPref = loadBgmPref();
  refreshBgmTracks();
  // 默认昵称 = 玩家 + 标签会话访问序号（缓存命中同步预置，未命中先 玩家000，异步领号后更新；不写档案/绑定）
  const fetchImpl = typeof fetchImplOption === 'function'
    ? fetchImplOption
    : (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const visitStorage = visitStorageOption || null;
  const roomStorage = roomStorageOption !== undefined ? roomStorageOption : visitStorage;
  const winSource = winOption !== undefined
    ? winOption
    : (typeof globalThis !== 'undefined' && globalThis.window ? globalThis.window : null);
  const navSource = navOption !== undefined
    ? navOption
    : (typeof globalThis !== 'undefined' && globalThis.navigator ? globalThis.navigator : null);
  const historyNav = createNavHistory({ win: winSource });
  let gameRecordActive = false;
  let defaultNickname = defaultNicknameForSeq(readVisitSeqCache(visitStorage));
  const visitLoader = createVisitSeqLoader({ fetchImpl, storage: visitStorage, timeoutMs: VISIT_TIMEOUT_MS });
  const account = createAccountAdapter({
    defaultNickname: () => defaultNickname,
  });
  const assets = createAssetAdapter(manifests);
  const profileCode = createProfileCodeScene({
    doc,
    els,
    profileSync,
    effects,
    timers,
    loadProfile: storage.loadProfile,
    now,
    getNicknameValue: () => menu.getNicknameEditValue(),
    getNicknameDisplay: () => menu.getDisplayNickname(),
    getNicknameHint: (bound) => menu.nicknamePanelHint(bound),
    hasExplicitNickname: () => menu.hasExplicitNickname(),
    saveNickname: (raw) => menu.saveNickname(raw),
    getStarmapTheme: () => starmapTheme,
    setStarmapTheme: (theme) => setStarmapThemePref(theme),
    isBrightSkinOwned: () => profileOwnsBrightSkin(storage.loadProfile()),
    renderRecords: () => renderRecordsPanelHtml(manifests, gameRecords.load()),
    onProfileChanged: (kind) => {
      revalidateStarmapTheme();
      if (menu && typeof menu.refreshProfile === 'function') menu.refreshProfile();
      void syncRecordsAfterBind(kind || 'changed');
    },
    onSyncSuccess: () => {
      void syncRecordsAfterSync();
    },
    historyNav,
  });
  let profileStartupDone = false;
  let recordsFlushInFlight = null;
  let currentTrialRun = false;
  let reminderChecking = false;
  /** @type {{ returnTrigger: boolean, starMapEntry: boolean, noticeOpen: boolean } | null} */
  let queuedReminderTrigger = null;
  /** @type {(() => void) | null} */
  let ticketConfirmHandler = null;
  /** @type {{ levelKey: string, sel: any, challenge: ChallengePayload | null } | null} */
  let levelStartPending = null;
  /** @type {any} */
  let levelStartReturnFocus = null;

  function closeTicketConfirm() {
    ticketConfirmHandler = null;
    if (els.ticketConfirmLayer) els.ticketConfirmLayer.classList.add('hidden');
    historyNav.close('ticketConfirm');
  }

  const levelStartHandledKeyEvents = new WeakSet();
  /** @type {((event: any) => void) | null} */
  let levelStartDocKeyHandler = null;

  function onLevelStartKeydown(event) {
    if (!event || levelStartHandledKeyEvents.has(event)) return;
    if (!els.levelStartLayer || els.levelStartLayer.classList.contains('hidden')) return;
    if (event.key === 'Escape') {
      levelStartHandledKeyEvents.add(event);
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      closeLevelStartConfirm(false);
      return;
    }
    if (event.key !== 'Tab') return;
    levelStartHandledKeyEvents.add(event);
    const focusables = [els.levelStartCloseBtn, els.levelStartCancelBtn, els.levelStartConfirmBtn]
      .filter((el) => el && typeof el.focus === 'function');
    if (focusables.length === 0) return;
    const current = focusables.indexOf(doc.activeElement);
    const nextIndex = event.shiftKey
      ? (current <= 0 ? focusables.length - 1 : current - 1)
      : (current < 0 || current === focusables.length - 1 ? 0 : current + 1);
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    focusables[nextIndex].focus();
  }

  function bindLevelStartDocKey() {
    if (levelStartDocKeyHandler || typeof doc.addEventListener !== 'function') return;
    levelStartDocKeyHandler = (event) => onLevelStartKeydown(event);
    doc.addEventListener('keydown', levelStartDocKeyHandler);
  }

  function unbindLevelStartDocKey() {
    if (!levelStartDocKeyHandler) return;
    if (typeof doc.removeEventListener === 'function') doc.removeEventListener('keydown', levelStartDocKeyHandler);
    levelStartDocKeyHandler = null;
  }

  function dismissLevelStartConfirm() {
    levelStartPending = null;
    levelStartReturnFocus = null;
    unbindLevelStartDocKey();
    if (els.levelStartLayer) {
      els.levelStartLayer.classList.add('hidden');
      if (els.levelStartLayer.dataset) delete els.levelStartLayer.dataset.starmapOrigin;
    }
    historyNav.close('levelStart');
  }

  /** 星图关卡开始前确认：突出约束限制、奖励小字；取消不产生任何写入。 */
  function openLevelStartConfirm(level, sel, challenge) {
    if (!els.levelStartLayer) return false;
    const wasHidden = els.levelStartLayer.classList.contains('hidden');
    const view = levelStartView(manifests, level, storage.loadProfile());
    els.levelStartKicker.textContent = view.kicker;
    els.levelStartTitle.textContent = view.title;
    els.levelStartStar.textContent = view.starText;
    els.levelStartStar.classList.toggle('hidden', !view.starText);
    els.levelStartConstraints.innerHTML = view.constraintsHtml;
    els.levelStartRewards.innerHTML = view.rewardsHtml;
    els.levelStartConfirmBtn.textContent = view.confirmLabel;
    els.levelStartConfirmBtn.setAttribute('aria-label', `${view.confirmLabel}第 ${level.key} 关「${level.name}」`);
    els.levelStartCancelBtn.textContent = '取消';
    levelStartReturnFocus = doc.activeElement || null;
    levelStartPending = { levelKey: level.key, sel, challenge: challenge || null };
    if (els.levelStartLayer.dataset) els.levelStartLayer.dataset.starmapOrigin = 'true';
    els.levelStartLayer.classList.remove('hidden');
    if (wasHidden) historyNav.push('levelStart', () => { closeLevelStartConfirm(false); return true; });
    bindLevelStartDocKey();
    if (els.levelStartConfirmBtn && typeof els.levelStartConfirmBtn.focus === 'function') els.levelStartConfirmBtn.focus();
    return true;
  }

  function closeLevelStartConfirm(confirmed) {
    const pending = levelStartPending;
    const restore = levelStartReturnFocus;
    levelStartPending = null;
    levelStartReturnFocus = null;
    if (els.levelStartLayer) {
      els.levelStartLayer.classList.add('hidden');
      if (els.levelStartLayer.dataset) delete els.levelStartLayer.dataset.starmapOrigin;
    }
    historyNav.close('levelStart');
    unbindLevelStartDocKey();
    if (!confirmed || !pending) {
      if (restore && typeof restore.focus === 'function') restore.focus();
      return false;
    }
    if (pending.challenge) {
      pendingChallenge = null;
      hideChallengeBanner();
    }
    startLevelNow(pending.levelKey, pending.sel, pending.challenge);
    return true;
  }

  /** 通用消耗券确认层（变奏局 / 后续外观体验共用；确认后关闭再执行回调）。 */
  function openTicketConfirm({ title, text, confirmLabel, onConfirm }) {
    if (!els.ticketConfirmLayer) return false;
    const wasHidden = els.ticketConfirmLayer.classList.contains('hidden');
    ticketConfirmHandler = typeof onConfirm === 'function' ? onConfirm : null;
    if (els.ticketConfirmTitle) els.ticketConfirmTitle.textContent = title || '';
    if (els.ticketConfirmText) els.ticketConfirmText.textContent = text || '';
    if (els.ticketConfirmBtn) {
      els.ticketConfirmBtn.textContent = confirmLabel || '确定';
      els.ticketConfirmBtn.disabled = false;
    }
    els.ticketConfirmLayer.classList.remove('hidden');
    if (wasHidden) historyNav.push('ticketConfirm', () => { closeTicketConfirm(); return true; });
    if (els.ticketConfirmBtn && typeof els.ticketConfirmBtn.focus === 'function') els.ticketConfirmBtn.focus();
    return true;
  }

  function safeProfileBinding() {
    if (!profileSync) return null;
    try {
      return profileSync.getBinding();
    } catch {
      return null;
    }
  }

  function isProfileUnbound() {
    const binding = safeProfileBinding();
    return !binding || binding.stage !== 'bound';
  }

  /** 结算保存成功后：已绑定异步补推；未绑定保存提醒由菜单/星图触发时机单独调度。 */
  function afterProfileSaved(prevProfile, profile, saved) {
    if (saved) refreshBgmTracks();
    if (saved) {
      revalidateStarmapTheme(profile);
      const boughtBrightSkin = profileOwnsBrightSkin(profile) && !profileOwnsBrightSkin(prevProfile);
      if (boughtBrightSkin) effects.toast(doc, '已购买「明亮皮肤」！点击右上角玩家头像 →「我的配置」→「界面风格」选「明亮」即可换肤。');
    }
    if (!profileSync || !saved) return;
    profileCode.refreshEntry();
    if (!isProfileUnbound()) {
      profileCode.markLocalChange();
      void Promise.resolve()
        .then(() => profileSync.syncNow())
        .then((result) => profileCode.handleSyncResult(result))
        .catch(() => profileCode.handleSyncResult({ status: 'failed' }));
    }
  }

  /** 保存进度提醒资格：首次 totalGames>=3 返回或进入星图≥1星；之后距上次提醒≥3局（进入星图仍需≥1星）。 */
  function evaluateReminderTrigger(trigger, profile, binding) {
    const stats = profile && profile.stats && typeof profile.stats === 'object' ? profile.stats : {};
    const totalGames = Number.isInteger(stats.totalGames) && stats.totalGames > 0 ? stats.totalGames : 0;
    const last = binding && Number.isInteger(binding.lastPromptGames) && binding.lastPromptGames >= 0
      ? binding.lastPromptGames
      : null;
    const cooled = last === null ? null : totalGames - last >= 3;
    const returnOk = Boolean(trigger.returnTrigger) && (last === null ? totalGames >= 3 : cooled);
    const stars = starMapState(manifests, profile).total;
    const starMapOk = Boolean(trigger.starMapEntry) && stars >= 1 && (last === null || cooled);
    return { ok: returnOk || starMapOk, totalGames };
  }

  function handleReminderTrigger(trigger) {
    if (!profileSync || !trigger) return;
    if (trigger.noticeOpen) return;
    if (reminderChecking) {
      queuedReminderTrigger = trigger;
      return;
    }
    void runReminderCheck(trigger);
  }

  async function runReminderCheck(trigger) {
    reminderChecking = true;
    try {
      if (!profileSync || profileCode.isPromptBlocked()) return;
      if (!isProfileUnbound()) return;
      const binding = safeProfileBinding();
      if (binding && binding.promptCount >= 3) return;
      if (!els.menu || els.menu.classList.contains('hidden')) return;
      if (typeof menu.isNoticeOpen === 'function' && menu.isNoticeOpen()) return;
      const profile = storage.loadProfile();
      if (!hasSubstantiveProgress(profile)) return;
      const eligible = evaluateReminderTrigger(trigger, profile, binding);
      if (!eligible.ok) return;
      let pong = false;
      try {
        pong = Boolean(await profileSync.ping());
      } catch {
        pong = false;
      }
      profileCode.setReachable(pong);
      if (!pong) return;
      if (profileCode.isPromptBlocked()) return;
      if (!isProfileUnbound()) return;
      const currentBinding = safeProfileBinding();
      if (currentBinding && currentBinding.promptCount >= 3) return;
      if (!els.menu || els.menu.classList.contains('hidden')) return;
      if (typeof menu.isNoticeOpen === 'function' && menu.isNoticeOpen()) return;
      if (profileCode.isSaveReminderVisible()) return;
      const currentProfile = storage.loadProfile();
      if (!hasSubstantiveProgress(currentProfile)) return;
      const finalCheck = evaluateReminderTrigger(trigger, currentProfile, currentBinding);
      if (!finalCheck.ok) return;
      let consumed = false;
      try {
        consumed = Boolean(profileSync.consumePrompt(finalCheck.totalGames));
      } catch {
        consumed = false;
      }
      if (!consumed) return;
      profileCode.showSaveReminder();
    } finally {
      reminderChecking = false;
      const queued = queuedReminderTrigger;
      queuedReminderTrigger = null;
      if (queued) handleReminderTrigger(queued);
    }
  }

  function startProfileSync() {
    if (!profileSync || profileStartupDone) return;
    profileStartupDone = true;
    profileCode.refresh();
    let pingPromise;
    try {
      pingPromise = profileSync.ping();
    } catch {
      profileCode.setReachable(false);
      return;
    }
    void Promise.resolve(pingPromise)
      .then((pong) => {
        const reachable = Boolean(pong);
        profileCode.setReachable(reachable);
        if (!reachable) return;
        const binding = safeProfileBinding();
        if (!binding || binding.stage !== 'bound') return;
        return Promise.resolve()
          .then(() => profileSync.reconcile())
          .then((result) => {
            revalidateStarmapTheme();
            profileCode.handleSyncResult(result);
            if (result && result.status === 'synced') void syncRecordsAfterBind('reconcile');
          })
          .catch(() => profileCode.handleSyncResult({ status: 'failed' }));
      })
      .catch(() => profileCode.setReachable(false));
  }

  function recordPlayedAt() {
    try {
      const value = now();
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    } catch {
      // 回退当前时间
    }
    return new Date().toISOString();
  }

  function recordInt(value, fallback = 0) {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
  }

  /** 从终局事件构造游戏记录公共字段（各模式再补各自字段）。 */
  function buildBaseRecord(event, mode) {
    const { score, usedMs } = roundEventMetrics(event);
    const win = Boolean(event.win);
    const endReason = event.endReason === 'mistakes' ? 'mistakes' : event.endReason === 'quit' ? 'quit' : win ? 'clear' : 'time';
    return {
      id: newRecordId(),
      mode,
      playedAt: recordPlayedAt(),
      win,
      endReason,
      score,
      usedMs,
      mistakes: recordInt(event.mistakes),
      attempts: recordInt(event.attempts),
      maxCombo: recordInt(event.maxCombo),
      matched: recordInt(event.matched),
      pairs: Math.max(1, recordInt(event.pairs, 1)),
    };
  }

  function refreshRecordsUi() {
    if (profileCode && typeof profileCode.refreshRecords === 'function') profileCode.refreshRecords();
  }

  /** 每局结算调用：先写本机最近 10 条（待上传），已绑定则异步上传并在成功后刷新排行榜。 */
  function recordGame(record) {
    let stored = null;
    try {
      stored = gameRecords.add(record);
    } catch {
      stored = null;
    }
    refreshRecordsUi();
    if (stored && profileSync && !isProfileUnbound()) void flushGameRecords();
    return stored;
  }

  async function flushGameRecords() {
    if (!profileSync) return { status: 'unbound' };
    if (recordsFlushInFlight) return recordsFlushInFlight;
    recordsFlushInFlight = (async () => {
      let last = { status: 'empty' };
      for (let round = 0; round < 3; round += 1) {
        const pending = gameRecords.pendingRecords();
        if (pending.length === 0) break;
        const ids = pending.map((record) => record.id);
        let result;
        try {
          result = await profileSync.pushRecords(pending);
        } catch {
          result = { status: 'failed' };
        }
        last = result;
        if (!result || result.status !== 'ok') break;
        gameRecords.markUploaded(ids);
        gameRecords.mergeServer({ recent: result.recent, bests: result.bests });
        refreshRecordsUi();
        if (menu && typeof menu.refreshLeaderboard === 'function') void menu.refreshLeaderboard();
      }
      return last;
    })();
    try {
      return await recordsFlushInFlight;
    } finally {
      recordsFlushInFlight = null;
    }
  }

  /** 旧本机榜/关卡最佳/变奏记录 → 最高记录种子（绑定或恢复时初始化已有最高记录，避免老玩家历史最高丢失）。 */
  function buildLegacySeedBests() {
    const bests = {};
    const playedAt = recordPlayedAt();
    const consider = (record) => {
      const current = bests[record.mode];
      if (isBetterRecord(record, current)) bests[record.mode] = record;
    };
    const seriesKeys = Object.keys(manifests.series || {});
    const backKeys = Object.keys(manifests.backs || {});
    const defaultSeries = seriesKeys[0] || 'classic';
    const defaultBack = backKeys.includes('classic') ? 'classic' : (backKeys[0] || 'classic');
    try {
      const variantKeys = ['classic', ...Object.keys(manifests.variants || {}).filter((key) => key !== 'classic')];
      for (const diff of Object.keys(manifests.difficulties || {})) {
        for (const variant of variantKeys) {
          const board = storage.loadBoard(diff, variant);
          for (const entry of Array.isArray(board) ? board : []) {
            if (!entry || !Number.isFinite(entry.score)) continue;
            consider({
              id: newRecordId(),
              mode: 'freeplay',
              playedAt,
              win: true,
              endReason: 'clear',
              score: Math.max(0, Math.round(entry.score)),
              usedMs: Math.max(0, Math.round((Number(entry.used) || 0) * 1000)),
              mistakes: recordInt(entry.misses),
              attempts: recordInt(entry.attempts),
              maxCombo: recordInt(entry.combo),
              matched: recordInt(entry.matched),
              pairs: Math.max(1, recordInt(entry.pairs, 1)),
              difficulty: diff,
              variant,
              series: defaultSeries,
              back: defaultBack,
            });
          }
        }
      }
    } catch {
      // 本机旧榜读取失败忽略
    }
    try {
      const profile = storage.loadProfile();
      for (const [levelKey, entry] of Object.entries(profile.levels || {})) {
        if (!entry || !Number.isFinite(entry.bestScore)) continue;
        const level = orderedLevels.find((item) => item.key === levelKey) || null;
        const difficulty = level && level.difficulty && manifests.difficulties[level.difficulty]
          ? level.difficulty
          : (Object.keys(manifests.difficulties || {})[0] || 'normal');
        const cfg = manifests.difficulties[difficulty];
        const pairs = cfg && Number.isInteger(cfg.pairs) ? cfg.pairs : 6;
        consider({
          id: newRecordId(),
          mode: 'level',
          playedAt,
          win: true,
          endReason: 'clear',
          score: Math.max(0, Math.round(entry.bestScore)),
          usedMs: Math.max(0, Math.round((Number(entry.bestUsed) || 0) * 1000)),
          mistakes: 0,
          attempts: pairs,
          maxCombo: 0,
          matched: pairs,
          pairs,
          levelKey,
          difficulty,
          stars: Math.min(3, recordInt(entry.stars)),
        });
      }
    } catch {
      // 本机关卡最佳读取失败忽略
    }
    try {
      const records = storage.loadVariationRecords();
      for (const entry of Object.values(records || {})) {
        if (!entry || entry.win !== true || !Number.isFinite(entry.score)) continue;
        const difficulty = typeof entry.difficulty === 'string' && manifests.difficulties[entry.difficulty]
          ? entry.difficulty
          : (Object.keys(manifests.difficulties || {})[0] || 'normal');
        const cfg = manifests.difficulties[difficulty];
        const pairs = cfg && Number.isInteger(cfg.pairs) ? cfg.pairs : 6;
        const variantText = Array.isArray(entry.variants) && entry.variants.length
          ? entry.variants.filter((key) => typeof key === 'string' && key !== '').join('+').slice(0, 64) || 'classic'
          : 'classic';
        consider({
          id: newRecordId(),
          mode: 'variation',
          playedAt,
          win: true,
          endReason: 'clear',
          score: Math.max(0, Math.round(entry.score)),
          usedMs: Math.max(0, Math.round(Number(entry.usedMs) || 0)),
          mistakes: 0,
          attempts: pairs,
          maxCombo: 0,
          matched: pairs,
          pairs,
          weekKey: entry.weekKey,
          difficulty,
          variant: variantText,
          ...(typeof entry.series === 'string' && entry.series !== '' && entry.series.length <= 64 ? { series: entry.series } : {}),
        });
      }
    } catch {
      // 本机变奏记录读取失败忽略
    }
    return bests;
  }

  /** 本机已有最高记录（含刚打完的）与旧本机数据种子合并成种子列表（按模式取最优）。 */
  function collectSeedBests() {
    const byMode = {};
    const add = (record) => {
      if (!record || typeof record !== 'object') return;
      if (isBetterRecord(record, byMode[record.mode])) byMode[record.mode] = record;
    };
    for (const record of Object.values(buildLegacySeedBests())) add(record);
    for (const record of Object.values(gameRecords.load().bests)) add(record);
    return Object.values(byMode);
  }

  async function syncRecordsAfterSync() {
    if (!profileSync || isProfileUnbound()) return;
    await flushGameRecords();
    if (!profileSync || isProfileUnbound()) return;
    let pulled;
    try {
      pulled = await profileSync.pullRecords();
    } catch {
      pulled = { status: 'failed' };
    }
    if (pulled && pulled.status === 'ok') {
      gameRecords.mergeServer({ recent: pulled.recent, bests: pulled.bests });
      refreshRecordsUi();
      if (menu && typeof menu.refreshLeaderboard === 'function') void menu.refreshLeaderboard();
    }
  }

  /**
   * 绑定态变化后同步记录：创建/恢复 = 上传本机待传记录 + 最高记录种子并合并拉取；
   * 换码 = 直接替换为目标档案的最近 10 条与最高记录（旧档案未上传记录随换码丢弃）。
   * shortcut: 换码前不补传旧档案离线待传记录，离线期间未上传的记录会丢失，需保留离线队列时再补传。
   */
  async function syncRecordsAfterBind(kind) {
    if (!profileSync || isProfileUnbound()) {
      refreshRecordsUi();
      if (menu && typeof menu.refreshLeaderboard === 'function') void menu.refreshLeaderboard();
      return;
    }
    if (kind === 'switched') {
      let pulled;
      try {
        pulled = await profileSync.pullRecords();
      } catch {
        pulled = { status: 'failed' };
      }
      if (pulled && pulled.status === 'ok') gameRecords.replaceWithServer({ recent: pulled.recent, bests: pulled.bests });
      refreshRecordsUi();
      if (menu && typeof menu.refreshLeaderboard === 'function') void menu.refreshLeaderboard();
      return;
    }
    const pending = gameRecords.pendingRecords();
    const seeds = kind === 'created' || kind === 'restored' || kind === 'reconcile' ? collectSeedBests() : [];
    if (pending.length > 0 || seeds.length > 0) {
      let push;
      try {
        push = await profileSync.pushRecords(pending, seeds);
      } catch {
        push = { status: 'failed' };
      }
      if (push && push.status === 'ok') {
        gameRecords.markUploaded(pending.map((record) => record.id));
        gameRecords.mergeServer({ recent: push.recent, bests: push.bests });
      }
    }
    if (!profileSync || isProfileUnbound()) return;
    let pulled;
    try {
      pulled = await profileSync.pullRecords();
    } catch {
      pulled = { status: 'failed' };
    }
    if (pulled && pulled.status === 'ok') gameRecords.mergeServer({ recent: pulled.recent, bests: pulled.bests });
    refreshRecordsUi();
    if (menu && typeof menu.refreshLeaderboard === 'function') void menu.refreshLeaderboard();
  }

  injectLookCss(doc, manifests);
  renderBuildStamp(els, build);

  /** @type {any} */
  let currentGame = null;
  /** @type {(() => void) | null} */
  let unsubscribe = null;
  /** @type {{ difficulty: string, series: string, back: string, variant: string, layout: string } | null} */
  let selection = null;
  /** 常规选中态（试用单局外观不写入；自由局再来一局回退到此选择）。 @type {typeof selection} */
  let regularSelection = null;
  /** @type {any} */
  let currentLevel = null;
  /** @type {any} */
  let currentVariation = null;
  /** @type {{ difficulty: string, series: string, back: string, variant: string, layout: string } | null} */
  let levelSelection = null;
  const orderedLevels = manifests.levels.levels;
  const levelKeySet = new Set(orderedLevels.map((level) => level.key));
  const challengeKeys = Object.freeze({
    levels: levelKeySet,
    difficulties: new Set(Object.keys(manifests.difficulties || {})),
    variants: new Set(['classic', ...Object.keys(manifests.variants || {})]),
    series: new Set(Object.keys(manifests.series || {})),
    backs: new Set(Object.keys(manifests.backs || {})),
    layouts: new Set(LAYOUTS.map((entry) => entry.key)),
  });
  /** @type {ChallengePayload | null} */
  let activeChallenge = null;
  /** @type {ChallengePayload | null} */
  let pendingChallenge = null;
  let currentRoundSeconds = 0;
  /** 本局开局时锁定的入榜昵称（异步领号返回不回溯修改已开局记录）。 */
  let currentRoundNickname = '';

  /** @param {string} levelKey */
  function findLevel(levelKey) {
    return orderedLevels.find((level) => level.key === levelKey) || null;
  }

  /** 分享/回战链接只带站点路径，去掉当前页的 test/round/旧 challenge 等查询参数与 hash。 */
  function challengeShareBaseHref() {
    try {
      const href = typeof globalThis !== 'undefined' && globalThis.location && typeof globalThis.location.href === 'string'
        ? globalThis.location.href
        : '';
      return href === '' ? '' : siteBaseHref(href);
    } catch {
      return '';
    }
  }

  /** @param {any} level */
  function nextLevelAfter(level) {
    const index = orderedLevels.findIndex((entry) => entry.key === level.key);
    return index >= 0 && index + 1 < orderedLevels.length ? orderedLevels[index + 1] : null;
  }

  /** @param {any} level */
  function levelScoring(level) {
    const overrides = {};
    for (const key of level.variants) {
      const entry = manifests.variants[key];
      if (entry && entry.scoring) Object.assign(overrides, entry.scoring);
    }
    return Object.keys(overrides).length > 0 ? { ...SCORING, ...overrides } : SCORING;
  }

  /** @param {any} level */
  function levelVariantLabel(level) {
    return level.variants.map((/** @type {string} */ key) => manifests.variants[key].label).join(' + ');
  }

  /**
   * 统一构造入榜记录（自由榜与关卡榜共用字段形状）。
   * @param {any} event
   * @param {string} diff
   * @param {string} variant
   */
  function buildBoardRecord(event, diff, variant) {
    return {
      name: currentRoundNickname || account.displayName(),
      diff,
      variant,
      score: event.score,
      used: event.used,
      attempts: event.attempts,
      matched: event.matched,
      pairs: event.pairs,
      combo: event.maxCombo,
      misses: event.mistakes,
      grade: event.grade,
    };
  }

  /** @param {{ event: any, difficultyKey: string, baseSum: number, comboSum: number, pen: number }} payload */
  function onGameEnd({ event, difficultyKey, baseSum, comboSum, pen }) {
    soundscape.stopBgm();
    if (currentMode === 'room') {
      // 联机局只在内存提交成绩：不写档案/本机榜/关卡/星尘/成就/累计/偏好，不发奖励
      const { score, usedMs } = roundEventMetrics(event);
      const payload = {
        win: Boolean(event.win),
        score,
        usedMs,
        matched: Math.max(0, Math.round(Number.isFinite(event.matched) ? event.matched : 0)),
        pairs: Math.max(1, Math.round(Number.isFinite(event.pairs) ? event.pairs : 1)),
        mistakes: Math.max(0, Math.round(Number.isFinite(event.mistakes) ? event.mistakes : 0)),
        attempts: Math.max(0, Math.round(Number.isFinite(event.attempts) ? event.attempts : 0)),
        maxCombo: Math.max(0, Math.round(Number.isFinite(event.maxCombo) ? event.maxCombo : 0)),
        endReason: event.endReason === 'mistakes' || event.endReason === 'quit' ? event.endReason : (event.win ? 'clear' : 'time'),
      };
      const rrSettings = roomRound && roomRound.settings ? roomRound.settings : {};
      const roomSnap = room && typeof room.getRoomSnapshot === 'function' ? room.getRoomSnapshot() : null;
      const memberCount = roomSnap && roomSnap.room && Array.isArray(roomSnap.room.participants) ? roomSnap.room.participants.length : 0;
      const fallbackDiff = Object.keys(manifests.difficulties || {})[0] || 'normal';
      const roomRecord = buildBaseRecord(event, 'room');
      roomRecord.difficulty = typeof rrSettings.difficulty === 'string' && rrSettings.difficulty
        ? rrSettings.difficulty
        : ((selection && selection.difficulty) || fallbackDiff);
      roomRecord.variant = typeof rrSettings.variant === 'string' && rrSettings.variant ? rrSettings.variant : 'classic';
      roomRecord.players = Math.max(2, Math.min(4, memberCount || 2));
      recordGame(roomRecord);
      if (room && typeof room.submitRoundResult === 'function') room.submitRoundResult(payload);
      return;
    }
    markGameResultRecord();
    if (currentMode === 'challenge') {
      // v2 自由对局应战：只在本地对比，不写档案/本机榜/关卡/星尘/成就/累计/券/偏好
      const challenge = activeChallenge;
      if (!challenge || challenge.v !== CHALLENGE_VERSION_V2) return;
      const { score, usedMs } = roundEventMetrics(event);
      const mine = { win: Boolean(event.win), score, usedMs, stars: 0 };
      const friend = { score: challenge.s, usedMs: challenge.t, stars: 0 };
      const comparison = compareChallengeResults(mine, { win: true, ...friend });
      let replyPayload = null;
      if (comparison.outcome === 'win') {
        const candidate = buildReplyPayload(challenge, mine);
        if (candidate && encodeChallenge(candidate, challengeKeys).ok) replyPayload = candidate;
      }
      const challengeRecord = buildBaseRecord(event, 'challenge');
      challengeRecord.version = 2;
      challengeRecord.difficulty = challenge.d;
      challengeRecord.variant = challenge.va;
      challengeRecord.stars = 0;
      recordGame(challengeRecord);
      const diffEntry = manifests.difficulties[challenge.d];
      const variantEntry = challenge.va !== 'classic' ? manifests.variants[challenge.va] : null;
      result.show({
        ...event,
        baseSum,
        comboSum,
        pen,
        rank: -1,
        board: [],
        hideBoard: true,
        bestNotice: '',
        difficultyLabel: diffEntry && diffEntry.label ? diffEntry.label : challenge.d,
        variantLabel: variantEntry && variantEntry.label ? variantEntry.label : '经典',
        challenge: { mode: 'compare', version: CHALLENGE_VERSION_V2, friend, mine, comparison, replyPayload },
      });
      return;
    }
    const challenge = activeChallenge;
    const level = currentMode === 'level' && currentLevel ? currentLevel : null;
    const variation = currentMode === 'variation' && currentVariation ? currentVariation : null;
    const awardedStars = level && event.win
      ? levelStars({ win: true, score: event.score }, { star2: level.star2, star3: level.star3 })
      : 0;
    const prevProfile = storage.loadProfile();
    const roundSeconds = Number.isFinite(currentRoundSeconds) && currentRoundSeconds > 0 ? currentRoundSeconds : 0;
    const roundResult = {
      win: Boolean(event.win),
      matched: event.matched,
      maxCombo: event.maxCombo,
      misses: event.misses,
      timeouts: event.timeouts,
      mistakes: event.mistakes,
      difficulty: variation ? variation.difficulty : level ? level.difficulty : difficultyKey,
      variants: variation
        ? [...variation.variants]
        : level
          ? [...level.variants]
          : (selection && selection.variant && selection.variant !== 'classic' ? [selection.variant] : []),
      series: variation ? variation.series : selection ? selection.series : '',
      timeLeftRatio: roundSeconds > 0 ? Math.min(1, Math.max(0, event.timeLeft / roundSeconds)) : 0,
      levelStars: awardedStars,
      levelKey: level ? level.key : null,
      score: event.score,
      used: event.used,
    };
    const nowDate = new Date();
    const today = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
    const settled = variation
      ? applyVariationSettlement(prevProfile, roundResult, manifests, { deviceId: storage.getDeviceId() })
      : applyRoundSettlement(prevProfile, roundResult, manifests, { today, deviceId: storage.getDeviceId() });
    const profile = settled.profile;
    const profileSaved = storage.saveProfile(profile);
    const harvest = variation
      ? {
        stardust: settled.achievementStardust,
        newAchievements: settled.newAchievements,
        dailyCapped: false,
        variation: true,
      }
      : {
        stardust: settled.stardust,
        newAchievements: settled.newAchievements,
        dailyCapped: settled.dailyCapped,
      };
    if (!profileSaved && !event.win) effects.toast(doc, '本次进度未保存');
    afterProfileSaved(prevProfile, profile, profileSaved);

    if (variation) {
      let weeklyBest = null;
      if (event.win) {
        const usedMs = Math.round(event.used * 1000);
        weeklyBest = storage.saveVariationRecord({
          weekKey: variation.weekKey,
          difficulty: variation.difficulty,
          variants: [...variation.variants],
          series: variation.series,
          seed: variation.seed,
          score: event.score,
          usedMs,
          win: true,
        });
      }
      const variationDiff = manifests.difficulties[variation.difficulty];
      const difficultyLabel = variationDiff && variationDiff.label ? variationDiff.label : variation.difficulty;
      const variantLabel = variation.variants
        .map((key) => (manifests.variants[key] ? manifests.variants[key].label : key))
        .join(' + ');
      const variationRecord = buildBaseRecord(event, 'variation');
      variationRecord.weekKey = variation.weekKey;
      variationRecord.difficulty = variation.difficulty;
      variationRecord.variant = Array.isArray(variation.variants) && variation.variants.length > 0
        ? variation.variants.join('+').slice(0, 64)
        : 'classic';
      if (typeof variation.series === 'string' && variation.series !== '') variationRecord.series = variation.series;
      recordGame(variationRecord);
      const remainingTickets = itemCount(profile.economy, 'variation_ticket');
      result.show({
        ...event,
        baseSum,
        comboSum,
        pen,
        difficultyLabel,
        variantLabel,
        profileSaved,
        harvest,
        variation: true,
        weekKey: variation.weekKey,
        bestNotice: weeklyBest
          ? `本周最佳：${weeklyBest.score} 分 · ${formatUsedSeconds(weeklyBest.usedMs)}`
          : '',
        variationTickets: remainingTickets,
      });
      return;
    }

    if (level) {
      const baseDiff = manifests.difficulties[level.difficulty];
      const difficultyLabel = (baseDiff && baseDiff.label) || level.difficulty;
      const variantLabel = levelVariantLabel(level);
      const prevBoard = storage.loadLevelBoard(level.key);
      const record = buildBoardRecord(event, level.key, 'level');
      let board = prevBoard;
      let rank = -1;
      let bestNotice = '';
      const prevTotal = starMapState(manifests, prevProfile).total;
      const starTotal = starMapState(manifests, profile).total;
      const prevLevelEntry = prevProfile && prevProfile.levels && prevProfile.levels[level.key] ? prevProfile.levels[level.key] : null;
      const prevLevelStars = prevLevelEntry && Number.isFinite(prevLevelEntry.stars) ? prevLevelEntry.stars : 0;
      const firstClear = Boolean(event.win) && prevLevelStars <= 0;
      const starGain = Math.max(0, starTotal - prevTotal);
      const levelStar = levelStarInfo(manifests, level);
      let newMilestones = [];
      if (event.win) {
        bestNotice = personalBestNotice(prevBoard, record);
        rank = storage.saveLevelRecord(level.key, record);
        board = storage.loadLevelBoard(level.key);
        const before = milestoneProgress(manifests.levels.milestones, prevTotal, prevProfile.title);
        const after = milestoneProgress(manifests.levels.milestones, starTotal, profile.title);
        const unlockedBefore = new Set(before.unlocked.map((entry) => entry.title));
        newMilestones = after.unlocked
          .filter((entry) => !unlockedBefore.has(entry.title))
          .map((entry) => ({
            ...entry,
            rewardBackName: entry.rewardBack && manifests.backs[entry.rewardBack]
              ? manifests.backs[entry.rewardBack].name
              : '',
          }));
      }
      const nextLevel = nextLevelAfter(level);
      const chapterLast = !nextLevel || nextLevel.chapter !== level.chapter;
      const nextChapter = nextLevel
        ? manifests.levels.chapters.find((entry) => entry.key === nextLevel.chapter) || null
        : null;
      const unlockGroup = { series: 'series', difficulty: 'difficulties', variant: 'variants' };
      const prevUnlocked = unlockedItems(prevProfile, manifests, clockMs());
      const nextUnlocked = unlockedItems(profile, manifests, clockMs());
      const newUnlocks = event.win
        ? unlockEntries(manifests)
          .filter((entry) => entry.unlockLevel === level.key
            && !prevUnlocked[unlockGroup[entry.type]].includes(entry.key)
            && nextUnlocked[unlockGroup[entry.type]].includes(entry.key))
          .map((entry) => ({ type: entry.type, key: entry.key, label: entry.label }))
        : [];
      const prevZodiac = new Set(unlockedZodiacBacks(manifests, prevProfile).map((entry) => entry.key));
      const newZodiacUnlocks = event.win
        ? unlockedZodiacBacks(manifests, profile)
          .filter((entry) => entry.unlockLevel === level.key && !prevZodiac.has(entry.key))
          .map((entry) => ({ type: 'back', key: entry.key, label: entry.name, note: '星座专属牌背' }))
        : [];
      const milestoneBackUnlocks = newMilestones
        .filter((entry) => entry.rewardBack)
        .map((entry) => ({
          type: 'back',
          key: entry.rewardBack,
          label: entry.rewardBackName || (manifests.backs[entry.rewardBack] && manifests.backs[entry.rewardBack].name) || entry.rewardBack,
          note: '里程碑奖励',
        }));
      const rewardUnlocks = [...newUnlocks, ...newZodiacUnlocks, ...milestoneBackUnlocks];
      const usedMs = Math.round(event.used * 1000);
      const payload = event.win
        ? { v: 1, l: level.key, s: event.score, t: usedMs, st: awardedStars }
        : null;
      const sharePayload = payload && encodeChallenge(payload, levelKeySet).ok ? payload : null;
      let challengeInfo = null;
      if (challenge) {
        const mine = {
          win: Boolean(event.win),
          score: event.score,
          usedMs,
          stars: event.win ? awardedStars : 0,
        };
        const friend = { score: challenge.s, usedMs: challenge.t, stars: challenge.st };
        challengeInfo = {
          mode: 'compare',
          version: 1,
          friend,
          mine,
          comparison: compareChallengeResults(mine, { win: true, ...friend }),
          replyPayload: sharePayload,
        };
      } else if (sharePayload) {
        challengeInfo = { mode: 'share', version: 1, replyPayload: sharePayload };
      }
      if (challenge) {
        const challengeRecord = buildBaseRecord(event, 'challenge');
        challengeRecord.version = 1;
        challengeRecord.levelKey = level.key;
        challengeRecord.difficulty = level.difficulty;
        challengeRecord.stars = event.win ? awardedStars : 0;
        recordGame(challengeRecord);
      } else {
        const levelRecord = buildBaseRecord(event, 'level');
        levelRecord.levelKey = level.key;
        levelRecord.difficulty = level.difficulty;
        levelRecord.stars = event.win ? awardedStars : 0;
        if (Array.isArray(level.variants) && level.variants.length > 0) {
          levelRecord.variant = level.variants.join('+').slice(0, 64);
        }
        recordGame(levelRecord);
      }
      result.show({
        ...event,
        baseSum,
        comboSum,
        pen,
        rank,
        board,
        bestNotice,
        difficultyLabel,
        variantLabel,
        stars: event.win ? awardedStars : 0,
        levelKey: level.key,
        levelName: level.name,
        nextLevelKey: nextLevel ? nextLevel.key : null,
        nextLevelName: nextLevel ? nextLevel.name : null,
        chapterLast,
        nextChapterName: nextChapter ? nextChapter.name : '',
        starTotal,
        starMax: orderedLevels.length * 3,
        starGain,
        firstClear,
        levelStar,
        profileSaved,
        newMilestones,
        rewardUnlocks,
        challenge: challengeInfo,
        harvest,
      });
      return;
    }
    const variantKey = selection ? selection.variant : 'classic';
    const variantEntry = variantKey !== 'classic' ? manifests.variants[variantKey] : null;
    const record = buildBoardRecord(event, difficultyKey, variantKey);
    const prevBoard = storage.loadBoard(difficultyKey, variantKey);
    const bestNotice = personalBestNotice(prevBoard, record);
    const rank = storage.saveRecord(record);
    const board = storage.loadBoard(difficultyKey, variantKey);
    let freeChallenge = null;
    if (event.win && selection && Number.isInteger(event.seed)) {
      const { score: shareScore, usedMs: shareUsedMs } = roundEventMetrics(event);
      freeChallenge = {
        mode: 'share',
        version: CHALLENGE_VERSION_V2,
        replyPayload: {
          v: CHALLENGE_VERSION_V2,
          m: 'free',
          d: selection.difficulty,
          va: selection.variant || 'classic',
          se: selection.series,
          bk: selection.back,
          ly: selection.layout || 'random',
          sd: event.seed,
          s: shareScore,
          t: shareUsedMs,
        },
      };
    }
    const freeRecord = buildBaseRecord(event, 'freeplay');
    freeRecord.difficulty = difficultyKey;
    freeRecord.variant = variantKey;
    freeRecord.series = selection && typeof selection.series === 'string' && selection.series
      ? selection.series
      : (Object.keys(manifests.series || {})[0] || 'classic');
    freeRecord.back = selection && typeof selection.back === 'string' && selection.back
      ? selection.back
      : (Object.keys(manifests.backs || {})[0] || 'classic');
    freeRecord.layout = selection && selection.layout ? selection.layout : 'random';
    if (currentTrialRun) freeRecord.trial = true;
    recordGame(freeRecord);
    const data = {
      ...event,
      baseSum,
      comboSum,
      pen,
      rank,
      board,
      bestNotice,
      difficultyLabel: (manifests.difficulties[difficultyKey] && manifests.difficulties[difficultyKey].label) || difficultyKey,
      variantLabel: variantEntry ? variantEntry.label : '',
      profileSaved,
      harvest,
      stardustBalance: stardustBalance(profile.economy),
      challenge: freeChallenge,
    };
    result.show(data);
  }

  function syncMusicMood(snapshot) {
    const inPlay = !!snapshot && snapshot.phase === 'play';
    const remain = inPlay ? snapshot.pairs - snapshot.matched : 0;
    soundscape.setGameMood({
      cheer: inPlay && snapshot.pairs > 0 && remain <= 2,
      tense: inPlay && snapshot.timeLeft > 0 && snapshot.timeLeft <= 15,
    });
  }

  const play = createPlayScene({
    doc, els, sfx, effects, timers, onGameEnd,
    onTick: (snapshot) => {
      juice.onTick(snapshot);
      syncMusicMood(snapshot);
    },
  });
  const result = createResultScene({
    els, sfx, effects, timers, manifests, art, historyNav,
    ensureSeriesArt: (seriesKey) => ensureSeriesArt(seriesKey),
    createChallengeUrl: (payload) => buildChallengeUrl(payload, challengeKeys, challengeShareBaseHref()),
    onAgain: () => {
      sfx.init();
      if (currentMode === 'variation') {
        requestVariationRound();
        return;
      }
      if (currentMode === 'challenge' && activeChallenge && activeChallenge.v === CHALLENGE_VERSION_V2) {
        void startFreeChallenge(activeChallenge);
        return;
      }
      if (currentMode === 'level' && currentLevel) {
        startLevel(currentLevel.key, levelSelection || regularSelection || selection, activeChallenge);
      } else if (regularSelection || selection) {
        startRound(regularSelection || selection);
      }
    },
    onNext: (nextLevelKey) => {
      sfx.init();
      startLevel(nextLevelKey, levelSelection || selection);
    },
    onMenu: () => quitToMenu(),
    onOpenShop: () => quitToMenu(undefined, { mode: 'levels', tab: 'shop' }),
  });
  const memorize = createMemorizeScene({ els, timers, sfx });
  function loadLocalLeaderboardSnapshot() {
    let roomBest = null;
    try {
      roomBest = (gameRecords.load().bests || {}).room || null;
    } catch {
      roomBest = null;
    }
    return buildLocalLeaderboard({
      manifests,
      loadBoard: storage.loadBoard,
      loadLevelBoard: storage.loadLevelBoard,
      roomBest,
      nickname: account.displayName(),
    });
  }
  const menu = createMenuScene({
    doc, els, manifests, art, account, storage, sfx, effects, now, timers, rand: seedFn,
    defaultNickname, historyNav,
    isNicknameLocked: () => !isProfileUnbound(),
    onStart: (sel) => startRound(sel),
    onStartLevel: (levelKey, sel) => startLevel(levelKey, sel),
    onSoundscapeChange: (key) => {
      soundscape.setStyle(key);
      soundscape.start(); // 切换系列/卡背改变音景时只播一遍音景预览，不进入循环
    },
    onSeriesChange: (seriesKey) => {
      void ensureSeriesArt(seriesKey);
    },
    ensureSeriesArt,
    onReminderTrigger: (trigger) => {
      handleReminderTrigger(trigger);
    },
    onReminderDismiss: () => {
      if (profileCode && typeof profileCode.dismissSaveReminder === 'function') profileCode.dismissSaveReminder();
    },
    onProfileSaved: (prevProfile, profile, saved) => {
      afterProfileSaved(prevProfile, profile, saved);
    },
    onRequestVariation: (variation) => requestVariationRound(variation),
    onRequestTrial: (entry) => requestTrialRound(entry),
    onPurchaseFailed: () => effects.toast(doc, '购买失败，请稍后再试'),
    onPreviewBgm: previewBgm,
    previewBgmId: () => previewBgmItemId,
    onSelectBgm: selectBgm,
    onFreeBoundary: handleFreeBoundary,
    selectedBgmId: () => {
      const id = bgmShopIdForTrack(bgmPref);
      return id === 'auto' ? null : id;
    },
    loadLeaderboard: () => {
      const binding = safeProfileBinding();
      return fetchLeaderboard({
        fetchImpl,
        token: binding && binding.stage === 'bound' ? binding.syncToken : null,
      });
    },
    loadLocalLeaderboard: () => loadLocalLeaderboardSnapshot(),
  });
  /**
   * 外部设置强制开局准备（联机 0102 与 v2 挑战共用）：绕过本地解锁归一化，按需懒加载系列美术，
   * 失败可重试且不回退本地已解锁项；只建 Core 游戏与牌背牌桌（未 START），不改本机选牌偏好/菜单选择。
   * @param {{ settings: any, seed: number, mode?: 'room' | 'challenge', isCancelled?: (() => boolean) | null, invalidMessage?: string, challenge?: any }} options
   */
  async function prepareExternalRound({
    settings,
    seed,
    mode = 'room',
    isCancelled = null,
    invalidMessage = '房间设置无效，无法开局',
    challenge = null,
  }) {
    const cancelled = () => {
      try { return typeof isCancelled === 'function' && Boolean(isCancelled()); } catch { return false; }
    };
    if (!settings || typeof settings !== 'object' || !Number.isFinite(seed)) {
      return { ok: false, retryable: false, message: invalidMessage };
    }
    const seriesKey = settings.series;
    const backKey = settings.back;
    const diffKey = settings.difficulty;
    const variantKey = typeof settings.variant === 'string' && settings.variant !== '' ? settings.variant : 'classic';
    const series = manifests.series[seriesKey];
    const back = manifests.backs[backKey];
    const baseDiff = manifests.difficulties[diffKey];
    const variantEntry = variantKey !== 'classic' ? manifests.variants[variantKey] : null;
    if (!series || !back || !baseDiff || (variantKey !== 'classic' && !variantEntry)) {
      return { ok: false, retryable: false, message: invalidMessage };
    }
    if (!hasSeriesArt(series, art)) {
      const canLoad = series.kind === 'abstract'
        ? typeof loadAbstractArtOption === 'function'
        : typeof loadSeriesArtOption === 'function';
      if (!canLoad) return { ok: false, retryable: true, message: '牌面加载失败，请重试' };
      try {
        await ensureSeriesArt(seriesKey);
      } catch {
        // 下面统一判定
      }
      if (!hasSeriesArt(series, art)) return { ok: false, retryable: true, message: '牌面加载失败，请重试' };
    }
    if (cancelled()) return { ok: false, cancelled: true };
    refreshBgmTracks();
    closeTicketConfirm();
    dismissLevelStartConfirm();
    profileCode.dismissSaveReminder();
    memorize.cancel();
    play.stop();
    soundscape.stopBgm();
    result.hide();
    if (currentGame) {
      try { currentGame.dispatch({ type: 'QUIT' }); } catch { /* 忽略退出失败 */ }
      if (unsubscribe) unsubscribe();
      currentGame = null;
      unsubscribe = null;
    }
    roomRound = null;
    const next = {
      difficulty: diffKey,
      variant: variantKey,
      series: seriesKey,
      back: backKey,
      layout: settings.layout || 'random',
    };
    sfx.setSeries(seriesKey);
    if (next.series === 'solar' && sfx && typeof sfx.preloadSamples === 'function') void sfx.preloadSamples();
    const roundOverride = Number.isFinite(testRound) && /** @type {number} */ (testRound) > 0
      ? /** @type {number} */ (testRound)
      : 9999;
    const diff = testMode ? { ...baseDiff, memorize: 1, round: roundOverride } : baseDiff;
    currentRoundSeconds = diff.round;
    const variant = variantEntry
      ? { key: variantKey, rule: variantEntry.rule, params: variantEntry.params, scoring: variantEntry.scoring }
      : null;
    const resolvedVariant = resolveVariant(variant);
    const scoring = resolvedVariant ? resolvedVariant.scoring : SCORING;
    const variantLabel = variantEntry ? variantEntry.label : '经典';
    const layout = resolveLayout(seed, next.layout);
    doc.body.dataset.layout = layout;
    if (els.gLayout) {
      els.gLayout.textContent = layoutLabel(layout);
      els.gLayout.classList.remove('hidden');
    }
    const game = createGame({ difficulty: diff, seed, clock: timers, variant });
    currentGame = game;
    selection = next;
    regularSelection = null;
    currentMode = mode;
    currentLevel = null;
    currentVariation = null;
    levelSelection = null;
    activeChallenge = challenge;
    currentTrialRun = false;
    currentRoundNickname = account.displayName();
    soundscape.setStyle(soundscapeKeyFor(manifests, next));
    soundscape.stop();
    unsubscribe = game.subscribe((event) => {
      play.handleEvent(event);
      juice.onEvent(event, { game });
      if (event.type === 'MATCH') {
        syncMusicMood(game.getState());
        if (currentMode === 'room' && room && typeof room.reportProgress === 'function') room.reportProgress(event.matched, event.score);
      }
      telemetry.track(event.type, event);
      for (const fn of extraEventSubscribers) fn(event, { game, app: api, selection, sfx, effects, doc });
    });
    const baseSnapshot = game.getState();
    const deck = createDeck(seed, diff);
    const preSnap = {
      ...baseSnapshot,
      deck,
      hiddenIds: [],
      mirroredIds: [],
      swappedIds: [],
      markSwapped: false,
    };
    if (els.gDiff) els.gDiff.textContent = baseDiff.label || diffKey;
    if (els.gLevel) {
      els.gLevel.textContent = '';
      els.gLevel.classList.add('hidden');
    }
    if (els.gVariant) {
      els.gVariant.textContent = variantLabel;
      els.gVariant.classList.toggle('hidden', !variantEntry);
    }
    if (els.gSeries) els.gSeries.textContent = series.name || seriesKey;
    applyLook(doc, manifests, next);
    const arts = pickArts(series, art, baseSnapshot.pairs, mulberry32((seed ^ 0x9e3779b9) >>> 0));
    sfx.setMatchItems(arts.map((a) => a.key || ''));
    menu.hide();
    result.hide();
    markGameRecord();
    showHud(els, true);
    play.prepare({
      snapshot: preSnap,
      arts,
      dispatch: game.dispatch,
      getState: game.getState,
      difficultyKey: diffKey,
      judgeLockMs: baseSnapshot.judgeLockMs,
      scoring,
    });
    juice.prepare();
    const variantConfigs = variant
      ? [{
        key: variantKey,
        rule: variantEntry.rule,
        params: variantEntry.params,
        ...(variantEntry.scoring !== undefined ? { scoring: variantEntry.scoring } : {}),
      }]
      : [];
    const shuffleEntry = variant && variant.rule === 'shuffle' ? variant : null;
    const swapHint = shuffleEntry
      ? (shuffleEntry.params.swap === 'pairs' ? '洗牌：两对位置已换位' : '换牌：两张牌已换位')
      : '';
    return {
      ok: true,
      round: {
        seed,
        game,
        diff,
        settings: { ...settings },
        next,
        arts,
        variantConfigs,
        variantLabel,
        scoring,
        difficultyKey: diffKey,
        shuffleEntry,
        swapHint,
        memorizeMs: effectiveMemorizeSeconds(diff, variantConfigs) * 1000,
        started: false,
      },
    };
  }

  /**
   * 联机局准备包装：沿用原返回形状并写入 roomRound（供 beginRoomRound 使用）。
   * @param {any} roomSnapshot @param {(() => boolean) | null} [isCancelled]
   */
  async function prepareRoomRound(roomSnapshot, isCancelled = null) {
    const prepared = await prepareExternalRound({
      settings: roomSnapshot && roomSnapshot.settings,
      seed: roomSnapshot && roomSnapshot.seed,
      mode: 'room',
      isCancelled,
      invalidMessage: '房间设置无效，无法开局',
      challenge: null,
    });
    if (!prepared.ok) return prepared;
    roomRound = {
      ...prepared.round,
      key: `${roomSnapshot.round}:${prepared.round.seed}`,
    };
    syncBgmTrackBtns();
    return { ok: true };
  }

  /**
   * v2 自由对局应战：与联机共用外部设置准备路径，免解锁、按需懒加载美术、不改偏好；
   * 准备完成后立即正常进入记忆阶段开局（无关卡确认层、无倒数）。
   * @param {any} challenge
   */
  async function startFreeChallenge(challenge) {
    if (!challenge || challenge.v !== CHALLENGE_VERSION_V2 || startPending) return false;
    startPending = true;
    let prepared;
    try {
      prepared = await prepareExternalRound({
        settings: {
          difficulty: challenge.d,
          variant: challenge.va,
          series: challenge.se,
          back: challenge.bk,
          layout: challenge.ly,
        },
        seed: challenge.sd,
        mode: 'challenge',
        invalidMessage: '挑战设置无效，无法开局',
        challenge,
      });
    } catch {
      prepared = { ok: false, retryable: false, message: '挑战设置无效，无法开局' };
    } finally {
      startPending = false;
    }
    if (!prepared || !prepared.ok) {
      if (prepared && prepared.retryable === true) {
        pendingChallenge = challenge;
        showChallengeBanner(challenge);
      }
      if (prepared && prepared.message) effects.toast(doc, prepared.message);
      return false;
    }
    const round = prepared.round;
    if (!round.game.dispatch({ type: 'START' })) {
      effects.toast(doc, '开局失败，请重试');
      return false;
    }
    const snapshot = round.game.getState();
    play.prepare({
      snapshot,
      arts: round.arts,
      dispatch: round.game.dispatch,
      getState: round.game.getState,
      difficultyKey: round.difficultyKey,
      judgeLockMs: snapshot.judgeLockMs,
      scoring: round.scoring,
    });
    memorize.start({
      ms: round.memorizeMs,
      onDone: () => {
        if (currentMode !== 'challenge' || currentGame !== round.game) return;
        play.beginPlay();
        soundscape.startBgm(round.next.series, BGM_START_DELAY_MS, bgmPlayOpts());
        if (round.swapHint) effects.toast(doc, round.swapHint);
      },
    });
    return true;
  }

  /** 倒数结束或晚到 playing：开始本地联机对局（正常记忆阶段 → 翻牌计时）。 @param {any} roomSnapshot */
  function beginRoomRound(roomSnapshot) {
    const rr = roomRound;
    if (!rr || currentMode !== 'room' || rr.started) return false;
    if (roomSnapshot && Number.isFinite(roomSnapshot.seed) && rr.seed !== roomSnapshot.seed) return false;
    if (!rr.game.dispatch({ type: 'START' })) return false;
    rr.started = true;
    const snapshot = rr.game.getState();
    play.prepare({
      snapshot,
      arts: rr.arts,
      dispatch: rr.game.dispatch,
      getState: rr.game.getState,
      difficultyKey: rr.difficultyKey,
      judgeLockMs: snapshot.judgeLockMs,
      scoring: rr.scoring,
    });
    memorize.start({
      ms: rr.memorizeMs,
      onDone: () => {
        if (currentMode !== 'room' || roomRound !== rr) return;
        play.beginPlay();
        const roomBgm = rr.settings && typeof rr.settings.bgm === 'string' ? rr.settings.bgm : 'auto';
        soundscape.startBgm(rr.next.series, BGM_START_DELAY_MS, roomBgmPlayOpts(roomBgm));
        if (rr.swapHint) effects.toast(doc, rr.swapHint);
      },
    });
    return true;
  }

  /** 联机结算/退出/终止：停本地对局、清牌桌并恢复选牌页；不写档案/偏好。 */
  function stopRoomRound() {
    if (currentMode !== 'room' && !roomRound) return;
    memorize.cancel();
    play.stop();
    soundscape.stopBgm();
    if (currentGame) {
      try { currentGame.dispatch({ type: 'QUIT' }); } catch { /* 忽略退出失败 */ }
      if (unsubscribe) unsubscribe();
      currentGame = null;
      unsubscribe = null;
    }
    juice.reset();
    result.hide();
    if (els.memoTip) els.memoTip.classList.add('hidden');
    showHud(els, false);
    els.board.replaceChildren();
    els.board.classList.remove('reveal');
    delete doc.body.dataset.layout;
    if (els.gLayout) els.gLayout.classList.add('hidden');
    if (els.gLevel) {
      els.gLevel.classList.add('hidden');
      els.gLevel.textContent = '';
    }
    currentMode = null;
    currentLevel = null;
    currentVariation = null;
    currentRoundNickname = '';
    activeChallenge = null;
    levelSelection = null;
    regularSelection = null;
    roomRound = null;
    if (els.bgmTrackMenu && !els.bgmTrackMenu.classList.contains('hidden')) closeBgmTrackMenu(false);
    syncBgmTrackBtns();
    const sel = menu.getSelection();
    selection = { ...sel };
    applyLook(doc, manifests, sel);
    soundscape.setStyle(soundscapeKeyFor(manifests, sel));
    sfx.setSeries(sel.series);
    clearGameRecord();
    menu.show('free');
    refreshBgmTracks();
    soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts({ selectedBgm: 'auto', randomStart: true, defaultOnly: true }));
    profileCode.refreshEntry();
  }

  const room = createRoomScene({
    doc, els, manifests, account,
    loadProfile: () => storage.loadProfile(),
    sfx, effects, timers,
    now: timers && typeof timers.now === 'function' ? timers.now : now,
    clockNow: clockMs,
    roomStorage, fetchImpl,
    win: winSource, nav: navSource,
    historyNav,
    getInitialSettings: () => ({ ...menu.getSelection(), bgm: bgmShopIdForTrack(bgmPref) }),
    waitForDefaultNickname: () => startVisitNickname(),
    onRoomRoundPrepare: (snapshot, isCancelled) => prepareRoomRound(snapshot, isCancelled),
    onRoomRoundBegin: (snapshot) => beginRoomRound(snapshot),
    onRoomRoundStop: () => stopRoomRound(),
  });
  soundscape.setStyle(soundscapeKeyFor(manifests, menu.getSelection()));
  soundscape.stop();

  /**
   * 挑战横幅：解析成功展示固定文案 + 关卡名 + 应战/忽略；解析失败展示友好提示并忽略（不写档案、不阻塞菜单）。
   * 所有来自链接的展示只用已校验字段与 textContent，不 innerHTML。
   * @param {ChallengePayload} challenge
   */
  function showChallengeBanner(challenge) {
    if (!els.challengeBanner) return;
    if (challenge.v === CHALLENGE_VERSION_V2) {
      const diff = manifests.difficulties[challenge.d];
      const variant = challenge.va === 'classic' ? null : manifests.variants[challenge.va];
      const series = manifests.series[challenge.se];
      const back = manifests.backs[challenge.bk];
      const summary = '系列「' + (series && series.name ? series.name : challenge.se) + '」 · 卡背「' +
        (back && back.name ? back.name : challenge.bk) + '」 · 布局 ' + layoutLabel(challenge.ly) +
        ' · 难度 ' + (diff && diff.label ? diff.label : challenge.d) +
        ' · 变体 ' + (variant && variant.label ? variant.label : '经典');
      els.challengeBanner.classList.remove('hidden');
      els.challengeBanner.classList.remove('is-error');
      els.challengeBannerText.textContent =
        '好友发起自由挑战 · TA ' + challenge.s + ' 分 · ' + formatUsedSeconds(challenge.t) + ' · ' + summary;
      els.challengeAcceptBtn.classList.remove('hidden');
      els.challengeAcceptBtn.textContent = '应战';
      els.challengeIgnoreBtn.textContent = '忽略';
      return;
    }
    const level = findLevel(challenge.l);
    if (!level) return showChallengeError();
    els.challengeBanner.classList.remove('hidden');
    els.challengeBanner.classList.remove('is-error');
    els.challengeBannerText.textContent =
      '好友发起第 ' + challenge.l + ' 关「' + level.name + '」挑战 · TA ' + challenge.s + ' 分 ' + challenge.st + ' 星';
    els.challengeAcceptBtn.classList.remove('hidden');
    els.challengeAcceptBtn.textContent = '应战';
    els.challengeIgnoreBtn.textContent = '忽略';
  }

  /** 解析失败：展示友好提示并隐藏应战按钮（不写存储、不阻塞菜单）。 */
  function showChallengeError() {
    if (!els.challengeBanner) return;
    els.challengeBanner.classList.remove('hidden');
    els.challengeBanner.classList.add('is-error');
    els.challengeBannerText.textContent = '挑战链接无效';
    els.challengeAcceptBtn.classList.add('hidden');
    els.challengeIgnoreBtn.textContent = '知道了';
  }

  /** 移除地址栏里的 challenge 参数并保留 test/round 等其他参数；不支持时静默跳过。 */
  function clearChallengeFromLocation() {
    clearUrlParam('challenge');
  }

  /** 清空并隐藏挑战横幅（忽略/应战后调用）。 */
  function hideChallengeBanner() {
    if (!els.challengeBanner) return;
    els.challengeBanner.classList.add('hidden');
    els.challengeBanner.classList.remove('is-error');
    els.challengeBannerText.textContent = '';
  }

  if (challengeParam !== null && challengeParam !== undefined) {
    const decoded = decodeChallenge(challengeParam, challengeKeys);
    if (decoded.ok) {
      pendingChallenge = decoded.challenge;
      showChallengeBanner(decoded.challenge);
    } else {
      showChallengeError();
    }
  }
  els.challengeAcceptBtn.addEventListener('click', () => {
    if (!pendingChallenge) return;
    const challenge = pendingChallenge;
    sfx.init();
    sfx.click();
    if (challenge.v === CHALLENGE_VERSION_V2) {
      pendingChallenge = null;
      hideChallengeBanner();
      clearChallengeFromLocation();
      if (!account.getUser() && typeof menu.commitNickname === 'function') {
        menu.commitNickname();
      }
      void startFreeChallenge(challenge);
      return;
    }
    if (!account.getUser() && typeof menu.commitNickname === 'function') {
      menu.commitNickname();
    }
    const level = findLevel(challenge.l);
    if (!level) return;
    clearChallengeFromLocation();
    startLevel(level.key, menu.getSelection(), challenge);
  });
  els.challengeIgnoreBtn.addEventListener('click', () => {
    pendingChallenge = null;
    hideChallengeBanner();
    clearChallengeFromLocation();
    sfx.init();
    sfx.click();
  });

  let visibilityReconcileAt = NaN;
  /** 拉取另一台设备的进度（已绑定；失败静默；本机档案有变化且停在选牌页/星图页才刷新视图）。 */
  function syncFromCloud({ throttle = true } = {}) {
    if (!profileSync || isProfileUnbound()) return;
    const stamp = now();
    const ms = stamp instanceof Date ? stamp.getTime() : new Date(stamp).getTime();
    if (throttle && Number.isFinite(ms)) {
      if (Number.isFinite(visibilityReconcileAt) && ms - visibilityReconcileAt < 30000) return;
    }
    if (Number.isFinite(ms)) visibilityReconcileAt = ms;
    const before = JSON.stringify(storage.loadProfile());
    void Promise.resolve()
      .then(() => profileSync.reconcile())
      .then((result) => {
        // 对局/结算中不回写同步状态（避免覆盖随后结算的在途同步标记），等回到菜单再由下次对账或 syncNow 更新
        if (!els.menu || els.menu.classList.contains('hidden')) return;
        profileCode.handleSyncResult(result);
        if (!result || result.status !== 'synced') return;
        if (JSON.stringify(storage.loadProfile()) !== before) {
          revalidateStarmapTheme();
          if (menu && typeof menu.refreshProfile === 'function') menu.refreshProfile();
        }
      })
      .catch(() => {
        if (els.menu && !els.menu.classList.contains('hidden')) profileCode.handleSyncResult({ status: 'failed' });
      });
  }

  /** 回到前台空闲时对账（30 秒节流；对局中不触发）。 */
  function reconcileOnVisible() {
    if (!els.menu || els.menu.classList.contains('hidden')) return;
    syncFromCloud();
  }

  /** 标签页隐藏时暂停音景循环/演示与音频输出；可见时按当前页面与对局状态恢复，不触碰 Core 计时。 */
  function onVisibilityChange() {
    const hidden = doc.hidden === true;
    if (hidden) {
      soundscape.setPageHidden(true);
      menu.setPageHidden(true);
      if (typeof sfx.suspend === 'function') sfx.suspend();
    } else {
      if (typeof sfx.resume === 'function') sfx.resume();
      soundscape.setPageHidden(false);
      menu.setPageHidden(false);
      reconcileOnVisible();
    }
  }
  if (typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onVisibilityChange);
  if (doc.hidden === true) onVisibilityChange();

  /** @type {Map<string, Promise<any>>} */
  const artPromises = new Map();
  let startPending = false;

  /** 懒加载指定系列图案（已载入直接返回）；完成后刷新菜单缩略图。 @param {string} seriesKey */
  function ensureSeriesArt(seriesKey) {
    const series = manifests.series[seriesKey];
    if (!series || hasSeriesArt(series, art)) return Promise.resolve(art);
    if (series.kind === 'abstract') {
      if (typeof loadAbstractArtOption !== 'function') return Promise.resolve(art);
      let task = artPromises.get('abstract');
      if (!task) {
        // shortcut: 抽象资产共享一个任务，仅刷新首个请求系列；新增第二个抽象系列时改为按资产类型刷新所有依赖系列
        task = Promise.resolve()
          .then(() => loadAbstractArtOption())
          .then((loaded) => {
            if (loaded) art.abstract = loaded;
            artPromises.delete('abstract');
            menu.refresh(seriesKey);
            return art;
          })
          .catch(() => {
            artPromises.delete('abstract');
            return null;
          });
        artPromises.set('abstract', task);
      }
      return task;
    }
    if (typeof loadSeriesArtOption !== 'function') return Promise.resolve(art);
    let task = artPromises.get(seriesKey);
    if (!task) {
      task = Promise.resolve()
        .then(() => loadSeriesArtOption(seriesKey))
        .then((loaded) => {
          if (loaded) {
            const target = series.kind === 'silhouette' ? art.silhouettes : art.icons;
            Object.assign(target, loaded);
          }
          artPromises.delete(seriesKey);
          menu.refresh(seriesKey);
          return art;
        })
        .catch(() => {
          artPromises.delete(seriesKey);
          return null;
        });
      artPromises.set(seriesKey, task);
    }
    return task;
  }

  /** 背景音乐是否可选：已购或当前限免生效（限免不写账本）。 */
  function bgmAvailable(item) {
    if (!item || item.category !== 'bgm' || !item.available
      || !Object.hasOwn(BGM_BY_SHOP_ID, item.id)) return false;
    const profile = storage.loadProfile();
    if (!profile) return false;
    return ownsItem(profile.economy, item.id) || isFreeActive(manifests, item.id, clockMs());
  }
  /** 已购或限免背景音乐商品 → 曲目列表（账本 bought 派生，新增商品只需登记 BGM_BY_SHOP_ID）。 */
  function ownedBgmTracks() {
    return (manifests.shop || [])
      .filter(bgmAvailable)
      .map((item) => ({ id: item.id, key: BGM_BY_SHOP_ID[item.id], name: item.name }));
  }
  function loadBgmPref() {
    try {
      const prefs = storage.loadMenuPrefs();
      return prefs && typeof prefs.bgm === 'string' ? prefs.bgm : 'auto';
    } catch {
      return 'auto';
    }
  }
  function selectedBgmKey() {
    return bgmOwnedTracks.some((track) => track.key === bgmPref) ? bgmPref : null;
  }
  function bgmPlayOpts(overrides = {}) {
    return {
      ownedBgm: bgmOwnedTracks.map((track) => track.key),
      selectedBgm: selectedBgmKey() || 'auto',
      ...overrides,
    };
  }
  function saveBgmPref(key) {
    bgmPref = key === 'auto' ? 'auto' : key;
    try {
      const prefs = storage.loadMenuPrefs() || {};
      storage.saveMenuPrefs({ ...prefs, bgm: bgmPref });
    } catch {
      // 写失败仍可听歌
    }
  }
  /** 商品详情层「设为当前曲目」：已购或限免曲目可选，写本机偏好并从第 0 步起播，不改档案。 */
  function selectBgm(item) {
    if (!item || item.category !== 'bgm') return false;
    const key = BGM_BY_SHOP_ID[item.id];
    if (!key || !bgmAvailable(item)) return false;
    previewBgmItemId = null;
    clearNewShopItem(item.id);
    saveBgmPref(key);
    sfx.init();
    soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts());
    syncBgmTrackBtns();
    renderBgmTrackMenu();
    syncAudioBtns();
    return true;
  }
  /** 商品详情层 BGM 试听：未购买也可从第 0 步起播，再次点击或关闭详情恢复菜单背景乐，不改写本机曲目偏好。 */
  let previewBgmItemId = null;
  function previewBgm(item) {
    sfx.init();
    if (!item || previewBgmItemId === item.id) {
      previewBgmItemId = null;
      soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts());
      return false;
    }
    const key = BGM_BY_SHOP_ID[item.id];
    if (!key) return false;
    previewBgmItemId = item.id;
    soundscape.startBgm(key, 0, { ownedBgm: [key], selectedBgm: key });
    return true;
  }
  /** 当前本机曲目偏好转成房间设置用的商品 id（未购/限免失效/默认 → auto）。 */
  function bgmShopIdForTrack(trackKey) {
    if (typeof trackKey !== 'string' || trackKey === 'auto') return 'auto';
    const found = (manifests.shop || []).find((item) => item && BGM_BY_SHOP_ID[item.id] === trackKey && bgmAvailable(item));
    return found ? found.id : 'auto';
  }
  function bgmTrackKeyForShop(shopId) {
    if (typeof shopId !== 'string' || shopId === 'auto' || !Object.hasOwn(BGM_BY_SHOP_ID, shopId)) return null;
    return BGM_BY_SHOP_ID[shopId];
  }
  function bgmShopName(shopId) {
    if (!shopId || shopId === 'auto') return '跟随系列默认';
    const item = (Array.isArray(manifests.shop) ? manifests.shop : []).find((entry) => entry && entry.id === shopId);
    return (item && item.name) || shopId;
  }
  /** 联机局内曲目由房主选择（只读）；非联机局或旧服务端（快照无 bgm 键）返回 null。 */
  function roomBgmInfo() {
    if (currentMode !== 'room' || !roomRound) return null;
    const settings = roomRound.settings && typeof roomRound.settings === 'object' ? roomRound.settings : {};
    if (!Object.hasOwn(settings, 'bgm')) return null;
    const shopId = typeof settings.bgm === 'string' && settings.bgm !== '' ? settings.bgm : 'auto';
    const trackKey = bgmTrackKeyForShop(shopId);
    return { shopId, trackKey, name: bgmShopName(shopId) };
  }
  /** 联机局强制按房间 bgm 播放：auto 走系列默认曲，已选曲目即使客人未购也照播。 */
  function roomBgmPlayOpts(shopId) {
    const key = bgmTrackKeyForShop(shopId);
    if (!key) return { ownedBgm: [], selectedBgm: 'auto' };
    return { ownedBgm: [key], selectedBgm: key };
  }

  function renderBgmTrackMenu() {
    if (!els.bgmTrackMenu || !els.bgmTrackList) return;
    els.bgmTrackList.replaceChildren();
    const roomInfo = roomBgmInfo();
    if (roomInfo) {
      const row = doc.createElement('div');
      row.className = 'bgm-track-option is-readonly';
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', 'true');
      row.setAttribute('aria-disabled', 'true');
      row.setAttribute('tabindex', '-1');
      row.dataset.bgmKey = roomInfo.shopId;
      row.textContent = `本局由房主选择：${roomInfo.name}`;
      els.bgmTrackList.appendChild(row);
      return;
    }
    const active = selectedBgmKey() || 'auto';
    const profile = storage.loadProfile();
    const options = [{ key: 'auto', name: '默认轮播' }, ...bgmOwnedTracks.map((track) => ({ key: track.key, id: track.id, name: track.name }))];
    for (const option of options) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      const isNew = Boolean(option.id) && isNewShopItem(option.id);
      const free = option.id ? freeDisplay(manifests, profile, option.id, clockMs()) : null;
      btn.className = 'bgm-track-option' + (isNew ? ' has-new' : '') + (free ? ' is-free' : '');
      btn.setAttribute('role', 'menuitemradio');
      btn.dataset.bgmKey = option.key;
      if (free) {
        btn.dataset.free = 'true';
        btn.title = free.hint;
      }
      const checked = active === option.key;
      btn.setAttribute('aria-checked', String(checked));
      const label = doc.createElement('span');
      label.textContent = option.name;
      if (free) {
        const badge = doc.createElement('span');
        badge.className = 'free-badge';
        badge.textContent = '限免';
        label.appendChild(badge);
      }
      if (isNew) {
        const dot = doc.createElement('span');
        dot.className = 'new-dot';
        dot.setAttribute('aria-hidden', 'true');
        label.appendChild(dot);
      }
      if (isNew || free) {
        btn.setAttribute('aria-label', option.name + (isNew ? '（新购买）' : '') + (free ? `（${free.hint}）` : ''));
      }
      const mark = doc.createElement('span');
      mark.className = 'bgm-track-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = checked ? '✓' : '';
      btn.appendChild(label);
      btn.appendChild(mark);
      btn.addEventListener('click', () => {
        if (option.id) {
          const item = (manifests.shop || []).find((entry) => entry && entry.id === option.id);
          if (!item || !bgmAvailable(item)) {
            refreshBgmTracks();
            return;
          }
          clearNewShopItem(option.id);
        }
        saveBgmPref(option.key);
        renderBgmTrackMenu();
        closeBgmTrackMenu(true);
        sfx.init();
        soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts());
        syncAudioBtns();
      });
      els.bgmTrackList.appendChild(btn);
    }
  }
  function syncBgmTrackBtns() {
    const roomInfo = roomBgmInfo();
    const show = bgmOwnedTracks.length > 0 || roomInfo !== null;
    const expanded = Boolean(els.bgmTrackMenu && !els.bgmTrackMenu.classList.contains('hidden'));
    for (const btn of [els.bgmTrackBtn, els.menuBgmTrackBtn, els.starBgmTrackBtn]) {
      if (!btn) continue;
      btn.classList.toggle('hidden', !show);
      btn.setAttribute('aria-expanded', String(show && expanded));
      const label = roomInfo ? '本局背景音乐由房主选择' : '选择背景音乐曲目';
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
  }
  function refreshBgmTracks() {
    bgmOwnedTracks = ownedBgmTracks();
    syncBgmTrackBtns();
    renderBgmTrackMenu();
  }
  /** 限免边界到期：刷新曲目池并在菜单空闲时把失效的当前曲目回退默认轮播（不改写本机偏好原值）。 */
  function handleFreeBoundary() {
    const before = selectedBgmKey();
    refreshBgmTracks();
    const after = selectedBgmKey();
    if (!before || before === after) return;
    if (currentMode !== null) return;
    if (els.menu && els.menu.classList.contains('hidden')) return;
    if (els.roomLobbyPanel && !els.roomLobbyPanel.classList.contains('hidden')) return;
    if (soundscape.getBgmKey() !== before) return;
    soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts());
  }
  function openBgmTrackMenu(opener) {
    if (!els.bgmTrackMenu || (bgmOwnedTracks.length === 0 && !roomBgmInfo())) return;
    const wasHidden = els.bgmTrackMenu.classList.contains('hidden');
    bgmTrackOpener = opener || null;
    renderBgmTrackMenu();
    els.bgmTrackMenu.classList.remove('hidden');
    if (wasHidden) historyNav.push('bgmTrack', () => { closeBgmTrackMenu(true); return true; });
    syncBgmTrackBtns();
    const options = Array.from(els.bgmTrackList.children || []);
    const active = options.find((btn) => btn.getAttribute('aria-checked') === 'true') || options[0];
    if (active && typeof active.focus === 'function') active.focus();
  }
  function closeBgmTrackMenu(restoreFocus = false) {
    if (!els.bgmTrackMenu || els.bgmTrackMenu.classList.contains('hidden')) return;
    els.bgmTrackMenu.classList.add('hidden');
    const opener = bgmTrackOpener;
    bgmTrackOpener = null;
    historyNav.close('bgmTrack');
    syncBgmTrackBtns();
    if (restoreFocus && opener && typeof opener.focus === 'function') opener.focus();
  }
  function syncAudioBtns() {
    const bgmOn = soundscape.isBgmEnabled();
    for (const btn of [els.bgmBtn, els.menuBgmBtn, els.starBgmBtn]) {
      if (!btn) continue;
      btn.classList.toggle('off', !bgmOn);
      btn.title = bgmOn ? '关闭背景音乐' : '开启背景音乐';
      btn.setAttribute('aria-pressed', String(bgmOn));
      btn.innerHTML = audioIconSvg(bgmOn ? 'bgmOn' : 'bgmOff');
    }
    const muted = sfx.isMuted();
    for (const btn of [els.muteBtn, els.menuMuteBtn, els.starMuteBtn]) {
      if (!btn) continue;
      btn.classList.toggle('off', muted);
      btn.title = muted ? '开启音效' : '静音音效';
      btn.setAttribute('aria-pressed', String(!muted));
      btn.innerHTML = audioIconSvg(muted ? 'muteOff' : 'muteOn');
    }
  }
  function onBgmBtn() {
    sfx.init();
    soundscape.toggleBgm();
    syncAudioBtns();
  }
  function onMuteBtn() {
    sfx.init();
    sfx.toggleMuted();
    syncAudioBtns();
  }
  els.bgmBtn.addEventListener('click', onBgmBtn);
  els.menuBgmBtn.addEventListener('click', onBgmBtn);
  els.muteBtn.addEventListener('click', onMuteBtn);
  els.menuMuteBtn.addEventListener('click', onMuteBtn);
  if (els.starBgmBtn) els.starBgmBtn.addEventListener('click', onBgmBtn);
  if (els.starMuteBtn) els.starMuteBtn.addEventListener('click', onMuteBtn);
  for (const btn of [els.bgmTrackBtn, els.menuBgmTrackBtn, els.starBgmTrackBtn]) {
    if (!btn) continue;
    btn.addEventListener('click', () => {
      sfx.init();
      if (!els.bgmTrackMenu || els.bgmTrackMenu.classList.contains('hidden')) openBgmTrackMenu(btn);
      else closeBgmTrackMenu(true);
    });
  }
  if (els.bgmTrackMenu && typeof doc.addEventListener === 'function') {
    const within = (node, root) => {
      let cur = node;
      while (cur) {
        if (cur === root) return true;
        cur = cur.parentNode;
      }
      return false;
    };
    doc.addEventListener('pointerdown', (event) => {
      if (els.bgmTrackMenu.classList.contains('hidden')) return;
      const target = event && event.target;
      if (target && (within(target, els.bgmTrackMenu)
        || [els.bgmTrackBtn, els.menuBgmTrackBtn, els.starBgmTrackBtn].some((btn) => btn && within(target, btn)))) return;
      closeBgmTrackMenu(false);
    });
    doc.addEventListener('keydown', (event) => {
      if (els.bgmTrackMenu.classList.contains('hidden') || !event) return;
      if (event.key === 'Escape') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        closeBgmTrackMenu(true);
        return;
      }
      if (event.key === 'Tab') {
        const items = Array.from(els.bgmTrackList.children || []);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && doc.activeElement === first) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && doc.activeElement === last) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          first.focus();
        }
      }
    });
  }
  /** 对局中返回键 / ✖：联机走已有退出确认，单机直接作废回菜单；拒绝时返回 false 让历史复位。 */
  function requestGameBack() {
    if (currentMode === 'room' && room && typeof room.requestQuit === 'function' && room.isRoundInProgress()) {
      sfx.init();
      sfx.click();
      if (typeof room.isQuitConfirmOpen === 'function' && room.isQuitConfirmOpen()) {
        if (typeof room.cancelQuitConfirm === 'function') room.cancelQuitConfirm();
        return false;
      }
      room.requestQuit();
      return false;
    }
    quitToMenu('本局已作废');
    return true;
  }
  function markGameRecord() {
    const onBack = () => requestGameBack();
    if (gameRecordActive && historyNav.has('game')) {
      historyNav.replaceTop('game', onBack);
      return;
    }
    historyNav.push('game', onBack);
    gameRecordActive = true;
  }
  function markGameResultRecord() {
    const onBack = () => { quitToMenu(); return true; };
    if (gameRecordActive && historyNav.has('game')) {
      historyNav.replaceTop('game', onBack);
      return;
    }
    historyNav.push('game', onBack);
    gameRecordActive = true;
  }
  function clearGameRecord() {
    historyNav.close('game');
    gameRecordActive = false;
  }
  els.quitBtn.addEventListener('click', () => {
    requestGameBack();
  });

  if (els.levelStartCancelBtn) els.levelStartCancelBtn.addEventListener('click', () => closeLevelStartConfirm(false));
  if (els.levelStartCloseBtn) els.levelStartCloseBtn.addEventListener('click', () => closeLevelStartConfirm(false));
  if (els.levelStartConfirmBtn) els.levelStartConfirmBtn.addEventListener('click', () => closeLevelStartConfirm(true));
  if (els.levelStartLayer) {
    els.levelStartLayer.addEventListener('click', (event) => {
      if (event && event.target === els.levelStartLayer) closeLevelStartConfirm(false);
    });
    els.levelStartLayer.addEventListener('keydown', onLevelStartKeydown);
  }

  if (els.ticketConfirmCancelBtn) els.ticketConfirmCancelBtn.addEventListener('click', closeTicketConfirm);
  if (els.ticketConfirmBtn) {
    els.ticketConfirmBtn.addEventListener('click', () => {
      const handler = ticketConfirmHandler;
      closeTicketConfirm();
      if (handler) handler();
    });
  }
  if (els.ticketConfirmLayer) {
    els.ticketConfirmLayer.addEventListener('click', (event) => {
      if (event && event.target === els.ticketConfirmLayer) closeTicketConfirm();
    });
    els.ticketConfirmLayer.addEventListener('keydown', (event) => {
      if (!event || event.key !== 'Escape') return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      closeTicketConfirm();
    });
  }

  /** 本周变奏题目（按本机时间，UTC+8 周一 00:00 换周）。 */
  function currentVariationForNow() {
    const value = now();
    const ms = value instanceof Date ? value.getTime() : Number(value);
    return variationForWeek(manifests, weekKeyFor(ms));
  }

  /**
   * 请求开始变奏局：无券提示；有券弹确认层（规则 + 消耗提示），确认后扣券保存成功才开局。
   * @param {any} [providedVariation]
   */
  function requestVariationRound(providedVariation) {
    if (startPending) return false;
    const profile = storage.loadProfile();
    if (itemCount(profile.economy, 'variation_ticket') < 1) {
      effects.toast(doc, '没有变奏券了，去星尘商店看看吧');
      return false;
    }
    let variation = providedVariation || null;
    if (!variation) {
      try {
        variation = currentVariationForNow();
      } catch {
        variation = null;
      }
    }
    if (!variation) {
      effects.toast(doc, '本周变奏暂不可用');
      return false;
    }
    const diffEntry = manifests.difficulties[variation.difficulty];
    const diffLabel = diffEntry && diffEntry.label ? diffEntry.label : variation.difficulty;
    const variantLabel = variation.variants
      .map((key) => (manifests.variants[key] ? manifests.variants[key].label : key))
      .join(' + ');
    const seriesName = manifests.series[variation.series] ? manifests.series[variation.series].name : variation.series;
    return openTicketConfirm({
      title: '开始变奏局',
      text: `${diffLabel} · ${variantLabel} · ${seriesName}。将消耗 1 张变奏券。`,
      confirmLabel: '消耗 1 张变奏券并开局',
      onConfirm: () => {
        startVariationRound(variation);
      },
    });
  }

  /** 确认扣 1 张变奏券并保存成功才开局；失败不开局。 @param {any} variation */
  function startVariationRound(variation) {
    const prevProfile = storage.loadProfile();
    let economy;
    try {
      economy = recordUse(prevProfile.economy, storage.getDeviceId(), 'variation_ticket', shopItemIds);
    } catch {
      effects.toast(doc, '变奏券不足');
      return false;
    }
    const nextProfile = { ...prevProfile, economy };
    let saved = false;
    try {
      saved = storage.saveProfile(nextProfile);
    } catch {
      saved = false;
    }
    if (!saved) {
      effects.toast(doc, '保存失败，未开局');
      return false;
    }
    afterProfileSaved(prevProfile, nextProfile, saved);
    const base = normalizeSelection(manifests, menu.getSelection(), nextProfile, clockMs());
    const available = availableBacks(manifests, nextProfile, clockMs()).map((entry) => entry.key);
    const back = available.includes(base.back) ? base.back : (available.includes('star') ? 'star' : available[0]);
    const nextSelection = { ...base, series: variation.series, back };
    startVariationWithArt(variation, nextSelection);
    return true;
  }

  /** @param {any} variation @param {any} next */
  function startVariationWithArt(variation, next) {
    const series = manifests.series[next.series];
    const canLoad = !!series && (series.kind === 'abstract'
      ? typeof loadAbstractArtOption === 'function'
      : typeof loadSeriesArtOption === 'function');
    if (!hasSeriesArt(series, art) && canLoad) {
      startPending = true;
      void ensureSeriesArt(next.series).then(() => {
        startPending = false;
        if (!hasSeriesArt(series, art)) {
          effects.toast(doc, '牌面加载失败，请重试');
          return;
        }
        startRoundNow(next, null, null, variation);
      });
      return;
    }
    startRoundNow(next, null, null, variation);
  }

  /** 体验券目标外观当前是否限免生效（限免期间不得消耗体验券）。 */
  function trialTargetFreebieActive(entry) {
    const good = (manifests.shop || []).find((item) => item && item.category === entry.type && item.target === entry.key);
    return Boolean(good && isFreeActive(manifests, good.id, clockMs()));
  }

  /**
   * 请求使用外观体验券：锁定系列/奖励卡背单局临时覆盖，确认扣 1 张外观体验券保存成功才开局。
   * @param {{ type: 'series' | 'back', key: string, label?: string }} entry
   */
  function requestTrialRound(entry) {
    if (startPending) return false;
    if (!entry || (entry.type !== 'series' && entry.type !== 'back')) return false;
    const manifestEntry = entry.type === 'series' ? manifests.series[entry.key] : manifests.backs[entry.key];
    if (!manifestEntry) return false;
    if (trialTargetFreebieActive(entry)) {
      effects.toast(doc, '该外观限免中，可直接选用');
      return false;
    }
    const profile = storage.loadProfile();
    if (itemCount(profile.economy, 'trial_ticket') < 1) {
      effects.toast(doc, '没有外观体验券了，去星尘商店看看吧');
      return false;
    }
    const label = manifestEntry.name || entry.key;
    return openTicketConfirm({
      title: '用体验券玩一局',
      text: `本局临时使用「${label}」，不会永久解锁。将消耗 1 张外观体验券。`,
      confirmLabel: '消耗 1 张外观体验券并开局',
      onConfirm: () => {
        startTrialRound(entry);
      },
    });
  }

  /** 确认扣 1 张外观体验券并保存成功才开局；仅覆盖一维外观，常规选中态不写入。 @param {{ type: 'series' | 'back', key: string }} entry */
  function startTrialRound(entry) {
    if (trialTargetFreebieActive(entry)) {
      effects.toast(doc, '该外观限免中，可直接选用');
      return false;
    }
    const prevProfile = storage.loadProfile();
    let economy;
    try {
      economy = recordUse(prevProfile.economy, storage.getDeviceId(), 'trial_ticket', shopItemIds);
    } catch {
      effects.toast(doc, '外观体验券不足');
      return false;
    }
    const nextProfile = { ...prevProfile, economy };
    let saved = false;
    try {
      saved = storage.saveProfile(nextProfile);
    } catch {
      saved = false;
    }
    if (!saved) {
      effects.toast(doc, '保存失败，未开局');
      return false;
    }
    afterProfileSaved(prevProfile, nextProfile, saved);
    const base = normalizeSelection(manifests, menu.getSelection(), nextProfile, clockMs());
    const trialBase = { ...base };
    const effective = { ...base, [entry.type]: entry.key };
    startTrialWithArt(effective, trialBase);
    return true;
  }

  /** @param {any} effective @param {any} trialBase */
  function startTrialWithArt(effective, trialBase) {
    const series = manifests.series[effective.series];
    const canLoad = !!series && (series.kind === 'abstract'
      ? typeof loadAbstractArtOption === 'function'
      : typeof loadSeriesArtOption === 'function');
    if (!hasSeriesArt(series, art) && canLoad) {
      startPending = true;
      void ensureSeriesArt(effective.series).then(() => {
        startPending = false;
        if (!hasSeriesArt(series, art)) {
          effects.toast(doc, '牌面加载失败，请重试');
          return;
        }
        startRoundNow(effective, null, null, null, { baseSelection: trialBase });
      });
      return;
    }
    startRoundNow(effective, null, null, null, { baseSelection: trialBase });
  }

  /**
   * @param {{ difficulty: string, series: string, back: string, variant?: string, layout?: string }} sel
   * @param {any} [level]
   * @param {ChallengePayload | null} [challenge]
   */
  function startRound(sel, level = null, challenge = null) {
    if (startPending) return;
    const next = normalizeSelection(manifests, sel, storage.loadProfile(), clockMs());
    // 四季采样只服务节气配对音：开局（含再来一局）才预取，其他系列不付流量
    if (next.series === 'solar' && sfx && typeof sfx.preloadSamples === 'function') void sfx.preloadSamples();
    const series = manifests.series[next.series];
    const canLoad = !!series && (series.kind === 'abstract'
      ? typeof loadAbstractArtOption === 'function'
      : typeof loadSeriesArtOption === 'function');
    if (!hasSeriesArt(series, art) && canLoad) {
      startPending = true;
      void ensureSeriesArt(next.series).then(() => {
        startPending = false;
        if (!hasSeriesArt(series, art)) {
          effects.toast(doc, '牌面加载失败，请重试');
          return;
        }
        startRoundNow(next, level, challenge);
      });
      return;
    }
    startRoundNow(next, level, challenge);
  }

  /**
   * 关卡开局入口：先弹确认框说明约束与奖励，确认后才真正开局。
   * 不在此校验解锁，星图入口负责锁定提示；挑战链接经此入口直达未解锁关并带上对比上下文。
   * @param {string} levelKey
   * @param {{ difficulty?: string, series?: string, back?: string, variant?: string, layout?: string }} [sel]
   * @param {ChallengePayload | null} [challenge]
   */
  function startLevel(levelKey, sel, challenge = null) {
    const level = findLevel(levelKey);
    if (!level) return false;
    if (startPending || levelStartPending) return false;
    const fallback = sel || regularSelection || selection || menu.getSelection();
    const next = normalizeSelection(manifests, fallback, storage.loadProfile(), clockMs());
    return openLevelStartConfirm(level, next, challenge);
  }

  /**
   * 确认后的实际关卡开局：按清单固定 seed/难度/变体词缀，沿用当前外观选择（系列/卡背/布局）。
   * @param {string} levelKey
   * @param {{ difficulty?: string, series?: string, back?: string, variant?: string, layout?: string }} [sel]
   * @param {ChallengePayload | null} [challenge]
   */
  function startLevelNow(levelKey, sel, challenge = null) {
    const level = findLevel(levelKey);
    if (!level) return false;
    const fallback = sel || regularSelection || selection || menu.getSelection();
    startRound(normalizeSelection(manifests, fallback, storage.loadProfile(), clockMs()), level, challenge);
    return true;
  }

  /** @param {{ difficulty: string, series: string, back: string, variant: string, layout?: string }} next @param {any} [level] @param {ChallengePayload | null} [challenge] @param {any} [variation] @param {{ baseSelection?: any } | null} [trial] */
  function startRoundNow(next, level = null, challenge = null, variation = null, trial = null) {
    syncFromCloud({ throttle: false });
    refreshBgmTracks();
    closeTicketConfirm();
    dismissLevelStartConfirm();
    profileCode.dismissSaveReminder();
    memorize.cancel();
    play.stop();
    soundscape.stopBgm();
    result.hide();
    if (currentGame) {
      currentGame.dispatch({ type: 'QUIT' });
      if (unsubscribe) unsubscribe();
      currentGame = null;
      unsubscribe = null;
    }
    sfx.setSeries(next.series);
    const difficultyKey = variation ? variation.difficulty : level ? level.difficulty : next.difficulty;
    const baseDiff = manifests.difficulties[difficultyKey];
    if (!baseDiff) throw new Error(`unknown difficulty: ${difficultyKey}`);
    const roundOverride = Number.isFinite(testRound) && /** @type {number} */ (testRound) > 0
      ? /** @type {number} */ (testRound)
      : 9999;
    let tunedDiff = baseDiff;
    if (level && level.tuning) {
      tunedDiff = { ...baseDiff };
      if (level.tuning.memorize !== undefined) tunedDiff.memorize = level.tuning.memorize;
      if (level.tuning.round !== undefined) tunedDiff.round = level.tuning.round;
    }
    // test 自测只压缩记忆/拉长局时，不改变关卡 seed、难度包与变体规则
    const diff = testMode ? { ...tunedDiff, memorize: 1, round: roundOverride } : tunedDiff;
    currentRoundSeconds = diff.round;

    let variantEntry = null;
    let variant = null;
    /** @type {any[]} */
    let variantConfigs = [];
    let variantLabel = '经典';
    let scoring = SCORING;
    if (variation) {
      variantConfigs = variation.variants.map((key) => {
        const entry = manifests.variants[key];
        const config = { key, rule: entry.rule, params: entry.params };
        return entry.scoring !== undefined ? { ...config, scoring: entry.scoring } : config;
      });
      variantLabel = variation.variants
        .map((key) => (manifests.variants[key] ? manifests.variants[key].label : key))
        .join(' + ');
      const overrides = {};
      for (const key of variation.variants) {
        const entry = manifests.variants[key];
        if (entry && entry.scoring) Object.assign(overrides, entry.scoring);
      }
      scoring = Object.keys(overrides).length > 0 ? { ...SCORING, ...overrides } : SCORING;
    } else if (level) {
      variantConfigs = level.variants.map((key) => {
        const entry = manifests.variants[key];
        const config = { key, rule: entry.rule, params: entry.params };
        return entry.scoring !== undefined ? { ...config, scoring: entry.scoring } : config;
      });
      variantLabel = levelVariantLabel(level);
      scoring = levelScoring(level);
    } else {
      variantEntry = next.variant !== 'classic' ? manifests.variants[next.variant] : null;
      variant = variantEntry
        ? { key: next.variant, rule: variantEntry.rule, params: variantEntry.params, scoring: variantEntry.scoring }
        : null;
      const resolvedVariant = resolveVariant(variant);
      scoring = resolvedVariant ? resolvedVariant.scoring : SCORING;
      variantLabel = variantEntry ? variantEntry.label : '经典';
    }
    const seed = variation ? variation.seed : level ? level.seed : seedFn();
    const layout = resolveLayout(seed, next.layout);
    doc.body.dataset.layout = layout;
    els.gLayout.textContent = layoutLabel(layout);
    els.gLayout.classList.remove('hidden');
    const maxMistakes = level && level.tuning && level.tuning.maxMistakes !== undefined
      ? level.tuning.maxMistakes
      : undefined;
    const game = variation || level
      ? createGame({
        difficulty: diff,
        seed,
        clock: timers,
        variants: variantConfigs,
        ...(maxMistakes !== undefined ? { maxMistakes } : {}),
      })
      : createGame({ difficulty: diff, seed, clock: timers, variant });
    currentGame = game;
    selection = next;
    currentRoundNickname = account.displayName();
    currentTrialRun = Boolean(trial);
    regularSelection = trial && trial.baseSelection ? trial.baseSelection : next;
    currentMode = variation ? 'variation' : level ? 'level' : 'free';
    currentLevel = level;
    currentVariation = variation;
    levelSelection = level ? next : null;
    activeChallenge = level ? challenge : null;
    soundscape.setStyle(soundscapeKeyFor(manifests, next));
    soundscape.stop(); // 对局内不循环播放背景音，只保留倒计时/操作/配对音效
    unsubscribe = game.subscribe((event) => {
      play.handleEvent(event);
      juice.onEvent(event, { game });
      if (event.type === 'MATCH') syncMusicMood(game.getState());
      telemetry.track(event.type, event);
      for (const fn of extraEventSubscribers) fn(event, { game, app: api, selection, sfx, effects, doc });
    });
    if (!game.dispatch({ type: 'START' })) throw new Error('failed to start game');
    const snapshot = game.getState();
    els.gDiff.textContent = baseDiff.label;
    if (level) {
      els.gLevel.textContent = level.name;
      els.gLevel.classList.remove('hidden');
      els.gVariant.textContent = variantLabel;
      els.gVariant.classList.toggle('hidden', level.variants.length === 0);
    } else {
      els.gLevel.textContent = '';
      els.gLevel.classList.add('hidden');
      els.gVariant.textContent = variantLabel;
      els.gVariant.classList.toggle('hidden', !(variantEntry || variation));
    }
    els.gSeries.textContent = manifests.series[next.series].name;
    applyLook(doc, manifests, next);
    const series = manifests.series[next.series];
    const arts = pickArts(series, art, snapshot.pairs, mulberry32((seed ^ 0x9e3779b9) >>> 0));
    sfx.setMatchItems(arts.map((a) => a.key || ''));
    menu.hide();
    result.hide();
    historyNav.close('levelDetail');
    historyNav.close('shopDetail');
    markGameRecord();
    showHud(els, true);
    play.prepare({
      snapshot,
      arts,
      dispatch: game.dispatch,
      getState: game.getState,
      difficultyKey,
      judgeLockMs: snapshot.judgeLockMs,
      scoring,
    });
    juice.prepare();
    const shuffleEntry = variation || level
      ? variantConfigs.find((entry) => entry.rule === 'shuffle') || null
      : variant;
    const swapHint = shuffleEntry && shuffleEntry.rule === 'shuffle'
      ? (shuffleEntry.params.swap === 'pairs' ? '洗牌：两对位置已换位' : '换牌：两张牌已换位')
      : '';
    memorize.start({
      ms: effectiveMemorizeSeconds(diff, variation || level ? variantConfigs : variant) * 1000,
      onDone: () => {
        play.beginPlay();
        soundscape.startBgm(next.series, BGM_START_DELAY_MS, bgmPlayOpts()); // 等开局“当”余音落定再起背景乐
        if (swapHint) effects.toast(doc, swapHint);
      },
    });
  }

  /** @param {string} [msg] @param {{ mode?: 'free' | 'levels', tab?: string }} [menuOptions] */
  function quitToMenu(msg, menuOptions) {
    const fromLevel = currentMode === 'level';
    const fromVariation = currentMode === 'variation';
    let targetMode;
    let targetOptions = menuOptions;
    if (menuOptions && (menuOptions.mode === 'levels' || menuOptions.mode === 'free')) {
      targetMode = menuOptions.mode;
    } else if (fromVariation) {
      targetMode = 'levels';
      targetOptions = { mode: 'levels', tab: 'variation' };
    } else {
      targetMode = fromLevel ? 'levels' : 'free';
    }
    closeTicketConfirm();
    dismissLevelStartConfirm();
    clearGameRecord();
    historyNav.close('starMap');
    memorize.cancel();
    play.stop();
    soundscape.stopBgm();
    if (currentGame) {
      currentGame.dispatch({ type: 'QUIT' });
      if (unsubscribe) unsubscribe();
      currentGame = null;
      unsubscribe = null;
    }
    juice.reset();
    result.hide();
    els.memoTip.classList.add('hidden');
    showHud(els, false);
    els.board.replaceChildren();
    els.board.classList.remove('reveal');
    delete doc.body.dataset.layout;
    els.gLayout.classList.add('hidden');
    els.gLevel.classList.add('hidden');
    els.gLevel.textContent = '';
    currentMode = null;
    currentLevel = null;
    currentVariation = null;
    regularSelection = null;
    levelSelection = null;
    currentRoundNickname = '';
    activeChallenge = null;
    menu.show(targetMode, targetOptions);
    if (targetMode === 'levels') {
      historyNav.push('starMap', () => { if (menu && typeof menu.leaveStarMap === 'function') menu.leaveStarMap(); });
    }
    refreshBgmTracks();
    soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts({ selectedBgm: 'auto', randomStart: true, defaultOnly: true })); // 回菜单恢复首页背景乐
    if (msg) effects.toast(doc, msg);
    profileCode.refreshEntry();
  }

  function startVisitNickname() {
    return visitLoader.load()
      .then((seq) => {
        if (seq === null) return;
        const name = defaultNicknameForSeq(seq);
        if (name === defaultNickname) return;
        defaultNickname = name;
        if (menu && typeof menu.setDefaultNickname === 'function') menu.setDefaultNickname(name);
        if (profileCode && typeof profileCode.refresh === 'function') profileCode.refresh();
      })
      .catch(() => {});
  }

  const api = {
    start() {
      startProfileSync();
      menu.show();
      void room.start(roomParam);
      startVisitNickname();
      soundscape.startBgm(HOME_BGM_KEY, 0, bgmPlayOpts()); // 首页即播背景乐（首次用户手势后解锁出声）
      result.hide();
      showHud(els, false);
      return api;
    },
    startRound,
    startLevel,
    quitToMenu,
    ensureSeriesArt,
    getGame: () => currentGame,
    els,
    menu,
    room,
    play,
    result,
    storage,
    account,
    assets,
    art,
    sfx,
    effects,
    soundscape,
    juice,
  };
  return api;
}

/**
 * 将 version.json 的更新时刻按浏览器本地时区显示到首页，缺失/非法时隐藏并清空。
 * @param {Record<string, any>} els
 * @param {{ updatedAt?: string } | null | undefined} build
 */
export function renderBuildStamp(els, build) {
  const stamp = els.buildStamp;
  if (!stamp) return;
  const date = build && typeof build.updatedAt === 'string' ? new Date(build.updatedAt) : null;
  if (!date || Number.isNaN(date.getTime())) {
    stamp.textContent = '';
    stamp.title = '';
    stamp.hidden = true;
    return;
  }
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  stamp.textContent = `最后更新 ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  stamp.title = '';
  stamp.hidden = false;
}

/**
 * 后台全量预取系列图案前的省流量/慢网判定：saveData 优先于 effectiveType；缺失连接或 4g 允许。
 * @param {{ saveData?: boolean, effectiveType?: string } | null | undefined} connection
 */
export function shouldPrefetchSeriesArt(connection) {
  if (!connection) return true;
  if (connection.saveData === true) return false;
  return !['slow-2g', '2g', '3g'].includes(connection.effectiveType || '');
}

export const SERIES_PREFETCH_FALLBACK_MS = 200;

/**
 * 空闲分批预取系列图案：一次空闲/定时批次只载一个，完成后再排下一批；优先 requestIdleCallback，缺失时回退定时器。
 * @param {readonly string[]} keys
 * @param {(key: string) => Promise<any>} ensure
 * @param {{ requestIdleCallback?: Function, setTimeout: Function }} [env]
 */
export function scheduleSeriesArtPrefetch(keys, ensure, env = globalThis) {
  const list = [...keys];
  let index = 0;
  function schedule() {
    if (index >= list.length) return;
    if (typeof env.requestIdleCallback === 'function') env.requestIdleCallback(run, { timeout: 2000 });
    else env.setTimeout(run, SERIES_PREFETCH_FALLBACK_MS);
  }
  function run() {
    if (index >= list.length) return;
    const key = list[index];
    index += 1;
    Promise.resolve()
      .then(() => ensure(key))
      .catch(() => {})
      .then(schedule);
  }
  schedule();
}

/**
 * 读取 content/version.json；缺失或网络失败返回 null，不影响启动。
 */
async function loadBuild() {
  try {
    const response = await fetch(new URL('../content/version.json', import.meta.url), { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * 浏览器入口：fetch content/ 清单与图案资产 → 建适配器 → 启动应用。
 * URL 自测钩子：?test=1（或任意 test 参数）→ 记忆 1000ms、局时 9999s（照搬 demo TEST）。
 * @param {{ now?: () => Date }} [options]
 */
export async function boot(options = {}) {
  const now = options && typeof options.now === 'function' ? options.now : () => new Date();
  const search = (typeof globalThis !== 'undefined' && globalThis.location && globalThis.location.search) || '';
  const params = new URLSearchParams(search);
  const testMode = params.has('test');
  const rawRound = params.get('round');
  const testRound = rawRound !== null && Number.isFinite(Number(rawRound)) && Number(rawRound) > 0
    ? Number(rawRound)
    : undefined;
  const challengeParam = params.has('challenge') ? params.get('challenge') : null;
  const roomParam = params.has('room') ? params.get('room') : null;
  const manifests = await loadManifests();
  const backend = {
    /** @param {string} key */
    getItem(key) {
      return globalThis.localStorage.getItem(key);
    },
    /** @param {string} key @param {string} value */
    setItem(key, value) {
      globalThis.localStorage.setItem(key, value);
    },
    /** @param {string} key */
    removeItem(key) {
      globalThis.localStorage.removeItem(key);
    },
    /** @param {number} index */
    key(index) {
      return typeof globalThis.localStorage.key === 'function' ? globalThis.localStorage.key(index) : null;
    },
    get length() {
      return Number(globalThis.localStorage.length) || 0;
    },
  };
  const shopItemIds = (manifests.shop || []).map((item) => item.id);
  const storageAdapter = createStorageAdapter({ backend, ticketIds: shopItemIds, now });
  const profileSync = createProfileSync({ storage: backend, store: storageAdapter, ticketIds: shopItemIds });
  const bootProfile = storageAdapter.loadProfile();
  const defaultSeries = restoreSelection(manifests, storageAdapter.loadMenuPrefs(), bootProfile, now()).series;
  const defaultEntry = manifests.series[defaultSeries];
  const initialArt = defaultEntry && defaultEntry.kind !== 'abstract' ? await loadSeriesArt(defaultSeries) : {};
  // 浏览器侧先只装默认系列，其余系列/抽象几何在首屏后按需或后台补齐（内容对象保持可变以便合并）
  /** @type {{ icons: Record<string, string>, silhouettes: Record<string, string>, abstract: any }} */
  const art = { icons: {}, silhouettes: {}, abstract: { templates: [], colors: [] } };
  if (defaultEntry && defaultEntry.kind !== 'abstract') {
    Object.assign(defaultEntry.kind === 'silhouette' ? art.silhouettes : art.icons, initialArt);
  }
  let visitStorage = null;
  try {
    visitStorage = globalThis.sessionStorage || null;
  } catch {
    visitStorage = null;
  }
  const app = createApp({
    doc: /** @type {any} */ (globalThis.document), manifests, art, backend, now, testMode, testRound, challengeParam, roomParam,
    loadSeriesArt: (seriesKey) => loadSeriesArt(seriesKey),
    loadAbstractArt: () => loadAbstractArt(),
    profileSync,
    fetchImpl: typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null,
    visitStorage,
  });
  app.start();
  /** @type {any} */ (globalThis).__memoryMatch = app;
  // 允许自动播放的环境下首页出现即开始渐强；被浏览器挂起时等首次手势解锁后再从 12% 缓慢响起
  if (app.sfx && typeof app.sfx.init === 'function') app.sfx.init();
  // 版本戳不阻塞首屏：启动后再拉取并填入首页
  void loadBuild().then((build) => renderBuildStamp(app.els, build));

  // 首屏后空闲分批补齐其余未载入的已解锁系列图案（锁定系列不提前拉图，解锁图鉴按需加载）；省流量/慢网跳过，切换或开局仍按需加载
  const connection = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator.connection : null;
  if (shouldPrefetchSeriesArt(connection)) {
    const unlockedSeries = unlockedItems(bootProfile, manifests, now()).series;
    const pendingKeys = unlockedSeries.filter((key) => !hasSeriesArt(manifests.series[key], art));
    scheduleSeriesArtPrefetch(pendingKeys, (key) => app.ensureSeriesArt(key));
  }
  bindBootAudio({ doc: globalThis.document, sfx: app.sfx });
  return app;
}

/**
 * 首次任意手势解锁音频，首页 BGM 随即从 12% 渐强响起；四季采样改由节气开局按需预取。
 * 返回具名监听引用，供调用方必要时移除监听。
 * @param {{ doc: any, sfx: any }} options
 * @returns {{ unlockAudio: () => void }}
 */
export function bindBootAudio({ doc, sfx }) {
  let unlocked = false;
  const unlockAudio = () => {
    if (unlocked) return;
    unlocked = true;
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('pointerdown', unlockAudio, { capture: true });
      doc.removeEventListener('keydown', unlockAudio, { capture: true });
    }
    if (sfx && typeof sfx.init === 'function') sfx.init();
  };
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
    doc.addEventListener('keydown', unlockAudio, { once: true, capture: true });
  }
  return { unlockAudio };
}
