import { mulberry32 } from './rng.js';

/**
 * Fisher-Yates 洗牌（返回新数组，不改原数组）。
 * @template T
 * @param {readonly T[]} list
 * @param {() => number} rand 返回 [0, 1) 的随机源
 * @returns {T[]}
 */
export function shuffle(list, rand) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * 发牌：按难度包 pairs 生成双份配对牌并用 seed 洗牌。
 * @param {number} seed
 * @param {{ pairs: number }} difficulty
 * @returns {{ id: number, pair: number }[]} 牌序；id 即牌位索引
 */
export function createDeck(seed, difficulty) {
  const pairs = difficulty && difficulty.pairs;
  if (!Number.isInteger(pairs) || pairs < 1) {
    throw new RangeError('difficulty.pairs must be an integer >= 1');
  }
  /** @type {{ pair: number }[]} */
  const cards = [];
  for (let pair = 0; pair < pairs; pair++) {
    cards.push({ pair }, { pair });
  }
  return shuffle(cards, mulberry32(seed)).map((card, id) => ({ id, pair: card.pair }));
}
