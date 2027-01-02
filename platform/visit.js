/**
 * 匿名访问序号（P2-β 最小扩展）：每个浏览器标签会话向服务端 POST /api/v1/visit 领取一次全局序号，
 * 结果缓存到注入的标签页会话存储（独立键 mm_v2_visit_seq，非档案/绑定键）；不触碰成长档案/绑定/同步。
 * 网络/状态/非法响应/超时一律返回 null 不抛错；标签页会话存储不可用时仅本页内存去重。
 */

export const VISIT_SEQ_KEY = 'mm_v2_visit_seq';
export const VISIT_TIMEOUT_MS = 1500;

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

/** @param {unknown} value @returns {boolean} */
export function isValidVisitSeq(value) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) > 0;
}

/** @param {unknown} storage @returns {number | null} */
export function readVisitSeqCache(storage) {
  if (!storage || typeof (/** @type {any} */ (storage).getItem) !== 'function') return null;
  try {
    const raw = /** @type {any} */ (storage).getItem(VISIT_SEQ_KEY);
    if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw.trim())) return null;
    const value = Number(raw.trim());
    return isValidVisitSeq(value) ? value : null;
  } catch {
    return null;
  }
}

/** @param {unknown} storage @param {unknown} seq @returns {boolean} */
export function writeVisitSeqCache(storage, seq) {
  if (!storage || typeof (/** @type {any} */ (storage).setItem) !== 'function' || !isValidVisitSeq(seq)) return false;
  try {
    /** @type {any} */ (storage).setItem(VISIT_SEQ_KEY, String(seq));
    return true;
  } catch {
    return false;
  }
}

/**
 * 请求服务端访问序号：POST {base}/api/v1/visit，默认 1.5s 超时中止。
 * 网络错、非 200、非法 seq、JSON 解析失败、超时一律返回 null。
 * @param {{
 *   fetchImpl?: Function | null,
 *   base?: string,
 *   timeoutMs?: number,
 *   timers?: { setTimeout: Function, clearTimeout: Function },
 * }} [options]
 * @returns {Promise<number | null>}
 */
export async function requestVisitSeq(options = {}) {
  const fetchImpl = options.fetchImpl;
  if (typeof fetchImpl !== 'function') return null;
  const base = typeof options.base === 'string' ? options.base : '';
  const timeoutMs = Number.isFinite(options.timeoutMs) && /** @type {number} */ (options.timeoutMs) >= 0
    ? /** @type {number} */ (options.timeoutMs)
    : VISIT_TIMEOUT_MS;
  const timers = options.timers || defaultTimers;
  let controller = null;
  try {
    if (typeof AbortController === 'function') controller = new AbortController();
  } catch {
    controller = null;
  }
  let timer = null;
  let timedOut = false;
  const work = (async () => {
    try {
      const res = await fetchImpl(`${base}/api/v1/visit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res || res.status !== 200) return null;
      let data = null;
      try {
        data = await res.json();
      } catch {
        return null;
      }
      return data && isValidVisitSeq(data.seq) ? data.seq : null;
    } catch {
      return null;
    }
  })();
  const timeout = new Promise((resolve) => {
    timer = timers.setTimeout(() => {
      timedOut = true;
      try {
        if (controller) controller.abort();
      } catch {
        // 忽略中止失败
      }
      resolve(undefined);
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([work, timeout]);
    return timedOut ? null : /** @type {number | null} */ (result);
  } finally {
    if (timer !== null && timer !== undefined) {
      try {
        timers.clearTimeout(timer);
      } catch {
        // 忽略清理失败
      }
    }
  }
}

/**
 * 先读标签页会话缓存，未命中再请求并在成功时写回；存储不可用/读写抛错只退化不抛错。
 * @param {{ storage?: unknown, fetchImpl?: Function | null, base?: string, timeoutMs?: number, timers?: any }} [options]
 * @returns {Promise<number | null>}
 */
export async function resolveVisitSeq(options = {}) {
  const cached = readVisitSeqCache(options.storage);
  if (cached !== null) return cached;
  const seq = await requestVisitSeq(options);
  if (seq !== null) writeVisitSeqCache(options.storage, seq);
  return seq;
}

/**
 * 每页加载只领取一次（内存记住本次 Promise）：标签页会话存储不可用时也不会反复请求。
 * @param {{ storage?: unknown, fetchImpl?: Function | null, base?: string, timeoutMs?: number, timers?: any }} [options]
 * @returns {{ load: () => Promise<number | null> }}
 */
export function createVisitSeqLoader(options = {}) {
  /** @type {Promise<number | null> | null} */
  let pending = null;
  return {
    load() {
      if (!pending) pending = resolveVisitSeq(options);
      return pending;
    },
  };
}
