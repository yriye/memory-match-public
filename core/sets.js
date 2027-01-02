/**
 * 配套组合解析纯函数（零 DOM / 零存储）：清单条目 { series, back?, bgm? } 均为商店商品 id；
 * 解析为目标 key（系列/卡背 target、BGM 经 BGM_BY_SHOP_ID），可用 = 已拥有或限免中。
 */
import { ownsItem } from './economy.js';
import { isFreeActive } from './freebies.js';

/** 已购背景音乐商品 id → 曲目 key（ui/sfx/soundscape.js 与配套联动共用）。 */
export const BGM_BY_SHOP_ID = Object.freeze({ rock_bgm: 'rock', storm_bgm: 'storm', tide_bgm: 'tide', nocturne_bgm: 'nocturne' });

/** @param {any} manifests @param {string} id */
function shopItemById(manifests, id) {
  const shop = manifests && Array.isArray(manifests.shop) ? manifests.shop : [];
  return shop.find((item) => item && item.id === id) || null;
}

/** @param {any} manifests @param {any} profile @param {string} itemId @param {number | Date | undefined} [now] */
function isAvailable(manifests, profile, itemId, now) {
  const economy = profile && typeof profile === 'object' ? profile.economy : null;
  return ownsItem(economy, itemId) || isFreeActive(manifests, itemId, now);
}

/** @param {any} manifests @param {any} profile @param {any} item @param {string} key @param {number | Date | undefined} [now] */
function makeTarget(manifests, profile, item, key, now) {
  return Object.freeze({
    itemId: item.id,
    key,
    name: item.name,
    available: isAvailable(manifests, profile, item.id, now),
  });
}

/**
 * 给定系列 key 解析配套组合（同系列多条关联合并，取各字段全部关联）：
 * 返回 { series, back?: { itemId, key, name, available }, bgm?: { itemId, key, name, available } }；无关联返回 null。
 * @param {any} manifests
 * @param {string} seriesKey
 * @param {any} profile
 * @param {number | Date} [now]
 */
export function resolveSetCascade(manifests, seriesKey, profile, now) {
  if (!manifests || typeof seriesKey !== 'string' || seriesKey === '') return null;
  const entries = Array.isArray(manifests.sets) ? manifests.sets : [];
  let matched = false;
  let back;
  let bgm;
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const seriesItem = shopItemById(manifests, entry.series);
    if (!seriesItem || seriesItem.category !== 'series' || seriesItem.target !== seriesKey) continue;
    matched = true;
    if (!back && typeof entry.back === 'string' && entry.back !== '') {
      const backItem = shopItemById(manifests, entry.back);
      if (backItem && backItem.category === 'back' && typeof backItem.target === 'string' && backItem.target !== '') {
        back = makeTarget(manifests, profile, backItem, backItem.target, now);
      }
    }
    if (!bgm && typeof entry.bgm === 'string' && entry.bgm !== '') {
      const bgmItem = shopItemById(manifests, entry.bgm);
      const bgmKey = bgmItem && bgmItem.category === 'bgm' && Object.hasOwn(BGM_BY_SHOP_ID, bgmItem.id)
        ? BGM_BY_SHOP_ID[/** @type {keyof typeof BGM_BY_SHOP_ID} */ (bgmItem.id)]
        : null;
      if (bgmKey) bgm = makeTarget(manifests, profile, bgmItem, bgmKey, now);
    }
  }
  if (!matched) return null;
  return Object.freeze({
    series: seriesKey,
    ...(back ? { back } : {}),
    ...(bgm ? { bgm } : {}),
  });
}
