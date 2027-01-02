/**
 * 联机房间入口与大厅场景（0101）：选牌页「联机对战」入口、建房/加入面板、
 * 4 位房码邀请链接与二维码、成员轮询、房主设置（仅自身可用项）、离开/解散。
 * 只负责大厅；3 秒倒数、联机对局、统一结算与再来一局由 0102 接入。
 * 不写持久化本地存储/成长档案/本机偏好；房间快照仅保存在本场景内存供后续对局使用。
 */
import { ownsItem } from '../../core/economy.js';
import { isFreeActive, nextFreeBoundary } from '../../core/freebies.js';
import { shopGoodFor, unlockedItems } from '../../core/progression.js';
import { resolveSetCascade } from '../../core/sets.js';
import { BGM_BY_SHOP_ID } from '../sfx/soundscape.js';
import { availableBacks, LAYOUTS, layoutLabel } from '../render/menu.js';
import { freeDisplay } from '../render/freebie.js';
import { copyText } from '../clipboard.js';
import {
  buildInviteUrl,
  clearUrlParam,
  createInviteQrToggle,
  createManualCopyField,
  INVITE_COPY_FAIL_TEXT,
  INVITE_COPY_OK_TEXT,
} from '../invite.js';
import { createRoomClient, isValidRoomCode, normalizeRoomCode } from '../../platform/room.js';

const ENTRY_DESC = '最多 4 人 · 同时开局 · 赛后比分数';
const ENTRY_INVITE_TITLE = '加入好友的房间';
const ENTRY_INVITE_DESC = '房间码已填好，点「加入房间」';
const ENTRY_INVITE_DESC_INPUT = '输入好友分享的 4 位房间码';
const ENTRY_JOINING = '正在加入房间…';
const MSG_UNAVAILABLE = '联机服务暂不可用，请稍后再试';
const MSG_BAD_CODE = '请输入 4 位数字房间码';
const MSG_DISSOLVED = '房间已解散';
const MSG_AUTH = '房间已失效，请重新加入';
const MSG_LEFT = '已离开房间';
const MSG_START_MIN = '至少需要 2 人才能开始';
const MSG_WAIT = '等待房主开始';
const MSG_CLOSED = '房间已关闭';
const MSG_REFRESH_DNF = '本局已记为未完成';
const MSG_CONN_RETRY = '连接中断，正在重试';
const MSG_PREP_FAIL = '牌面加载失败，请重试';
const MSG_PREPARE = '正在准备牌桌…';
const MSG_LEFT_ROUND = '已退出本局';
const MSG_REMATCH_WAIT = '等待房主再开一局';
const MSG_FINISHED_WAIT = '已完成本局，等待其他玩家结算';
const MSG_REMOVED = '房间已重置或不存在';
const COPY_CODE_OK = '房间码已复制';
const COPY_CODE_FAIL = '复制失败，请手动选中房码复制';
const ROOM_TITLE = '联机对战 · 房间';
const APP_TITLE = '联机对战';
const INPUT_ATTRS = Object.freeze({
  inputmode: 'numeric',
  maxlength: '4',
  autocomplete: 'off',
});

/** @param {any} node @param {boolean} hidden */
function setHidden(node, hidden) {
  if (node && node.classList && node.classList.contains('hidden') !== hidden) node.classList.toggle('hidden', hidden);
}

/** @param {any} node @param {string} text */
function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

/** @param {any} node @param {boolean} disabled */
function setDisabled(node, disabled) {
  if (!node) return;
  node.disabled = disabled;
  if (node.classList) node.classList.toggle('is-disabled', disabled);
  if (typeof node.setAttribute === 'function') node.setAttribute('aria-disabled', String(disabled));
}

/** @param {any} node @param {string} name @param {string} value */
function setNodeAria(node, name, value) {
  if (node && typeof node.setAttribute === 'function' && !node.getAttribute(name)) node.setAttribute(name, value);
}

/** @param {any} node */
function focusNode(node) {
  if (node && typeof node.focus === 'function') {
    try {
      node.focus();
    } catch {
      // 聚焦失败不影响状态
    }
  }
}

/** 延后到当前微任务队列末尾聚焦：避免同步响应处理里触发浏览器布局/样式计算拖慢房间响应。 */
function focusNodeSoon(node) {
  if (!node) return;
  deferTask(() => focusNode(node));
}

/** 把视图挂载/重绘排到当前同步响应处理之后的微任务（同一帧内完成，不改变可见行为）。 */
function deferTask(fn) {
  if (typeof queueMicrotask === 'function') queueMicrotask(fn);
  else Promise.resolve().then(fn);
}

/** @param {unknown} value */
function digitsOnly(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\D+/g, '').slice(0, 4);
}

/** @param {any} node */
function isNodeHidden(node) {
  let cur = node;
  while (cur) {
    if (cur.classList && typeof cur.classList.contains === 'function' && cur.classList.contains('hidden')) return true;
    if (cur.hidden === true) return true;
    cur = cur.parentNode;
  }
  return false;
}

/** @param {any} root */
function collectFocusables(root) {
  const out = [];
  const walk = (/** @type {any} */ node) => {
    if (!node || isNodeHidden(node)) return;
    const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
    if (['button', 'input', 'textarea', 'select', 'a'].includes(tag) && node.disabled !== true) {
      out.push(node);
    }
    for (const child of node.children || []) walk(child);
  };
  walk(root);
  return out;
}

/** @param {unknown} usedMs */
function formatUsedTime(usedMs) {
  const ms = Number.isFinite(usedMs) ? Number(usedMs) : 0;
  const seconds = Math.round(ms / 100) / 10;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} 秒`;
}

/** @param {unknown} retryAfter */
function rateLimitText(retryAfter) {
  const n = Number.isFinite(retryAfter) && /** @type {number} */ (retryAfter) >= 0 ? Math.floor(/** @type {number} */ (retryAfter)) : 0;
  return `操作太频繁，请 ${n} 秒后再试`;
}

/** @param {any} result */
function roomErrorText(result) {
  if (!result || typeof result !== 'object') return MSG_UNAVAILABLE;
  if (result.reason === 'unavailable' || result.reason === 'network'
    || result.reason === 'invalid-response' || result.status === 0) return MSG_UNAVAILABLE;
  if (result.reason === 'rate-limit' && typeof result.retryAfter === 'number') return rateLimitText(result.retryAfter);
  return typeof result.message === 'string' && result.message.trim() !== '' ? result.message : MSG_UNAVAILABLE;
}

function defaultBaseHref() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.location && typeof globalThis.location.href === 'string'
      ? globalThis.location.href
      : '';
  } catch {
    return '';
  }
}

/**
 * @param {{
 *   doc: Document,
 *   els: Record<string, any>,
 *   manifests: ReturnType<typeof import('../../content/loader.js').parseManifests>,
 *   account?: any,
 *   loadProfile?: () => any,
 *   sfx?: any,
 *   effects?: any,
 *   roomStorage?: any,
 *   fetchImpl?: Function | null,
 *   now?: () => any,
 *   timers?: { setTimeout: Function, clearTimeout: Function },
 *   win?: any,
 *   nav?: any,
 *   getBaseHref?: () => string,
 *   getInitialSettings?: () => any,
 *   onRoomSnapshot?: (snapshot: any) => void,
 *   onRoomRoundPrepare?: (room: any) => Promise<{ ok: boolean, retryable?: boolean, message?: string }> | { ok: boolean, retryable?: boolean, message?: string },
 *   onRoomRoundBegin?: (room: any) => boolean,
 *   onRoomRoundStop?: () => void,
 * }} options
 */
export function createRoomScene({
  doc,
  els,
  manifests,
  account = null,
  loadProfile = () => null,
  sfx = null,
  effects = null,
  roomStorage = null,
  fetchImpl = null,
  now = () => Date.now(),
  clockNow = () => Date.now(),
  timers = null,
  win = null,
  nav = null,
  historyNav = null,
  getBaseHref = defaultBaseHref,
  getInitialSettings = null,
  waitForDefaultNickname = null,
  onRoomSnapshot = null,
  onRoomRoundPrepare = null,
  onRoomRoundBegin = null,
  onRoomRoundStop = null,
}) {
  const get = (/** @type {string} */ id) => els[id] || (doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);
  const getBase = () => {
    try {
      const value = typeof getBaseHref === 'function' ? getBaseHref() : '';
      return typeof value === 'string' ? value : '';
    } catch {
      return '';
    }
  };
  const safeProfile = () => {
    try {
      return typeof loadProfile === 'function' ? loadProfile() : null;
    } catch {
      return null;
    }
  };
  const readClockMs = () => {
    try {
      const value = typeof clockNow === 'function' ? clockNow() : Date.now();
      if (value instanceof Date) return value.getTime();
      if (typeof value === 'number') return value;
    } catch {
      // 回退本机时钟
    }
    return Date.now();
  };
  const safeSfx = (/** @type {'init' | 'click'} */ kind) => {
    try {
      if (sfx && typeof sfx[kind] === 'function') sfx[kind]();
    } catch {
      // 音效失败不影响房间流程
    }
  };
  const toast = (/** @type {string} */ text) => {
    try {
      if (effects && typeof effects.toast === 'function') effects.toast(doc, text);
    } catch {
      // toast 失败忽略
    }
  };

  let panelOpen = false;
  let lobbyOpen = false;
  let entryInvite = false;
  /** @type {any} */
  let latestRoom = null;
  let renderedCode = '';
  let inviteUrl = '';
  let busy = false;
  let settingsBusy = false;
  let settingsExpanded = false;
  let hostSettingsBuilt = false;
  let leaveBusy = false;
  let copyBusy = false;
  let entryToken = 0;
  let rejoinToken = 0;
  let autoRejoinActive = false;
  let inviteJoinPending = false;
  /** @type {any} */
  let openerEl = null;
  /** @type {any} */
  let qrToggle = null;
  let docKeydownBound = false;
  /** @type {Set<string>} */
  let hostOptionKeys = new Set();
  /** @type {WeakSet<object>} */
  const handledKeyEvents = new WeakSet();
  // 联机局（0102）状态
  let liveRoundAllowed = false;
  let roundActive = false;
  let roundKey = '';
  let roundPrepared = false;
  let roundBegun = false;
  let roundPreparing = false;
  let roundPrepFailed = false;
  let roundPrepRetryable = true;
  let localFinished = false;
  /** @type {any} */
  let localResult = null;
  let roundCountdownRunning = false;
  let roundQuitOpen = false;
  let resultOpen = false;
  let resultClosed = false;
  let resultKey = '';
  let resultLeaveBusy = false;
  let rematchBusy = false;
  let startBusy = false;
  let connOffline = false;
  let countdownTimer = null;
  let countdownText = '';
  let prepToken = 0;
  let countdownToken = 0;
  let opponentsSig = '';
  let waitSig = '';
  let lobbySig = '';
  let membersSig = '';
  /** @type {any} */
  let pendingResult = null;
  let pendingResultBusy = false;
  let roundNotice = '';
  let resultNotice = '';

  const timerSet = (/** @type {() => void} */ fn, /** @type {number} */ ms) => (
    timers && typeof timers.setTimeout === 'function' ? timers.setTimeout(fn, ms) : setTimeout(fn, ms)
  );
  const timerClear = (/** @type {any} */ id) => {
    if (id === null || id === undefined) return;
    try {
      if (timers && typeof timers.clearTimeout === 'function') timers.clearTimeout(id);
      else clearTimeout(id);
    } catch {
      // 清理失败忽略
    }
  };
  let freeTimer = null;
  function clearFreeTimer() {
    if (freeTimer !== null) {
      timerClear(freeTimer);
      freeTimer = null;
    }
  }
  function scheduleFreeTimer() {
    clearFreeTimer();
    if (!lobbyOpen || !latestRoom || !isHost(latestRoom)) return;
    if (doc && doc.hidden === true) return;
    const nowMs = readClockMs();
    let boundary = null;
    try {
      boundary = nextFreeBoundary(manifests, nowMs);
    } catch {
      boundary = null;
    }
    if (boundary === null) return;
    freeTimer = timerSet(() => {
      freeTimer = null;
      refreshFreeState();
    }, Math.max(0, boundary - nowMs));
  }
  function refreshFreeState() {
    if (!lobbyOpen || !latestRoom) return;
    if (isHost(latestRoom) && hostSettingsBuilt) {
      buildHostSettings();
      const settings = latestRoom.settings && typeof latestRoom.settings === 'object' ? latestRoom.settings : {};
      renderHostSelection(settings);
    }
    scheduleFreeTimer();
  }
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden === true) {
        clearFreeTimer();
      } else if (lobbyOpen) {
        refreshFreeState();
      }
    });
  }

  const client = createRoomClient({
    storage: roomStorage,
    fetchImpl,
    now,
    timers: timers || undefined,
    doc,
    win,
    nav,
    onRoom: (room) => handleRoomSnapshot(room),
    onTerminated: (info) => handleTerminated(info),
    onConnection: (info) => handleConnection(info),
  });

  function currentNickname() {
    try {
      if (account && typeof account.displayName === 'function') {
        const name = account.displayName();
        if (typeof name === 'string' && name.trim() !== '') return name.trim();
      }
    } catch {
      // 回退默认昵称
    }
    return '玩家000';
  }

  function settingLabel(/** @type {string} */ field, /** @type {string} */ key) {
    if (field === 'series') return (manifests.series[key] && manifests.series[key].name) || key;
    if (field === 'back') return (manifests.backs[key] && manifests.backs[key].name) || key;
    if (field === 'layout') return layoutLabel(key);
    if (field === 'difficulty') return (manifests.difficulties[key] && manifests.difficulties[key].label) || key;
    if (field === 'variant') return key === 'classic' ? '经典' : ((manifests.variants[key] && manifests.variants[key].label) || key);
    if (field === 'bgm') {
      if (!key || key === 'auto') return '跟随系列默认';
      const item = (Array.isArray(manifests.shop) ? manifests.shop : []).find((entry) => entry && entry.id === key);
      return (item && item.name) || key;
    }
    return key;
  }

  function settingsHasBgm(/** @type {unknown} */ settings) {
    return Boolean(settings && typeof settings === 'object' && Object.hasOwn(settings, 'bgm'));
  }

  function withoutBgm(/** @type {any} */ settings) {
    const next = { ...(settings && typeof settings === 'object' ? settings : {}) };
    delete next.bgm;
    return next;
  }

  function settingsSummaryText(/** @type {any} */ settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const bgmPart = settingsHasBgm(s) ? ` · 音乐 ${settingLabel('bgm', s.bgm)}` : '';
    return `系列「${settingLabel('series', s.series)}」 · 卡背「${settingLabel('back', s.back)}」`
      + ` · 布局 ${settingLabel('layout', s.layout)} · 难度 ${settingLabel('difficulty', s.difficulty)}`
      + ` · 变体 ${settingLabel('variant', s.variant)}${bgmPart}`;
  }

  function settingOptions() {
    const profile = safeProfile();
    const nowMs = readClockMs();
    const unlocked = unlockedItems(profile, manifests, nowMs);
    const shop = Array.isArray(manifests.shop) ? manifests.shop : [];
    const freeHintForTarget = (category, key) => {
      const good = shopGoodFor(manifests, category, key);
      const free = good ? freeDisplay(manifests, profile, good.id, nowMs) : null;
      return free ? free.hint : '';
    };
    const ownedBgm = shop
      .filter((item) => item && item.category === 'bgm' && item.available === true
        && Object.hasOwn(BGM_BY_SHOP_ID, item.id)
        && (ownsItem(profile ? profile.economy : null, item.id) || isFreeActive(manifests, item.id, nowMs)))
      .map((item) => {
        const free = freeDisplay(manifests, profile, item.id, nowMs);
        return { key: item.id, label: item.name || item.id, freeHint: free ? free.hint : '' };
      });
    return {
      series: Object.entries(manifests.series)
        .filter(([key]) => unlocked.series.includes(key))
        .map(([key, entry]) => ({ key, label: entry.name || key, freeHint: freeHintForTarget('series', key) })),
      back: availableBacks(manifests, profile, nowMs).map((entry) => ({
        key: entry.key,
        label: entry.name || entry.key,
        freeHint: freeHintForTarget('back', entry.key),
      })),
      layout: LAYOUTS.map((entry) => ({ key: entry.key, label: entry.label })),
      difficulty: Object.entries(manifests.difficulties)
        .filter(([key]) => unlocked.difficulties.includes(key))
        .map(([key, entry]) => ({ key, label: entry.label || key })),
      variant: [
        { key: 'classic', label: '经典' },
        ...Object.entries(manifests.variants || {})
          .filter(([key]) => unlocked.variants.includes(key))
          .map(([key, entry]) => ({ key, label: entry.label || key })),
      ],
      bgm: [{ key: 'auto', label: '跟随系列默认' }, ...ownedBgm],
    };
  }

  function defaultRoomSettings() {
    const options = settingOptions();
    let picked = null;
    try {
      picked = typeof getInitialSettings === 'function' ? getInitialSettings() : null;
    } catch {
      picked = null;
    }
    const pick = (/** @type {keyof typeof options} */ field, /** @type {string} */ preferred) => {
      const list = options[field];
      const wanted = picked && typeof picked === 'object' ? picked[field] : null;
      if (list.some((entry) => entry.key === wanted)) return wanted;
      if (list.some((entry) => entry.key === preferred)) return preferred;
      return list.length > 0 ? list[0].key : preferred;
    };
    return {
      difficulty: pick('difficulty', 'normal'),
      variant: pick('variant', 'classic'),
      series: pick('series', 'solar'),
      back: pick('back', 'star'),
      layout: pick('layout', 'random'),
      bgm: pick('bgm', 'auto'),
    };
  }

  /** 按当前时间重算现有房间设置：已失效（如限免到期）的字段回退到可用项，用于重新选择/开局。 */
  function normalizeRoomSettings(/** @type {any} */ settings) {
    const options = settingOptions();
    const current = settings && typeof settings === 'object' ? settings : {};
    const pick = (/** @type {keyof typeof options} */ field, /** @type {string} */ preferred) => {
      const list = options[field];
      if (list.some((entry) => entry.key === current[field])) return current[field];
      if (list.some((entry) => entry.key === preferred)) return preferred;
      return list.length > 0 ? list[0].key : preferred;
    };
    const next = {
      difficulty: pick('difficulty', 'normal'),
      variant: pick('variant', 'classic'),
      series: pick('series', 'solar'),
      back: pick('back', 'star'),
      layout: pick('layout', 'random'),
    };
    if (settingsHasBgm(current)) next.bgm = pick('bgm', 'auto');
    const changed = Object.keys(next).some((key) => next[key] !== current[key]);
    return { settings: next, changed };
  }

  function isHost(/** @type {any} */ room) {
    const session = client.getSession();
    if (!session || !room || typeof room !== 'object') return false;
    if (room.hostId === session.memberId) return true;
    const participants = Array.isArray(room.participants) ? room.participants : [];
    const self = participants.find((/** @type {any} */ p) => p && p.id === session.memberId);
    return Boolean(self && self.isHost);
  }

  function onlineCount(/** @type {any} */ room) {
    const participants = room && Array.isArray(room.participants) ? room.participants : [];
    return participants.filter((/** @type {any} */ p) => p && p.status !== 'left').length;
  }

  function cacheSnapshot(/** @type {any} */ room) {
    latestRoom = room && typeof room === 'object' ? room : null;
    if (typeof onRoomSnapshot === 'function' && latestRoom) {
      try {
        onRoomSnapshot({
          code: latestRoom.code,
          phase: latestRoom.phase,
          round: latestRoom.round,
          settings: latestRoom.settings ? { ...latestRoom.settings } : null,
          seed: latestRoom.seed,
          startsAt: latestRoom.startsAt,
          deadline: latestRoom.deadline,
          hostId: latestRoom.hostId,
        });
      } catch {
        // 上层缓存回调异常不影响大厅
      }
    }
  }

  function setEntryMsg(/** @type {string} */ text) {
    const node = get('roomEntryMsg');
    if (!node) return;
    node.textContent = text;
    setHidden(node, text === '');
  }

  function setLobbyMsg(/** @type {string} */ text) {
    const node = get('roomLobbyMsg');
    if (!node) return;
    node.textContent = text;
    setHidden(node, text === '');
  }

  function setCopyMsg(/** @type {string} */ text) {
    const node = get('roomCopyMsg');
    if (node) node.textContent = text;
  }

  function clearManualLink() {
    const box = get('roomLinkManual');
    if (box) {
      if (typeof box.replaceChildren === 'function') box.replaceChildren();
      else box.textContent = '';
    }
  }

  function showManualLink(/** @type {string} */ url) {
    const box = get('roomLinkManual');
    if (!box) return;
    clearManualLink();
    const field = createManualCopyField(url, doc);
    if (field) {
      box.appendChild(field);
      focusNode(field);
    }
  }

  function syncJoinButton() {
    const input = get('roomCodeInput');
    const join = get('roomJoinBtn');
    const code = normalizeRoomCode(input ? input.value : '');
    setDisabled(join, busy || inviteJoinPending || !isValidRoomCode(code));
  }

  function syncEntryBusy() {
    setDisabled(get('roomCreateBtn'), busy);
    setDisabled(get('roomEntryCloseBtn'), busy);
    syncJoinButton();
  }

  function onCodeInput() {
    const input = get('roomCodeInput');
    if (!input) return;
    const clean = digitsOnly(input.value);
    if (input.value !== clean) input.value = clean;
    setEntryMsg('');
    syncJoinButton();
  }

  function bindDocKeydown() {
    if (docKeydownBound || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('keydown', handleDocKeydown);
    docKeydownBound = true;
  }

  function unbindDocKeydown() {
    if (!docKeydownBound || typeof doc.removeEventListener !== 'function') {
      docKeydownBound = false;
      return;
    }
    doc.removeEventListener('keydown', handleDocKeydown);
    docKeydownBound = false;
  }

  function maybeUnbindDocKeydown() {
    if (panelOpen || lobbyOpen || resultOpen || roundQuitOpen) return;
    unbindDocKeydown();
  }

  function focusReturnTarget() {
    const step2 = get('menuStep2');
    const step2Visible = Boolean(step2 && !step2.classList.contains('hidden'));
    const target = step2Visible ? get('homeRoomEntry') : (get('nick') || get('homeRoomEntry') || get('step1ArchiveLink'));
    focusNode(target);
  }

  function entryFocusables() {
    return ['roomEntryCloseBtn', 'roomCodeInput', 'roomJoinBtn', 'roomCreateBtn']
      .map(get)
      .filter((node) => node && !isNodeHidden(node) && node.disabled !== true && !(entryInvite && node === get('roomCreateBtn')));
  }

  function lobbyFocusables() {
    const list = [];
    const add = (/** @type {any} */ node) => {
      if (node && !isNodeHidden(node) && node.disabled !== true && !list.includes(node)) list.push(node);
    };
    for (const id of ['roomLobbyCloseBtn', 'roomCopyCodeBtn', 'roomCopyLinkBtn', 'roomInviteLink',
      'roomSettingsToggle', 'roomSeriesChips', 'roomBackChips', 'roomLayoutChips', 'roomDiffChips', 'roomVariantChips', 'roomBgmChips', 'roomLeaveBtn', 'roomStartBtn']) {
      const node = get(id);
      if (!node) continue;
      if (node.children && node.children.length > 0
        && ['roomSeriesChips', 'roomBackChips', 'roomLayoutChips', 'roomDiffChips', 'roomVariantChips', 'roomBgmChips'].includes(id)) {
        for (const child of node.children) add(child);
      } else {
        add(node);
      }
    }
    if (qrToggle && qrToggle.button) add(qrToggle.button);
    const manual = get('roomLinkManual');
    if (manual && manual.children) for (const child of manual.children) add(child);
    return list;
  }

  function resultFocusables() {
    return [get('roomRematchBtn'), get('roomResultLeaveBtn')]
      .filter((node) => node && !isNodeHidden(node) && node.disabled !== true);
  }

  function quitFocusables() {
    return [get('roomQuitCancelBtn'), get('roomQuitConfirmBtn')]
      .filter((node) => node && !isNodeHidden(node) && node.disabled !== true);
  }

  /** @param {any} event */
  function handleDocKeydown(event) {
    if (!panelOpen && !lobbyOpen && !resultOpen && !roundQuitOpen) return;
    if (!event) return;
    if (typeof event === 'object') {
      if (handledKeyEvents.has(event)) return;
      handledKeyEvents.add(event);
    }
    const key = event.key;
    if (key === 'Escape' || key === 'Esc') {
      if (roundQuitOpen) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        closeRoundQuit(true);
      } else if (panelOpen && !lobbyOpen && !resultOpen) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (!busy) closeEntryPanel(true);
      } else if (lobbyOpen || resultOpen) {
        // 大厅/结算不允许 Esc 误关：离开/解散/结算必须显式点击
        if (typeof event.preventDefault === 'function') event.preventDefault();
      }
      return;
    }
    if (key !== 'Tab') return;
    let focusables;
    if (roundQuitOpen) {
      focusables = quitFocusables();
    } else if (resultOpen) {
      const root = get('roomResultPanel');
      focusables = collectFocusables(root);
      if (focusables.length === 0) focusables = resultFocusables();
    } else if (lobbyOpen) {
      const root = get('roomLobbyPanel');
      focusables = collectFocusables(root);
      if (focusables.length === 0) focusables = lobbyFocusables();
    } else {
      const root = get('roomEntryPanel');
      focusables = collectFocusables(root);
      if (focusables.length === 0) focusables = entryFocusables();
    }
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (focusables.length === 0) return;
    const current = focusables.indexOf(doc.activeElement);
    const nextIndex = event.shiftKey
      ? (current <= 0 ? focusables.length - 1 : current - 1)
      : (current < 0 || current === focusables.length - 1 ? 0 : current + 1);
    focusNode(focusables[nextIndex]);
  }

  function applyEntryMode(/** @type {'default' | 'invite'} */ mode, /** @type {string} */ code = '', /** @type {boolean} */ joining = false) {
    const invite = mode === 'invite';
    entryInvite = invite;
    const panel = get('roomEntryPanel');
    if (panel && panel.dataset) panel.dataset.mode = invite ? 'invite' : 'default';
    setHidden(get('roomEntryCreateWrap'), invite);
    setText(get('roomEntryTitle'), invite ? ENTRY_INVITE_TITLE : APP_TITLE);
    setText(get('roomEntryDesc'), invite
      ? (joining ? ENTRY_JOINING : (isValidRoomCode(normalizeRoomCode(code)) ? ENTRY_INVITE_DESC : ENTRY_INVITE_DESC_INPUT))
      : ENTRY_DESC);
    setText(get('roomJoinBtn'), invite && joining ? '加入中…' : '加入房间');
  }

  /**
   * 打开入口面板：深链进入用 invite 模式（首屏内联脚本已显示时无闪现）。
   * @param {{ code?: string, message?: string, opener?: any, invite?: boolean }} [options]
   */
  function openEntryPanel({ code = '', message = '', opener = null, invite = false } = {}) {
    if (lobbyOpen) clearLobbyView();
    if (panelOpen) {
      if (message !== '') setEntryMsg(message);
      if (opener) openerEl = opener;
      return;
    }
    panelOpen = true;
    entryToken += 1;
    openerEl = opener || null;
    const input = get('roomCodeInput');
    const clean = digitsOnly(code);
    if (input) input.value = clean;
    setEntryMsg(message);
    applyEntryMode(invite ? 'invite' : 'default', clean);
    const root = doc && doc.documentElement;
    if (root && root.dataset) delete root.dataset.roomEntry;
    setHidden(get('roomEntryPanel'), false);
    if (historyNav) {
      historyNav.push('roomEntry', () => {
        if (busy) return false;
        closeEntryPanel(true);
        return true;
      });
    }
    const panel = get('roomEntryPanel');
    if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-hidden', 'false');
    syncEntryBusy();
    bindDocKeydown();
    focusNode(clean !== '' ? input : get('roomCreateBtn') || get('roomEntryCloseBtn'));
  }

  function closeEntryPanel(/** @type {boolean} */ restoreFocus = true) {
    if (!panelOpen) return;
    if (busy) return;
    panelOpen = false;
    entryToken += 1;
    rejoinToken += 1;
    autoRejoinActive = false;
    inviteJoinPending = false;
    const input = get('roomCodeInput');
    if (input) input.value = '';
    setEntryMsg('');
    setHidden(get('roomEntryPanel'), true);
    const panel = get('roomEntryPanel');
    if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-hidden', 'true');
    if (historyNav) historyNav.close('roomEntry');
    clearUrlParam('room');
    maybeUnbindDocKeydown();
    if (restoreFocus) {
      if (openerEl && !isNodeHidden(openerEl)) focusNode(openerEl);
      else focusReturnTarget();
    }
  }

  function buildHostSettings() {
    hostOptionKeys = new Set();
    const options = settingOptions();
    const groups = [
      ['roomSeriesChips', 'series'],
      ['roomBackChips', 'back'],
      ['roomLayoutChips', 'layout'],
      ['roomDiffChips', 'difficulty'],
      ['roomVariantChips', 'variant'],
      ['roomBgmChips', 'bgm'],
    ];
    for (const [boxId, field] of groups) {
      const box = get(boxId);
      if (!box) continue;
      if (typeof box.replaceChildren === 'function') box.replaceChildren();
      else box.textContent = '';
      for (const item of options[/** @type {keyof typeof options} */ (field)]) {
        hostOptionKeys.add(`${field}:${item.key}`);
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'chip room-chip';
        btn.dataset.v = item.key;
        btn.dataset.field = field;
        btn.textContent = item.label;
        if (item.freeHint) {
          btn.classList.add('is-free');
          btn.dataset.free = 'true';
          btn.title = item.freeHint;
          btn.setAttribute('aria-label', `${item.label}（${item.freeHint}）`);
          const badge = doc.createElement('span');
          badge.className = 'free-badge';
          badge.textContent = '限免';
          btn.appendChild(badge);
        }
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', () => { void chooseSetting(field, item.key); });
        box.appendChild(btn);
      }
    }
  }

  function renderHostSelection(/** @type {any} */ settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    for (const boxId of ['roomSeriesChips', 'roomBackChips', 'roomLayoutChips', 'roomDiffChips', 'roomVariantChips', 'roomBgmChips']) {
      const box = get(boxId);
      if (!box) continue;
      for (const btn of box.children || []) {
        if (!btn || !btn.dataset) continue;
        const on = btn.dataset.v === s[btn.dataset.field];
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
      }
    }
  }

  function renderMembers(/** @type {any} */ room) {
    const box = get('roomMembers');
    if (!box) return;
    const participants = Array.isArray(room.participants) ? room.participants : [];
    const session = client.getSession();
    const selfId = session ? session.memberId : '';
    const online = onlineCount(room);
    const sig = `${selfId}|${online}|${participants.map((p) => (p ? [p.id, p.nickname, p.isHost === true, p.status] : '')).join(';')}`;
    if (sig === membersSig) return;
    membersSig = sig;
    const countNode = get('roomMembersCount');
    if (countNode) {
      countNode.textContent = online >= 4 ? '已满 · 4 / 4' : `成员 ${online} / 4`;
      countNode.classList.toggle('is-full', online >= 4);
    }
    if (typeof box.replaceChildren === 'function') box.replaceChildren();
    else box.textContent = '';
    for (const member of participants) {
      if (!member || typeof member !== 'object') continue;
      const row = doc.createElement('div');
      row.className = 'room-member' + (member.id === selfId ? ' is-self' : '') + (member.status === 'left' ? ' is-left' : '');
      row.dataset.memberId = String(member.id || '');
      if (typeof row.setAttribute === 'function') row.setAttribute('role', 'listitem');
      if (member.isHost) {
        const badge = doc.createElement('span');
        badge.className = 'room-badge room-badge-host';
        badge.textContent = '房主';
        row.appendChild(badge);
      }
      const name = doc.createElement('span');
      name.className = 'room-member-name';
      name.textContent = String(member.nickname || '');
      row.appendChild(name);
      if (member.id === selfId) {
        const me = doc.createElement('span');
        me.className = 'room-badge room-badge-me';
        me.textContent = '我';
        row.appendChild(me);
      }
      const status = doc.createElement('span');
      status.className = 'room-member-status';
      status.textContent = member.status === 'left' ? '已离开' : '在线';
      row.appendChild(status);
      box.appendChild(row);
    }
  }

  function renderSettingsToggle() {
    const toggle = get('roomSettingsToggle');
    const body = get('roomSettingsBody');
    if (toggle) toggle.setAttribute('aria-expanded', String(settingsExpanded));
    setText(get('roomSettingsToggleText'), settingsExpanded ? '收起本局设置' : '展开修改本局设置');
    setHidden(body, !settingsExpanded);
  }

  function renderSettings(/** @type {any} */ room) {
    const host = isHost(room);
    const settings = room && room.settings && typeof room.settings === 'object' ? room.settings : {};
    const summaryNode = get('roomSettingsSummary');
    if (summaryNode) summaryNode.textContent = settingsSummaryText(settings);
    setHidden(get('roomSettingsHost'), !host);
    setHidden(get('roomSettingsGuest'), host);
    setHidden(get('roomBgmGroup'), !settingsHasBgm(settings));
    renderSettingsToggle();
    if (!host) {
      const guestNode = get('roomSettingsGuest');
      if (guestNode) guestNode.textContent = '本局设置由房主决定';
    } else if (settingsExpanded && hostSettingsBuilt) {
      renderHostSelection(settings);
    }
  }

  function renderLobbyActions(/** @type {any} */ room) {
    const host = isHost(room);
    const online = onlineCount(room);
    setHidden(get('roomWaitHint'), host);
    setText(get('roomWaitHint'), host ? '' : MSG_WAIT);
    setHidden(get('roomStartBtn'), !host);
    setDisabled(get('roomStartBtn'), host && (online < 2 || startBusy));
    const hint = get('roomStartHint');
    if (hint) {
      hint.textContent = host && online < 2 ? MSG_START_MIN : '';
      setHidden(hint, !(host && online < 2));
    }
    setText(get('roomLeaveBtn'), host ? '解散房间' : '离开房间');
    const closeBtn = get('roomLobbyCloseBtn');
    if (closeBtn) {
      const label = host ? '解散房间' : '离开房间';
      closeBtn.setAttribute('title', label);
      closeBtn.setAttribute('aria-label', label);
    }
  }

  function renderInvite(/** @type {string} */ code) {
    const codeNode = get('roomCode');
    if (codeNode) {
      if (codeNode.textContent !== code) codeNode.textContent = code;
      codeNode.setAttribute('aria-label', `房间码 ${code}`);
    }
    const url = buildInviteUrl(getBase(), 'room', code) || `?room=${code}`;
    inviteUrl = url;
    const link = get('roomInviteLink');
    if (link) {
      link.value = url;
      link.setAttribute('value', url);
    }
    if (qrToggle) qrToggle.setUrl(url);
    renderedCode = code;
  }

  function isStaleRoomSnapshot(/** @type {any} */ room) {
    if (!room || typeof room !== 'object' || !latestRoom || typeof latestRoom !== 'object') return false;
    if (!Number.isInteger(room.round) || !Number.isInteger(latestRoom.round)) return false;
    if (room.round < latestRoom.round) return true;
    return room.round === latestRoom.round && latestRoom.phase === 'ended' && room.phase !== 'ended';
  }

  function renderLobby(/** @type {any} */ room) {
    if (isStaleRoomSnapshot(room)) return;
    cacheSnapshot(room);
    if (!room || typeof room !== 'object') return;
    const code = typeof room.code === 'string' && room.code !== ''
      ? room.code
      : ((client.getSession() && client.getSession().code) || '');
    if (code !== renderedCode) renderInvite(code);
    const sig = JSON.stringify([
      room.round,
      room.settings,
      Array.isArray(room.participants)
        ? room.participants.map((p) => (p ? [p.id, p.nickname, p.isHost, p.status] : null))
        : [],
    ]);
    if (sig === lobbySig) return;
    lobbySig = sig;
    renderMembers(room);
    renderSettings(room);
    renderLobbyActions(room);
  }

  function setRoundMsg(/** @type {string} */ text) {
    roundNotice = text || '';
    renderRoundMsg();
  }

  function renderRoundMsg() {
    const node = get('roomRoundMsg');
    if (!node) return;
    let text = roundNotice;
    if (connOffline) text = MSG_CONN_RETRY;
    else if (roundPreparing) text = MSG_PREPARE;
    node.textContent = text;
    setHidden(node, text === '');
    const action = get('roomRoundRetryBtn');
    const showAction = roundActive && (roundPreparing || roundPrepFailed);
    setHidden(action, !showAction);
    if (action && showAction) {
      action.textContent = roundPrepFailed && roundPrepRetryable ? '重试' : '离开房间';
    }
  }

  function setResultNotice(/** @type {string} */ text) {
    resultNotice = text || '';
    renderResultMsg();
  }

  function renderResultMsg() {
    const node = get('roomResultMsg');
    if (!node) return;
    let text = resultNotice;
    if (connOffline && !resultClosed && text === '') text = MSG_CONN_RETRY;
    node.textContent = text;
    setHidden(node, text === '');
  }

  function clearCountdownTimer() {
    if (countdownTimer !== null) {
      timerClear(countdownTimer);
      countdownTimer = null;
    }
  }

  function hideCountdown() {
    countdownToken += 1;
    roundCountdownRunning = false;
    clearCountdownTimer();
    setHidden(get('roomCountdown'), true);
    const num = get('roomCountdownNum');
    if (num && num.textContent !== '') num.textContent = '';
    countdownText = '';
  }

  function showCountdown(/** @type {number} */ num) {
    const node = get('roomCountdown');
    const numNode = get('roomCountdownNum');
    const text = String(num);
    if (node) setHidden(node, false);
    if (numNode && countdownText !== text) {
      countdownText = text;
      numNode.textContent = text;
      numNode.classList.remove('pop');
      numNode.classList.add('pop');
    }
  }

  function hideRoundUi() {
    hideCountdown();
    setHidden(get('roomRoundBar'), true);
    setHidden(get('roomOpponents'), true);
    setHidden(get('roomRoundRetryBtn'), true);
    const opp = get('roomOpponents');
    if (opp) {
      if (typeof opp.replaceChildren === 'function') opp.replaceChildren();
      else opp.textContent = '';
    }
    opponentsSig = '';
    hideWaitProgress();
    setHidden(get('roomRoundMsg'), true);
    roundNotice = '';
    roundPrepFailed = false;
    roundPrepRetryable = true;
    roundPreparing = false;
    roundPrepared = false;
    roundBegun = false;
    roundActive = false;
    localFinished = false;
    localResult = null;
    roundKey = '';
    prepToken += 1;
    closeRoundQuit(false);
  }

  function closeResultView() {
    resultOpen = false;
    resultKey = '';
    resultClosed = false;
    resultNotice = '';
    if (historyNav) historyNav.close('roomResult');
    setHidden(get('roomResultPanel'), true);
    const panel = get('roomResultPanel');
    if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-hidden', 'true');
    const table = get('roomResultTable');
    if (table) {
      if (typeof table.replaceChildren === 'function') table.replaceChildren();
      else table.textContent = '';
    }
    setText(get('roomResultMeta'), '');
    const msg = get('roomResultMsg');
    if (msg) {
      msg.textContent = '';
      setHidden(msg, true);
    }
    maybeUnbindDocKeydown();
  }

  function clearLobbyView() {
    clearFreeTimer();
    lobbyOpen = false;
    latestRoom = null;
    liveRoundAllowed = false;
    startBusy = false;
    renderedCode = '';
    inviteUrl = '';
    lobbySig = '';
    membersSig = '';
    if (historyNav) historyNav.close('roomLobby');
    setHidden(get('roomLobbyPanel'), true);
    const lobbyPanel = get('roomLobbyPanel');
    if (lobbyPanel && typeof lobbyPanel.setAttribute === 'function') lobbyPanel.setAttribute('aria-hidden', 'true');
    setDisabled(get('roomLeaveBtn'), false);
    setDisabled(get('roomLobbyCloseBtn'), false);
    setLobbyMsg('');
    setCopyMsg('');
    clearManualLink();
    maybeUnbindDocKeydown();
  }

  function hideLobbyForRound() {
    if (!lobbyOpen) return;
    clearFreeTimer();
    lobbyOpen = false;
    if (historyNav) historyNav.close('roomLobby');
    setHidden(get('roomLobbyPanel'), true);
    const lobbyPanel = get('roomLobbyPanel');
    if (lobbyPanel && typeof lobbyPanel.setAttribute === 'function') lobbyPanel.setAttribute('aria-hidden', 'true');
    setLobbyMsg('');
    setCopyMsg('');
    clearManualLink();
    setDisabled(get('roomLeaveBtn'), false);
    setDisabled(get('roomLobbyCloseBtn'), false);
    maybeUnbindDocKeydown();
  }

  function enterLobby(/** @type {any} */ room) {
    if (!room || typeof room !== 'object') return;
    panelOpen = false;
    autoRejoinActive = false;
    rejoinToken += 1;
    liveRoundAllowed = true;
    prepToken += 1;
    hideCountdown();
    hideRoundUi();
    closeResultView();
    setHidden(get('roomEntryPanel'), true);
    const entryPanel = get('roomEntryPanel');
    if (entryPanel && typeof entryPanel.setAttribute === 'function') entryPanel.setAttribute('aria-hidden', 'true');
    if (historyNav) {
      historyNav.close('roomEntry');
      historyNav.push('roomLobby', () => { void leaveLobby(); return true; });
    }
    setEntryMsg('');
    lobbyOpen = true;
    settingsExpanded = false;
    hostSettingsBuilt = false;
    hostOptionKeys = new Set();
    setLobbyMsg('');
    setCopyMsg('');
    clearManualLink();
    renderedCode = '';
    lobbySig = '';
    membersSig = '';
    setHidden(get('roomLobbyPanel'), false);
    leaveBusy = false;
    startBusy = false;
    setDisabled(get('roomLeaveBtn'), false);
    setDisabled(get('roomLobbyCloseBtn'), false);
    const lobbyPanel = get('roomLobbyPanel');
    if (lobbyPanel && typeof lobbyPanel.setAttribute === 'function') {
      lobbyPanel.setAttribute('aria-hidden', 'false');
      lobbyPanel.setAttribute('tabindex', '-1');
    }
    clearUrlParam('room');
    renderLobby(room);
    scheduleFreeTimer();
    bindDocKeydown();
    client.startPolling();
    focusNodeSoon(lobbyPanel);
  }

  function roundKeyFor(/** @type {any} */ room) {
    return `${room.round}:${room.seed}:${room.startsAt}`;
  }

  function selfMemberOf(/** @type {any} */ room) {
    const session = client.getSession();
    if (!session || !room || !Array.isArray(room.participants)) return null;
    return room.participants.find((/** @type {any} */ p) => p && p.id === session.memberId) || null;
  }

  function isSelfFinished(/** @type {any} */ room) {
    if (localFinished) return true;
    const self = selfMemberOf(room);
    return Boolean(self && self.status === 'finished');
  }

  function pairsForMember(/** @type {any} */ room, /** @type {any} */ member) {
    if (member && member.result && Number.isInteger(member.result.pairs) && member.result.pairs > 0) return member.result.pairs;
    const difficulty = room && room.settings && manifests.difficulties ? manifests.difficulties[room.settings.difficulty] : null;
    if (difficulty && Number.isInteger(difficulty.pairs) && difficulty.pairs > 0) return difficulty.pairs;
    const matched = member && Number.isInteger(member.matched) ? member.matched : 0;
    return Math.max(1, matched);
  }

  function clearNode(/** @type {any} */ node) {
    if (!node) return;
    if (typeof node.replaceChildren === 'function') node.replaceChildren();
    else node.textContent = '';
  }

  function hideWaitProgress() {
    waitSig = '';
    setHidden(get('roomWaitPanel'), true);
    const selfNode = get('roomWaitSelf');
    if (selfNode) {
      selfNode.textContent = '';
      setHidden(selfNode, true);
    }
    clearNode(get('roomWaitList'));
  }

  /** 先完成者排在上方（按用时升序），进行中/准备中其次，掉线最后；非完成者保持原顺序。 */
  function sortWaitMembers(/** @type {any[]} */ others) {
    const group = (/** @type {any} */ m) => {
      if (m.status === 'finished' && m.result) return 0;
      return m.status === 'left' ? 2 : 1;
    };
    const used = (/** @type {any} */ m) => (
      m && m.result && Number.isFinite(m.result.usedMs) ? Number(m.result.usedMs) : Number.POSITIVE_INFINITY
    );
    return others
      .map((member, index) => ({ member, index }))
      .sort((a, b) => {
        const ga = group(a.member);
        const gb = group(b.member);
        if (ga !== gb) return ga - gb;
        if (ga === 0) {
          const ua = used(a.member);
          const ub = used(b.member);
          if (ua !== ub) return ua - ub;
        }
        return a.index - b.index;
      })
      .map((entry) => entry.member);
  }

  /** 本人已完成本局后显示大号等待进度；局中不显示，不影响翻牌。返回是否显示。 */
  function renderWaitProgress(/** @type {any} */ room) {
    const panel = get('roomWaitPanel');
    if (!panel) return false;
    const show = Boolean(roundActive && room && room.phase !== 'ended' && !resultOpen && isSelfFinished(room));
    if (!show) {
      if (!panel.classList.contains('hidden')) hideWaitProgress();
      return false;
    }
    setHidden(panel, false);
    const participants = Array.isArray(room.participants) ? room.participants : [];
    const self = selfMemberOf(room);
    const selfId = self ? self.id : '';
    const selfResult = self && self.result && typeof self.result === 'object' ? self.result : localResult;
    const selfNode = get('roomWaitSelf');
    const selfName = self && typeof self.nickname === 'string' && self.nickname.trim() !== ''
      ? self.nickname.trim()
      : currentNickname();
    const selfLine = selfResult && Number.isFinite(selfResult.score)
      ? `${selfName}（我） · 用时 ${formatUsedTime(selfResult.usedMs)} · 得分 ${Math.round(selfResult.score)} 分`
      : '';
    if (selfNode) {
      const next = selfLine;
      if (selfNode.textContent !== next) selfNode.textContent = next;
      setHidden(selfNode, next === '');
    }
    const others = sortWaitMembers(
      participants.filter((/** @type {any} */ p) => p && p.id !== selfId),
    );
    const sig = JSON.stringify([
      selfLine,
      others.map((p) => [
        p.id, p.nickname, p.status, p.matched, p.score,
        p.result && [p.result.usedMs, p.result.score, p.result.pairs],
      ]),
    ]);
    if (sig === waitSig) return true;
    waitSig = sig;
    const list = get('roomWaitList');
    if (!list) return true;
    clearNode(list);
    if (others.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'room-wait-empty';
      empty.textContent = '等待房主结算…';
      list.appendChild(empty);
      return true;
    }
    for (const member of others) {
      const pairs = pairsForMember(room, member);
      const matched = Number.isInteger(member.matched) ? Math.max(0, Math.min(pairs, member.matched)) : 0;
      const finished = member.status === 'finished';
      const left = member.status === 'left';
      const result = member.result && typeof member.result === 'object' ? member.result : null;
      const row = doc.createElement('div');
      row.className = 'room-wait-row' + (finished ? ' is-done' : '') + (left ? ' is-left' : '');
      row.dataset.memberId = String(member.id || '');
      const head = doc.createElement('div');
      head.className = 'room-wait-head';
      const name = doc.createElement('span');
      name.className = 'room-wait-name';
      name.textContent = String(member.nickname || '');
      const state = doc.createElement('span');
      state.className = 'room-wait-state';
      if (left) state.textContent = '已掉线';
      else if (finished) state.textContent = '已完成';
      else if (member.status === 'playing') state.textContent = `进行中 · ${matched} / ${pairs} 对`;
      else state.textContent = '准备中';
      head.appendChild(name);
      head.appendChild(state);
      row.appendChild(head);
      if (finished && result && Number.isFinite(result.score)) {
        const meta = doc.createElement('p');
        meta.className = 'room-wait-meta';
        meta.textContent = `用时 ${formatUsedTime(result.usedMs)} · 得分 ${Math.round(result.score)} 分`;
        row.appendChild(meta);
      } else if (!finished && member.status === 'playing' && Number.isInteger(member.score)) {
        const meta = doc.createElement('p');
        meta.className = 'room-wait-meta is-live';
        meta.textContent = `当前得分 ${Math.round(member.score)} 分`;
        row.appendChild(meta);
      }
      const bar = doc.createElement('div');
      bar.className = 'room-wait-bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', String(pairs));
      bar.setAttribute('aria-valuenow', String(finished ? pairs : matched));
      bar.setAttribute('aria-label', `${String(member.nickname || '')} 配对进度`);
      const fill = doc.createElement('i');
      const pct = finished ? 100 : Math.max(0, Math.min(100, Math.round((matched / pairs) * 100)));
      if (fill.style) fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      list.appendChild(row);
    }
    return true;
  }

  function renderOpponents(/** @type {any} */ room) {
    const showWait = renderWaitProgress(room);
    const box = get('roomOpponents');
    if (!box) return;
    setHidden(box, showWait);
    const participants = room && Array.isArray(room.participants) ? room.participants : [];
    const sig = JSON.stringify(participants.map((p) => [
      p && p.id, p && p.nickname, p && p.status, p && p.matched,
    ]));
    if (sig === opponentsSig) return;
    opponentsSig = sig;
    clearNode(box);
    for (const member of participants) {
      if (!member || typeof member !== 'object') continue;
      const row = doc.createElement('div');
      row.className = 'room-opponent';
      row.dataset.memberId = String(member.id || '');
      row.dataset.status = String(member.status || '');
      const name = doc.createElement('span');
      name.className = 'room-opponent-name';
      name.textContent = String(member.nickname || '');
      const state = doc.createElement('span');
      state.className = 'room-opponent-state';
      if (member.status === 'left') state.textContent = '已掉线';
      else if (member.status === 'finished') state.textContent = '已完成';
      else if (member.status === 'playing') state.textContent = `进行中 · 已配对 ${Number.isInteger(member.matched) ? member.matched : 0} 对`;
      else state.textContent = '准备中';
      row.appendChild(name);
      row.appendChild(state);
      box.appendChild(row);
    }
  }

  function renderResultTable(/** @type {any} */ room) {
    const box = get('roomResultTable');
    if (!box) return;
    const participants = room && Array.isArray(room.participants) ? room.participants : [];
    const sig = JSON.stringify(participants.map((p) => [
      p && p.id, p && p.nickname, p && p.rank, p && p.result && [
        p.result.win, p.result.score, p.result.usedMs, p.result.matched, p.result.pairs, p.result.mistakes,
      ],
    ]));
    if (resultKey === sig && box.children && box.children.length > 0) return;
    resultKey = sig;
    if (typeof box.replaceChildren === 'function') box.replaceChildren();
    else box.textContent = '';
    const addRow = (/** @type {string[]} */ cells, /** @type {string} */ className, /** @type {Record<string, string>} */ attrs = {}) => {
      const row = doc.createElement('div');
      row.className = `room-result-row ${className}`;
      if (typeof row.setAttribute === 'function') row.setAttribute('role', 'row');
      for (const [key, value] of Object.entries(attrs)) row.setAttribute(key, value);
      for (const text of cells) {
        const cell = doc.createElement('span');
        cell.className = 'room-result-cell';
        if (typeof cell.setAttribute === 'function') cell.setAttribute('role', className === 'is-head' ? 'columnheader' : 'cell');
        cell.textContent = text;
        row.appendChild(cell);
      }
      box.appendChild(row);
    };
    addRow(['名次', '昵称', '分数', '用时', '配对数', '失误'], 'is-head');
    const ordered = participants
      .map((p, index) => ({ p, index }))
      .filter((entry) => entry.p && typeof entry.p === 'object')
      .sort((a, b) => {
        const ra = Number.isInteger(a.p.rank) ? a.p.rank : Number.MAX_SAFE_INTEGER;
        const rb = Number.isInteger(b.p.rank) ? b.p.rank : Number.MAX_SAFE_INTEGER;
        return ra - rb || a.index - b.index;
      });
    for (const { p } of ordered) {
      const rank = Number.isInteger(p.rank) ? String(p.rank) : '-';
      const result = p.result && typeof p.result === 'object' ? p.result : null;
      if (!result) {
        const row = doc.createElement('div');
        row.className = 'room-result-row is-dnf';
        if (typeof row.setAttribute === 'function') row.setAttribute('role', 'row');
        row.setAttribute('data-rank', rank);
        const rankCell = doc.createElement('span');
        rankCell.className = 'room-result-cell';
        rankCell.textContent = rank;
        const nameCell = doc.createElement('span');
        nameCell.className = 'room-result-cell';
        nameCell.textContent = String(p.nickname || '');
        const dnfCell = doc.createElement('span');
        dnfCell.className = 'room-result-cell room-result-dnf';
        if (typeof dnfCell.setAttribute === 'function') {
          dnfCell.setAttribute('role', 'cell');
          dnfCell.setAttribute('aria-colspan', '4');
        }
        dnfCell.textContent = '未完成';
        row.appendChild(rankCell);
        row.appendChild(nameCell);
        row.appendChild(dnfCell);
        box.appendChild(row);
        continue;
      }
      const timeText = formatUsedTime(result.usedMs);
      const pairs = Number.isFinite(result.pairs) ? result.pairs : result.matched;
      addRow([
        rank,
        String(p.nickname || ''),
        String(Number.isFinite(result.score) ? result.score : 0),
        timeText,
        `${Number.isFinite(result.matched) ? result.matched : 0} / ${Number.isFinite(pairs) ? pairs : 0}`,
        String(Number.isFinite(result.mistakes) ? result.mistakes : 0),
      ], '', { 'data-rank': rank });
    }
  }

  function renderResult(/** @type {any} */ room) {
    if (!room || typeof room !== 'object') return;
    const firstOpen = !resultOpen;
    resultOpen = true;
    resultClosed = false;
    setHidden(get('roomResultPanel'), false);
    if (firstOpen && historyNav) {
      historyNav.push('roomResult', () => { void leaveResult(); return true; });
    }
    const panel = get('roomResultPanel');
    if (panel && typeof panel.setAttribute === 'function') {
      panel.setAttribute('aria-hidden', 'false');
      panel.setAttribute('tabindex', '-1');
    }
    const host = isHost(room);
    setText(get('roomResultMeta'), `第 ${room.round} 轮 · 房间码 ${room.code}`);
    renderResultTable(room);
    const rematchBtn = get('roomRematchBtn');
    const wait = get('roomRematchWait');
    setHidden(rematchBtn, !host);
    setDisabled(rematchBtn, !host || rematchBusy);
    setHidden(wait, host);
    setText(wait, host ? '' : MSG_REMATCH_WAIT);
    const leaveBtn = get('roomResultLeaveBtn');
    if (leaveBtn) leaveBtn.textContent = resultClosed ? '返回首页' : '离开房间';
    setDisabled(leaveBtn, resultLeaveBusy);
    renderResultMsg();
    bindDocKeydown();
    client.startPolling();
    if (firstOpen) focusNodeSoon(panel);
  }

  function resetResultClosed() {
    resultClosed = false;
    const leaveBtn = get('roomResultLeaveBtn');
    if (leaveBtn) leaveBtn.textContent = '离开房间';
    setHidden(get('roomRematchBtn'), true);
    setHidden(get('roomRematchWait'), true);
  }

  function handleEnded(/** @type {any} */ room) {
    prepToken += 1;
    clearCountdownTimer();
    hideCountdown();
    setHidden(get('roomRoundBar'), true);
    setHidden(get('roomOpponents'), true);
    setHidden(get('roomRoundRetryBtn'), true);
    hideWaitProgress();
    closeRoundQuit(false);
    const hadRound = roundActive || roundPrepared || roundBegun || roundPreparing;
    roundActive = false;
    roundPrepared = false;
    roundBegun = false;
    roundPreparing = false;
    localFinished = false;
    localResult = null;
    roundKey = '';
    // 本地已完赛但成绩尚未被服务器接受（高延迟/截止后）时保留待提交成绩，结算页继续补交
    const sessionForPending = client.getSession();
    const selfForPending = sessionForPending && room && Array.isArray(room.participants)
      ? room.participants.find((/** @type {any} */ p) => p && p.id === sessionForPending.memberId)
      : null;
    if (selfForPending && selfForPending.status === 'finished') pendingResult = null;
    if (hadRound && typeof onRoomRoundStop === 'function') {
      try { onRoomRoundStop(); } catch { /* 停局失败不阻塞结算 */ }
    }
    if (lobbyOpen) hideLobbyForRound();
    resetResultClosed();
    renderResult(room);
    if (pendingResult) void flushPendingResult();
  }

  async function handleRoundPrepare(/** @type {any} */ room) {
    const key = roundKeyFor(room);
    roundActive = true;
    roundKey = key;
    roundPrepared = false;
    roundBegun = false;
    roundPreparing = true;
    roundPrepFailed = false;
    roundPrepRetryable = true;
    localFinished = false;
    localResult = null;
    roundNotice = '';
    setRoundMsg('');
    hideCountdown();
    if (lobbyOpen) hideLobbyForRound();
    closeResultView();
    resetResultClosed();
    setHidden(get('roomRoundBar'), false);
    setHidden(get('roomOpponents'), false);
    renderOpponents(room);
    renderRoundMsg();
    const token = ++prepToken;
    const isCancelled = () => token !== prepToken || key !== roundKey || !roundActive;
    let outcome;
    try {
      outcome = typeof onRoomRoundPrepare === 'function'
        ? await onRoomRoundPrepare(room, isCancelled)
        : { ok: true };
    } catch {
      outcome = { ok: false, retryable: true, message: MSG_PREP_FAIL };
    }
    if (isCancelled() || (outcome && outcome.cancelled)) return;
    roundPreparing = false;
    if (!outcome || !outcome.ok) {
      roundPrepFailed = true;
      roundPrepRetryable = !(outcome && outcome.retryable === false);
      setRoundMsg((outcome && outcome.message) || MSG_PREP_FAIL);
      return;
    }
    roundPrepared = true;
    renderRoundMsg();
    const latest = latestRoom;
    if (!latest || latest.phase === 'ended') return;
    if (latest.phase === 'playing' || !Number.isFinite(latest.startsAt) || client.remainingMs(latest.startsAt) <= 0) {
      beginLocalGame(latest);
    } else {
      startCountdown(latest);
    }
  }

  function beginLocalGame(/** @type {any} */ room) {
    if (!roundActive || roundBegun) return;
    clearCountdownTimer();
    countdownToken += 1;
    roundCountdownRunning = false;
    setHidden(get('roomCountdown'), true);
    const num = get('roomCountdownNum');
    if (num) num.textContent = '';
    countdownText = '';
    let ok = true;
    try {
      ok = typeof onRoomRoundBegin === 'function' ? Boolean(onRoomRoundBegin(room)) : true;
    } catch {
      ok = false;
    }
    if (!ok) {
      roundPrepFailed = true;
      setRoundMsg(MSG_PREP_FAIL);
      return;
    }
    roundBegun = true;
    setRoundMsg('');
    renderOpponents(room);
  }

  function startCountdown(/** @type {any} */ room) {
    if (roundCountdownRunning || roundBegun) return;
    roundCountdownRunning = true;
    const token = ++countdownToken;
    const startsAt = room.startsAt;
    const tick = () => {
      if (token !== countdownToken || !roundActive || roundBegun) return;
      const remaining = client.remainingMs(startsAt);
      if (remaining <= 0) {
        roundCountdownRunning = false;
        beginLocalGame(latestRoom || room);
        return;
      }
      const rawNum = Math.max(1, Math.ceil(remaining / 1000));
      showCountdown(Math.min(3, rawNum));
      const delay = Math.max(1, remaining - (rawNum - 1) * 1000);
      countdownTimer = timerSet(tick, delay);
    };
    tick();
  }

  async function flushPendingResult() {
    if (!pendingResult || pendingResultBusy || !client.getSession()) return;
    const room = latestRoom;
    if (!room || (room.phase !== 'playing' && room.phase !== 'countdown' && room.phase !== 'ended')) return;
    const session = client.getSession();
    const self = room.participants && room.participants.find((/** @type {any} */ p) => p && p.id === session.memberId);
    if (room.phase === 'ended') {
      if (!self || self.status === 'finished' || self.result !== null) {
        pendingResult = null;
        return;
      }
    } else if (self && self.status !== 'playing') {
      pendingResult = null;
      return;
    }
    const payload = pendingResult;
    pendingResultBusy = true;
    let res;
    try {
      res = await client.submitResult(payload);
    } catch {
      res = { ok: false, status: 0, reason: 'network' };
    }
    pendingResultBusy = false;
    if (res && res.ok) {
      if (pendingResult === payload) pendingResult = null;
      setResultNotice('');
      return;
    }
    if (res && res.reason && !['network', 'unavailable', 'rate-limit', 'server-error', 'invalid-response'].includes(res.reason)) {
      if (pendingResult === payload) pendingResult = null;
    }
  }

  function handleRoomSnapshot(/** @type {any} */ room) {
    if (!room || typeof room !== 'object') return;
    if (isStaleRoomSnapshot(room)) return;
    latestRoom = room;
    const phase = room.phase;
    if (autoRejoinActive && phase !== 'lobby') return;
    if (phase === 'lobby') {
      if (lobbyOpen) {
        deferTask(() => { if (lobbyOpen && latestRoom) renderLobby(latestRoom); });
        return;
      }
      deferTask(() => {
        if (resultOpen || roundActive) {
          prepToken += 1;
          hideCountdown();
          hideRoundUi();
          closeResultView();
        }
        if (!lobbyOpen && latestRoom && latestRoom.phase === 'lobby') enterLobby(latestRoom);
      });
      return;
    }
    if (phase === 'ended') {
      deferTask(() => {
        if (latestRoom && latestRoom.phase === 'ended') handleEnded(latestRoom);
      });
      return;
    }
    if (phase === 'countdown' || phase === 'playing') {
      if (lobbyOpen) {
        hideLobbyForRound();
        liveRoundAllowed = true;
      }
      if (!roundActive && !liveRoundAllowed) return;
      if (roundActive && roundKey && roundKeyFor(room) !== roundKey) {
        prepToken += 1;
        if (typeof onRoomRoundStop === 'function') {
          try { onRoomRoundStop(); } catch { /* 旧局停止失败忽略 */ }
        }
        roundActive = false;
        roundPrepared = false;
        roundBegun = false;
        roundPreparing = false;
      }
      if (!roundActive) {
        deferTask(() => {
          if (!roundActive && latestRoom && (latestRoom.phase === 'countdown' || latestRoom.phase === 'playing')) {
            void handleRoundPrepare(latestRoom);
          }
        });
        return;
      }
      renderOpponents(room);
      const session = client.getSession();
      const self = room.participants && room.participants.find((/** @type {any} */ p) => p && p.id === (session && session.memberId));
      if (self && self.status !== 'playing') {
        pendingResult = null;
      } else if (pendingResult && !connOffline) {
        void flushPendingResult();
      }
      renderRoundMsg();
      if (roundPrepFailed || !roundPrepared || roundBegun) return;
      if (phase === 'playing') {
        beginLocalGame(room);
      } else if (client.remainingMs(room.startsAt) <= 0) {
        beginLocalGame(room);
      } else if (!roundCountdownRunning) {
        startCountdown(room);
      }
    }
  }

  function handleTerminated(/** @type {any} */ info) {
    const auth = info && info.reason === 'auth';
    const message = auth ? MSG_AUTH : MSG_DISSOLVED;
    prepToken += 1;
    pendingResult = null;
    if (resultOpen) {
      resultClosed = true;
      const closedMsg = auth ? MSG_REMOVED : MSG_CLOSED;
      setHidden(get('roomRematchBtn'), true);
      setHidden(get('roomRematchWait'), true);
      const leaveBtn = get('roomResultLeaveBtn');
      if (leaveBtn) leaveBtn.textContent = '返回首页';
      setResultNotice(closedMsg);
      const hadRound = roundActive || roundPrepared || roundBegun || roundPreparing;
      roundActive = false;
      roundPrepared = false;
      roundBegun = false;
      roundPreparing = false;
      if (hadRound && typeof onRoomRoundStop === 'function') {
        try { onRoomRoundStop(); } catch { /* 停局失败忽略 */ }
      }
      maybeUnbindDocKeydown();
      focusNode(leaveBtn || get('roomResultPanel'));
      return;
    }
    const wasLobby = lobbyOpen;
    const hadRound = roundActive || roundPrepared || roundBegun || roundPreparing || liveRoundAllowed;
    if (!wasLobby && !panelOpen && !autoRejoinActive && !hadRound && !roundActive) {
      return;
    }
    autoRejoinActive = false;
    rejoinToken += 1;
    hideCountdown();
    hideRoundUi();
    if (wasLobby) clearLobbyView();
    if (hadRound && typeof onRoomRoundStop === 'function') {
      try { onRoomRoundStop(); } catch { /* 停局失败忽略 */ }
    }
    liveRoundAllowed = false;
    closeResultView();
    if (panelOpen) {
      setEntryMsg(message);
      return;
    }
    openEntryPanel({ code: '', message, opener: null });
  }

  function handleConnection(/** @type {any} */ info) {
    const online = Boolean(info && info.online);
    connOffline = !online;
    if (roundActive) renderRoundMsg();
    if (resultOpen) renderResultMsg();
    if (online && !resultClosed) {
      void flushPendingResult();
    }
  }

  function clearRoundResultAfterRefresh(message) {
    const finish = () => {
      latestRoom = null;
      liveRoundAllowed = false;
      clearLobbyView();
      hideRoundUi();
      closeResultView();
      openEntryPanel({ code: '', message, opener: null });
    };
    const session = client.getSession();
    if (!session) {
      finish();
      return Promise.resolve();
    }
    return Promise.resolve()
      .then(() => client.leaveRoom())
      .catch(() => null)
      .then(finish);
  }

  async function createAction() {
    if (busy || lobbyOpen || inviteJoinPending) return;
    busy = true;
    syncEntryBusy();
    setEntryMsg('');
    safeSfx('init');
    safeSfx('click');
    const token = entryToken;
    let settings = defaultRoomSettings();
    let result;
    try {
      result = await client.createRoom(currentNickname(), settings);
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    // 旧服务端只认 5 键设置（会 400 拒绝 bgm）：退回不带 bgm 建房，房间功能照常，仅本局无音乐设置
    if (result && !result.ok && result.status === 400 && settingsHasBgm(settings)) {
      settings = withoutBgm(settings);
      try {
        result = await client.createRoom(currentNickname(), settings);
      } catch {
        result = { ok: false, status: 0, reason: 'network' };
      }
    }
    busy = false;
    syncEntryBusy();
    if (token !== entryToken) return;
    if (!result || !result.ok) {
      setEntryMsg(roomErrorText(result));
      return;
    }
    if (!lobbyOpen && result.room) deferTask(() => { if (!lobbyOpen && latestRoom && latestRoom.phase === 'lobby') enterLobby(latestRoom); });
  }

  async function performJoin(/** @type {string} */ code, { auto = false } = {}) {
    if (busy || (!auto && inviteJoinPending)) return;
    busy = true;
    syncEntryBusy();
    setEntryMsg('');
    if (auto) applyEntryMode('invite', code, true);
    else {
      safeSfx('init');
      safeSfx('click');
    }
    const token = entryToken;
    let result;
    try {
      result = await client.joinRoom(code, currentNickname());
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    busy = false;
    syncEntryBusy();
    if (token !== entryToken) return;
    if (!result || !result.ok) {
      if (auto) applyEntryMode('invite', code, false);
      setEntryMsg(roomErrorText(result));
      return;
    }
    if (!lobbyOpen && result.room) deferTask(() => { if (!lobbyOpen && latestRoom && latestRoom.phase === 'lobby') enterLobby(latestRoom); });
  }

  async function joinAction() {
    if (busy || inviteJoinPending) return;
    const input = get('roomCodeInput');
    const code = normalizeRoomCode(input ? input.value : '');
    if (!isValidRoomCode(code)) {
      syncJoinButton();
      return;
    }
    await performJoin(code);
  }

  async function chooseSetting(/** @type {string} */ field, /** @type {string} */ key) {
    if (settingsBusy || !lobbyOpen || !latestRoom || !isHost(latestRoom) || latestRoom.phase !== 'lobby') return;
    if (!hostOptionKeys.has(`${field}:${key}`)) return;
    const liveOptions = settingOptions();
    const liveList = liveOptions[field] || [];
    if (!liveList.some((entry) => entry.key === key)) return;
    const current = latestRoom.settings && typeof latestRoom.settings === 'object' ? latestRoom.settings : {};
    const currentHasBgm = settingsHasBgm(current);
    if (field === 'bgm' && !currentHasBgm) return;
    const candidate = { ...current };
    const skipped = [];
    let changed = false;
    if (field === 'series') {
      if (current.series !== key) {
        candidate.series = key;
        changed = true;
      }
      const cascade = resolveSetCascade(manifests, key, safeProfile(), readClockMs());
      if (cascade) {
        if (cascade.back) {
          if (!cascade.back.available) {
            skipped.push(`「${cascade.back.name}」未拥有，已保留当前卡背`);
          } else if (liveOptions.back.some((entry) => entry.key === cascade.back.key) && candidate.back !== cascade.back.key) {
            candidate.back = cascade.back.key;
            changed = true;
          }
        }
        // 旧服务端房间设置无 bgm 键：联动不写入 bgm，保持票 0152 兼容
        if (cascade.bgm && currentHasBgm) {
          if (!cascade.bgm.available) {
            skipped.push(`「${cascade.bgm.name}」未拥有，已保留当前音乐`);
          } else if (liveOptions.bgm.some((entry) => entry.key === cascade.bgm.itemId) && candidate.bgm !== cascade.bgm.itemId) {
            candidate.bgm = cascade.bgm.itemId;
            changed = true;
          }
        }
      }
    } else {
      if (current[field] === key) return;
      candidate[field] = key;
      changed = true;
    }
    for (const message of skipped) toast(message);
    if (!changed) return;
    settingsBusy = true;
    safeSfx('init');
    safeSfx('click');
    setLobbyMsg('');
    let result;
    try {
      if (!currentHasBgm) delete candidate.bgm;
      const payload = normalizeRoomSettings(candidate).settings;
      result = await client.updateSettings(payload);
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    settingsBusy = false;
    if (!lobbyOpen) return;
    if (result && result.ok && result.room) {
      renderLobby(result.room);
    } else if (result && result.ok) {
      // 成功响应未含房间快照时等下一次轮询刷新
      renderHostSelection(current);
    } else {
      setLobbyMsg(roomErrorText(result));
      if (latestRoom) renderSettings(latestRoom);
      if (result && (result.reason === 'not-found' || result.reason === 'auth')) return;
    }
  }

  async function copyCode() {
    if (copyBusy || !latestRoom) return;
    const code = String(latestRoom.code || '');
    if (!code) return;
    copyBusy = true;
    let ok = false;
    try {
      ok = await copyText(code, doc);
    } catch {
      ok = false;
    }
    copyBusy = false;
    setCopyMsg(ok ? COPY_CODE_OK : COPY_CODE_FAIL);
  }

  async function copyLink() {
    if (copyBusy || !inviteUrl) return;
    copyBusy = true;
    let ok = false;
    try {
      ok = await copyText(inviteUrl, doc);
    } catch {
      ok = false;
    }
    copyBusy = false;
    if (ok) {
      clearManualLink();
      setCopyMsg(INVITE_COPY_OK_TEXT);
    } else {
      setCopyMsg(INVITE_COPY_FAIL_TEXT);
      showManualLink(inviteUrl);
    }
  }

  async function leaveLobby() {
    if (leaveBusy || !lobbyOpen) return;
    leaveBusy = true;
    setDisabled(get('roomLeaveBtn'), true);
    setDisabled(get('roomLobbyCloseBtn'), true);
    const host = isHost(latestRoom);
    safeSfx('init');
    safeSfx('click');
    let result;
    try {
      result = await client.leaveRoom();
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    leaveBusy = false;
    if (!lobbyOpen) return;
    const message = host ? MSG_DISSOLVED : MSG_LEFT;
    clearLobbyView();
    openEntryPanel({ code: '', message, opener: null });
    if (result && !result.ok && result.reason === 'network') toast(MSG_UNAVAILABLE);
  }

  async function startGameAction() {
    if (startBusy || !lobbyOpen || !latestRoom || !isHost(latestRoom)) return;
    if (onlineCount(latestRoom) < 2) return;
    startBusy = true;
    setDisabled(get('roomStartBtn'), true);
    setLobbyMsg('');
    safeSfx('init');
    safeSfx('click');
    let result;
    try {
      const normalized = normalizeRoomSettings(latestRoom.settings && typeof latestRoom.settings === 'object' ? latestRoom.settings : {});
      if (normalized.changed) {
        const updated = await client.updateSettings(normalized.settings);
        if (!updated || !updated.ok) {
          startBusy = false;
          if (lobbyOpen) {
            setLobbyMsg(roomErrorText(updated));
            if (latestRoom) renderLobbyActions(latestRoom);
          }
          return;
        }
        if (updated.room) {
          latestRoom = updated.room;
          cacheSnapshot(updated.room);
          renderLobby(updated.room);
        }
      }
      result = await client.startRoom();
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    startBusy = false;
    if (result && result.ok) {
      if (result.room) handleRoomSnapshot(result.room);
      return;
    }
    if (result && (result.reason === 'not-found' || result.reason === 'auth')) return;
    if (lobbyOpen) {
      setLobbyMsg(roomErrorText(result));
      if (latestRoom) renderLobbyActions(latestRoom);
    }
  }

  function closeRoundQuit(/** @type {boolean} */ restoreFocus) {
    if (!roundQuitOpen) return;
    roundQuitOpen = false;
    setHidden(get('roomQuitLayer'), true);
    const layer = get('roomQuitLayer');
    if (layer && typeof layer.setAttribute === 'function') layer.setAttribute('aria-hidden', 'true');
    maybeUnbindDocKeydown();
    if (restoreFocus) {
      const quit = get('quitBtn');
      if (quit) focusNode(quit);
    }
  }

  function requestQuit() {
    if (!roundActive || resultOpen) return false;
    const session = client.getSession();
    const self = latestRoom && Array.isArray(latestRoom.participants) && session
      ? latestRoom.participants.find((/** @type {any} */ p) => p && p.id === session.memberId)
      : null;
    if (localFinished || (self && self.status === 'finished')) {
      toast(MSG_FINISHED_WAIT);
      return false;
    }
    roundQuitOpen = true;
    setHidden(get('roomQuitLayer'), false);
    const layer = get('roomQuitLayer');
    if (layer && typeof layer.setAttribute === 'function') {
      layer.setAttribute('aria-hidden', 'false');
      layer.setAttribute('tabindex', '-1');
    }
    bindDocKeydown();
    focusNode(get('roomQuitCancelBtn') || layer);
    return true;
  }

  async function confirmQuitRound() {
    if (!roundQuitOpen) return;
    closeRoundQuit(false);
    const stopLocal = () => {
      prepToken += 1;
      pendingResult = null;
      hideCountdown();
      hideRoundUi();
      closeResultView();
      latestRoom = null;
      liveRoundAllowed = false;
      if (typeof onRoomRoundStop === 'function') {
        try { onRoomRoundStop(); } catch { /* 停局失败忽略 */ }
      }
      toast(MSG_LEFT_ROUND);
      focusReturnTarget();
    };
    try {
      await client.leaveRoom();
    } catch {
      // 网络失败也本地退出，服务器按截止记未完成
    }
    stopLocal();
  }

  async function leaveResult() {
    if (resultLeaveBusy) return;
    resultLeaveBusy = true;
    setDisabled(get('roomResultLeaveBtn'), true);
    const closed = resultClosed;
    if (!closed && client.getSession()) {
      try {
        await client.leaveRoom();
      } catch {
        // 离开失败仍返回选牌页
      }
    }
    resultLeaveBusy = false;
    const isClosed = closed || resultClosed;
    latestRoom = null;
    liveRoundAllowed = false;
    hideRoundUi();
    closeResultView();
    focusReturnTarget();
    if (!isClosed) toast(MSG_LEFT);
  }

  async function rematchAction() {
    if (rematchBusy || !latestRoom || latestRoom.phase !== 'ended' || !isHost(latestRoom)) return;
    rematchBusy = true;
    setDisabled(get('roomRematchBtn'), true);
    setResultNotice('');
    safeSfx('init');
    safeSfx('click');
    let result;
    try {
      result = await client.rematchRoom();
    } catch {
      result = { ok: false, status: 0, reason: 'network' };
    }
    rematchBusy = false;
    if (!result || !result.ok) {
      if (result && (result.reason === 'not-found' || result.reason === 'auth')) return;
      if (resultOpen) {
        setDisabled(get('roomRematchBtn'), false);
        setResultNotice(roomErrorText(result));
      }
      return;
    }
    if (result.room) handleRoomSnapshot(result.room);
  }

  function initStaticUi() {
    applyEntryMode('default');
    setText(get('roomCreateBtn'), '创建房间');
    setText(get('roomLobbyTitle'), ROOM_TITLE);
    setText(get('roomWaitTitle'), '等待其他玩家完成');
    const input = get('roomCodeInput');
    if (input) {
      for (const [name, value] of Object.entries(INPUT_ATTRS)) {
        if (typeof input.setAttribute === 'function') input.setAttribute(name, value);
      }
      if (input.value !== '') input.value = digitsOnly(input.value);
    }
    setDisabled(get('roomJoinBtn'), true);
    for (const id of ['roomEntryMsg', 'roomLobbyMsg', 'roomCopyMsg', 'roomStartHint']) {
      const node = get(id);
      if (node && typeof node.setAttribute === 'function') {
        node.setAttribute('role', 'status');
        node.setAttribute('aria-live', 'polite');
      }
    }
    setHidden(get('roomEntryMsg'), true);
    setHidden(get('roomLobbyMsg'), true);
    setText(get('roomCopyMsg'), '');
    setHidden(get('roomEntryPanel'), true);
    setHidden(get('roomLobbyPanel'), true);
    setHidden(get('roomSettingsHost'), true);
    setHidden(get('roomSettingsGuest'), true);
    settingsExpanded = false;
    renderSettingsToggle();
    const settingsToggle = get('roomSettingsToggle');
    if (settingsToggle && typeof settingsToggle.addEventListener === 'function') {
      settingsToggle.addEventListener('click', () => {
        if (!lobbyOpen || !latestRoom || !isHost(latestRoom)) return;
        settingsExpanded = !settingsExpanded;
        safeSfx('init');
        safeSfx('click');
        if (settingsExpanded && !hostSettingsBuilt) {
          hostSettingsBuilt = true;
          buildHostSettings();
          renderHostSelection(latestRoom.settings && typeof latestRoom.settings === 'object' ? latestRoom.settings : {});
        }
        renderSettingsToggle();
      });
    }
    setHidden(get('roomWaitHint'), true);
    setHidden(get('roomStartHint'), true);
    setText(get('roomStartHint'), '');
    setDisabled(get('roomStartBtn'), true);
    setHidden(get('roomRoundBar'), true);
    setHidden(get('roomCountdown'), true);
    setHidden(get('roomResultPanel'), true);
    setHidden(get('roomQuitLayer'), true);
    setHidden(get('roomRematchWait'), true);
    setHidden(get('roomRematchBtn'), true);
    setHidden(get('roomRoundRetryBtn'), true);
    setHidden(get('roomResultMsg'), true);
    setHidden(get('roomRoundMsg'), true);
    setText(get('roomResultTitle'), '本局结算');
    setText(get('roomQuitText'), '退出本局将记为未完成');
    setText(get('roomResultLeaveBtn'), '离开房间');
    setNodeAria(get('roomCountdown'), 'role', 'status');
    setNodeAria(get('roomOpponents'), 'role', 'status');
    const qrSlot = get('roomQrSlot');
    if (qrSlot && !qrToggle) {
      qrToggle = createInviteQrToggle({ doc, url: '', label: '房间邀请二维码', size: 220 });
      if (qrToggle && qrToggle.element) qrSlot.appendChild(qrToggle.element);
    }
  }

  initStaticUi();

  const homeRoomEntry = get('homeRoomEntry');
  if (homeRoomEntry) {
    homeRoomEntry.addEventListener('click', () => {
      safeSfx('init');
      safeSfx('click');
      openEntryPanel({ code: '', message: '', opener: homeRoomEntry });
    });
  }
  const entryClose = get('roomEntryCloseBtn');
  if (entryClose) {
    entryClose.addEventListener('click', () => {
      safeSfx('init');
      safeSfx('click');
      closeEntryPanel(true);
    });
  }
  const entryPanel = get('roomEntryPanel');
  if (entryPanel) {
    entryPanel.addEventListener('click', (event) => {
      if (event && event.target === entryPanel) closeEntryPanel(true);
    });
  }
  const createBtn = get('roomCreateBtn');
  if (createBtn) createBtn.addEventListener('click', () => { void createAction(); });
  const joinBtn = get('roomJoinBtn');
  if (joinBtn) joinBtn.addEventListener('click', () => { void joinAction(); });
  const codeInput = get('roomCodeInput');
  if (codeInput) {
    codeInput.addEventListener('input', onCodeInput);
    codeInput.addEventListener('keydown', (event) => {
      if (!event || event.key !== 'Enter') return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      void joinAction();
    });
  }
  const lobbyClose = get('roomLobbyCloseBtn');
  if (lobbyClose) lobbyClose.addEventListener('click', () => { void leaveLobby(); });
  const leaveBtn = get('roomLeaveBtn');
  if (leaveBtn) leaveBtn.addEventListener('click', () => { void leaveLobby(); });
  const startBtn = get('roomStartBtn');
  if (startBtn) startBtn.addEventListener('click', () => { void startGameAction(); });
  const roundRetryBtn = get('roomRoundRetryBtn');
  if (roundRetryBtn) {
    roundRetryBtn.addEventListener('click', () => {
      if (!roundActive || !latestRoom) return;
      if (roundPreparing || (roundPrepFailed && !roundPrepRetryable)) {
        requestQuit();
        return;
      }
      if (!roundPrepFailed) return;
      if (latestRoom.phase !== 'countdown' && latestRoom.phase !== 'playing') return;
      safeSfx('init');
      safeSfx('click');
      void handleRoundPrepare(latestRoom);
    });
  }
  const rematchBtn = get('roomRematchBtn');
  if (rematchBtn) rematchBtn.addEventListener('click', () => { void rematchAction(); });
  const resultLeaveBtn = get('roomResultLeaveBtn');
  if (resultLeaveBtn) resultLeaveBtn.addEventListener('click', () => { void leaveResult(); });
  const quitCancelBtn = get('roomQuitCancelBtn');
  if (quitCancelBtn) quitCancelBtn.addEventListener('click', () => closeRoundQuit(true));
  const quitConfirmBtn = get('roomQuitConfirmBtn');
  if (quitConfirmBtn) quitConfirmBtn.addEventListener('click', () => { void confirmQuitRound(); });
  const copyCodeBtn = get('roomCopyCodeBtn');
  if (copyCodeBtn) copyCodeBtn.addEventListener('click', () => { void copyCode(); });
  const copyLinkBtn = get('roomCopyLinkBtn');
  if (copyLinkBtn) copyLinkBtn.addEventListener('click', () => { void copyLink(); });

  /**
   * 启动：读取 ?room= 预填并打开入口；有同房会话（或无 ?room= 的会话）时自动 sync 回大厅。
   * @param {string | null} [rawRoomCode]
   */
  function start(rawRoomCode = null) {
    const hasParam = rawRoomCode !== null && rawRoomCode !== undefined;
    const raw = hasParam ? String(rawRoomCode) : '';
    const normalized = normalizeRoomCode(raw);
    const valid = isValidRoomCode(normalized);
    const digits = digitsOnly(raw);
    const session = client.getSession();
    const wantAuto = Boolean(session) && (!hasParam || (valid && session.code === normalized));
    if (hasParam) {
      openEntryPanel({ code: digits, message: valid ? '' : MSG_BAD_CODE, opener: null, invite: true });
      if (!valid) return Promise.resolve(false);
      if (!wantAuto) {
        if (inviteJoinPending) return Promise.resolve(false);
        inviteJoinPending = true;
        const token = entryToken;
        applyEntryMode('invite', normalized, true);
        syncEntryBusy();
        const wait = typeof waitForDefaultNickname === 'function'
          ? Promise.resolve().then(() => waitForDefaultNickname()).catch(() => {})
          : Promise.resolve();
        return wait.then(() => {
          if (token !== entryToken) {
            if (inviteJoinPending) inviteJoinPending = false;
            return false;
          }
          if (!inviteJoinPending) return false;
          inviteJoinPending = false;
          syncEntryBusy();
          void performJoin(normalized, { auto: true });
          return false;
        });
      }
    }
    if (!wantAuto) return Promise.resolve(false);
    autoRejoinActive = true;
    const token = ++rejoinToken;
    return Promise.resolve()
      .then(() => client.refresh())
      .then((result) => {
        if (token !== rejoinToken) return false;
        autoRejoinActive = false;
        if (result && result.ok && result.room) {
          const phase = result.room.phase;
          if (phase === 'lobby') {
            if (!lobbyOpen) enterLobby(result.room);
            return true;
          }
          if (phase === 'ended') {
            // 刷新/重开页面后直接进入统一结算（不恢复本地对局）
            panelOpen = false;
            entryToken += 1;
            setEntryMsg('');
            setHidden(get('roomEntryPanel'), true);
            const ep = get('roomEntryPanel');
            if (ep && typeof ep.setAttribute === 'function') ep.setAttribute('aria-hidden', 'true');
            hideLobbyForRound();
            handleEnded(result.room);
            return true;
          }
          if (phase === 'countdown' || phase === 'playing') {
            // 开局后刷新不恢复本地对局：主动 leave 记未完成并回到入口
            return clearRoundResultAfterRefresh(MSG_REFRESH_DNF).then(() => false);
          }
          return false;
        }
        if (result && result.ok) return false;
        if (!lobbyOpen) {
          if (!panelOpen) openEntryPanel({ code: valid ? normalized : '', message: roomErrorText(result), opener: null, invite: hasParam });
          else setEntryMsg(roomErrorText(result));
        }
        return false;
      })
      .catch(() => {
        if (token !== rejoinToken) return false;
        autoRejoinActive = false;
        if (!lobbyOpen) {
          if (!panelOpen) openEntryPanel({ code: valid ? normalized : '', message: MSG_UNAVAILABLE, opener: null, invite: hasParam });
          else setEntryMsg(MSG_UNAVAILABLE);
        }
        return false;
      });
  }

  return {
    start,
    client,
    /** 联机对局中请求退出（由 #quitBtn 调用，先确认）。 */
    requestQuit,
    /** 联机退出确认层是否打开 / 取消关闭（手机返回键第二下关闭确认层留在对局）。 */
    isQuitConfirmOpen: () => roundQuitOpen,
    cancelQuitConfirm() { closeRoundQuit(true); },
    /** 是否处于联机对局进行中（含倒数，不含结算）。 */
    isRoundInProgress() {
      return roundActive && !resultOpen;
    },
    /** 本地 MATCH 后节流上报已配对数与当前得分；仅联机局生效。 */
    reportProgress(matched, score) {
      if (!roundActive) return;
      try {
        if (client && typeof client.reportProgress === 'function') client.reportProgress(matched, score);
      } catch {
        // 进度上报失败不影响本地对局
      }
    },
    /** 本地 GAME_END 提交成绩（不写档案/本机榜）；失败按轮询/恢复重试。 */
    submitRoundResult(result) {
      if (!result || typeof result !== 'object') return;
      localFinished = true;
      localResult = { ...result };
      pendingResult = { ...result };
      if (latestRoom) renderOpponents(latestRoom);
      void flushPendingResult();
    },
    openEntry() {
      openEntryPanel({ code: '', message: '', opener: get('homeRoomEntry') });
    },
    closeEntry() {
      closeEntryPanel(true);
    },
    /** 最近一次房间快照（只读副本），供 0102 开局使用；仅内存，不落任何存储。 */
    getRoomSnapshot() {
      if (!latestRoom || typeof latestRoom !== 'object') return null;
      return {
        room: latestRoom,
        code: latestRoom.code,
        phase: latestRoom.phase,
        round: latestRoom.round,
        settings: latestRoom.settings ? { ...latestRoom.settings } : null,
        seed: latestRoom.seed,
        startsAt: latestRoom.startsAt,
        deadline: latestRoom.deadline,
        hostId: latestRoom.hostId,
      };
    },
    getCachedSettings() {
      return latestRoom && latestRoom.settings ? { ...latestRoom.settings } : null;
    },
  };
}
