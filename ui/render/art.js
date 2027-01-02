import { shuffle } from '../../core/shuffle.js';
import { mulberry32 } from '../../core/rng.js';

/**
 * 牌面图案生成：系列清单条目 + content/*-art.json 图案资产 → 每对牌面图案。
 * Twemoji 图标素材沿用 CC-BY 4.0：https://github.com/jdecked/twemoji
 * 内置图标/剪影沿用 Game-icons.net CC BY 3.0：https://game-icons.net
 * 黄道十二宫牌面/通用牌背/十二宫专属牌背（content/art/zodiac.json 与 content/backs.json）星座徽记：Game-icons.net「Aries…Pisces」by Delapouite, CC BY 3.0
 * 十二生肖牌面（content/art/shengxiao.json）：Microsoft Fluent Emoji Flat（MIT，© Microsoft Corporation）
 * 吉羊牌背（content/backs.json）：Game-icons.net「Ram profile」by Delapouite, CC BY 3.0
 * 朝代字形沿用 hanzi-glyphs（CC0-1.0 / OFL-1.1）：https://github.com/zhouyongh/hanzi-glyphs
 * 麻将牌面沿用 FluffyStuff/riichi-mahjong-tiles（公有领域 CC0-1.0）：https://github.com/FluffyStuff/riichi-mahjong-tiles
 * 署名与 license 字段见 content/series.json 与 content/loader.js。
 */

/**
 * 该系列全部牌面图案是否已载入（抽象几何无需艺术文件）。
 * @param {Record<string, any>} series
 * @param {{ icons?: Record<string, string>, silhouettes?: Record<string, string> }} art
 */
export function hasSeriesArt(series, art) {
  if (!series) return true;
  if (series.kind === 'abstract') {
    const abstract = art && art.abstract;
    return !!(abstract && Array.isArray(abstract.templates) && abstract.templates.length > 0);
  }
  const map = series.kind === 'silhouette' ? art && art.silhouettes : art && art.icons;
  if (!map) return false;
  return (series.items || []).every((key) => typeof map[key] === 'string');
}

/**
 * 主色混合白色生成柔和的双色渐变（抽象几何每张牌按自身配色铺底）。
 * @param {string} hex
 * @returns {[string, string]}
 */
function pastelPair(hex) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c, t) => Math.round(c + (255 - c) * t);
  const to = (t) => '#' + [mix((n >> 16) & 255, t), mix((n >> 8) & 255, t), mix(n & 255, t)]
    .map((v) => v.toString(16).padStart(2, '0')).join('');
  return [to(0.86), to(0.68)];
}

/**
 * 按系列类型为 count 对牌各抽一个图案（同系列图案不重复；条目不足时循环补足）。
 * @param {Record<string, any>} series series.json 单条
 * @param {{ icons: Record<string, string>, silhouettes: Record<string, string>, abstract: { templates: readonly string[], colors: readonly string[] } }} art
 * @param {number} count
 * @param {() => number} [rand]
 * @returns {{ t: 'tw' | 'a' | 'ph', v: string, key?: string, bg?: readonly [string, string], note?: string }[]}
 */
export function pickArts(series, art, count, rand = Math.random) {
  if (series.kind === 'abstract') {
    const indices = shuffle(art.abstract.templates.map((_, i) => i), rand);
    return Array.from({ length: count }, (_, i) => {
      const k = indices[i % indices.length];
      return {
        t: /** @type {const} */ ('a'),
        v: art.abstract.templates[k].replaceAll('C', art.abstract.colors[k]),
        bg: pastelPair(art.abstract.colors[k]),
      };
    });
  }
  const keys = series.items || [];
  if (keys.length === 0) throw new Error(`series ${series.name} has no items`);
  const picked = shuffle([...keys], rand);
  return Array.from({ length: count }, (_, i) => {
    const key = picked[i % picked.length];
    const bg = series.itemBg && series.itemBg[key];
    const note = series.itemNotes && series.itemNotes[key];
    const extra = { key, ...(bg ? { bg } : {}), ...(note ? { note } : {}) };
    if (series.kind === 'silhouette') {
      const svg = art.silhouettes[key];
      if (!svg) throw new Error(`missing silhouette: ${key}`);
      return { t: /** @type {const} */ ('ph'), v: svg, ...extra };
    }
    const svg = art.icons[key];
    if (!svg) throw new Error(`missing icon: ${key}`);
    return { t: /** @type {const} */ ('tw'), v: svg, ...extra };
  });
}

/**
 * @param {{ t: string, v: string } | undefined} art
 * @returns {string}
 */
export function artHTML(art) {
  if (!art) return '';
  if (art.t === 'tw') return '<div class="tw">' + art.v + '</div>';
  if (art.t === 'a') return '<div class="art">' + art.v + '</div>';
  if (art.t === 'ph') return '<div class="ph">' + art.v + '</div>';
  return '';
}

/**
 * 确定性抽样：同一系列每次返回同一组牌面图案（供菜单缩略图预览）。
 * @param {Record<string, any>} series series.json 单条
 * @param {Parameters<typeof pickArts>[1]} art
 * @param {number} count
 * @returns {{ t: 'tw' | 'a' | 'ph', v: string, key?: string, bg?: readonly [string, string], note?: string }[]}
 */
export function sampleArts(series, art, count) {
  const hash = (text) => {
    let h = 2166136261;
    for (const ch of String(text)) {
      h ^= ch.codePointAt(0);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  return pickArts(series, art, count, mulberry32(hash(series.name || '')));
}
