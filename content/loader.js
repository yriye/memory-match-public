/**
 * 内容清单加载器：纯校验 + 装配，无 DOM / Node 依赖（浏览器与 Node 共用）。
 * Twemoji 系列沿用 CC-BY 4.0，署名注释随内容保留在 series.json 的
 * license / attribution 字段：Twemoji (CC-BY 4.0) https://github.com/jdecked/twemoji
 * 内置图标/剪影沿用 Game-icons.net CC BY 3.0：https://game-icons.net
 * 背景音乐商品图标 guitar/zap 沿用 Lucide Icons（ISC，© Lucide Contributors）：https://lucide.dev
 * 作者：Lorc, Delapouite, Badges, Sbed, Caro Asercion
 * 黄道十二宫牌面/通用牌背/十二宫专属牌背的星座徽记：Game-icons.net「Aries…Pisces」by Delapouite, CC BY 3.0
 * 十二生肖牌面图案：Microsoft Fluent Emoji Flat（MIT，© Microsoft Corporation）
 * 吉羊牌背羊剪影：Game-icons.net「Ram profile」by Delapouite, CC BY 3.0
 * 朝代字形沿用 hanzi-glyphs（CC0-1.0 / OFL-1.1）：https://github.com/zhouyongh/hanzi-glyphs
 * 麻将牌面沿用 FluffyStuff/riichi-mahjong-tiles（公有领域 CC0-1.0）：https://github.com/FluffyStuff/riichi-mahjong-tiles
 */

import { SCORING } from '../core/rules.js';
import { starThresholds, theoreticalMaxScore } from '../core/levels.js';
import { ACHIEVEMENT_METRICS, CHAPTER_STARS_METRIC_PREFIX, COMPARISON_OPS } from '../core/progression.js';

/** 系列图案类型：Twemoji 图标 / 内置图标 / 程序生成抽象几何 / 剪影。 */
export const SERIES_KINDS = Object.freeze(['twemoji', 'icon', 'abstract', 'silhouette']);

/** 变体规则类型（暗影 = memorize；迷雾 = fog；镜像 = mirror；洗牌 = shuffle）。 */
export const VARIANT_RULES = Object.freeze(['memorize', 'fog', 'mirror', 'shuffle']);

/** 清单文件表（content/ 下十份 JSON；freebies.json 与 sets.json 可选，缺失按空列表）。 */
export const MANIFEST_FILES = Object.freeze({
  difficulties: 'difficulties.json',
  series: 'series.json',
  backs: 'backs.json',
  styles: 'styles.json',
  variants: 'variants.json',
  levels: 'levels.json',
  achievements: 'achievements.json',
  shop: 'shop.json',
  freebies: 'freebies.json',
  sets: 'sets.json',
});

/** 星尘商店商品类别。 */
export const SHOP_CATEGORIES = Object.freeze(['back', 'bgm', 'series', 'skin', 'ticket']);
/** 可参与限时免费的商店商品类别（消耗券、明亮皮肤不参与）。 */
const FREEBIE_CATEGORIES = Object.freeze(['back', 'bgm', 'series']);
const FREEBIE_FIELDS = Object.freeze(['itemId', 'from', 'to']);
const SET_FIELDS = Object.freeze(['series', 'back', 'bgm']);
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const SHOP_FIELDS = Object.freeze(['id', 'name', 'category', 'effect', 'target', 'icon', 'price', 'description', 'requireLevel', 'available']);
const SHOP_TICKET_EFFECTS = Object.freeze(['variation', 'trial']);

/** 本机成就家族（成就墙按此顺序分组展示）。 */
export const ACHIEVEMENT_FAMILIES = Object.freeze(['起步', '手感', '探索', '星图', '节令']);

const ACHIEVEMENT_FIELDS = Object.freeze([
  'id', 'family', 'name', 'description', 'hint', 'icon', 'condition', 'stardustReward', 'hidden',
]);
const CONDITION_LEAF_FIELDS = Object.freeze(['metric', 'op', 'value']);
const CONDITION_MAX_DEPTH = 6;

/** 共享图案资产表（content/ 下抽象几何；图标/剪影按系列拆到 art/<系列>.json）。 */
export const ART_FILES = Object.freeze({
  abstract: 'abstract-art.json',
});
export const SERIES_ART_DIR = 'art';

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** @param {string} message */
function invalid(message) {
  throw new Error(`invalid manifest: ${message}`);
}

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/** @param {unknown} value @param {string} path */
function readObject(value, path) {
  if (!isPlainObject(value)) invalid(`${path} must be an object`);
  if (Object.keys(/** @type {object} */ (value)).length === 0) invalid(`${path} must not be empty`);
  return /** @type {Record<string, any>} */ (value);
}

/** @param {unknown} value @param {string} path */
function readString(value, path) {
  if (typeof value !== 'string') invalid(`${path} must be a string`);
  return value;
}

/** @param {unknown} value @param {string} path */
function readNonEmptyString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') invalid(`${path} must be a non-empty string`);
  return value;
}

/** @param {unknown} value @param {string} path */
function readColor(value, path) {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) invalid(`${path} must be a hex color`);
  return value;
}

/** @param {string} key @param {string} path */
function readKey(key, path) {
  if (RESERVED_KEYS.has(key)) invalid(`${path} key "${key}" is reserved`);
  return readNonEmptyString(key, `${path} key`);
}

/** @param {unknown} value @param {string} path */
function readEntityKey(value, path) {
  const key = readNonEmptyString(value, path);
  if (RESERVED_KEYS.has(key)) invalid(`${path} "${key}" is reserved`);
  return key;
}

/** @param {unknown} value @param {string} path */
function readItems(value, path) {
  if (!Array.isArray(value) || value.length === 0) invalid(`${path} must be a non-empty array`);
  const seen = new Set();
  for (const [index, item] of value.entries()) {
    readNonEmptyString(item, `${path}[${index}]`);
    if (seen.has(item)) invalid(`${path} contains duplicate item "${item}"`);
    seen.add(item);
  }
  return Object.freeze([...value]);
}

/**
 * 读取可选的卡牌外观标记：出现时只能是字符串 "pixel"（古典外观缺省不写）。
 * @param {Record<string, any>} entry
 * @param {string} path
 */
function readCardFrame(entry, path) {
  if (entry.cardFrame === undefined) return undefined;
  if (entry.cardFrame !== 'pixel') invalid(`${path}.cardFrame must be "pixel"`);
  return entry.cardFrame;
}

/**
 * 读取可选的星图解锁关卡 key（必须为现行关卡 key，由 parseManifests 在解析 levels 后校验）。
 * @param {Record<string, any>} entry
 * @param {string} path
 */
function readUnlockLevel(entry, path) {
  if (Object.hasOwn(entry, 'unlockStardust')) invalid(`${path}.unlockStardust is not supported; use unlockLevel`);
  if (entry.unlockLevel === undefined) return undefined;
  return readNonEmptyString(entry.unlockLevel, `${path}.unlockLevel`);
}

/**
 * 校验星尘商店商品清单：id 唯一且不与现有内容 key 冲突、类别合法、
 * ticket 必须有合法 effect 而非 ticket 不得有 effect、价格正整数、
 * requireLevel 为现行关卡 key 或 null、available 布尔。
 * @param {unknown} raw
 * @param {{ series: Record<string, any>, backs: Record<string, any>, variants: Record<string, any>, difficulties: Record<string, any>, levels: ReturnType<typeof parseLevels> }} context
 */
function parseShop(raw, context) {
  if (!Array.isArray(raw) || raw.length === 0) invalid('shop must be a non-empty array');
  const levelKeys = new Set(context.levels.levels.map((level) => level.key));
  const contentKeys = new Set([
    ...Object.keys(context.series),
    ...Object.keys(context.backs),
    ...Object.keys(context.variants),
    ...Object.keys(context.difficulties),
    ...levelKeys,
    ...context.levels.milestones.map((milestone) => milestone.rewardBack).filter(Boolean),
  ]);
  const ids = new Set();
  const targets = new Set();
  const items = [];
  for (const [index, value] of raw.entries()) {
    const path = `shop[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!SHOP_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
    }
    const id = readEntityKey(entry.id, `${path}.id`);
    if (ids.has(id)) invalid(`${path}.id duplicate "${id}"`);
    if (contentKeys.has(id)) invalid(`${path}.id "${id}" conflicts with existing content key`);
    ids.add(id);
    const name = readNonEmptyString(entry.name, `${path}.name`);
    if (!SHOP_CATEGORIES.includes(entry.category)) {
      invalid(`${path}.category must be one of ${SHOP_CATEGORIES.join(', ')}`);
    }
    let effect;
    if (entry.category === 'ticket') {
      if (!Object.hasOwn(entry, 'effect')) invalid(`${path}.effect is required for ticket`);
      if (!SHOP_TICKET_EFFECTS.includes(entry.effect)) {
        invalid(`${path}.effect must be one of ${SHOP_TICKET_EFFECTS.join(', ')}`);
      }
      effect = entry.effect;
    } else if (Object.hasOwn(entry, 'effect')) {
      invalid(`${path}.effect is only allowed for ticket`);
    }
    const icon = readNonEmptyString(entry.icon, `${path}.icon`);
    const description = readNonEmptyString(entry.description, `${path}.description`);
    if (!Number.isInteger(entry.price) || entry.price <= 0) invalid(`${path}.price must be a positive integer`);
    if (!Object.hasOwn(entry, 'requireLevel')) invalid(`${path}.requireLevel is required`);
    let requireLevel = null;
    if (entry.requireLevel !== null) {
      if (typeof entry.requireLevel !== 'string' || !levelKeys.has(entry.requireLevel)) {
        invalid(`${path}.requireLevel references unknown level "${String(entry.requireLevel)}"`);
      }
      requireLevel = entry.requireLevel;
    }
    if (typeof entry.available !== 'boolean') invalid(`${path}.available must be a boolean`);
    let target;
    if (entry.category === 'series' || entry.category === 'back') {
      if (Object.hasOwn(entry, 'target')) {
        target = readNonEmptyString(entry.target, `${path}.target`);
        const table = entry.category === 'series' ? context.series : context.backs;
        if (!Object.hasOwn(table, target)) {
          invalid(`${path}.target references unknown ${entry.category} "${target}"`);
        }
        if (targets.has(target)) invalid(`${path}.target duplicate "${target}"`);
        targets.add(target);
      } else if (entry.available) {
        invalid(`${path}.target is required for available ${entry.category}`);
      }
    } else if (Object.hasOwn(entry, 'target')) {
      invalid(`${path}.target is only allowed for series or back`);
    }
    items.push(Object.freeze({
      id,
      name,
      category: entry.category,
      ...(effect ? { effect } : {}),
      ...(target ? { target } : {}),
      icon,
      price: entry.price,
      description,
      requireLevel,
      available: entry.available,
    }));
  }
  return Object.freeze(items);
}

/** @param {unknown} value @param {string} path */
function readIsoTime(value, path) {
  if (typeof value !== 'string') invalid(`${path} must be an ISO 8601 time string`);
  const match = ISO_TIME.exec(value);
  if (!match) invalid(`${path} must be an ISO 8601 time string`);
  const [, year, month, day, hour, minute, second, zone] = match;
  const [y, mo, d, h, mi, s] = [year, month, day, hour, minute, second].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) {
    invalid(`${path} must be an ISO 8601 time string`);
  }
  if (zone !== 'Z') {
    const zoneHour = Number(zone.slice(1, 3));
    const zoneMinute = Number(zone.slice(4, 6));
    if (zoneHour > 23 || zoneMinute > 59) invalid(`${path} must be an ISO 8601 time string`);
  }
  const calendar = new Date(0);
  calendar.setUTCFullYear(y, mo - 1, d);
  calendar.setUTCHours(0, 0, 0, 0);
  if (calendar.getUTCFullYear() !== y || calendar.getUTCMonth() !== mo - 1 || calendar.getUTCDate() !== d) {
    invalid(`${path} must be an ISO 8601 time string`);
  }
  if (!Number.isFinite(Date.parse(value))) invalid(`${path} must be an ISO 8601 time string`);
  return value;
}

/**
 * 校验限时免费清单：条目对象字段齐全、itemId 为 shop 中 series/back/bgm 商品、
 * from/to 合法 ISO 时间且 from < to；文件缺省（undefined）按空列表。
 * @param {unknown} raw
 * @param {readonly { id: string, category: string }[]} shop
 */
function parseFreebies(raw, shop) {
  if (raw === undefined) return Object.freeze([]);
  if (!Array.isArray(raw)) invalid('freebies must be an array');
  const shopById = new Map(shop.map((item) => [item.id, item]));
  const entries = [];
  for (const [index, value] of raw.entries()) {
    const path = `freebies[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!FREEBIE_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
    }
    const itemId = readEntityKey(entry.itemId, `${path}.itemId`);
    const good = shopById.get(itemId);
    if (!good) invalid(`${path}.itemId references unknown shop item "${itemId}"`);
    if (!FREEBIE_CATEGORIES.includes(good.category)) {
      invalid(`${path}.itemId "${itemId}" category "${good.category}" is not eligible for freebies`);
    }
    const from = readIsoTime(entry.from, `${path}.from`);
    const to = readIsoTime(entry.to, `${path}.to`);
    if (!(Date.parse(from) < Date.parse(to))) invalid(`${path}.from must be before to`);
    entries.push(Object.freeze({ itemId, from, to }));
  }
  return Object.freeze(entries);
}

/**
 * 校验配套组合清单：条目为对象、series 为 shop 中 series 商品、可选 back/bgm 类别匹配、
 * 每条至少有一个 back 或 bgm；文件缺省（undefined）按空列表；同系列多条全部保留。
 * @param {unknown} raw
 * @param {readonly { id: string, category: string }[]} shop
 */
function parseSets(raw, shop) {
  if (raw === undefined) return Object.freeze([]);
  if (!Array.isArray(raw)) invalid('sets must be an array');
  const shopById = new Map(shop.map((item) => [item.id, item]));
  const entries = [];
  for (const [index, value] of raw.entries()) {
    const path = `sets[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!SET_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
    }
    const resolveRef = (/** @type {'series' | 'back' | 'bgm'} */ field) => {
      const id = readEntityKey(entry[field], `${path}.${field}`);
      const good = shopById.get(id);
      if (!good) invalid(`${path}.${field} references unknown shop item "${id}"`);
      if (good.category !== field) {
        invalid(`${path}.${field} "${id}" category "${good.category}" must be "${field}"`);
      }
      return id;
    };
    const series = resolveRef('series');
    let back;
    let bgm;
    if (Object.hasOwn(entry, 'back')) back = resolveRef('back');
    if (Object.hasOwn(entry, 'bgm')) bgm = resolveRef('bgm');
    if (!back && !bgm) invalid(`${path} must contain at least one of back or bgm`);
    entries.push(Object.freeze({ series, ...(back ? { back } : {}), ...(bgm ? { bgm } : {}) }));
  }
  return Object.freeze(entries);
}

/**
 * 校验十份清单并返回冻结的规范化对象；任何字段缺失/数值越界/引用悬空都抛错。
 * @param {unknown} raw
 */
export function parseManifests(raw) {
  readObject(raw, 'manifest');
  const manifest = /** @type {Record<string, any>} */ (raw);
  const rawDifficulties = readObject(manifest.difficulties, 'difficulties');
  const rawSeries = readObject(manifest.series, 'series');
  const rawBacks = readObject(manifest.backs, 'backs');
  const rawStyles = readObject(manifest.styles, 'styles');

  /** @type {Record<string, Readonly<{ label: string, unlockLevel?: string, pairs: number, cols: number, memorize: number, round: number }>>} */
  const difficulties = {};
  for (const [key, value] of Object.entries(rawDifficulties)) {
    readKey(key, 'difficulties');
    const path = `difficulties.${key}`;
    const entry = readObject(value, path);
    const label = readNonEmptyString(entry.label, `${path}.label`);
    const unlockLevel = readUnlockLevel(entry, path);
    if (!Number.isInteger(entry.pairs) || entry.pairs < 1) invalid(`${path}.pairs must be an integer >= 1`);
    if (!Number.isInteger(entry.cols) || entry.cols < 1) invalid(`${path}.cols must be an integer >= 1`);
    if (!Number.isFinite(entry.memorize) || entry.memorize < 0) invalid(`${path}.memorize must be a number >= 0`);
    if (!Number.isFinite(entry.round) || entry.round <= 0) invalid(`${path}.round must be a number > 0`);
    difficulties[key] = Object.freeze({
      label,
      ...(unlockLevel ? { unlockLevel } : {}),
      pairs: entry.pairs,
      cols: entry.cols,
      memorize: entry.memorize,
      round: entry.round,
    });
  }

  /** @type {Record<string, any>} */
  const series = {};
  for (const [key, value] of Object.entries(rawSeries)) {
    readKey(key, 'series');
    const path = `series.${key}`;
    const entry = readObject(value, path);
    const name = readNonEmptyString(entry.name, `${path}.name`);
    const cardFrame = readCardFrame(entry, path);
    const unlockLevel = readUnlockLevel(entry, path);
    const accent = readColor(entry.accent, `${path}.accent`);
    if (!SERIES_KINDS.includes(entry.kind)) {
      invalid(`${path}.kind must be one of ${SERIES_KINDS.join(', ')}`);
    }
    const kind = entry.kind;
    const bgRaw = readObject(entry.bg, `${path}.bg`);
    const bg = Object.freeze({
      from: readColor(bgRaw.from, `${path}.bg.from`),
      to: readColor(bgRaw.to, `${path}.bg.to`),
    });
    /** @type {Record<string, any>} */
    const normalized = { name, ...(cardFrame ? { cardFrame } : {}), ...(unlockLevel ? { unlockLevel } : {}), accent, kind };
    if (kind !== 'abstract' || entry.items !== undefined) {
      normalized.items = readItems(entry.items, `${path}.items`);
    }
    normalized.bg = bg;
    if (entry.border !== undefined) normalized.border = readColor(entry.border, `${path}.border`);
    if (entry.itemBg !== undefined) {
      const rawItemBg = readObject(entry.itemBg, `${path}.itemBg`);
      const itemBg = {};
      for (const [itemKey, pair] of Object.entries(rawItemBg)) {
        if (!normalized.items || !normalized.items.includes(itemKey)) {
          invalid(`${path}.itemBg.${itemKey} must reference an item`);
        }
        if (!Array.isArray(pair) || pair.length !== 2) invalid(`${path}.itemBg.${itemKey} must be [from, to]`);
        itemBg[itemKey] = Object.freeze([
          readColor(pair[0], `${path}.itemBg.${itemKey}[0]`),
          readColor(pair[1], `${path}.itemBg.${itemKey}[1]`),
        ]);
      }
      normalized.itemBg = Object.freeze(itemBg);
    }
    if (entry.itemNotes !== undefined) {
      const rawNotes = readObject(entry.itemNotes, `${path}.itemNotes`);
      const itemNotes = {};
      for (const [itemKey, note] of Object.entries(rawNotes)) {
        if (!normalized.items || !normalized.items.includes(itemKey)) {
          invalid(`${path}.itemNotes.${itemKey} must reference an item`);
        }
        itemNotes[itemKey] = readNonEmptyString(note, `${path}.itemNotes.${itemKey}`);
      }
      normalized.itemNotes = Object.freeze(itemNotes);
    }
    if (kind === 'twemoji') {
      if (entry.license !== 'CC-BY 4.0') invalid(`${path}.license must be "CC-BY 4.0" for twemoji series`);
      normalized.license = entry.license;
      normalized.attribution = readNonEmptyString(entry.attribution, `${path}.attribution`);
    }
    series[key] = Object.freeze(normalized);
  }

  /** @type {Record<string, Readonly<{ name: string, cardFrame?: string, unlockZodiac?: number, svg: string }>>} */
  const backs = {};
  const zodiacBackOwners = new Map();
  for (const [key, value] of Object.entries(rawBacks)) {
    readKey(key, 'backs');
    const path = `backs.${key}`;
    const entry = readObject(value, path);
    const name = readNonEmptyString(entry.name, `${path}.name`);
    const cardFrame = readCardFrame(entry, path);
    const svg = readNonEmptyString(entry.svg, `${path}.svg`);
    if (!/^<svg[\s>]/.test(svg) || !svg.trimEnd().endsWith('</svg>') || /<script/i.test(svg)) {
      invalid(`${path}.svg must be a single inline <svg> document`);
    }
    let unlockZodiac;
    if (Object.hasOwn(entry, 'unlockZodiac')) {
      if (!Number.isInteger(entry.unlockZodiac) || entry.unlockZodiac < 1 || entry.unlockZodiac > 12) {
        invalid(`${path}.unlockZodiac must be an integer 1..12`);
      }
      if (zodiacBackOwners.has(entry.unlockZodiac)) {
        invalid(`${path}.unlockZodiac duplicate ${entry.unlockZodiac} (already used by ${zodiacBackOwners.get(entry.unlockZodiac)})`);
      }
      zodiacBackOwners.set(entry.unlockZodiac, key);
      unlockZodiac = entry.unlockZodiac;
    }
    let lightSvg;
    if (Object.hasOwn(entry, 'lightSvg')) {
      lightSvg = readNonEmptyString(entry.lightSvg, `${path}.lightSvg`);
      if (!/^<svg[\s>]/.test(lightSvg) || !lightSvg.trimEnd().endsWith('</svg>') || /<script/i.test(lightSvg)) {
        invalid(`${path}.lightSvg must be a single inline <svg> document`);
      }
    }
    backs[key] = Object.freeze({ name, ...(cardFrame ? { cardFrame } : {}), ...(unlockZodiac !== undefined ? { unlockZodiac } : {}), ...(lightSvg ? { lightSvg } : {}), svg });
  }

  /** @type {Record<string, Readonly<{ name: string, frame: string }>>} */
  const styles = {};
  for (const [key, value] of Object.entries(rawStyles)) {
    readKey(key, 'styles');
    const path = `styles.${key}`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (field !== 'name' && field !== 'frame') invalid(`${path}.${field} is unknown`);
    }
    const name = readNonEmptyString(entry.name, `${path}.name`);
    const frame = readString(entry.frame, `${path}.frame`);
    styles[key] = Object.freeze({ name, frame });
  }

  const rawVariants = readObject(manifest.variants, 'variants');
  /** @type {Record<string, Readonly<{ label: string, unlockLevel?: string, rule: string, params: Readonly<Record<string, any>>, scoring?: Readonly<Record<string, number>> }>>} */
  const variants = {};
  for (const [key, value] of Object.entries(rawVariants)) {
    readKey(key, 'variants');
    if (key === 'classic') invalid('variants.classic is reserved for the classic no-variant option');
    const path = `variants.${key}`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!['label', 'unlockLevel', 'rule', 'params', 'scoring'].includes(field)) invalid(`${path}.${field} is unknown`);
    }
    const label = readNonEmptyString(entry.label, `${path}.label`);
    const unlockLevel = readUnlockLevel(entry, path);
    const rule = readNonEmptyString(entry.rule, `${path}.rule`);
    if (!VARIANT_RULES.includes(rule)) invalid(`${path}.rule must be one of ${VARIANT_RULES.join(', ')}`);
    if (!isPlainObject(entry.params)) invalid(`${path}.params must be an object`);
    const params = /** @type {Record<string, any>} */ (entry.params);
    if (rule === 'memorize') {
      for (const name of Object.keys(params)) {
        if (name !== 'seconds') invalid(`${path}.params.${name} is unknown for rule memorize`);
      }
      if (!Number.isFinite(params.seconds) || params.seconds <= 0) {
        invalid(`${path}.params.seconds must be a number > 0`);
      }
    }
    if (rule === 'fog') {
      for (const name of Object.keys(params)) {
        if (name !== 'hideRatio') invalid(`${path}.params.${name} is unknown for rule fog`);
      }
      if (!Number.isFinite(params.hideRatio) || params.hideRatio <= 0 || params.hideRatio > 1) {
        invalid(`${path}.params.hideRatio must be a number in (0, 1]`);
      }
    }
    if (rule === 'mirror') {
      for (const name of Object.keys(params)) {
        invalid(`${path}.params.${name} is unknown for rule mirror`);
      }
    }
    if (rule === 'shuffle') {
      for (const name of Object.keys(params)) {
        if (name !== 'swap' && name !== 'markSwapped') {
          invalid(`${path}.params.${name} is unknown for rule shuffle`);
        }
      }
      if (params.swap !== 'pairs' && params.swap !== 'cards') {
        invalid(`${path}.params.swap must be one of pairs, cards`);
      }
      if (typeof params.markSwapped !== 'boolean') {
        invalid(`${path}.params.markSwapped must be a boolean`);
      }
    }
    /** @type {Record<string, number> | undefined} */
    let scoring;
    if (entry.scoring !== undefined) {
      if (!isPlainObject(entry.scoring)) invalid(`${path}.scoring must be an object`);
      scoring = {};
      for (const [field, amount] of Object.entries(/** @type {Record<string, unknown>} */ (entry.scoring))) {
        if (!Object.hasOwn(SCORING, field)) invalid(`${path}.scoring.${field} is unknown`);
        if (!Number.isInteger(amount) || /** @type {number} */ (amount) < 0) {
          invalid(`${path}.scoring.${field} must be a non-negative integer`);
        }
        scoring[field] = /** @type {number} */ (amount);
      }
    }
    const normalized = {
      label,
      ...(unlockLevel ? { unlockLevel } : {}),
      rule,
      params: Object.freeze({ ...params }),
      ...(scoring ? { scoring: Object.freeze(scoring) } : {}),
    };
    variants[key] = Object.freeze(normalized);
  }

  const levels = parseLevels(manifest.levels, difficulties, variants);
  const levelKeys = new Set(levels.levels.map((level) => level.key));
  for (const [groupName, group] of [['difficulties', difficulties], ['series', series], ['variants', variants]]) {
    for (const [key, entry] of Object.entries(group)) {
      if (entry.unlockLevel !== undefined && !levelKeys.has(entry.unlockLevel)) {
        invalid(`${groupName}.${key}.unlockLevel references unknown level "${entry.unlockLevel}"`);
      }
    }
  }
  const shop = parseShop(manifest.shop, { series, backs, variants, difficulties, levels });
  const freebies = parseFreebies(manifest.freebies, shop);
  const sets = parseSets(manifest.sets, shop);
  const achievements = parseAchievements(manifest.achievements, { difficulties, series, variants, levels, shop });

  // 里程碑奖励卡背必须是已存在卡背（全量统一卡背池，无风格池归属校验）
  for (const milestone of levels.milestones) {
    if (!milestone.rewardBack) continue;
    if (!Object.hasOwn(backs, milestone.rewardBack)) {
      invalid(`levels.milestones rewardBack "${milestone.rewardBack}" references unknown back`);
    }
  }

  return Object.freeze({
    difficulties: Object.freeze(difficulties),
    series: Object.freeze(series),
    backs: Object.freeze(backs),
    styles: Object.freeze(styles),
    variants: Object.freeze(variants),
    levels,
    achievements,
    shop,
    freebies,
    sets,
  });
}

const CONSTELLATION_FIELDS = Object.freeze(['latin', 'glyph', 'zodiac', 'tagline', 'lines', 'stars', 'figure']);
const CONSTELLATION_STAR_FIELDS = Object.freeze(['id', 'label', 'name', 'ra', 'dec', 'mag', 'x', 'y']);
const FIGURE_FIELDS = Object.freeze(['stars', 'labels', 'cluster']);
const FIGURE_LABEL_FIELDS = Object.freeze(['id', 'dx', 'dy']);
const FIGURE_CLUSTER_FIELDS = Object.freeze(['x', 'y', 'r', 'label']);

/**
 * 解析单颗恒星（关卡星或主星连线图的附加主星）：真实赤经赤纬/星等与固定画布坐标。
 * @param {unknown} value
 * @param {string} starPath
 * @param {Set<string>} starIds
 */
function parseConstellationStar(value, starPath, starIds) {
  const star = readObject(value, starPath);
  for (const field of Object.keys(star)) {
    if (!CONSTELLATION_STAR_FIELDS.includes(field)) invalid(`${starPath}.${field} is unknown`);
  }
  const id = readEntityKey(star.id, `${starPath}.id`);
  if (starIds.has(id)) invalid(`${starPath}.id duplicate "${id}"`);
  starIds.add(id);
  const label = readNonEmptyString(star.label, `${starPath}.label`);
  const name = readNonEmptyString(star.name, `${starPath}.name`);
  if (!Number.isFinite(star.ra) || star.ra < 0 || star.ra >= 360) invalid(`${starPath}.ra must be a number in [0, 360)`);
  if (!Number.isFinite(star.dec) || star.dec < -90 || star.dec > 90) invalid(`${starPath}.dec must be a number in [-90, 90]`);
  if (!Number.isFinite(star.mag)) invalid(`${starPath}.mag must be a finite number`);
  for (const field of ['x', 'y']) {
    if (!Number.isFinite(star[field]) || star[field] < 0 || star[field] > 100) invalid(`${starPath}.${field} must be a number in [0, 100]`);
  }
  return Object.freeze({
    id, label, name, ra: star.ra, dec: star.dec, mag: star.mag,
    x: star.x, y: star.y,
  });
}

/**
 * 解析主星连线图（figshare 35347087 标准）：固定连线图形 + 额外主星 + 主星名标注 + 星团圈。
 * @param {unknown} raw
 * @param {string} path
 * @param {Set<string>} starIds
 */
function parseConstellationFigure(raw, path, starIds) {
  const entry = readObject(raw, path);
  for (const field of Object.keys(entry)) {
    if (!FIGURE_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
  }
  if (!Array.isArray(entry.stars)) invalid(`${path}.stars must be an array`);
  const stars = [];
  for (const [index, value] of entry.stars.entries()) {
    stars.push(parseConstellationStar(value, `${path}.stars[${index}]`, starIds));
  }
  if (!Array.isArray(entry.labels)) invalid(`${path}.labels must be an array`);
  const labels = [];
  for (const [index, value] of entry.labels.entries()) {
    const labelPath = `${path}.labels[${index}]`;
    const label = readObject(value, labelPath);
    for (const field of Object.keys(label)) {
      if (!FIGURE_LABEL_FIELDS.includes(field)) invalid(`${labelPath}.${field} is unknown`);
    }
    if (typeof label.id !== 'string' || !starIds.has(label.id)) invalid(`${labelPath}.id references unknown star "${String(label.id)}"`);
    if (!Number.isFinite(label.dx) || !Number.isFinite(label.dy)) invalid(`${labelPath}.dx/dy must be finite numbers`);
    labels.push(Object.freeze({ id: label.id, dx: label.dx, dy: label.dy }));
  }
  let cluster;
  if (entry.cluster !== undefined) {
    const clusterPath = `${path}.cluster`;
    const value = readObject(entry.cluster, clusterPath);
    for (const field of Object.keys(value)) {
      if (!FIGURE_CLUSTER_FIELDS.includes(field)) invalid(`${clusterPath}.${field} is unknown`);
    }
    for (const field of ['x', 'y', 'r']) {
      if (!Number.isFinite(value[field]) || value[field] < 0 || value[field] > 100) invalid(`${clusterPath}.${field} must be a number in [0, 100]`);
    }
    cluster = Object.freeze({ x: value.x, y: value.y, r: value.r, label: readNonEmptyString(value.label, `${clusterPath}.label`) });
  }
  return Object.freeze({
    stars: Object.freeze(stars),
    labels: Object.freeze(labels),
    ...(cluster ? { cluster } : {}),
  });
}

/**
 * 校验章节星座图数据：真实恒星坐标/星等/星图坐标与标准主星连线（连线引用本宫关卡星或附加主星）。
 * @param {unknown} raw
 * @param {string} path
 */
function parseConstellation(raw, path) {
  const entry = readObject(raw, path);
  for (const field of Object.keys(entry)) {
    if (!CONSTELLATION_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
  }
  const latin = readNonEmptyString(entry.latin, `${path}.latin`);
  const glyph = readNonEmptyString(entry.glyph, `${path}.glyph`);
  if (!Number.isInteger(entry.zodiac) || entry.zodiac < 1 || entry.zodiac > 12) {
    invalid(`${path}.zodiac must be an integer 1..12`);
  }
  const tagline = readNonEmptyString(entry.tagline, `${path}.tagline`);
  if (!Array.isArray(entry.stars) || entry.stars.length === 0) invalid(`${path}.stars must be a non-empty array`);
  const starIds = new Set();
  const stars = [];
  for (const [index, value] of entry.stars.entries()) {
    stars.push(parseConstellationStar(value, `${path}.stars[${index}]`, starIds));
  }
  const figure = parseConstellationFigure(entry.figure, `${path}.figure`, starIds);
  if (!Array.isArray(entry.lines) || entry.lines.length === 0) invalid(`${path}.lines must be a non-empty array`);
  const lineKeys = new Set();
  const lines = [];
  for (const [index, value] of entry.lines.entries()) {
    const linePath = `${path}.lines[${index}]`;
    if (!Array.isArray(value) || value.length !== 2) invalid(`${linePath} must be a pair of star ids`);
    const [a, b] = value;
    if (typeof a !== 'string' || !starIds.has(a)) invalid(`${linePath}[0] references unknown star "${String(a)}"`);
    if (typeof b !== 'string' || !starIds.has(b)) invalid(`${linePath}[1] references unknown star "${String(b)}"`);
    if (a === b) invalid(`${linePath} must connect two different stars`);
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (lineKeys.has(key)) invalid(`${linePath} duplicates line "${key}"`);
    lineKeys.add(key);
    lines.push(Object.freeze([a, b]));
  }
  return Object.freeze({
    latin, glyph, zodiac: entry.zodiac, tagline,
    lines: Object.freeze(lines),
    stars: Object.freeze(stars),
    figure,
  });
}

/**
 * 校验关卡清单（章节/28 关链/里程碑），引用必须落在已解析的难度与变体清单内。
 * 奖励卡背 key 的格式/唯一性在此校验，存在性由 parseManifests 在解析 backs 后校验。
 * @param {unknown} raw
 * @param {Record<string, { pairs: number, cols: number, memorize: number, round: number }>} difficulties
 * @param {Record<string, { rule: string }>} variants
 */
function parseLevels(raw, difficulties, variants) {
  const root = readObject(raw, 'levels');
  for (const field of Object.keys(root)) {
    if (field !== 'chapters' && field !== 'levels' && field !== 'milestones') {
      invalid(`levels.${field} is unknown`);
    }
  }

  if (!Array.isArray(root.chapters) || root.chapters.length === 0) {
    invalid('levels.chapters must be a non-empty array');
  }
  /** @type {Readonly<{ key: string, name: string, order: number }>[]} */
  const chapters = [];
  /** @type {Map<string, number>} */
  const chapterIndexByKey = new Map();
  for (const [index, value] of root.chapters.entries()) {
    const path = `levels.chapters[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (field !== 'key' && field !== 'name' && field !== 'order' && field !== 'constellation') {
        invalid(`${path}.${field} is unknown`);
      }
    }
    const key = readEntityKey(entry.key, `${path}.key`);
    if (chapterIndexByKey.has(key)) invalid(`${path}.key duplicate "${key}"`);
    const name = readNonEmptyString(entry.name, `${path}.name`);
    if (entry.order !== index + 1) invalid(`${path}.order must be ${index + 1} (ordered and continuous)`);
    const constellation = parseConstellation(entry.constellation, `${path}.constellation`);
    chapterIndexByKey.set(key, index);
    chapters.push(Object.freeze({ key, name, order: entry.order, constellation }));
  }

  if (!Array.isArray(root.levels) || root.levels.length === 0) {
    invalid('levels.levels must be a non-empty array');
  }
  /** @type {Readonly<Record<string, any>>[]} */
  const levels = [];
  const levelKeys = new Set();
  const seeds = new Set();
  const chapterCounts = chapters.map(() => 0);
  let chapterCursor = -1;
  let lastOrder = 0;
  for (const [index, value] of root.levels.entries()) {
    const path = `levels.levels[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!['key', 'chapter', 'order', 'name', 'seed', 'difficulty', 'variants', 'tuning', 'star2', 'star3'].includes(field)) {
        invalid(`${path}.${field} is unknown`);
      }
    }
    const key = readEntityKey(entry.key, `${path}.key`);
    if (levelKeys.has(key)) invalid(`${path}.key duplicate "${key}"`);
    levelKeys.add(key);

    const chapterIndex = typeof entry.chapter === 'string' ? chapterIndexByKey.get(entry.chapter) : undefined;
    if (chapterIndex === undefined) {
      invalid(`${path}.chapter references unknown chapter "${String(entry.chapter)}"`);
    }
    if (chapterIndex < chapterCursor) invalid(`${path}.chapter must follow chapter order`);
    if (chapterIndex > chapterCursor) {
      if (chapterIndex !== chapterCursor + 1) {
        invalid(`${path}.chapter must not skip chapter "${chapters[chapterIndex - 1].key}"`);
      }
      chapterCursor = chapterIndex;
      lastOrder = 0;
    }
    if (entry.order !== lastOrder + 1) invalid(`${path}.order must be ${lastOrder + 1} (ordered and continuous)`);
    lastOrder = entry.order;
    chapterCounts[chapterIndex] += 1;

    const name = readNonEmptyString(entry.name, `${path}.name`);
    if (!Number.isFinite(entry.seed)) invalid(`${path}.seed must be a finite number`);
    if (seeds.has(entry.seed)) invalid(`${path}.seed duplicate "${entry.seed}"`);
    seeds.add(entry.seed);

    const difficultyKey = entry.difficulty;
    if (typeof difficultyKey !== 'string' || !Object.hasOwn(difficulties, difficultyKey)) {
      invalid(`${path}.difficulty references unknown difficulty "${String(difficultyKey)}"`);
    }
    const base = difficulties[difficultyKey];

    /** @type {Readonly<{ memorize?: number, round?: number, maxMistakes?: number }> | undefined} */
    let tuning;
    if (entry.tuning !== undefined) {
      const rawTuning = readObject(entry.tuning, `${path}.tuning`);
      for (const field of Object.keys(rawTuning)) {
        if (field !== 'memorize' && field !== 'round' && field !== 'maxMistakes') {
          invalid(`${path}.tuning.${field} is unknown`);
        }
      }
      /** @type {{ memorize?: number, round?: number, maxMistakes?: number }} */
      const normalizedTuning = {};
      if (rawTuning.memorize !== undefined) {
        const memorize = rawTuning.memorize;
        if (!Number.isFinite(memorize) || memorize < 0) invalid(`${path}.tuning.memorize must be a number >= 0`);
        if (memorize > base.memorize) invalid(`${path}.tuning.memorize must not exceed difficulty memorize (${base.memorize})`);
        normalizedTuning.memorize = memorize;
      }
      if (rawTuning.round !== undefined) {
        const round = rawTuning.round;
        if (!Number.isFinite(round) || round <= 0) invalid(`${path}.tuning.round must be a number > 0`);
        if (round > base.round) invalid(`${path}.tuning.round must not exceed difficulty round (${base.round})`);
        normalizedTuning.round = round;
      }
      if (rawTuning.maxMistakes !== undefined) {
        const maxMistakes = rawTuning.maxMistakes;
        if (!Number.isInteger(maxMistakes) || maxMistakes < 1) {
          invalid(`${path}.tuning.maxMistakes must be an integer >= 1`);
        }
        normalizedTuning.maxMistakes = maxMistakes;
      }
      tuning = Object.freeze(normalizedTuning);
    }

    if (!Array.isArray(entry.variants)) invalid(`${path}.variants must be an array`);
    if (entry.variants.length > 2) invalid(`${path}.variants must contain at most 2 variants`);
    const variantKeys = [];
    const usedVariantKeys = new Set();
    const usedRules = new Set();
    for (const [variantIndex, variantKey] of entry.variants.entries()) {
      if (typeof variantKey !== 'string' || !Object.hasOwn(variants, variantKey)) {
        invalid(`${path}.variants[${variantIndex}] references unknown variant "${String(variantKey)}"`);
      }
      if (usedVariantKeys.has(variantKey)) invalid(`${path}.variants contains duplicate variant "${variantKey}"`);
      usedVariantKeys.add(variantKey);
      const rule = variants[variantKey].rule;
      if (usedRules.has(rule)) invalid(`${path}.variants repeats rule "${rule}"`);
      usedRules.add(rule);
      variantKeys.push(variantKey);
    }

    const effectiveRound = tuning && tuning.round !== undefined ? tuning.round : base.round;
    const maxScore = theoreticalMaxScore({ pairs: base.pairs, round: effectiveRound });
    if (!Number.isInteger(entry.star2) || entry.star2 <= 0) invalid(`${path}.star2 must be a positive integer`);
    if (!Number.isInteger(entry.star3) || entry.star3 <= entry.star2) {
      invalid(`${path}.star3 must be an integer greater than star2`);
    }
    if (entry.star3 > maxScore) invalid(`${path}.star3 must not exceed theoretical max score ${maxScore}`);
    const expectedThresholds = starThresholds({ pairs: base.pairs, round: effectiveRound });
    if (entry.star2 !== expectedThresholds.star2) {
      invalid(`${path}.star2 must equal ${expectedThresholds.star2} (full-combo pair score + clear base + ceil(round * 0.25))`);
    }
    if (entry.star3 !== expectedThresholds.star3) {
      invalid(`${path}.star3 must equal ${expectedThresholds.star3} (full-combo pair score + clear base + ceil(round * 0.5))`);
    }

    levels.push(Object.freeze({
      key,
      chapter: entry.chapter,
      order: entry.order,
      name,
      seed: entry.seed,
      difficulty: difficultyKey,
      variants: Object.freeze(variantKeys),
      ...(tuning ? { tuning } : {}),
      star2: entry.star2,
      star3: entry.star3,
    }));
  }
  if (chapterCursor !== chapters.length - 1) {
    invalid(`levels.levels must cover every chapter (missing "${chapters[chapterCursor + 1].key}")`);
  }
  for (const [index, count] of chapterCounts.entries()) {
    const starCount = chapters[index].constellation.stars.length;
    if (starCount !== count) {
      invalid(`levels.chapters[${index}].constellation.stars must contain ${count} stars (one per level, got ${starCount})`);
    }
  }

  if (!Array.isArray(root.milestones) || root.milestones.length === 0) {
    invalid('levels.milestones must be a non-empty array');
  }
  /** @type {Readonly<Record<string, any>>[]} */
  const milestones = [];
  const titleKeys = new Set();
  const titleNames = new Set();
  const rewardBacks = new Set();
  const maxPossibleStars = levels.length * 3;
  let previousStars = 0;
  for (const [index, value] of root.milestones.entries()) {
    const path = `levels.milestones[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!['stars', 'title', 'name', 'text', 'rewardBack'].includes(field)) invalid(`${path}.${field} is unknown`);
    }
    if (!Number.isInteger(entry.stars) || entry.stars <= previousStars) {
      invalid(`${path}.stars must be a positive integer strictly greater than previous milestone`);
    }
    if (entry.stars > maxPossibleStars) invalid(`${path}.stars must not exceed total possible stars ${maxPossibleStars}`);
    previousStars = entry.stars;
    const title = readEntityKey(entry.title, `${path}.title`);
    if (titleKeys.has(title)) invalid(`${path}.title duplicate "${title}"`);
    titleKeys.add(title);
    const name = readNonEmptyString(entry.name, `${path}.name`);
    if (titleNames.has(name)) invalid(`${path}.name duplicate "${name}"`);
    titleNames.add(name);
    const text = readNonEmptyString(entry.text, `${path}.text`);
    /** @type {string | undefined} */
    let rewardBack;
    if (entry.rewardBack !== undefined) {
      rewardBack = readEntityKey(entry.rewardBack, `${path}.rewardBack`);
      if (rewardBacks.has(rewardBack)) invalid(`${path}.rewardBack duplicate "${rewardBack}"`);
      rewardBacks.add(rewardBack);
    }
    milestones.push(Object.freeze({
      stars: entry.stars,
      title,
      name,
      text,
      ...(rewardBack ? { rewardBack } : {}),
    }));
  }

  return Object.freeze({
    chapters: Object.freeze(chapters),
    levels: Object.freeze(levels),
    milestones: Object.freeze(milestones),
  });
}

/**
 * 递归校验成就条件 AST：all / any 组合或 metric + op + value 叶子；不执行脚本、不 eval。
 * @param {unknown} raw
 * @param {string} path
 * @param {{ difficulties: Record<string, any>, series: Record<string, any>, variants: Record<string, any>, chapterLevelCounts: Map<string, number>, dynamicMax: Record<string, number>, depth: number }} context
 */
function parseCondition(raw, path, context) {
  const node = readObject(raw, path);
  if (context.depth > CONDITION_MAX_DEPTH) invalid(`${path} exceeds max condition depth ${CONDITION_MAX_DEPTH}`);
  const keys = Object.keys(node);
  if (Object.hasOwn(node, 'all') || Object.hasOwn(node, 'any')) {
    const kind = Object.hasOwn(node, 'all') ? 'all' : 'any';
    if (keys.length !== 1) invalid(`${path} must contain only "${kind}"`);
    const children = node[kind];
    if (!Array.isArray(children) || children.length === 0) invalid(`${path}.${kind} must be a non-empty array`);
    const parsed = children.map((child, index) =>
      parseCondition(child, `${path}.${kind}[${index}]`, { ...context, depth: context.depth + 1 }));
    return Object.freeze({ [kind]: Object.freeze(parsed) });
  }
  for (const field of keys) {
    if (!CONDITION_LEAF_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
  }
  for (const field of CONDITION_LEAF_FIELDS) {
    if (!Object.hasOwn(node, field)) invalid(`${path}.${field} is required`);
  }
  const metric = readNonEmptyString(node.metric, `${path}.metric`);
  /** @type {{ kind: string, ops: readonly string[], min?: number, max?: number, dynamicMax?: string }} */
  let spec;
  if (metric.startsWith(CHAPTER_STARS_METRIC_PREFIX)) {
    const chapterKey = metric.slice(CHAPTER_STARS_METRIC_PREFIX.length);
    if (!context.chapterLevelCounts.has(chapterKey)) {
      invalid(`${path}.metric references unknown chapter "${chapterKey}"`);
    }
    spec = {
      kind: 'integer',
      ops: COMPARISON_OPS,
      min: 0,
      max: context.chapterLevelCounts.get(chapterKey) * 3,
    };
  } else if (Object.hasOwn(ACHIEVEMENT_METRICS, metric)) {
    spec = ACHIEVEMENT_METRICS[/** @type {keyof typeof ACHIEVEMENT_METRICS} */ (metric)];
  } else {
    invalid(`${path}.metric "${metric}" is unknown`);
  }
  const op = readNonEmptyString(node.op, `${path}.op`);
  if (!spec.ops.includes(op)) invalid(`${path}.op "${op}" is not allowed for metric "${metric}"`);
  const value = node.value;
  if (spec.kind === 'variantIncludes') {
    if (typeof value !== 'string' || !Object.hasOwn(context.variants, value)) {
      invalid(`${path}.value references unknown variant "${String(value)}"`);
    }
  } else if (spec.kind === 'difficultyKey') {
    if (typeof value !== 'string' || !Object.hasOwn(context.difficulties, value)) {
      invalid(`${path}.value references unknown difficulty "${String(value)}"`);
    }
  } else if (spec.kind === 'seriesKey') {
    if (typeof value !== 'string' || !Object.hasOwn(context.series, value)) {
      invalid(`${path}.value references unknown series "${String(value)}"`);
    }
  } else if (spec.kind === 'ratio') {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      invalid(`${path}.value must be a number in [0, 1] for metric "${metric}"`);
    }
  } else {
    if (!Number.isInteger(value)) invalid(`${path}.value must be an integer for metric "${metric}"`);
    const min = spec.min ?? 0;
    if (spec.dynamicMax !== undefined && !Object.hasOwn(context.dynamicMax, spec.dynamicMax)) {
      throw new Error(`invalid achievement metric config: unknown dynamicMax "${spec.dynamicMax}"`);
    }
    const max = spec.dynamicMax !== undefined ? context.dynamicMax[spec.dynamicMax] : spec.max;
    if (value < min || (max !== undefined && value > max)) {
      invalid(`${path}.value ${value} is out of range for metric "${metric}"`);
    }
  }
  return Object.freeze({ metric, op, value });
}

/**
 * 校验本机成就清单（20 枚五家族、声明式条件、字段白名单）。
 * @param {unknown} raw
 * @param {{ difficulties: Record<string, any>, series: Record<string, any>, variants: Record<string, any>, levels: ReturnType<typeof parseLevels> }} context
 */
function parseAchievements(raw, context) {
  if (!Array.isArray(raw) || raw.length === 0) invalid('achievements must be a non-empty array');
  const maxPairs = Math.max(...Object.values(context.difficulties).map((entry) => entry.pairs));
  const chapterLevelCounts = new Map(context.levels.chapters.map((chapter) => [chapter.key, 0]));
  for (const level of context.levels.levels) {
    chapterLevelCounts.set(level.chapter, (chapterLevelCounts.get(level.chapter) || 0) + 1);
  }
  const shopSeries = new Set((Array.isArray(context.shop) ? context.shop : [])
    .filter((item) => item && item.available && item.category === 'series' && item.target)
    .map((item) => item.target));
  const dynamicMax = {
    maxPairs,
    seriesCount: Object.keys(context.series).length,
    baseSeriesCount: Object.entries(context.series)
      .filter(([key, entry]) => entry.unlockLevel === undefined && !shopSeries.has(key)).length,
    variantCount: Object.keys(context.variants).length,
    totalStars: context.levels.levels.length * 3,
  };
  const conditionContext = {
    difficulties: context.difficulties,
    series: context.series,
    variants: context.variants,
    chapterLevelCounts,
    dynamicMax,
    depth: 0,
  };
  /** @type {Readonly<Record<string, any>>[]} */
  const achievements = [];
  const ids = new Set();
  for (const [index, value] of raw.entries()) {
    const path = `achievements[${index}]`;
    const entry = readObject(value, path);
    for (const field of Object.keys(entry)) {
      if (!ACHIEVEMENT_FIELDS.includes(field)) invalid(`${path}.${field} is unknown`);
    }
    const id = readEntityKey(entry.id, `${path}.id`);
    if (ids.has(id)) invalid(`${path}.id duplicate "${id}"`);
    ids.add(id);
    const family = readNonEmptyString(entry.family, `${path}.family`);
    if (!ACHIEVEMENT_FAMILIES.includes(family)) {
      invalid(`${path}.family must be one of ${ACHIEVEMENT_FAMILIES.join(', ')}`);
    }
    const name = readNonEmptyString(entry.name, `${path}.name`);
    const description = readNonEmptyString(entry.description, `${path}.description`);
    const hint = readNonEmptyString(entry.hint, `${path}.hint`);
    const icon = readNonEmptyString(entry.icon, `${path}.icon`);
    if (!Number.isInteger(entry.stardustReward) || entry.stardustReward <= 0) {
      invalid(`${path}.stardustReward must be a positive integer`);
    }
    if (entry.hidden !== undefined && typeof entry.hidden !== 'boolean') {
      invalid(`${path}.hidden must be a boolean`);
    }
    const condition = parseCondition(entry.condition, `${path}.condition`, conditionContext);
    achievements.push(Object.freeze({
      id,
      family,
      name,
      description,
      hint,
      icon,
      condition,
      stardustReward: entry.stardustReward,
      hidden: entry.hidden === true,
    }));
  }
  return Object.freeze(achievements);
}

/** @param {string} message */
function invalidArt(message) {
  throw new Error(`invalid art: ${message}`);
}

/** @param {unknown} value @param {string} path */
function readSvgMap(value, path) {
  const map = readObject(value, path);
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, svg] of Object.entries(map)) {
    readKey(key, path);
    if (typeof svg !== 'string' || !/^<svg[\s>]/.test(svg) || !svg.trimEnd().endsWith('</svg>') || /<script/i.test(svg)) {
      invalidArt(`${path}.${key} must be an inline <svg> document`);
    }
    out[key] = svg;
  }
  return Object.freeze(out);
}

/**
 * 校验单个系列图案文件（item key → 内联 SVG），或整份图标/剪影映射。
 * @param {unknown} raw
 * @param {string} [path]
 */
export function parseSeriesArt(raw, path = 'art') {
  return readSvgMap(raw, path);
}

/**
 * 校验抽象几何资产（模板含颜色占位 C，colors 覆盖全部模板）。
 * @param {unknown} raw
 */
export function parseAbstractArt(raw) {
  const abstractRaw = readObject(raw, 'abstract');
  const templates = readItems(abstractRaw.templates, 'abstract.templates');
  const colors = readItems(abstractRaw.colors, 'abstract.colors');
  if (colors.length < templates.length) invalidArt('abstract.colors must cover every template');
  for (const [index, template] of templates.entries()) {
    if (!template.includes('C')) invalidArt(`abstract.templates[${index}] must contain color placeholder C`);
  }
  return Object.freeze({ templates, colors });
}

/**
 * 校验图案资产（图标/剪影/抽象几何），任何缺失或格式错误都抛错。
 * @param {unknown} raw
 */
export function parseArt(raw) {
  readObject(raw, 'art');
  const art = /** @type {Record<string, any>} */ (raw);
  const icons = readSvgMap(art.icons, 'icons');
  const silhouettes = readSvgMap(art.silhouettes, 'silhouettes');
  const abstract = parseAbstractArt(art.abstract);
  return Object.freeze({ icons, silhouettes, abstract });
}
