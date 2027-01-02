import { artHTML } from './art.js';
import { esc } from './html.js';

/** @param {{ t?: string, v?: string, note?: string, bg?: readonly string[] } | undefined} art */
function cardInnerHTML(art) {
  const style = art && art.bg
    ? ' style="background:linear-gradient(160deg,' + art.bg[0] + ',' + art.bg[1] + ')"'
    : '';
  const note = art && art.note ? '<span class="card-note">' + esc(art.note) + '</span>' : '';
  const noteCls = note ? ' has-note' : '';
  return '<div class="card-inner"><div class="face back"></div>' +
    '<div class="face front' + noteCls + '"' + style + '>' + artHTML(art) + note + '</div></div>';
}

/**
 * 渲染牌桌：按 Core 只读快照的 deck/pairs 与选定系列图案生成牌面 DOM（照搬 demo newGame 产牌结构）。
 * @param {Document} doc
 * @param {HTMLElement} boardEl
 * @param {{ deck: readonly { id: number, pair: number }[], cols: number, arts: readonly { t: string, v: string }[], hiddenIds?: readonly number[], mirroredIds?: readonly number[], swappedIds?: readonly number[] }} options
 * @returns {Map<number, HTMLElement>} card id → 牌元素
 */
export function renderBoard(doc, boardEl, { deck, cols, arts, hiddenIds = [], mirroredIds = [], swappedIds = [] }) {
  boardEl.replaceChildren();
  boardEl.dataset.cols = String(cols);
  const hidden = new Set(hiddenIds);
  const mirrored = new Set(mirroredIds);
  const swapped = new Set(swappedIds);
  /** @type {Map<number, HTMLElement>} */
  const cards = new Map();
  for (const c of deck) {
    const art = arts[c.pair];
    const b = doc.createElement('button');
    b.className = 'card' + (hidden.has(c.id) ? ' fogged' : '') + (mirrored.has(c.id) ? ' mirrored' : '')
      + (swapped.has(c.id) ? ' swapped' : '');
    b.dataset.pair = String(c.pair);
    b.dataset.card = String(c.id);
    b.innerHTML = cardInnerHTML(art);
    boardEl.appendChild(b);
    cards.set(c.id, b);
  }
  return cards;
}

/**
 * 洗牌进入对局瞬间按新快照刷新牌面内容与换位标记（保留牌元素与既有事件监听）。
 * @param {Map<number, HTMLElement>} cards card id → 牌元素
 * @param {{ deck: readonly { id: number, pair: number }[], arts: readonly { t: string, v: string }[], swappedIds?: readonly number[] }} options
 */
export function refreshBoard(cards, { deck, arts, swappedIds = [] }) {
  const swapped = new Set(swappedIds);
  for (const c of deck) {
    const el = cards.get(c.id);
    if (!el) continue;
    el.dataset.pair = String(c.pair);
    el.innerHTML = cardInnerHTML(arts[c.pair]);
    el.classList.toggle('swapped', swapped.has(c.id));
  }
}
