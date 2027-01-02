import { mulberry32 } from '../../core/rng.js';
import { createDeck } from '../../core/shuffle.js';
import { hasSeriesArt, pickArts } from '../render/art.js';
import { renderBoard } from '../render/board.js';
import { resolveLayout } from '../render/menu.js';

/** 首页底部装饰演示的节奏（纯 UI 表现，不接 Core，不影响任何计分）。 */
export const MENU_DEMO = Object.freeze({
  PAIRS: 4,
  FLIP_STAGGER_MS: 260,
  PAIR_HOLD_MS: 820,
  ROUND_HOLD_MS: 1300,
  FLIP_BACK_MS: 500,
  BACK_HOLD_MS: 2000,
});

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

/** @param {Document} doc */
function prefersReducedMotion(doc) {
  const view = doc && doc.defaultView;
  const mm = view && typeof view.matchMedia === 'function' ? view.matchMedia.bind(view) : null;
  try {
    return !!(mm && mm('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

/**
 * 首页/选牌页底部的装饰牌局：每轮随机牌桌布局（规整/扇形/错位）与 4 对牌面，自动翻牌配对、整轮后换新牌。
 * 系列从当前统一可选池里已载入图案的系列中抽取（不触发新的图案请求）；随系列切换重抽，菜单隐藏时停表，
 * reduced-motion 下不跑定时器，静态展示 2 对已配对牌面。
 * @param {{
 *   doc: Document,
 *   boardEl: HTMLElement,
 *   art: ReturnType<typeof import('../../content/loader.js').parseArt>,
 *   getSeriesPool?: () => readonly { key: string }[],
 *   timers?: typeof defaultTimers,
 *   rand?: () => number,
 * }} options
 */
export function createMenuDemo({ doc, boardEl, art, getSeriesPool, timers = defaultTimers, rand = Math.random }) {
  /** @type {any} */
  let series = null;
  let running = false;
  let suspended = false;
  /** @type {Set<any>} */
  const pending = new Set();

  function clearPending() {
    for (const id of pending) timers.clearTimeout(id);
    pending.clear();
  }

  /** @param {() => void} fn @param {number} ms */
  function schedule(fn, ms) {
    const id = timers.setTimeout(() => {
      pending.delete(id);
      if (running && !suspended) fn();
    }, ms);
    pending.add(id);
  }

  /** @param {{ key: string }} entry */
  function isReady(entry) {
    if (!entry) return false;
    try {
      return hasSeriesArt(entry, art);
    } catch {
      return false;
    }
  }

  /**
   * 只从当前统一可选池中已载入图案的系列里随机挑一个，绝不触发新的图案请求。
   * @param {number} seed
   */
  function pickSeries(seed) {
    const pool = typeof getSeriesPool === 'function' ? getSeriesPool() : null;
    if (!pool || pool.length === 0) return series;
    const loaded = pool.filter((entry) => entry && typeof entry.key === 'string' && isReady(entry));
    if (loaded.length === 0) return series;
    return loaded[(seed >>> 8) % loaded.length];
  }

  /** @param {boolean} [forceSelected] 切换系列/图案刚到达时先展示当前选中系列，其余轮次随机 */
  function cycle(forceSelected = false) {
    clearPending();
    if (!series) return;
    const seed = Number(rand()) >>> 0;
    // 选中系列图案未就绪时先展示已载入系列，避免占位牌被清空；到达后由 refresh() 切回
    const entry = forceSelected && isReady(series) ? series : pickSeries(seed);
    const layout = resolveLayout(seed, 'random');
    let arts;
    try {
      arts = pickArts(entry, art, MENU_DEMO.PAIRS, mulberry32((seed ^ 0x9e3779b9) >>> 0));
    } catch {
      // 该系列图案尚未载入：先清空，等图案到达后由 refresh() 补画
      boardEl.replaceChildren();
      delete boardEl.dataset.series;
      delete boardEl.dataset.layout;
      delete boardEl.dataset.cardFrontFrame;
      return;
    }
    const deck = createDeck(seed, { pairs: MENU_DEMO.PAIRS });
    const cards = renderBoard(doc, boardEl, { deck, cols: 4, arts });
    boardEl.dataset.series = entry.key;
    boardEl.dataset.layout = layout;
    if (entry.cardFrame) boardEl.dataset.cardFrontFrame = entry.cardFrame;
    else delete boardEl.dataset.cardFrontFrame;
    for (const el of cards.values()) el.setAttribute('tabindex', '-1');
    if (!running || suspended) return;
    if (prefersReducedMotion(doc)) {
      for (const c of deck) {
        if (c.pair < 2) cards.get(c.id).classList.add('matched');
      }
      return;
    }
    const step = MENU_DEMO.FLIP_STAGGER_MS + MENU_DEMO.PAIR_HOLD_MS;
    for (let index = 0; index < MENU_DEMO.PAIRS; index++) {
      const pairCards = deck.filter((c) => c.pair === index);
      const first = cards.get(pairCards[0].id);
      const second = cards.get(pairCards[1].id);
      const at = index * step;
      schedule(() => first.classList.add('flipped'), at);
      schedule(() => {
        second.classList.add('flipped');
        for (const el of [first, second]) {
          el.classList.remove('flipped');
          el.classList.add('matched');
        }
      }, at + MENU_DEMO.FLIP_STAGGER_MS);
    }
    const allOpenAt = (MENU_DEMO.PAIRS - 1) * step + MENU_DEMO.FLIP_STAGGER_MS;
    schedule(() => {
      for (const el of cards.values()) el.classList.remove('matched');
    }, allOpenAt + MENU_DEMO.ROUND_HOLD_MS);
    schedule(cycle, allOpenAt + MENU_DEMO.ROUND_HOLD_MS + MENU_DEMO.FLIP_BACK_MS + MENU_DEMO.BACK_HOLD_MS);
  }

  return {
    /** @param {{ key: string }} entry */
    show(entry) {
      series = entry;
      running = true;
      cycle(true);
    },
    hide() {
      running = false;
      clearPending();
    },
    /** 页面隐藏时停表并清待办；可见时若菜单仍在显示则重新开始一轮演示。 @param {boolean} value */
    setSuspended(value) {
      const next = Boolean(value);
      if (next === suspended) return suspended;
      suspended = next;
      if (suspended) {
        clearPending();
      } else if (running && series) {
        cycle(true);
      }
      return suspended;
    },
    /** @param {{ key: string }} entry */
    setSeries(entry) {
      if (!entry || (series && series.key === entry.key)) return;
      series = entry;
      if (running) cycle(true);
    },
    /** 图案懒加载到达后补画当前系列（已有牌面时不重启演示）。 */
    refresh() {
      if (!running || !series) return;
      if (boardEl.dataset.series === series.key) return;
      cycle(true);
    },
  };
}
