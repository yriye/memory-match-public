import { ownsItem, stardustBalance } from '../../core/economy.js';
import { isFreeActive } from '../../core/freebies.js';
import { milestoneProgress, milestoneRewardBacks, totalLevelStars } from '../../core/levels.js';
import { ownsShopTarget, shopGoodFor, unlockEntries, unlockedItems, unlockedZodiacBacks } from '../../core/progression.js';
import { MENU_PREF_FIELDS } from '../../platform/storage.js';
import { esc } from './html.js';
import { sampleArts } from './art.js';
import { freeDisplay } from './freebie.js';

/**
 * 读取档案星尘余额（由星尘账本派生；缺失/非法/负值按 0）。
 * @param {{ economy?: unknown } | null | undefined} profile
 * @returns {number}
 */
export function profileStardust(profile) {
  return stardustBalance(profile ? profile.economy : null);
}

/**
 * 是否存在可用外观体验券临时体验的未解锁外观（关卡/商店锁定系列、里程碑奖励卡背、商店卡背）；限免中的项已可用不计入。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {Parameters<typeof profileStardust>[0]} profile
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 * @returns {boolean}
 */
export function hasLockedAppearance(manifests, profile, now) {
  const unlocked = unlockedItems(profile, manifests, now);
  const economy = profile ? profile.economy : null;
  for (const key of Object.keys(manifests.series || {})) {
    if (!unlocked.series.includes(key)) return true;
  }
  const total = totalLevelStars(manifests.levels.levels, profile);
  if (manifests.levels.milestones.some((ms) => ms.rewardBack && total < ms.stars)) return true;
  return (manifests.shop || []).some((item) => item.category === 'back' && item.available && item.target
    && !ownsItem(economy, item.id) && !isFreeActive(manifests, item.id, now));
}

/**
 * 当前档案的解锁视图（按星图关卡历史最高星与限免可用性派生）。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {Parameters<typeof profileStardust>[0]} profile
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function unlockView(manifests, profile, now) {
  const unlocked = unlockedItems(profile, manifests, now);
  return {
    series: new Set(unlocked.series),
    difficulties: new Set(unlocked.difficulties),
    variants: new Set(unlocked.variants),
    entries: unlockEntries(manifests),
  };
}

/**
 * 解锁项说明文案（解锁图鉴用）。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ type: string, key: string, label: string, unlockLevel?: string }} entry
 * @returns {{ title: string, rule: string, desc: string }}
 */
export function unlockCardContent(manifests, entry) {
  const title = entry.label;
  if (entry.type === 'variant') {
    const variant = manifests.variants[entry.key];
    let desc = '';
    if (variant.rule === 'memorize') {
      desc = `记忆时间只有 ${variant.params.seconds} 秒。`;
    } else if (variant.rule === 'fog') {
      const ratio = variant.params.hideRatio;
      const share = Math.abs(ratio - 1 / 3) < 0.01 ? '1/3' : `${Math.round(ratio * 100)}%`;
      desc = `记忆阶段随机遮住约 ${share} 的牌，开局后恢复。`;
    } else if (variant.rule === 'mirror') {
      desc = '每对有一张牌倒转 180°。';
    } else if (variant.rule === 'shuffle') {
      const pairsSwap = variant.params.swap === 'pairs';
      desc = pairsSwap
        ? '开局时两对（4 张）牌互换位置，带 ⇄ 的牌背就是换过的牌。'
        : '开局时两张不同对的牌互换位置，带 ⇄ 的牌背就是换过的牌。';
    }
    return { title, rule: `${entry.label}：${desc}`, desc };
  }
  if (entry.type === 'difficulty') {
    const diff = manifests.difficulties[entry.key];
    const desc = `${diff.pairs} 对 · ${diff.cols} 列 · ${diff.round} 秒`;
    return { title: `${title} · ${diff.pairs} 对`, rule: `${entry.label}难度：${desc}`, desc };
  }
  const series = manifests.series[entry.key];
  const count = series && Array.isArray(series.items) ? series.items.length : 0;
  let desc = '全新牌面系列。';
  if (entry.key === 'dynasty') desc = `${count} 个朝代与书体字形，配对后显示朝代与字体释义。`;
  else if (entry.key === 'solar') desc = `${count} 个节气图标，配对后显示节气名并触发节气配对音。`;
  return { title, rule: `${entry.label}：${desc}`, desc };
}

/** @param {Record<string, any>} series @param {any} art @param {number} count */
function safeSample(series, art, count) {
  try {
    return sampleArts(series, art, count);
  } catch {
    return [];
  }
}

/** 牌桌布局（纯 UI 表现，零计分影响）；随机布局开局时按本局 seed 从具体布局中抽定。 */
export const LAYOUTS = Object.freeze([
  { key: 'random', label: '随机布局' },
  { key: 'classic', label: '规整' },
  { key: 'fan', label: '扇形' },
  { key: 'stagger', label: '错位' },
]);

/** @param {string} key */
export function layoutLabel(key) {
  return (LAYOUTS.find((l) => l.key === key) || LAYOUTS[0]).label;
}

/** 全量系列条目（保持清单顺序）。 @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests */
function allSeries(manifests) {
  return Object.entries(manifests.series).map(([key, entry]) => ({ key, ...entry }));
}

/** 全量卡背条目（保持清单顺序）。 @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests */
function allBacks(manifests) {
  return Object.entries(manifests.backs).map(([key, entry]) => ({ key, ...entry }));
}

/**
 * 可选卡背：全部常规卡背（免费/里程碑/商店/像素系）按解锁与拥有规则过滤；
 * 十二宫专属牌背仅返回已解锁项（未实装章节不出现，由渲染层单独分组）。
 * 空/坏档案视作 0 星/未通关。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function availableBacks(manifests, profile, now) {
  const milestones = manifests.levels.milestones;
  const progress = milestoneProgress(milestones, totalLevelStars(manifests.levels.levels, profile));
  const unlocked = new Set(progress.unlockedBacks);
  const rewardBacks = milestoneRewardBacks(milestones);
  const unlockedZodiac = new Set(unlockedZodiacBacks(manifests, profile).map((entry) => entry.key));
  const available = allBacks(manifests).map((back, index) => ({ back, index })).filter(({ back }) => {
    if (back.unlockZodiac !== undefined) return unlockedZodiac.has(back.key);
    if (rewardBacks.has(back.key) && !unlocked.has(back.key)) return false;
    return ownsShopTarget(manifests, profile, 'back', back.key, now);
  });
  // 已购/限免的商店牌背（新买的与限免的）排到最前，其余保持清单顺序
  available.sort((a, b) => {
    const aFront = Boolean(shopGoodFor(manifests, 'back', a.back.key));
    const bFront = Boolean(shopGoodFor(manifests, 'back', b.back.key));
    return Number(bFront) - Number(aFront) || a.index - b.index;
  });
  return Object.freeze(available.map(({ back }) => back));
}

/**
 * 默认选择：难度优先标准、系列优先已解锁的二十四节气（否则首个已解锁项）、卡背优先星穹、变体经典、布局随机（缺省回退清单首项）。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 * @returns {{ series: string, back: string, difficulty: string, variant: string, layout: string }}
 */
export function defaultSelection(manifests, profile, now) {
  const unlocked = unlockView(manifests, profile, now);
  const diffKeys = Object.keys(manifests.difficulties);
  const available = allSeries(manifests).filter((s) => unlocked.series.has(s.key));
  const backs = availableBacks(manifests, profile, now);
  const series = available.some((s) => s.key === 'solar') ? 'solar' : available[0].key;
  const back = backs.some((b) => b.key === 'star') ? 'star' : backs[0].key;
  return {
    series,
    back,
    difficulty: unlocked.difficulties.has('normal')
      ? 'normal'
      : (diffKeys.find((key) => unlocked.difficulties.has(key)) || diffKeys[0]),
    variant: 'classic',
    layout: 'random',
  };
}

/** @param {number} seed @returns {string} 具体布局 key（随机布局按 seed 抽定） */
export function resolveLayout(seed, layoutKey) {
  if (layoutKey && layoutKey !== 'random' && LAYOUTS.some((l) => l.key === layoutKey)) return layoutKey;
  const concrete = LAYOUTS.filter((l) => l.key !== 'random');
  return concrete[Number(seed) % concrete.length].key;
}

/**
 * 校正选择：系列/卡背按统一全量池与档案可用集合回退；
 * 未知/失效变体回退经典，布局/难度沿用既有回退规则。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ difficulty: string, series: string, back: string, variant?: string, layout?: string }} selection
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function normalizeSelection(manifests, selection, profile, now) {
  const unlocked = unlockView(manifests, profile, now);
  const diffKeys = Object.keys(manifests.difficulties);
  const difficulty = unlocked.difficulties.has(selection.difficulty)
    ? selection.difficulty
    : (unlocked.difficulties.has('normal')
      ? 'normal'
      : (diffKeys.find((key) => unlocked.difficulties.has(key)) || diffKeys[0]));
  const seriesList = allSeries(manifests);
  const availableSeries = seriesList.filter((s) => unlocked.series.has(s.key));
  const series = availableSeries.some((s) => s.key === selection.series)
    ? selection.series
    : (availableSeries[0] || seriesList[0]).key;
  const backs = availableBacks(manifests, profile, now);
  const back = backs.some((b) => b.key === selection.back) ? selection.back : backs[0].key;
  const variant = selection.variant === 'classic'
    || (typeof selection.variant === 'string' && manifests.variants && unlocked.variants.has(selection.variant))
    ? selection.variant
    : 'classic';
  const layout = typeof selection.layout === 'string' && LAYOUTS.some((l) => l.key === selection.layout)
    ? selection.layout
    : 'random';
  return { series, back, difficulty, variant, layout };
}

/**
 * 启动恢复选择：默认选择合并本机偏好后归一化；坏值/锁定项仅会话内回退，不回写原始偏好。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {Record<string, any> | null | undefined} prefs 本机偏好（loadMenuPrefs 结果）
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 * @returns {{ series: string, back: string, difficulty: string, variant: string, layout: string }}
 */
export function restoreSelection(manifests, prefs, profile, now) {
  const merged = defaultSelection(manifests, profile, now);
  if (prefs && typeof prefs === 'object') {
    for (const field of MENU_PREF_FIELDS) {
      if (typeof prefs[field] === 'string') merged[field] = prefs[field];
    }
  }
  return normalizeSelection(manifests, merged, profile, now);
}

/** @param {{ key: string, name: string } | null | undefined} free */
function freeBadgeHTML(free) {
  return free ? '<span class="free-badge">限免</span>' : '';
}

/** @param {Record<string, any>} s @param {any} art @param {{ dateLabel?: string } | null} [free] */
function seriesChipHTML(s, art, free) {
  const sample = safeSample(s, art, 1)[0];
  const bgPair = (sample && sample.bg) || [s.bg.from, s.bg.to];
  const tileStyle = 'background:linear-gradient(160deg,' + esc(bgPair[0]) + ',' + esc(bgPair[1]) + ')' +
    (s.border ? ';border-color:' + esc(s.border) : '');
  const frameAttr = s.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
  return '<span class="chip-ico"><i class="prev prev-series"' + frameAttr + ' style="' + tileStyle + '">' + (sample ? sample.v : '') + '</i></span>' +
    '<span class="chip-txt">' + esc(s.name) + '</span>' + freeBadgeHTML(free);
}

/** @param {{ key: string, name: string, cardFrame?: string }} b @param {{ dateLabel?: string } | null} [free] */
function backChipHTML(b, free) {
  const frameAttr = b.cardFrame === 'pixel' ? ' data-card-frame="pixel"' : '';
  return '<span class="chip-ico"><i class="prev prev-b-' + esc(b.key) + '"' + frameAttr + '></i></span>' + esc(b.name) + freeBadgeHTML(free);
}

/**
 * 已渲染 chips 状态（按容器缓存）：items/按钮复用，普通点击只切换选中态。
 * 系列区另记 keys/art/manifests，未变化时不重新抽样 SVG。
 */
const boxStates = new WeakMap();
const previewStates = new WeakMap();

/** @param {{ key: string, html: string, cls?: string, locked?: boolean, unlockLevel?: string, unlockText?: string, label?: string, freeHint?: string }[]} a @param {{ key: string, html: string, cls?: string, locked?: boolean, unlockLevel?: string, unlockText?: string, label?: string, freeHint?: string }[]} b */
function sameItems(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].key !== b[i].key || a[i].html !== b[i].html || (a[i].cls || '') !== (b[i].cls || '')
      || Boolean(a[i].locked) !== Boolean(b[i].locked)
      || (a[i].unlockLevel || '') !== (b[i].unlockLevel || '')
      || (a[i].unlockText || '') !== (b[i].unlockText || '')
      || (a[i].label || '') !== (b[i].label || '')
      || (a[i].freeHint || '') !== (b[i].freeHint || '')) return false;
  }
  return true;
}

/** @param {Document} doc @param {Record<string, any>} els @param {Record<string, any>} activeSeries @param {any} art @param {any} manifests */
function renderSeriesPreview(doc, els, activeSeries, art, manifests) {
  if (!els.seriesPreview) return;
  previewStates.set(els.seriesPreview, { series: activeSeries ? activeSeries.key : '', art, manifests });
  els.seriesPreview.replaceChildren();
  if (!activeSeries) {
    delete els.seriesPreview.dataset.series;
    return;
  }
  els.seriesPreview.dataset.series = activeSeries.key;
  for (const sample of safeSample(activeSeries, art, 6)) {
    const tile = doc.createElement('span');
    tile.className = 'sp-tile';
    if (activeSeries.cardFrame === 'pixel') tile.dataset.cardFrame = 'pixel';
    const bgPair = sample.bg || [activeSeries.bg.from, activeSeries.bg.to];
    tile.style.background = 'linear-gradient(160deg,' + bgPair[0] + ',' + bgPair[1] + ')';
    if (activeSeries.border) tile.style.borderColor = activeSeries.border;
    tile.innerHTML = sample.v;
    els.seriesPreview.appendChild(tile);
  }
}

/**
 * 图案懒加载到达后就地刷新系列缩略图与预览（不重建按钮，避免打断点击/焦点）。
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ difficulty: string, series: string, back: string, variant: string, layout?: string }} selection
 * @param {Parameters<typeof sampleArts>[1]} art
 * @param {string} [seriesKey] 刚到达图案的系列 key；省略时全量刷新（兼容路径）
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 * @returns {string} 当前预览所用的系列 key
 */
export function refreshMenuArt(doc, els, manifests, selection, art, seriesKey, profile, now) {
  const unlocked = unlockView(manifests, profile, now);
  const seriesList = allSeries(manifests);
  const seriesState = boxStates.get(els.themeChips);
  for (const chip of Array.from(els.themeChips.children || [])) {
    if (seriesKey && chip.dataset.v !== seriesKey) continue;
    const s = seriesList.find((entry) => entry.key === chip.dataset.v);
    if (!s) continue;
    const good = shopGoodFor(manifests, 'series', s.key);
    const free = good ? freeDisplay(manifests, profile, good.id, now) : null;
    const html = seriesChipHTML(s, art, free);
    chip.innerHTML = html;
    const item = seriesState && Array.isArray(seriesState.items)
      ? seriesState.items.find((entry) => entry.key === chip.dataset.v)
      : null;
    if (item) item.html = html;
  }
  const available = seriesList.filter((s) => unlocked.series.has(s.key));
  const activeSeries = available.find((s) => s.key === selection.series) || available[0] || null;
  if (!seriesKey || (activeSeries && seriesKey === activeSeries.key)) {
    renderSeriesPreview(doc, els, activeSeries, art, manifests);
  }
  return activeSeries ? activeSeries.key : '';
}

/**
 * 从清单渲染菜单 chips（难度/变体/系列/卡背/布局），全部走 content/ 清单数据。
 * 选牌页只渲染已解锁/可用项；各组标题行右侧按钮显示该类目未解锁数量（0 时隐藏），点击由场景跳转解锁图鉴筛选。
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ difficulty: string, series: string, back: string, variant: string, layout?: string }} selection
 * @param {(field: 'difficulty' | 'variant' | 'layout' | 'series' | 'back', key: string) => void} onPick
 * @param {Parameters<typeof sampleArts>[1]} art
 * @param {{ levels?: Record<string, { stars?: number }>, title?: string } | null | undefined} [profile]
 * @param {string[]} [newItems] 新购未用的永久商品 id（仅本地标记：系列/卡背 chip 右上角显示小圆点）
 * @param {number | Date} [now] 当前时间（缺省 Date.now()）
 */
export function renderMenuChips(doc, els, manifests, selection, onPick, art, profile, newItems = [], now) {
  const unlocked = unlockView(manifests, profile, now);
  const newIdSet = new Set(Array.isArray(newItems) ? newItems : []);
  const newSeriesKeys = new Set();
  const newBackKeys = new Set();
  for (const item of manifests.shop || []) {
    if (!item || !newIdSet.has(item.id) || !item.target) continue;
    if (item.category === 'series') newSeriesKeys.add(item.target);
    if (item.category === 'back') newBackKeys.add(item.target);
  }
  /** @param {any} el @param {string} label @param {number} count */
  const setLockMore = (el, label, count) => {
    if (!el) return;
    el.classList.toggle('hidden', count === 0);
    el.textContent = count > 0 ? `未解锁 ${count} 项` : '';
    el.setAttribute('aria-label', count > 0 ? `查看${label}未解锁项（${count} 项）` : '');
  };

  /**
   * @param {HTMLElement} box
   * @param {{ key: string, html: string, cls?: string, label?: string, isNew?: boolean, freeHint?: string }[]} items
   * @param {string} active
   * @param {'difficulty' | 'variant' | 'layout' | 'series' | 'back'} field
   */
  const fill = (box, items, active, field) => {
    let state = boxStates.get(box);
    if (!state) {
      state = { items: [], buttons: [], onPick: null };
      boxStates.set(box, state);
    }
    state.onPick = onPick;
    if (!sameItems(state.items, items)) {
      box.replaceChildren();
      state.buttons = items.map((item) => {
        const b = doc.createElement('button');
        b.className = 'chip' + (item.cls ? ' ' + item.cls : '');
        b.dataset.v = item.key;
        b.dataset.locked = 'false';
        b.innerHTML = item.html;
        b.addEventListener('click', () => {
          if (state.onPick) state.onPick(field, item.key);
        });
        box.appendChild(b);
        return b;
      });
      state.items = items;
    }
    for (let i = 0; i < items.length; i += 1) {
      const btn = state.buttons[i];
      btn.classList.toggle('on', items[i].key === active);
      const isNew = Boolean(items[i].isNew);
      const freeHint = items[i].freeHint || '';
      btn.classList.toggle('has-new', isNew);
      btn.classList.toggle('is-free', Boolean(freeHint));
      btn.title = freeHint;
      const label = items[i].label || items[i].key;
      const aria = [isNew ? '（新购买）' : '', freeHint ? `（${freeHint}）` : ''].join('');
      if (aria) btn.setAttribute('aria-label', label + aria);
      else if (typeof btn.removeAttribute === 'function') btn.removeAttribute('aria-label');
    }
  };

  setLockMore(els.lockMoreDiff, '难度',
    Object.keys(manifests.difficulties).filter((key) => !unlocked.difficulties.has(key)).length);
  fill(els.diffChips, Object.entries(manifests.difficulties)
    .filter(([key]) => unlocked.difficulties.has(key))
    .map(([key, d]) => ({
      key,
      label: d.label,
      html: esc(d.label) + ' <small>' + d.pairs + '对·' + d.round + 's</small>',
    })), selection.difficulty, 'difficulty');

  setLockMore(els.lockMoreVariant, '变体',
    Object.keys(manifests.variants || {}).filter((key) => !unlocked.variants.has(key)).length);
  fill(els.variantChips, [
    { key: 'classic', label: '经典', html: '经典' },
    ...Object.entries(manifests.variants || {})
      .filter(([key]) => unlocked.variants.has(key))
      .map(([key, variant]) => ({
        key,
        label: variant.label,
        html: esc(variant.label),
      })),
  ], selection.variant, 'variant');

  if (els.layoutChips) {
    fill(els.layoutChips, LAYOUTS.map((l) => ({ key: l.key, html: esc(l.label) })),
      selection.layout || 'random', 'layout');
  }

  const availableSeries = allSeries(manifests).filter((s) => unlocked.series.has(s.key));
  setLockMore(els.lockMoreSeries, '系列',
    Object.keys(manifests.series).filter((key) => !unlocked.series.has(key)).length);
  const seriesFreeInfo = (s) => {
    const good = shopGoodFor(manifests, 'series', s.key);
    return good ? freeDisplay(manifests, profile, good.id, now) : null;
  };
  const unlockedSeriesKey = availableSeries.map((s) => s.key).join(',');
  const freeSeriesKey = availableSeries.map((s) => {
    const free = seriesFreeInfo(s);
    return free ? `${s.key}:${free.toMs}` : '';
  }).join(',');
  const themeState = boxStates.get(els.themeChips);
  const seriesCached = themeState
    && themeState.art === art
    && themeState.manifests === manifests
    && themeState.unlockedSeriesKey === unlockedSeriesKey
    && themeState.freeSeriesKey === freeSeriesKey
    && Array.isArray(themeState.items);
  if (seriesCached) {
    for (const item of themeState.items) item.isNew = newSeriesKeys.has(item.key);
  }
  const themeItems = seriesCached
    ? themeState.items
    : availableSeries.map((s) => {
      const free = seriesFreeInfo(s);
      return {
        key: s.key,
        label: s.name,
        cls: 'series-chip',
        html: seriesChipHTML(s, art, free),
        isNew: newSeriesKeys.has(s.key),
        freeHint: free ? free.hint : '',
      };
    });
  fill(els.themeChips, themeItems, selection.series, 'series');
  const seriesState = boxStates.get(els.themeChips);
  seriesState.unlockedSeriesKey = unlockedSeriesKey;
  seriesState.freeSeriesKey = freeSeriesKey;
  seriesState.art = art;
  seriesState.manifests = manifests;

  const activeSeries = availableSeries.find((s) => s.key === selection.series) || availableSeries[0] || null;
  if (els.seriesPreview) {
    const pState = previewStates.get(els.seriesPreview);
    const activeKey = activeSeries ? activeSeries.key : '';
    if (!pState || pState.series !== activeKey || pState.art !== art || pState.manifests !== manifests) {
      renderSeriesPreview(doc, els, activeSeries, art, manifests);
    }
  }

  const available = availableBacks(manifests, profile, now);
  const availableRegular = available.filter((b) => b.unlockZodiac === undefined);
  const allRegularBackKeys = new Set(allBacks(manifests)
    .filter((b) => b.unlockZodiac === undefined)
    .map((b) => b.key));
  setLockMore(els.lockMoreBack, '卡背', allRegularBackKeys.size - availableRegular.length);
  const backFreeInfo = (b) => {
    const good = shopGoodFor(manifests, 'back', b.key);
    return good ? freeDisplay(manifests, profile, good.id, now) : null;
  };
  fill(els.backChips, availableRegular.map((b) => {
    const free = backFreeInfo(b);
    return {
      key: b.key,
      label: b.name,
      html: backChipHTML(b, free),
      isNew: newBackKeys.has(b.key),
      freeHint: free ? free.hint : '',
    };
  }), selection.back, 'back');

  // 十二宫专属牌背：仅显示已解锁项（未实装 9 宫与未解锁项都不渲染）；无项时整组隐藏
  if (els.zodiacBackChips) {
    const zodiacItems = available
      .filter((back) => back.unlockZodiac !== undefined)
      .map((back) => {
        const free = backFreeInfo(back);
        return {
          key: back.key,
          label: back.name,
          html: backChipHTML(back, free),
          isNew: newBackKeys.has(back.key),
          freeHint: free ? free.hint : '',
        };
      });
    const empty = zodiacItems.length === 0;
    if (els.zodiacBacksTitle) els.zodiacBacksTitle.classList.toggle('hidden', empty);
    els.zodiacBackChips.classList.toggle('hidden', empty);
    fill(els.zodiacBackChips, zodiacItems, selection.back, 'back');
  }
}
