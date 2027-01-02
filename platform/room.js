/**
 * 联机房间客户端平台层（零 DOM 依赖、零 Node 内建，Node 可直接 import 测试）。
 * 封装 /api/v1/room/* 八个接口、4 位房码与邀请 URL 工具、独立会话存储、时钟偏移、
 * 轮询调度、进度节流与成绩幂等提交。不触碰成长档案/绑定/偏好/设备键，不写持久化存储。
 */

export const ROOM_SESSION_KEY = 'mm_room_session';
export const ROOM_POLL_INTERVAL_MS = 1000;
export const ROOM_HIDDEN_POLL_INTERVAL_MS = 3000;
export const ROOM_PROGRESS_THROTTLE_MS = 1000;
export const ROOM_REQUEST_TIMEOUT_MS = 20000;
export const ROOM_REQUEST_TIMEOUT_MAX_MS = 60000;
export const ROOM_RESULT_FIELDS = ['win', 'score', 'usedMs', 'matched', 'pairs', 'mistakes', 'attempts', 'maxCombo', 'endReason'];

const MSG_ACTION_FAILED = '操作失败，请稍后再试';
const MSG_NETWORK = '网络不稳定，请稍后再试';
const MSG_BAD_RESPONSE = MSG_ACTION_FAILED;
const MSG_UNAVAILABLE = '联机服务暂不可用，请稍后再试';
const MSG_BAD_CODE = '请输入 4 位数字房间码';
const MSG_BAD_RESULT = '成绩提交失败，请稍后再试';
const MSG_NOT_FOUND = '房间不存在或已结束';
const MSG_AUTH = '房间已失效，请重新加入';
const MSG_RATE_LIMITED = '操作太频繁，请稍后再试';
const MSG_BAD_REQUEST = MSG_ACTION_FAILED;
const MSG_CONFLICT = '当前无法操作，请稍后再试';
const MSG_SERVER = '服务暂不可用，请稍后再试';

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

/** @param {unknown} value @returns {boolean} */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {unknown} value @returns {number} */
function toMs(value) {
  if (value instanceof Date) return value.getTime();
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : NaN;
}

/**
 * 计算单个时钟偏移样本；缺少 sentAt 时兼容旧调用退回服务端时间 - 到达时间。
 * 非有限值或回退时钟（receivedAt < sentAt）返回 null。
 * @param {unknown} serverNow
 * @param {unknown} receivedAt
 * @param {unknown} [sentAt]
 * @returns {{ offset: number, rtt: number } | null}
 */
export function computeClockSample(serverNow, receivedAt, sentAt) {
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return null;
  if (typeof receivedAt !== 'number' || !Number.isFinite(receivedAt)) return null;
  if (sentAt !== undefined && sentAt !== null) {
    if (typeof sentAt !== 'number' || !Number.isFinite(sentAt)) return null;
    if (sentAt > receivedAt) return null;
    return { offset: serverNow - (sentAt + receivedAt) / 2, rtt: receivedAt - sentAt };
  }
  return { offset: serverNow - receivedAt, rtt: Infinity };
}

/** @param {unknown} value @returns {number | null} */
function pickMatched(value) {
  if (Number.isInteger(value) && /** @type {number} */ (value) >= 0) return /** @type {number} */ (value);
  if (isPlainObject(value)) {
    const matched = /** @type {any} */ (value).matched;
    if (Number.isInteger(matched) && matched >= 0) return matched;
  }
  return null;
}

/** @param {unknown} value @returns {number | null} */
function pickLiveScore(value) {
  if (!Number.isInteger(value)) return null;
  const score = /** @type {number} */ (value);
  return score >= 0 && score <= 100000 ? score : null;
}

/** @param {unknown} value @returns {number | null} */
function pickProgressScore(value) {
  if (!isPlainObject(value)) return null;
  return pickLiveScore(/** @type {any} */ (value).score);
}

/**
 * 归一化房码输入：去空白（含中间空白），非字符串回空串；不做数字猜测。
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeRoomCode(input) {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/\s+/g, '');
}

/**
 * 校验已归一化的 4 位数字房码。
 * @param {unknown} code
 * @returns {boolean}
 */
export function isValidRoomCode(code) {
  return typeof code === 'string' && /^\d{4}$/.test(code);
}

/**
 * 构造房间邀请链接：只留站点 origin+pathname，去掉 test/round/challenge/旧 room 与 hash。
 * 房码非法返回空串。
 * @param {string} baseHref
 * @param {string} code
 * @returns {string}
 */
export function buildRoomInviteUrl(baseHref, code) {
  const normalized = normalizeRoomCode(code);
  if (!isValidRoomCode(normalized)) return '';
  const raw = typeof baseHref === 'string' ? baseHref.trim() : '';
  if (raw === '' || raw.startsWith('?')) return `?room=${normalized}`;
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  try {
    const url = new URL(absolute ? raw : `http://localhost/${raw.replace(/^\/+/, '')}`);
    return absolute
      ? `${url.origin}${url.pathname}?room=${normalized}`
      : `${url.pathname}?room=${normalized}`;
  } catch {
    return '';
  }
}

/**
 * 从查询串读取 room 参数并归一化（不校验长度，交给调用方校验）。
 * @param {string} search
 * @returns {string}
 */
export function readRoomCodeFromSearch(search) {
  if (typeof search !== 'string' || search === '') return '';
  try {
    const query = search.startsWith('?') ? search.slice(1) : search;
    const raw = new URLSearchParams(query).get('room');
    return raw === null ? '' : normalizeRoomCode(raw);
  } catch {
    return '';
  }
}

/**
 * 成绩载荷白名单清洗：缺任一字段或非对象返回 null，多余字段丢弃。
 * @param {unknown} result
 * @returns {Record<string, any> | null}
 */
export function sanitizeRoomResult(result) {
  if (!isPlainObject(result)) return null;
  const source = /** @type {Record<string, any>} */ (result);
  /** @type {Record<string, any>} */
  const output = {};
  for (const key of ROOM_RESULT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(source, key) || source[key] === undefined) return null;
    output[key] = source[key];
  }
  return output;
}

/** @param {unknown} session @returns {boolean} */
function isValidRoomSession(session) {
  if (!isPlainObject(session)) return false;
  const record = /** @type {Record<string, any>} */ (session);
  return isValidRoomCode(record.code)
    && typeof record.memberId === 'string' && record.memberId.length > 0
    && typeof record.token === 'string' && record.token.length > 0;
}

/**
 * 读取标签页会话身份；存储缺失/抛错/坏 JSON/缺字段静默返回 null。
 * @param {unknown} storage
 * @returns {{ code: string, memberId: string, token: string } | null}
 */
export function readRoomSession(storage) {
  if (!storage || typeof (/** @type {any} */ (storage).getItem) !== 'function') return null;
  let raw;
  try {
    raw = /** @type {any} */ (storage).getItem(ROOM_SESSION_KEY);
  } catch {
    return null;
  }
  if (raw === null || raw === undefined) return null;
  let parsed = null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (isValidRoomSession(parsed)) {
    const record = /** @type {Record<string, any>} */ (parsed);
    return { code: record.code, memberId: record.memberId, token: record.token };
  }
  try {
    if (typeof (/** @type {any} */ (storage).removeItem) === 'function') {
      /** @type {any} */ (storage).removeItem(ROOM_SESSION_KEY);
    }
  } catch {
    // 坏值清理失败忽略
  }
  return null;
}

/**
 * 写入会话身份（仅三个字段）；非法记录/存储不可用/写失败返回 false 不抛错。
 * @param {unknown} storage
 * @param {unknown} session
 * @returns {boolean}
 */
export function writeRoomSession(storage, session) {
  if (!isValidRoomSession(session)) return false;
  if (!storage || typeof (/** @type {any} */ (storage).setItem) !== 'function') return false;
  const record = /** @type {Record<string, any>} */ (session);
  try {
    /** @type {any} */ (storage).setItem(ROOM_SESSION_KEY, JSON.stringify({ code: record.code, memberId: record.memberId, token: record.token }));
    return true;
  } catch {
    return false;
  }
}

/**
 * 清理会话身份；存储不可用/失败返回 false 不抛错。
 * @param {unknown} storage
 * @returns {boolean}
 */
export function clearRoomSession(storage) {
  if (!storage || typeof (/** @type {any} */ (storage).removeItem) !== 'function') return false;
  try {
    /** @type {any} */ (storage).removeItem(ROOM_SESSION_KEY);
    return true;
  } catch {
    return false;
  }
}

/** @param {unknown} headers @returns {number | undefined} */
function parseRetryAfter(headers) {
  try {
    const raw = headers && typeof (/** @type {any} */ (headers).get) === 'function'
      ? /** @type {any} */ (headers).get('Retry-After')
      : null;
    if (raw === null || raw === undefined || raw === '') return undefined;
    const parsed = Number.parseInt(String(raw), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {number} status
 * @param {unknown} body
 * @param {number | undefined} retryAfter
 */
function normalizeRoomError(status, body, retryAfter) {
  const serverMessage = isPlainObject(body) && typeof (/** @type {any} */ (body).error) === 'string'
    ? /** @type {any} */ (body).error.trim()
    : '';
  let message = serverMessage;
  let reason = 'http-error';
  if (status === 400) {
    reason = 'bad-request';
    message = serverMessage || MSG_BAD_REQUEST;
  } else if (status === 403) {
    if (serverMessage === '房间身份无效') {
      reason = 'auth';
      message = MSG_AUTH;
    } else {
      reason = 'forbidden';
      message = serverMessage || MSG_ACTION_FAILED;
    }
  } else if (status === 404) {
    if (serverMessage === '' || serverMessage === '接口不存在') {
      reason = 'unavailable';
      message = MSG_UNAVAILABLE;
    } else {
      reason = 'not-found';
      message = MSG_NOT_FOUND;
    }
  } else if (status === 405) {
    reason = 'unavailable';
    message = MSG_UNAVAILABLE;
  } else if (status === 409) {
    reason = 'conflict';
    message = serverMessage || MSG_CONFLICT;
  } else if (status === 429) {
    reason = 'rate-limit';
    message = serverMessage || MSG_RATE_LIMITED;
  } else if (status === 503) {
    reason = 'unavailable';
    message = serverMessage || MSG_UNAVAILABLE;
  } else if (status >= 500) {
    reason = 'server-error';
    message = serverMessage || MSG_SERVER;
  } else if (status <= 0) {
    return { ok: false, status: 0, message: MSG_NETWORK, reason: 'network' };
  } else {
    reason = 'http-error';
    message = serverMessage || MSG_ACTION_FAILED;
  }
  /** @type {{ ok: false, status: number, message: string, reason: string, retryAfter?: number }} */
  const failure = { ok: false, status, message, reason };
  if (typeof retryAfter === 'number') failure.retryAfter = retryAfter;
  return failure;
}

/**
 * @param {'member' | 'room' | 'leave'} kind
 * @param {number} status
 * @param {unknown} data
 */
function validateRoomSuccess(kind, status, data) {
  if (!isPlainObject(data)) return null;
  const body = /** @type {Record<string, any>} */ (data);
  if (!Number.isFinite(body.serverNow)) return null;
  if (kind === 'member') {
    if (!isValidRoomCode(body.code) || typeof body.memberId !== 'string' || body.memberId === ''
      || typeof body.token !== 'string' || body.token === '' || !isPlainObject(body.room)) return null;
    return {
      ok: true,
      status,
      code: body.code,
      memberId: body.memberId,
      token: body.token,
      serverNow: body.serverNow,
      room: body.room,
    };
  }
  if (kind === 'leave' && body.dissolved === true) {
    return { ok: true, status, dissolved: true, serverNow: body.serverNow };
  }
  if (!isPlainObject(body.room)) return null;
  return { ok: true, status, serverNow: body.serverNow, room: body.room };
}

/** @typedef {{ fetchImpl?: Function, baseUrl?: string, now?: () => any, timers?: { setTimeout: Function, clearTimeout: Function }, requestTimeoutMs?: number }} RoomRequestOptions */

/**
 * @param {string} path
 * @param {Record<string, any>} body
 * @param {RoomRequestOptions} options
 * @param {'member' | 'room' | 'leave'} kind
 */
async function postRoom(path, body, options = {}, kind = 'room') {
  const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl;
  if (typeof fetchImpl !== 'function') return { ok: false, status: 0, message: MSG_NETWORK, reason: 'network' };
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.replace(/\/+$/, '') : '';
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const readNow = () => {
    try {
      const value = toMs(now());
      return Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
    }
  };
  const timeoutMs = positiveMs(options.requestTimeoutMs, ROOM_REQUEST_TIMEOUT_MS);
  const timers = options.timers
    && typeof options.timers.setTimeout === 'function'
    && typeof options.timers.clearTimeout === 'function'
    ? options.timers
    : defaultTimers;
  let controller = null;
  try {
    if (typeof AbortController === 'function') controller = new AbortController();
  } catch {
    controller = null;
  }
  let rejectTimeout;
  const timeoutPromise = new Promise((_, reject) => {
    rejectTimeout = reject;
  });
  let timeoutHandle = timers.setTimeout(() => {
    timeoutHandle = null;
    try {
      if (controller) controller.abort();
    } catch {
      // abort 失败仍按超时结束
    }
    rejectTimeout(new Error('timeout'));
  }, timeoutMs);
  const clearRequestTimer = () => {
    if (timeoutHandle === null) return;
    const handle = timeoutHandle;
    timeoutHandle = null;
    try {
      timers.clearTimeout(handle);
    } catch {
      // 清理失败忽略
    }
  };
  let res;
  let data = null;
  let receivedAt = 0;
  let parsedAt = 0;
  let sentAt = 0;
  try {
    const init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
    if (controller) init.signal = controller.signal;
    const requestPromise = (async () => {
      sentAt = readNow();
      const response = await fetchImpl(`${baseUrl}/api/v1/room/${path}`, init);
      if (!response) return null;
      const at = readNow();
      let parsedData = null;
      try {
        parsedData = typeof response.json === 'function' ? await response.json() : null;
      } catch {
        parsedData = null;
      }
      // parsedAt：响应体读取完成（网络/body 传输结束），本地状态处理耗时从这里起算
      return { response, data: parsedData, receivedAt: at, parsedAt: readNow(), sentAt };
    })();
    const outcome = await Promise.race([requestPromise, timeoutPromise]);
    if (!outcome || !outcome.response) return { ok: false, status: 0, message: MSG_NETWORK, reason: 'network' };
    res = outcome.response;
    data = outcome.data;
    receivedAt = outcome.receivedAt;
    parsedAt = outcome.parsedAt;
    sentAt = outcome.sentAt;
  } catch {
    return { ok: false, status: 0, message: MSG_NETWORK, reason: 'network' };
  } finally {
    clearRequestTimer();
  }
  const status = Number.isFinite(res.status) ? res.status : 0;
  if (status < 200 || status >= 300) {
    return normalizeRoomError(status, data, parseRetryAfter(res.headers));
  }
  const parsed = validateRoomSuccess(kind, status, data);
  if (!parsed) return { ok: false, status, message: MSG_BAD_RESPONSE, reason: 'invalid-response' };
  return { ...parsed, receivedAt, parsedAt, sentAt };
}

/**
 * 建房：POST /api/v1/room/create。
 * @param {{ nickname: string, settings: Record<string, any> }} payload
 * @param {RoomRequestOptions} [options]
 */
export function createRoom(payload = /** @type {any} */ ({}), options = {}) {
  return postRoom('create', { nickname: payload.nickname, settings: payload.settings }, options, 'member');
}

/**
 * 加入房间：POST /api/v1/room/join（先规范化并校验 4 位房码，不合法不发请求）。
 * @param {{ code: string, nickname: string }} payload
 * @param {RoomRequestOptions} [options]
 */
export function joinRoom(payload = /** @type {any} */ ({}), options = {}) {
  const code = normalizeRoomCode(payload.code);
  if (!isValidRoomCode(code)) return Promise.resolve({ ok: false, status: 400, message: MSG_BAD_CODE, reason: 'bad-request' });
  return postRoom('join', { code, nickname: payload.nickname }, options, 'member');
}

/**
 * 同步房间：POST /api/v1/room/sync（可带 progress.matched 与可选 progress.score）。
 * @param {{ code: string, memberId: string, token: string, progress?: any }} payload
 * @param {RoomRequestOptions} [options]
 */
export function syncRoom(payload = /** @type {any} */ ({}), options = {}) {
  /** @type {Record<string, any>} */
  const body = { code: payload.code, memberId: payload.memberId, token: payload.token };
  const matched = pickMatched(payload.progress);
  if (matched !== null) {
    body.progress = { matched };
    const score = pickProgressScore(payload.progress);
    if (score !== null) body.progress.score = score;
  }
  return postRoom('sync', body, options, 'room');
}

/**
 * 房主改设置：POST /api/v1/room/settings。
 * @param {{ code: string, memberId: string, token: string, settings: Record<string, any> }} payload
 * @param {RoomRequestOptions} [options]
 */
export function updateSettings(payload = /** @type {any} */ ({}), options = {}) {
  return postRoom('settings', {
    code: payload.code,
    memberId: payload.memberId,
    token: payload.token,
    settings: payload.settings,
  }, options, 'room');
}

/**
 * 房主开始：POST /api/v1/room/start。
 * @param {{ code: string, memberId: string, token: string }} payload
 * @param {RoomRequestOptions} [options]
 */
export function startRoom(payload = /** @type {any} */ ({}), options = {}) {
  return postRoom('start', { code: payload.code, memberId: payload.memberId, token: payload.token }, options, 'room');
}

/**
 * 提交成绩：POST /api/v1/room/result（白名单清洗，缺字段不发请求）。
 * @param {{ code: string, memberId: string, token: string, result: any }} payload
 * @param {RoomRequestOptions} [options]
 */
export function submitResult(payload = /** @type {any} */ ({}), options = {}) {
  const result = sanitizeRoomResult(payload.result);
  if (!result) return Promise.resolve({ ok: false, status: 400, message: MSG_BAD_RESULT, reason: 'bad-request' });
  return postRoom('result', {
    code: payload.code,
    memberId: payload.memberId,
    token: payload.token,
    result,
  }, options, 'room');
}

/**
 * 离开房间：POST /api/v1/room/leave。
 * @param {{ code: string, memberId: string, token: string }} payload
 * @param {RoomRequestOptions} [options]
 */
export function leaveRoom(payload = /** @type {any} */ ({}), options = {}) {
  return postRoom('leave', { code: payload.code, memberId: payload.memberId, token: payload.token }, options, 'leave');
}

/**
 * 再来一局：POST /api/v1/room/rematch。
 * @param {{ code: string, memberId: string, token: string }} payload
 * @param {RoomRequestOptions} [options]
 */
export function rematchRoom(payload = /** @type {any} */ ({}), options = {}) {
  return postRoom('rematch', { code: payload.code, memberId: payload.memberId, token: payload.token }, options, 'room');
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function positiveMs(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * 创建有状态房间客户端（会话身份、时钟偏移、轮询、进度节流、成绩提交与 beacon）。
 * @param {{
 *   storage?: any,
 *   fetchImpl?: Function,
 *   baseUrl?: string,
 *   now?: () => any,
 *   timers?: { setTimeout: Function, clearTimeout: Function },
 *   doc?: any（可见性事件源，由调用方注入）
 *   win?: any（pagehide / online 事件源，由调用方注入）
 *   nav?: any（含 sendBeacon/onLine 的浏览器对象，由调用方注入）
 *   isOnline?: () => boolean（online 事件恢复检查，默认按 nav.onLine !== false）
 *   sendBeacon?: (url: string, body: string) => any,
 *   pollIntervalMs?: number,
 *   hiddenPollIntervalMs?: number,
 *   progressThrottleMs?: number,
 *   requestTimeoutMs?: number,
 *   onRoom?: (room: any, info?: any) => void,
 *   onTerminated?: (info: { ok: false, status: number, message: string, reason: string }) => void,
 *   onConnection?: (info: { online: boolean, message?: string }) => void,
 * }} [options]
 */
export function createRoomClient(options = {}) {
  const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl;
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl : '';
  const localNow = () => {
    try {
      const value = toMs(typeof options.now === 'function' ? options.now() : Date.now());
      return Number.isFinite(value) ? value : Date.now();
    } catch {
      return Date.now();
    }
  };
  const timers = options.timers
    && typeof options.timers.setTimeout === 'function'
    && typeof options.timers.clearTimeout === 'function'
    ? options.timers
    : defaultTimers;
  const storage = options.storage !== undefined ? options.storage : null;
  const doc = options.doc !== undefined ? options.doc : null;
  const win = options.win !== undefined ? options.win : null;
  const nav = options.nav !== undefined ? options.nav : null;
  const isOnline = () => {
    if (typeof options.isOnline === 'function') {
      try {
        return options.isOnline() !== false;
      } catch {
        return true;
      }
    }
    try {
      return !nav || nav.onLine !== false;
    } catch {
      return true;
    }
  };
  const pollIntervalMs = positiveMs(options.pollIntervalMs, ROOM_POLL_INTERVAL_MS);
  const hiddenPollIntervalMs = positiveMs(options.hiddenPollIntervalMs, ROOM_HIDDEN_POLL_INTERVAL_MS);
  const progressThrottleMs = positiveMs(options.progressThrottleMs, ROOM_PROGRESS_THROTTLE_MS);
  const requestTimeoutMs = positiveMs(options.requestTimeoutMs, ROOM_REQUEST_TIMEOUT_MS);
  const maxRequestTimeoutMs = Math.max(requestTimeoutMs, positiveMs(options.maxRequestTimeoutMs, ROOM_REQUEST_TIMEOUT_MAX_MS));
  let currentRequestTimeoutMs = requestTimeoutMs;
  const onRoom = typeof options.onRoom === 'function' ? options.onRoom : null;
  const onTerminated = typeof options.onTerminated === 'function' ? options.onTerminated : null;
  const onConnection = typeof options.onConnection === 'function' ? options.onConnection : null;
  const requestOptions = {
    fetchImpl,
    baseUrl,
    now: localNow,
    timers,
    get requestTimeoutMs() { return currentRequestTimeoutMs; },
  };

  let session = readRoomSession(storage);
  let sessionEpoch = 0;
  /** @type {{ key: string, promise: Promise<any> } | null} */
  let resultSubmitInFlight = null;
  /** @type {any} */
  let room = null;
  let submitted = false;
  /** @type {any} */
  let pendingResult = null;
  let retryBudget = 0;
  /** @type {{ matched: number, score?: number } | null} */
  let pendingProgress = null;
  let lastProgressSentAt = -Infinity;
  /** @type {number[]} */
  const clockSamples = [];
  /** @type {{ action: string, ok: boolean, status: number, clientMs: number, totalMs: number }[]} */
  const timings = [];

  // 轮询状态
  let polling = false;
  /** @type {any} */
  let pollTimer = null;
  let consecutiveFailures = 0;
  let listenersAttached = false;
  /** @type {Promise<any> | null} */
  let syncInFlight = null;
  let nextPollAt = 0;

  function noSessionFailure() {
    return { ok: false, status: 0, message: '尚未加入房间', reason: 'no-session' };
  }

  function setSession(next, { persist = true } = {}) {
    sessionEpoch += 1;
    syncInFlight = null;
    session = next ? { code: next.code, memberId: next.memberId, token: next.token } : null;
    if (!persist) return;
    if (session) writeRoomSession(storage, session);
    else clearRoomSession(storage);
  }

  function authPayload(extra = {}) {
    if (!session) return null;
    return { ...extra, code: session.code, memberId: session.memberId, token: session.token };
  }

  function findSelf(currentRoom = room) {
    if (!session || !isPlainObject(currentRoom)) return null;
    const participants = /** @type {any} */ (currentRoom).participants;
    if (!Array.isArray(participants)) return null;
    return participants.find((item) => isPlainObject(item) && item.id === session.memberId) || null;
  }

  function recordServerNow(serverNow, receivedAt, sentAt) {
    const sample = computeClockSample(serverNow, receivedAt, sentAt);
    if (!sample) return;
    clockSamples.push(sample);
    if (clockSamples.length > 5) clockSamples.shift();
  }

  function getClockOffset() {
    if (clockSamples.length === 0) return 0;
    let minRtt = Infinity;
    for (const sample of clockSamples) {
      if (sample.rtt < minRtt) minRtt = sample.rtt;
    }
    const offsets = clockSamples
      .filter((sample) => sample.rtt === minRtt)
      .map((sample) => sample.offset)
      .sort((a, b) => a - b);
    const mid = Math.floor(offsets.length / 2);
    return offsets.length % 2 === 1 ? offsets[mid] : (offsets[mid - 1] + offsets[mid]) / 2;
  }

  function observeRequestTimeout(result) {
    if (!result) return;
    if (!result.ok && result.status === 0 && result.reason === 'network') {
      // 超时/网络失败：下一次请求放宽超时（上限 60s），避免 10s 级高延迟下无限失败
      currentRequestTimeoutMs = Math.min(maxRequestTimeoutMs, Math.max(requestTimeoutMs, currentRequestTimeoutMs * 2));
      return;
    }
    if (result.ok && Number.isFinite(result.sentAt)) {
      const endAt = Number.isFinite(result.parsedAt) ? result.parsedAt : result.receivedAt;
      if (!Number.isFinite(endAt)) return;
      const rtt = Math.max(0, endAt - result.sentAt);
      if (rtt >= requestTimeoutMs / 2) {
        currentRequestTimeoutMs = Math.min(maxRequestTimeoutMs, Math.max(requestTimeoutMs, Math.ceil(rtt * 2 + 2000)));
      } else if (rtt <= requestTimeoutMs / 4) {
        currentRequestTimeoutMs = requestTimeoutMs;
      }
    }
  }

  function recordTiming(action, result, startedAt, excludedMs = 0) {
    if (!result) return;
    const finishedAt = localNow();
    const receivedAt = Number.isFinite(result.parsedAt)
      ? result.parsedAt
      : (Number.isFinite(result.receivedAt) ? result.receivedAt : finishedAt);
    timings.push({
      action,
      ok: Boolean(result.ok),
      status: Number.isFinite(result.status) ? result.status : 0,
      clientMs: Math.max(0, finishedAt - receivedAt - Math.max(0, excludedMs)),
      totalMs: Math.max(0, finishedAt - startedAt),
    });
    if (timings.length > 400) timings.shift();
  }

  function resetSubmissionState() {
    submitted = false;
    pendingResult = null;
    retryBudget = 0;
    pendingProgress = null;
    lastProgressSentAt = -Infinity;
  }

  function applyRoomSnapshot(nextRoom) {
    if (!isPlainObject(nextRoom)) return false;
    if (room && isPlainObject(room) && Number.isInteger(room.round) && Number.isInteger(nextRoom.round)) {
      if (nextRoom.round < room.round) return false;
      if (nextRoom.round > room.round) {
        resetSubmissionState();
      } else if (room.phase === 'ended' && nextRoom.phase !== 'ended') {
        return false;
      }
    }
    room = nextRoom;
    return true;
  }

  function emitRoom() {
    if (!onRoom || !room) return;
    try {
      onRoom(room);
    } catch {
      // 上层回调异常不影响平台层
    }
  }

  function emitTerminated(result) {
    if (!onTerminated) return;
    try {
      onTerminated({
        ok: false,
        status: result && result.status,
        message: result && result.message,
        reason: result && result.reason,
      });
    } catch {
      // 上层回调异常不影响平台层
    }
  }

  function emitConnection(online, result) {
    if (!onConnection) return;
    try {
      onConnection(online ? { online: true } : { online: false, message: result && result.message });
    } catch {
      // 上层回调异常不影响平台层
    }
  }

  function isTerminalFailure(result) {
    if (!result || result.ok) return false;
    if (result.reason === 'auth') return true;
    return result.status === 404 && result.reason === 'not-found';
  }

  function isRetryableFailure(result) {
    if (!result || result.ok) return false;
    return result.status === 0
      || result.status === 429
      || result.status >= 500
      || result.reason === 'network'
      || result.reason === 'invalid-response'
      || result.reason === 'unavailable'
      || result.reason === 'rate-limit'
      || result.reason === 'server-error';
  }

  function stopPolling() {
    polling = false;
    clearPollTimer();
    consecutiveFailures = 0;
    detachListeners();
  }

  function terminateSession(result, epoch) {
    if (epoch !== undefined && epoch !== sessionEpoch) return;
    if (!session) return;
    setSession(null);
    room = null;
    resetSubmissionState();
    stopPolling();
    emitTerminated(result);
  }

  function succeed(result) {
    if (typeof result.serverNow === 'number') recordServerNow(result.serverNow, result.receivedAt, result.sentAt);
    if (isPlainObject(result.room)) return applyRoomSnapshot(result.room);
    return false;
  }

  function handleAuthenticatedResult(result, epoch) {
    if (epoch !== sessionEpoch) return result;
    if (result.ok) {
      if (succeed(result)) emitRoom();
    } else if (isTerminalFailure(result)) {
      terminateSession(result, epoch);
    }
    return result;
  }

  async function createRoomAction(nickname, settings) {
    const startedAt = localNow();
    const result = await createRoom({ nickname, settings }, requestOptions);
    observeRequestTimeout(result);
    if (result.ok) {
      setSession({ code: result.code, memberId: result.memberId, token: result.token }, { persist: false });
      room = null;
      resetSubmissionState();
      clockSamples.length = 0;
      recordServerNow(result.serverNow, result.receivedAt, result.sentAt);
      applyRoomSnapshot(result.room);
      emitRoom();
    }
    recordTiming('create', result, startedAt);
    if (result.ok && session) writeRoomSession(storage, session);
    return result;
  }

  async function joinRoomAction(rawCode, nickname) {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) return { ok: false, status: 400, message: MSG_BAD_CODE, reason: 'bad-request' };
    const startedAt = localNow();
    const result = await joinRoom({ code, nickname }, requestOptions);
    observeRequestTimeout(result);
    if (result.ok) {
      setSession({ code: result.code, memberId: result.memberId, token: result.token }, { persist: false });
      room = null;
      resetSubmissionState();
      clockSamples.length = 0;
      recordServerNow(result.serverNow, result.receivedAt, result.sentAt);
      applyRoomSnapshot(result.room);
      emitRoom();
    }
    recordTiming('join', result, startedAt);
    if (result.ok && session) writeRoomSession(storage, session);
    return result;
  }

  function syncSubmissionStateFromRoom() {
    if (!session || !room) return;
    const self = findSelf();
    if (!self) return;
    if (self.status === 'finished') {
      submitted = true;
      pendingResult = null;
      retryBudget = 0;
    } else if (room.phase === 'ended' || self.status === 'left') {
      pendingResult = null;
      retryBudget = 0;
    }
  }

  async function submitResultInternal(payload, { allowAutoRetry, state = null }) {
    const epoch = sessionEpoch;
    const auth = authPayload({ result: payload });
    if (!auth) return noSessionFailure();
    const key = `${epoch}:${room && Number.isInteger(room.round) ? room.round : ''}`;
    if (resultSubmitInFlight && resultSubmitInFlight.key === key) return resultSubmitInFlight.promise;
    const promise = (async () => {
      const result = await submitResult(auth, requestOptions);
      observeRequestTimeout(result);
      if (epoch !== sessionEpoch) return result;
      if (result.ok) {
        const applied = succeed(result);
        if (state) state.applied = applied;
        if (applied) {
          submitted = true;
          pendingResult = null;
          retryBudget = 0;
        }
        emitConnection(true, result);
        return result;
      }
      if (isTerminalFailure(result)) {
        terminateSession(result, epoch);
        return result;
      }
      if (isRetryableFailure(result)) {
        emitConnection(false, result);
        pendingResult = payload;
        retryBudget = allowAutoRetry ? 1 : 0;
      } else {
        pendingResult = null;
        retryBudget = 0;
      }
      return result;
    })();
    resultSubmitInFlight = { key, promise };
    try {
      return await promise;
    } finally {
      if (resultSubmitInFlight && resultSubmitInFlight.promise === promise) resultSubmitInFlight = null;
    }
  }

  async function maybeRetryPendingResult() {
    if (!pendingResult || submitted || retryBudget <= 0 || !session || !room) return false;
    if (room.phase !== 'playing') return false;
    const self = findSelf();
    if (!self || self.status !== 'playing') return false;
    retryBudget = 0;
    const state = { applied: false };
    const startedAt = localNow();
    const result = await submitResultInternal(pendingResult, { allowAutoRetry: false, state });
    recordTiming('result', result, startedAt);
    return state.applied;
  }

  async function syncRoomInternal() {
    const startedAt = localNow();
    const epoch = sessionEpoch;
    const auth = authPayload();
    if (!auth) return noSessionFailure();
    const sentProgress = pendingProgress;
    if (sentProgress !== null) auth.progress = sentProgress;
    const result = await syncRoom(auth, requestOptions);
    observeRequestTimeout(result);
    if (epoch !== sessionEpoch) {
      recordTiming('sync', result, startedAt);
      return result;
    }
    if (!result.ok) {
      if (isTerminalFailure(result)) terminateSession(result, epoch);
      else if (isRetryableFailure(result)) emitConnection(false, result);
      recordTiming('sync', result, startedAt);
      return result;
    }
    emitConnection(true, result);
    recordServerNow(result.serverNow, result.receivedAt, result.sentAt);
    const previousRound = room && room.round;
    const applied = applyRoomSnapshot(result.room);
    const roundChanged = previousRound !== undefined && room && room.round !== previousRound;
    if (sentProgress !== null && !roundChanged) {
      lastProgressSentAt = localNow();
      if (pendingProgress === sentProgress) pendingProgress = null;
    }
    syncSubmissionStateFromRoom();
    let retryApplied = false;
    let retryWaitMs = 0;
    if (pendingResult && !submitted && retryBudget > 0) {
      const retryStarted = localNow();
      retryApplied = await maybeRetryPendingResult();
      retryWaitMs = localNow() - retryStarted;
    }
    if (epoch !== sessionEpoch) {
      recordTiming('sync', result, startedAt, retryWaitMs);
      return result;
    }
    if (applied || retryApplied) emitRoom();
    recordTiming('sync', result, startedAt, retryWaitMs);
    return room ? { ...result, room } : result;
  }

  function refresh() {
    if (syncInFlight) return syncInFlight;
    let pending = null;
    pending = (async () => {
      try {
        return await syncRoomInternal();
      } catch {
        return { ok: false, status: 0, message: MSG_NETWORK, reason: 'network' };
      } finally {
        if (syncInFlight === pending) syncInFlight = null;
      }
    })();
    syncInFlight = pending;
    return pending;
  }

  function syncRoomAction(progress) {
    const matched = pickMatched(progress);
    if (matched !== null) {
      const next = { matched };
      const score = pickProgressScore(progress);
      if (score !== null) next.score = score;
      pendingProgress = next;
    }
    return refresh();
  }

  function reportProgress(matched, score) {
    const value = pickMatched(matched);
    if (value === null || !session) return false;
    const progress = { matched: value };
    const scoreValue = pickLiveScore(score);
    if (scoreValue !== null) progress.score = scoreValue;
    pendingProgress = progress;
    if (localNow() - lastProgressSentAt >= progressThrottleMs) {
      lastProgressSentAt = localNow();
      void refresh();
      return true;
    }
    return false;
  }

  async function updateSettingsAction(settings) {
    const epoch = sessionEpoch;
    const auth = authPayload({ settings });
    if (!auth) return noSessionFailure();
    const startedAt = localNow();
    const raw = await updateSettings(auth, requestOptions);
    observeRequestTimeout(raw);
    const result = handleAuthenticatedResult(raw, epoch);
    recordTiming('settings', result, startedAt);
    return result;
  }

  async function startRoomAction() {
    const epoch = sessionEpoch;
    const auth = authPayload();
    if (!auth) return noSessionFailure();
    const startedAt = localNow();
    const result = await startRoom(auth, requestOptions);
    observeRequestTimeout(result);
    if (epoch !== sessionEpoch) {
      recordTiming('start', result, startedAt);
      return result;
    }
    if (result.ok) {
      if (succeed(result)) {
        resetSubmissionState();
        emitRoom();
      }
    } else if (isTerminalFailure(result)) {
      terminateSession(result, epoch);
    }
    recordTiming('start', result, startedAt);
    return result;
  }

  async function submitResultAction(resultInput) {
    if (!session) return noSessionFailure();
    const epoch = sessionEpoch;
    const payload = sanitizeRoomResult(resultInput);
    if (!payload) return { ok: false, status: 400, message: MSG_BAD_RESULT, reason: 'bad-request' };
    if (submitted) return { ok: true, status: 200, skipped: true, room };
    if (room) {
      const self = findSelf();
      if (self && self.status === 'finished') {
        submitted = true;
        pendingResult = null;
        retryBudget = 0;
        return { ok: true, status: 200, skipped: true, room };
      }
    }
    const state = { applied: false };
    const startedAt = localNow();
    const result = await submitResultInternal(payload, { allowAutoRetry: true, state });
    if (epoch === sessionEpoch && result.ok && room && state.applied) emitRoom();
    recordTiming('result', result, startedAt);
    return result;
  }

  async function leaveRoomAction() {
    const auth = authPayload();
    if (!auth) return noSessionFailure();
    stopPolling();
    setSession(null);
    room = null;
    resetSubmissionState();
    const epochAfterClear = sessionEpoch;
    const startedAt = localNow();
    const result = await leaveRoom(auth, requestOptions);
    observeRequestTimeout(result);
    if (result.ok && epochAfterClear === sessionEpoch) recordServerNow(result.serverNow, result.receivedAt, result.sentAt);
    recordTiming('leave', result, startedAt);
    return result;
  }

  async function rematchRoomAction() {
    const epoch = sessionEpoch;
    const auth = authPayload();
    if (!auth) return noSessionFailure();
    const startedAt = localNow();
    const result = await rematchRoom(auth, requestOptions);
    observeRequestTimeout(result);
    if (epoch !== sessionEpoch) {
      recordTiming('rematch', result, startedAt);
      return result;
    }
    if (result.ok) {
      if (succeed(result)) {
        resetSubmissionState();
        emitRoom();
      }
    } else if (isTerminalFailure(result)) {
      terminateSession(result, epoch);
    }
    recordTiming('rematch', result, startedAt);
    return result;
  }

  function clearPollTimer() {
    nextPollAt = 0;
    if (pollTimer === null) return;
    try {
      timers.clearTimeout(pollTimer);
    } catch {
      // 忽略清理失败
    }
    pollTimer = null;
  }

  function isPageHidden() {
    try {
      return Boolean(doc && (doc.visibilityState === 'hidden' || doc.hidden === true));
    } catch {
      return false;
    }
  }

  function currentPollDelay() {
    return isPageHidden() ? hiddenPollIntervalMs : pollIntervalMs;
  }

  function schedulePoll(delay) {
    if (!polling) return;
    clearPollTimer();
    const wait = Math.max(0, delay);
    nextPollAt = localNow() + wait;
    pollTimer = timers.setTimeout(() => {
      pollTimer = null;
      nextPollAt = 0;
      void pollTick();
    }, wait);
  }

  async function pollTick() {
    if (!polling) return;
    const epoch = sessionEpoch;
    const result = await refresh();
    if (!polling || epoch !== sessionEpoch) return;
    if (!session) return;
    if (pollTimer !== null) return;
    if (result && result.ok) {
      consecutiveFailures = 0;
      schedulePoll(currentPollDelay());
      return;
    }
    consecutiveFailures += 1;
    let delay = currentPollDelay();
    delay = Math.min(4000, delay * (2 ** Math.min(consecutiveFailures, 3)));
    if (result && typeof result.retryAfter === 'number' && Number.isFinite(result.retryAfter)) {
      delay = Math.max(delay, result.retryAfter * 1000);
    }
    schedulePoll(delay);
  }

  function refreshNow() {
    clearPollTimer();
    void pollTick();
  }

  function handleVisibilityChange() {
    if (!polling) return;
    if (isPageHidden()) {
      if (pollTimer === null) return;
      const remaining = Math.max(0, nextPollAt - localNow());
      schedulePoll(Math.max(hiddenPollIntervalMs, remaining));
    } else {
      refreshNow();
    }
  }

  function handleOnline() {
    if (!polling) return;
    if (!isOnline()) return;
    refreshNow();
  }

  function handlePageHide() {
    if (!session || !room) return false;
    const phase = typeof room.phase === 'string' ? room.phase : '';
    if (phase !== 'countdown' && phase !== 'playing') return false;
    const body = JSON.stringify({ code: session.code, memberId: session.memberId, token: session.token });
    const url = `${baseUrl.replace(/\/+$/, '')}/api/v1/room/leave`;
    try {
      if (typeof options.sendBeacon === 'function') return Boolean(options.sendBeacon(url, body));
      if (nav && typeof nav.sendBeacon === 'function') return Boolean(nav.sendBeacon(url, body));
    } catch {
      // 尽力通知，失败忽略
    }
    return false;
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    try {
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('visibilitychange', handleVisibilityChange);
      }
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('pagehide', handlePageHide);
        win.addEventListener('online', handleOnline);
      }
    } catch {
      // 监听失败按无可见性降级运行
    }
  }

  function detachListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    try {
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('pagehide', handlePageHide);
        win.removeEventListener('online', handleOnline);
      }
    } catch {
      // 忽略解绑失败
    }
  }

  function startPolling() {
    if (polling || !session) return;
    polling = true;
    consecutiveFailures = 0;
    attachListeners();
    clearPollTimer();
    void pollTick();
  }

  return {
    // 会话与状态
    getSession: () => (session ? { ...session } : null),
    getRoom: () => room,
    getClockOffset,
    serverNow: () => localNow() + getClockOffset(),
    remainingMs: (startsAt, nowArg) => {
      if (typeof startsAt !== 'number' || !Number.isFinite(startsAt)) return 0;
      const local = Number.isFinite(nowArg) ? /** @type {number} */ (nowArg) : localNow();
      return Math.max(0, startsAt - (local + getClockOffset()));
    },
    isPolling: () => polling,

    // 八个接口
    createRoom: createRoomAction,
    joinRoom: joinRoomAction,
    syncRoom: syncRoomAction,
    updateSettings: updateSettingsAction,
    startRoom: startRoomAction,
    submitResult: submitResultAction,
    leaveRoom: leaveRoomAction,
    rematchRoom: rematchRoomAction,

    // 本地响应耗时采样（票 0171：收到响应至状态/必要 DOM 更新完成的同步处理；不含网络/服务端）
    getTimings: () => timings.map((entry) => ({ ...entry })),
    clearTimings: () => { timings.length = 0; },

    // 调度与生命周期
    refresh,
    reportProgress,
    startPolling,
    stopPolling,
    handlePageHide,
  };
}
