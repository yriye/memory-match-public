/**
 * mulberry32 可种子化伪随机数发生器。
 * @param {number} seed
 * @returns {() => number} 返回 [0, 1) 随机数的函数
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 变体独立随机流：由基础 seed 与变体 key 派生，不消耗基础发牌 RNG 序列，
 * 保证同 seed + 同变体可重放，且基础牌序与经典一致。
 * @param {number} seed
 * @param {string} variantKey
 * @returns {() => number}
 */
export function variantRng(seed, variantKey) {
  if (!Number.isFinite(seed)) throw new TypeError('seed must be a finite number');
  if (typeof variantKey !== 'string' || variantKey.trim() === '') {
    throw new TypeError('variantKey must be a non-empty string');
  }
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < variantKey.length; i++) {
    hash ^= variantKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return mulberry32((seed ^ hash) >>> 0);
}
