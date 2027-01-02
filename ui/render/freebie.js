import { ownsItem } from '../../core/economy.js';
import { freeInfo } from '../../core/freebies.js';

/** @param {number | Date | undefined} now */
function toMs(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  return Date.now();
}

/** @param {number} toMsValue @returns {string} 本地时区「X月X日」 */
function freeDateLabel(toMsValue) {
  const date = new Date(toMsValue);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * 限免且未拥有时的展示信息；已拥有或不在窗口内返回 null（已购玩家体验不变）。
 * @param {any} manifests
 * @param {any} profile
 * @param {string} itemId
 * @param {number | Date} [now]
 * @returns {{ toMs: number, dateLabel: string, hint: string } | null}
 */
export function freeDisplay(manifests, profile, itemId, now) {
  if (typeof itemId !== 'string' || itemId === '') return null;
  const info = freeInfo(manifests, itemId, toMs(now));
  if (!info) return null;
  if (ownsItem(profile && profile.economy, itemId)) return null;
  const dateLabel = freeDateLabel(info.toMs);
  return { toMs: info.toMs, dateLabel, hint: `限免至 ${dateLabel}` };
}

/** @param {string} dateLabel @returns {string} */
export function freeDetailText(dateLabel) {
  return `限免中 · 至 ${dateLabel} · 仍可购买`;
}
