/**
 * 星尘账本纯函数（ADR-0022 / 票 0064）：按设备单调累计的收支与券库存账本（G-Counter 语义）。
 * 零 DOM / 零 Node 依赖；所有变更与合并函数都不修改入参，返回全新对象。
 * 结构：`{ devices: { [deviceId]: { gain, spend, bought: { [itemId]: n }, used: { [itemId]: n } } } }`。
 * 约束：deviceId 匹配 `^[a-z0-9]{8,16}$`（另放行单测缺省设备 id `local`，见票 0064）；
 * 数值均为非负安全整数；bought/used 的 itemId 白名单由调用方经 ticketIds 参数提供
 * （content/shop.json 全部商品 id：券记库存，系列/牌背等永久商品 bought ≥ 1 即已拥有）；0 值条目输出时省略。
 */

export const DEVICE_ID_PATTERN = /^[a-z0-9]{8,16}$/;
/** 单测缺省设备 id（applyRoundSettlement 未传 deviceId 时使用，票 0064）。 */
export const LOCAL_DEVICE_ID = 'local';
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX = Number.MAX_SAFE_INTEGER;

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {unknown} value */
function isSafeNonNegInt(value) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) >= 0;
}

/** @param {unknown} value */
function isSafePosInt(value) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) > 0;
}

/** @param {string} key */
function validItemKey(key) {
  return typeof key === 'string' && key.trim() !== '' && !RESERVED_KEYS.has(key);
}

/**
 * 设备 id 是否合法：生成规则 `^[a-z0-9]{8,16}$`；单测缺省 `local` 放行（票 0064）。
 * @param {unknown} deviceId
 * @returns {boolean}
 */
export function isValidDeviceId(deviceId) {
  if (typeof deviceId !== 'string') return false;
  if (RESERVED_KEYS.has(deviceId)) return false;
  return deviceId === LOCAL_DEVICE_ID || DEVICE_ID_PATTERN.test(deviceId);
}

/**
 * 归一化 itemId 白名单参数：undefined/null 表示不限（调用方自行保证）；数组/Set 逐项校验。
 * @param {Iterable<string> | null | undefined} ticketIds
 * @returns {Set<string> | null}
 */
function normalizeTicketIds(ticketIds) {
  if (ticketIds === undefined || ticketIds === null) return null;
  if (!Array.isArray(ticketIds) && !(ticketIds instanceof Set)) {
    throw new TypeError('ticketIds must be an array or Set');
  }
  /** @type {Set<string>} */
  const set = new Set();
  for (const id of ticketIds) {
    if (!validItemKey(id)) throw new TypeError('ticketIds entries must be non-empty strings');
    set.add(/** @type {string} */ (id));
  }
  return set;
}

/** @returns {{ devices: Record<string, any> }} 空账本（新对象）。 */
export function emptyEconomy() {
  return { devices: {} };
}

/**
 * 宽松清洗 bought/used 映射：保留合法 itemId 与非负安全整数，丢弃其余与 0 值。
 * @param {unknown} raw
 * @param {Set<string> | null} ticketSet
 * @returns {Record<string, number>}
 */
function sanitizeCounts(raw, ticketSet) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [itemId, count] of Object.entries(/** @type {Record<string, any>} */ (raw))) {
    if (!validItemKey(itemId)) continue;
    if (ticketSet !== null && !ticketSet.has(itemId)) continue;
    if (!isSafeNonNegInt(count) || count === 0) continue;
    out[itemId] = /** @type {number} */ (count);
  }
  return out;
}

/**
 * 宽松清洗账本：非法结构/设备/数值/物品项一律丢弃，只保留白名单字段与合法值；不改入参。
 * @param {unknown} raw
 * @param {Iterable<string> | null} [ticketIds] 可选 itemId 白名单（不传则不按清单过滤）
 * @returns {{ devices: Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }> }}
 */
export function sanitizeEconomy(raw, ticketIds) {
  const ticketSet = normalizeTicketIds(ticketIds);
  /** @type {Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }>} */
  const devices = {};
  if (!isPlainObject(raw)) return { devices };
  const rawDevices = /** @type {Record<string, any>} */ (raw).devices;
  if (!isPlainObject(rawDevices)) return { devices };
  for (const [deviceId, entry] of Object.entries(/** @type {Record<string, any>} */ (rawDevices))) {
    if (!isValidDeviceId(deviceId) || !isPlainObject(entry)) continue;
    const record = /** @type {Record<string, any>} */ (entry);
    const gain = isSafeNonNegInt(record.gain) ? record.gain : 0;
    const spend = isSafeNonNegInt(record.spend) ? record.spend : 0;
    const bought = sanitizeCounts(record.bought, ticketSet);
    const used = sanitizeCounts(record.used, ticketSet);
    if (gain === 0 && spend === 0 && Object.keys(bought).length === 0 && Object.keys(used).length === 0) continue;
    devices[deviceId] = { gain, spend, bought, used };
  }
  return { devices };
}

/**
 * 严格校验并规范化账本：非法设备/数值/物品项（不在白名单）抛错；0 值条目输出省略；不改入参。
 * @param {unknown} input
 * @param {Iterable<string> | null} [ticketIds]
 * @returns {{ devices: Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }> }}
 */
export function normalizeEconomy(input, ticketIds) {
  if (!isPlainObject(input)) throw new TypeError('profile.economy must be an object');
  const ticketSet = normalizeTicketIds(ticketIds);
  const record = /** @type {Record<string, any>} */ (input);
  if (!isPlainObject(record.devices)) throw new TypeError('profile.economy.devices must be an object');
  /** @type {Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }>} */
  const devices = {};
  for (const [deviceId, entry] of Object.entries(/** @type {Record<string, any>} */ (record.devices))) {
    if (!isValidDeviceId(deviceId)) {
      throw new RangeError(`profile.economy.devices.${deviceId} deviceId is invalid`);
    }
    if (!isPlainObject(entry)) throw new TypeError(`profile.economy.devices.${deviceId} must be an object`);
    const item = /** @type {Record<string, any>} */ (entry);
    const gain = item.gain === undefined ? 0 : item.gain;
    const spend = item.spend === undefined ? 0 : item.spend;
    if (!isSafeNonNegInt(gain)) {
      throw new TypeError(`profile.economy.devices.${deviceId}.gain must be a non-negative safe integer`);
    }
    if (!isSafeNonNegInt(spend)) {
      throw new TypeError(`profile.economy.devices.${deviceId}.spend must be a non-negative safe integer`);
    }
    /** @type {Record<string, number>} */
    const bought = {};
    /** @type {Record<string, number>} */
    const used = {};
    for (const field of /** @type {const} */ (['bought', 'used'])) {
      const rawMap = item[field];
      if (rawMap === undefined) continue;
      if (!isPlainObject(rawMap)) {
        throw new TypeError(`profile.economy.devices.${deviceId}.${field} must be an object`);
      }
      for (const [itemId, count] of Object.entries(/** @type {Record<string, any>} */ (rawMap))) {
        if (!validItemKey(itemId) || (ticketSet !== null && !ticketSet.has(itemId))) {
          throw new RangeError(`profile.economy.devices.${deviceId}.${field}.${itemId} is not an allowed shop item id`);
        }
        if (!isSafeNonNegInt(count)) {
          throw new TypeError(`profile.economy.devices.${deviceId}.${field}.${itemId} must be a non-negative safe integer`);
        }
        if (count > 0) (field === 'bought' ? bought : used)[itemId] = /** @type {number} */ (count);
      }
    }
    if (gain === 0 && spend === 0 && Object.keys(bought).length === 0 && Object.keys(used).length === 0) continue;
    devices[deviceId] = { gain, spend, bought, used };
  }
  return { devices };
}

/**
 * 星尘余额 = max(0, Σ_devices(gain − spend))；坏数据按 0 容错。
 * @param {unknown} economy
 * @returns {number}
 */
export function stardustBalance(economy) {
  if (!isPlainObject(economy)) return 0;
  const devices = /** @type {Record<string, any>} */ (economy).devices;
  if (!isPlainObject(devices)) return 0;
  let total = 0;
  for (const [deviceId, entry] of Object.entries(/** @type {Record<string, any>} */ (devices))) {
    if (!isValidDeviceId(deviceId) || !isPlainObject(entry)) continue;
    const record = /** @type {Record<string, any>} */ (entry);
    const gain = isSafeNonNegInt(record.gain) ? record.gain : 0;
    const spend = isSafeNonNegInt(record.spend) ? record.spend : 0;
    total += gain - spend;
  }
  return Math.min(MAX, Math.max(0, total));
}

/**
 * 某消耗券库存 = max(0, Σ_devices(bought[itemId] − used[itemId]))；坏数据按 0 容错。
 * @param {unknown} economy
 * @param {string} itemId
 * @returns {number}
 */
export function itemCount(economy, itemId) {
  if (!isPlainObject(economy) || !validItemKey(itemId)) return 0;
  const devices = /** @type {Record<string, any>} */ (economy).devices;
  if (!isPlainObject(devices)) return 0;
  let total = 0;
  for (const [deviceId, entry] of Object.entries(/** @type {Record<string, any>} */ (devices))) {
    if (!isValidDeviceId(deviceId) || !isPlainObject(entry)) continue;
    const record = /** @type {Record<string, any>} */ (entry);
    const boughtMap = isPlainObject(record.bought) ? record.bought : {};
    const usedMap = isPlainObject(record.used) ? record.used : {};
    const bought = Object.hasOwn(boughtMap, itemId) && isSafeNonNegInt(boughtMap[itemId]) ? boughtMap[itemId] : 0;
    const used = Object.hasOwn(usedMap, itemId) && isSafeNonNegInt(usedMap[itemId]) ? usedMap[itemId] : 0;
    total += bought - used;
  }
  return Math.min(MAX, Math.max(0, total));
}

/**
 * 永久商品跨设备累计购买次数（只数 bought，不减 used）；坏数据按 0 容错。
 * @param {unknown} economy
 * @param {string} itemId
 * @returns {number}
 */
export function purchasedCount(economy, itemId) {
  if (!isPlainObject(economy) || !validItemKey(itemId)) return 0;
  const devices = /** @type {Record<string, any>} */ (economy).devices;
  if (!isPlainObject(devices)) return 0;
  let total = 0;
  for (const [deviceId, entry] of Object.entries(/** @type {Record<string, any>} */ (devices))) {
    if (!isValidDeviceId(deviceId) || !isPlainObject(entry)) continue;
    const record = /** @type {Record<string, any>} */ (entry);
    const boughtMap = isPlainObject(record.bought) ? record.bought : {};
    if (Object.hasOwn(boughtMap, itemId) && isSafeNonNegInt(boughtMap[itemId])) total += boughtMap[itemId];
  }
  return Math.min(MAX, total);
}

/**
 * 是否已拥有某件永久商品（任一设备买过即拥有；同设备旧快照合并取 max 不会回滚）。
 * @param {unknown} economy
 * @param {string} itemId
 * @returns {boolean}
 */
export function ownsItem(economy, itemId) {
  return purchasedCount(economy, itemId) > 0;
}

/**
 * 复制账本并取出某设备的可变工作副本；入参经 sanitizeEconomy 清洗。
 * @param {unknown} economy
 * @param {string} deviceId
 * @param {Iterable<string> | null} ticketIds
 */
function cloneForDevice(economy, deviceId, ticketIds) {
  const clean = sanitizeEconomy(economy, ticketIds);
  /** @type {Record<string, any>} */
  const devices = {};
  for (const [key, entry] of Object.entries(clean.devices)) {
    devices[key] = {
      gain: entry.gain,
      spend: entry.spend,
      bought: { ...entry.bought },
      used: { ...entry.used },
    };
  }
  if (!devices[deviceId]) devices[deviceId] = { gain: 0, spend: 0, bought: {}, used: {} };
  return { devices, device: devices[deviceId] };
}

/** @param {unknown} deviceId */
function assertDeviceId(deviceId) {
  if (!isValidDeviceId(deviceId)) {
    throw new RangeError('deviceId must match ^[a-z0-9]{8,16}$');
  }
  return /** @type {string} */ (deviceId);
}

/**
 * 记录获得星尘（amount 正整数）：只递增本设备 gain，不改入参。
 * @param {unknown} economy
 * @param {string} deviceId
 * @param {number} amount
 */
export function recordGain(economy, deviceId, amount) {
  const id = assertDeviceId(deviceId);
  if (!isSafePosInt(amount)) throw new RangeError('amount must be a positive safe integer');
  const cloned = cloneForDevice(economy, id, undefined);
  const device = cloned.device;
  const next = device.gain + amount;
  if (!Number.isSafeInteger(next)) throw new RangeError('gain exceeds safe integer range');
  device.gain = next;
  return sanitizeEconomy({ devices: cloned.devices });
}

/**
 * 记录购买（消耗券或永久商品）：余额不足抛错；spend += price、bought[itemId] += 1；不改入参。
 * 永久商品「只能买一次」由调用方（商店 UI 与购买流程）先检查 ownsItem 拦截。
 * @param {unknown} economy
 * @param {string} deviceId
 * @param {string} itemId
 * @param {number} price
 * @param {Iterable<string> | null} [ticketIds]
 */
export function recordPurchase(economy, deviceId, itemId, price, ticketIds) {
  const id = assertDeviceId(deviceId);
  const ticketSet = normalizeTicketIds(ticketIds);
  if (!validItemKey(itemId) || (ticketSet !== null && !ticketSet.has(itemId))) {
    throw new RangeError('itemId is not an allowed shop item id');
  }
  if (!isSafePosInt(price)) throw new RangeError('price must be a positive safe integer');
  if (stardustBalance(economy) < price) throw new RangeError('insufficient stardust');
  const cloned = cloneForDevice(economy, id, ticketSet);
  const clean = { devices: cloned.devices };
  const device = cloned.device;
  const nextSpend = device.spend + price;
  if (!Number.isSafeInteger(nextSpend)) throw new RangeError('spend exceeds safe integer range');
  const nextBought = (device.bought[itemId] || 0) + 1;
  if (!Number.isSafeInteger(nextBought)) throw new RangeError('bought exceeds safe integer range');
  device.spend = nextSpend;
  device.bought[itemId] = nextBought;
  return sanitizeEconomy(clean, ticketSet);
}

/**
 * 记录使用消耗券：库存为 0 抛错；used[itemId] += 1；不改入参。
 * @param {unknown} economy
 * @param {string} deviceId
 * @param {string} itemId
 * @param {Iterable<string> | null} [ticketIds]
 */
export function recordUse(economy, deviceId, itemId, ticketIds) {
  const id = assertDeviceId(deviceId);
  const ticketSet = normalizeTicketIds(ticketIds);
  if (!validItemKey(itemId) || (ticketSet !== null && !ticketSet.has(itemId))) {
    throw new RangeError('itemId is not an allowed shop item id');
  }
  if (itemCount(economy, itemId) < 1) throw new RangeError('no item in stock');
  const cloned = cloneForDevice(economy, id, ticketSet);
  const clean = { devices: cloned.devices };
  const device = cloned.device;
  const nextUsed = (device.used[itemId] || 0) + 1;
  if (!Number.isSafeInteger(nextUsed)) throw new RangeError('used exceeds safe integer range');
  device.used[itemId] = nextUsed;
  return sanitizeEconomy(clean, ticketSet);
}

/**
 * 合并两份账本：设备 key 并集；同设备 gain/spend 取 max、bought/used 逐 itemId 取 max；跨设备求和由派生函数负责。
 * 同设备已花星尘 / 已用券不会被旧快照合并复活；输出合法清洗后的新对象，不改入参。
 * @param {unknown} a
 * @param {unknown} b
 * @param {Iterable<string> | null} [ticketIds]
 */
export function mergeEconomy(a, b, ticketIds) {
  const ticketSet = normalizeTicketIds(ticketIds);
  const left = sanitizeEconomy(a, ticketSet);
  const right = sanitizeEconomy(b, ticketSet);
  /** @type {Record<string, { gain: number, spend: number, bought: Record<string, number>, used: Record<string, number> }>} */
  const devices = {};
  const ids = new Set([...Object.keys(left.devices), ...Object.keys(right.devices)]);
  for (const deviceId of ids) {
    const l = left.devices[deviceId];
    const r = right.devices[deviceId];
    const la = l || { gain: 0, spend: 0, bought: {}, used: {} };
    const rb = r || { gain: 0, spend: 0, bought: {}, used: {} };
    /** @type {Record<string, number>} */
    const bought = {};
    /** @type {Record<string, number>} */
    const used = {};
    for (const itemId of new Set([...Object.keys(la.bought), ...Object.keys(rb.bought)])) {
      bought[itemId] = Math.max(la.bought[itemId] || 0, rb.bought[itemId] || 0);
    }
    for (const itemId of new Set([...Object.keys(la.used), ...Object.keys(rb.used)])) {
      used[itemId] = Math.max(la.used[itemId] || 0, rb.used[itemId] || 0);
    }
    devices[deviceId] = {
      gain: Math.max(la.gain, rb.gain),
      spend: Math.max(la.spend, rb.spend),
      bought,
      used,
    };
  }
  return sanitizeEconomy({ devices }, ticketSet);
}
