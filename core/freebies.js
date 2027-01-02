/**
 * 限时免费判定纯函数（零 DOM / 零存储）：清单条目 { itemId, from, to }，
 * 生效条件 from <= now < to，多期/重叠任一条目命中即生效；坏清单数据按未命中容错。
 */

/** @param {unknown} manifests */
function entriesOf(manifests) {
  const list = manifests && typeof manifests === 'object' ? /** @type {any} */ (manifests).freebies : null;
  return Array.isArray(list) ? list : [];
}

/** @param {unknown} now @returns {number} */
function resolveNow(now) {
  if (now === undefined || now === null) return Date.now();
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  return Number.NaN;
}

/** @param {unknown} raw */
function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const entry = /** @type {Record<string, unknown>} */ (raw);
  if (typeof entry.itemId !== 'string' || entry.itemId === '') return null;
  const from = typeof entry.from === 'string' ? Date.parse(entry.from) : Number.NaN;
  const to = typeof entry.to === 'string' ? Date.parse(entry.to) : Number.NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(from < to)) return null;
  return { itemId: entry.itemId, from: entry.from, to: entry.to, fromMs: from, toMs: to };
}

/**
 * 某商品在 now 时刻是否处于限免窗口。
 * @param {any} manifests
 * @param {string} itemId
 * @param {number | Date} [now]
 * @returns {boolean}
 */
export function isFreeActive(manifests, itemId, now) {
  return freeInfo(manifests, itemId, now) !== null;
}

/**
 * 当前命中的限免信息（重叠时取截止最晚的一条，供展示与排序）；未命中返回 null。
 * @param {any} manifests
 * @param {string} itemId
 * @param {number | Date} [now]
 * @returns {{ itemId: string, from: string, to: string, fromMs: number, toMs: number } | null}
 */
export function freeInfo(manifests, itemId, now) {
  if (typeof itemId !== 'string' || itemId === '') return null;
  const nowMs = resolveNow(now);
  if (!Number.isFinite(nowMs)) return null;
  let hit = null;
  for (const raw of entriesOf(manifests)) {
    const entry = normalizeEntry(raw);
    if (!entry || entry.itemId !== itemId) continue;
    if (entry.fromMs <= nowMs && nowMs < entry.toMs && (!hit || entry.toMs > hit.toMs)) hit = entry;
  }
  return hit
    ? Object.freeze({ itemId: hit.itemId, from: hit.from, to: hit.to, fromMs: hit.fromMs, toMs: hit.toMs })
    : null;
}

/**
 * 最近的下一次限免生效/失效时间戳（用于到期定时刷新）；无则 null。
 * @param {any} manifests
 * @param {number | Date} [now]
 * @returns {number | null}
 */
export function nextFreeBoundary(manifests, now) {
  const nowMs = resolveNow(now);
  if (!Number.isFinite(nowMs)) return null;
  let next = null;
  for (const raw of entriesOf(manifests)) {
    const entry = normalizeEntry(raw);
    if (!entry) continue;
    for (const boundary of [entry.fromMs, entry.toMs]) {
      if (boundary > nowMs && (next === null || boundary < next)) next = boundary;
    }
  }
  return next;
}
