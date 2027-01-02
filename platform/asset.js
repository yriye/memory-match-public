/**
 * AssetAdapter（适配器接口）：资产/拥有权。
 * P1 实现只读内置免费资产（content/ 清单），无购买/写入能力；里程碑奖励卡背由星图进度解锁、商店在售系列/卡背需星尘购买，均不在免费列表。
 */

export const ASSET_TYPES = Object.freeze(['series', 'back', 'style']);

/**
 * @typedef {'series' | 'back' | 'style'} AssetType
 * @typedef {Readonly<{ type: AssetType, key: string, name: string }>} OwnedAsset
 */

/**
 * @typedef {Object} AssetAdapter
 * @property {(type?: AssetType) => readonly OwnedAsset[]} listOwned 列出内置免费资产（可按类型过滤）
 * @property {(type: AssetType, key: string) => boolean} isOwned 是否拥有该内置资产
 */

/**
 * @param {AssetType} type
 */
function assertAssetType(type) {
  if (!ASSET_TYPES.includes(type)) {
    throw new TypeError(`unknown asset type: ${type}`);
  }
}

/**
 * 创建 AssetAdapter（P1 只读内置清单实现）。
 * @param {ReturnType<typeof import('../content/loader.js').parseManifests>} manifests
 * @returns {AssetAdapter}
 */
export function createAssetAdapter(manifests) {
  if (!manifests || typeof manifests !== 'object' || !manifests.series || !manifests.backs || !manifests.styles) {
    throw new TypeError('manifests with series/backs/styles is required');
  }
  const shop = Array.isArray(manifests.shop) ? manifests.shop : [];
  const shopSeries = new Set(shop.filter((item) => item && item.available && item.category === 'series' && item.target).map((item) => item.target));
  const shopBacks = new Set(shop.filter((item) => item && item.available && item.category === 'back' && item.target).map((item) => item.target));
  /** @type {OwnedAsset[]} */
  const owned = [];
  for (const [key, entry] of Object.entries(manifests.series)) {
    if (shopSeries.has(key)) continue;
    owned.push(Object.freeze({ type: 'series', key, name: entry.name }));
  }
  const rewardBacks = manifests.levels && Array.isArray(manifests.levels.milestones)
    ? new Set(manifests.levels.milestones.map((entry) => entry.rewardBack).filter(Boolean))
    : new Set();
  for (const [key, entry] of Object.entries(manifests.backs)) {
    if (rewardBacks.has(key) || shopBacks.has(key) || entry.unlockZodiac !== undefined) continue;
    owned.push(Object.freeze({ type: 'back', key, name: entry.name }));
  }
  for (const [key, entry] of Object.entries(manifests.styles)) {
    owned.push(Object.freeze({ type: 'style', key, name: entry.name }));
  }
  const all = Object.freeze(owned);

  return Object.freeze({
    /** @param {AssetType} [type] */
    listOwned(type) {
      if (type === undefined) return all;
      assertAssetType(type);
      return Object.freeze(all.filter((asset) => asset.type === type));
    },

    /**
     * @param {AssetType} type
     * @param {string} key
     */
    isOwned(type, key) {
      assertAssetType(type);
      return all.some((asset) => asset.type === type && asset.key === key);
    },
  });
}
