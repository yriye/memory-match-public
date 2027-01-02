import { ART_FILES, MANIFEST_FILES, SERIES_ART_DIR, parseAbstractArt, parseArt, parseManifests, parseSeriesArt } from './loader.js';

/**
 * @param {Record<string, string>} files
 * @param {URL | string} base
 * @param {string} label
 * @param {Set<string>} [optionalSections] 缺失/404/网络失败时按缺省省略的清单段（不阻塞启动）
 */
async function fetchJsonFiles(files, base, label, optionalSections = null) {
  const entries = await Promise.all(
    Object.entries(files).map(async ([section, file]) => {
      const optional = Boolean(optionalSections && optionalSections.has(section));
      const url = new URL(file, base);
      let response;
      try {
        response = await fetch(url);
      } catch (error) {
        if (optional) return /** @type {const} */ ([section, undefined]);
        throw new Error(`cannot fetch ${label} ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!response.ok) {
        if (optional && response.status === 404) return /** @type {const} */ ([section, undefined]);
        throw new Error(`cannot fetch ${label} ${file}: HTTP ${response.status}`);
      }
      try {
        return /** @type {const} */ ([section, await response.json()]);
      } catch (error) {
        throw new Error(`invalid ${label} JSON in ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * 浏览器端 fetch content/*.json 清单并交给 parseManifests 校验（freebies.json/sets.json 可选，404 按空列表）。
 * @param {URL | string} [base] content/ 目录 URL，默认相对本模块
 */
export async function loadManifests(base = new URL('.', import.meta.url)) {
  return parseManifests(await fetchJsonFiles(MANIFEST_FILES, base, 'manifest', new Set(['freebies', 'sets'])));
}

/** @param {URL | string} [base] */
export async function loadAbstractArt(base = new URL('.', import.meta.url)) {
  const raw = await fetchJsonFiles({ abstract: ART_FILES.abstract }, base, 'art');
  return parseAbstractArt(raw.abstract);
}

/**
 * 按系列懒加载图案资产（content/art/<系列>.json），只下载当前系列需要的图标/剪影。
 * @param {string} seriesKey
 * @param {URL | string} [base]
 */
export async function loadSeriesArt(seriesKey, base = new URL('.', import.meta.url)) {
  const file = SERIES_ART_DIR + '/' + seriesKey + '.json';
  const raw = await fetchJsonFiles({ art: file }, base, 'art');
  return parseSeriesArt(raw.art, file);
}

/**
 * 浏览器端加载全部图案资产（Node 测试/兼容入口；首屏启动请用 loadAbstractArt + loadSeriesArt）。
 * @param {URL | string} [base]
 */
export async function loadArt(base = new URL('.', import.meta.url)) {
  const manifests = await loadManifests(base);
  /** @type {Record<string, string>} */
  const icons = {};
  /** @type {Record<string, string>} */
  const silhouettes = {};
  const keys = Object.keys(manifests.series).filter((key) => manifests.series[key].kind !== 'abstract');
  const [abstract, ...maps] = await Promise.all([
    loadAbstractArt(base),
    ...keys.map((key) => loadSeriesArt(key, base)),
  ]);
  keys.forEach((key, index) => {
    Object.assign(manifests.series[key].kind === 'silhouette' ? silhouettes : icons, maps[index]);
  });
  return parseArt({ icons, silhouettes, abstract });
}
