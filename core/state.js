import { RHYTHM } from './rules.js';
import { createScoring, gradeFor, resolveScoring } from './scoring.js';
import { createDeck, shuffle } from './shuffle.js';
import { variantRng } from './rng.js';

/** 七类事件名（Core 对外事件流）。 */
export const EVENT_TYPES = Object.freeze(['FLIP', 'MATCH', 'MISS', 'TIMEOUT', 'CLEAR', 'GAME_END', 'COMBO']);

/**
 * @typedef {Object} VariantConfig
 * @property {string} key 变体 key（用于榜单隔离与派生随机流）
 * @property {string} rule 规则类型（memorize = 记忆窗覆盖；fog = 记忆阶段藏牌；mirror = 每对一张正面旋转；shuffle = 进对局瞬间洗牌）
 * @property {Record<string, any>} params 规则参数
 * @property {Record<string, number>} [scoring] 可选计分覆盖
 */

/**
 * @typedef {Object} Clock
 * @property {() => number} now
 * @property {(fn: () => void, ms: number) => any} setTimeout
 * @property {(id: any) => void} clearTimeout
 */

/**
 * @typedef {Object} Difficulty
 * @property {number} pairs 对数
 * @property {number} cols 列数
 * @property {number} memorize 记忆阶段秒数
 * @property {number} round 局时秒数
 */

/**
 * @typedef {Object} GameOptions
 * @property {Difficulty} difficulty 难度包（开局注入）
 * @property {number} [seed] 默认 seed（START 指令可覆盖）
 * @property {VariantConfig | null} [variant] 玩法变体（旧单变体入参；缺省 = 经典无变体）
 * @property {VariantConfig[]} [variants] 玩法变体列表（组合叠加，同一 rule 至多一次；空列表 = 经典；与 variant 互斥）
 * @property {number} [decideMs] 决策窗毫秒，默认 RHYTHM.DECIDE_MS
 * @property {number} [judgeLockMs] 失误判定锁毫秒，默认 RHYTHM.JUDGE_LOCK_MS
 * @property {number} [maxMistakes] 限错上限（正整数；累计失误 + 超时达到即判负，缺省不限）
 * @property {Clock} [clock] 计时器注入（测试用假时钟），默认全局 setTimeout
 */

const defaultClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

/**
 * 校验难度包并固化副本。
 * @param {Difficulty} difficulty
 * @returns {Difficulty}
 */
function resolveDifficulty(difficulty) {
  if (!difficulty || typeof difficulty !== 'object') {
    throw new TypeError('difficulty package is required');
  }
  const { pairs, cols, memorize, round } = difficulty;
  if (!Number.isInteger(pairs) || pairs < 1) throw new RangeError('difficulty.pairs must be an integer >= 1');
  if (!Number.isInteger(cols) || cols < 1) throw new RangeError('difficulty.cols must be an integer >= 1');
  if (!Number.isFinite(memorize) || memorize < 0) throw new RangeError('difficulty.memorize must be >= 0');
  if (!Number.isFinite(round) || round <= 0) throw new RangeError('difficulty.round must be > 0');
  return Object.freeze({ pairs, cols, memorize, round });
}

/**
 * 校验并规范化玩法变体配置；未知规则/非法参数/非法计分覆盖明确抛错。
 * @param {VariantConfig | null | undefined} variant
 * @returns {Readonly<{ key: string, rule: 'memorize', params: Readonly<{ seconds: number }>, scoring: Readonly<typeof import('./rules.js').SCORING> }>
 *   | Readonly<{ key: string, rule: 'fog', params: Readonly<{ hideRatio: number }>, scoring: Readonly<typeof import('./rules.js').SCORING> }>
 *   | Readonly<{ key: string, rule: 'mirror', params: Readonly<Record<string, never>>, scoring: Readonly<typeof import('./rules.js').SCORING> }>
 *   | Readonly<{ key: string, rule: 'shuffle', params: Readonly<{ swap: 'pairs' | 'cards', markSwapped: boolean }>, scoring: Readonly<typeof import('./rules.js').SCORING> }>
 *   | null}
 */
export function resolveVariant(variant) {
  if (variant === undefined || variant === null) return null;
  if (typeof variant !== 'object' || Array.isArray(variant)) throw new TypeError('variant must be an object');
  const { key, rule, params, scoring } = variant;
  if (typeof key !== 'string' || key.trim() === '') throw new TypeError('variant.key must be a non-empty string');
  if (rule !== 'memorize' && rule !== 'fog' && rule !== 'mirror' && rule !== 'shuffle') {
    throw new RangeError(`unknown variant rule: ${String(rule)}`);
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('variant.params must be an object');
  }
  if (rule === 'memorize') {
    for (const name of Object.keys(params)) {
      if (name !== 'seconds') throw new RangeError(`unknown variant param: ${name}`);
    }
    if (!Number.isFinite(params.seconds) || params.seconds <= 0) {
      throw new RangeError('variant.params.seconds must be a number > 0');
    }
    return Object.freeze({
      key,
      rule: 'memorize',
      params: Object.freeze({ seconds: params.seconds }),
      scoring: resolveScoring(scoring),
    });
  }
  if (rule === 'fog') {
    for (const name of Object.keys(params)) {
      if (name !== 'hideRatio') throw new RangeError(`unknown variant param: ${name}`);
    }
    if (!Number.isFinite(params.hideRatio) || params.hideRatio <= 0 || params.hideRatio > 1) {
      throw new RangeError('variant.params.hideRatio must be a number in (0, 1]');
    }
    return Object.freeze({
      key,
      rule: 'fog',
      params: Object.freeze({ hideRatio: params.hideRatio }),
      scoring: resolveScoring(scoring),
    });
  }
  if (rule === 'mirror') {
    for (const name of Object.keys(params)) {
      throw new RangeError(`unknown variant param: ${name}`);
    }
    return Object.freeze({
      key,
      rule: 'mirror',
      params: Object.freeze({}),
      scoring: resolveScoring(scoring),
    });
  }
  for (const name of Object.keys(params)) {
    if (name !== 'swap' && name !== 'markSwapped') {
      throw new RangeError(`unknown variant param: ${name}`);
    }
  }
  if (params.swap !== 'pairs' && params.swap !== 'cards') {
    throw new RangeError('variant.params.swap must be one of pairs, cards');
  }
  if (typeof params.markSwapped !== 'boolean') {
    throw new TypeError('variant.params.markSwapped must be a boolean');
  }
  return Object.freeze({
    key,
    rule: 'shuffle',
    params: Object.freeze({ swap: params.swap, markSwapped: params.markSwapped }),
    scoring: resolveScoring(scoring),
  });
}

/**
 * 解析变体列表：逐条规范化校验，并保证同一 rule / 同一 key 至多出现一次；
 * 同时按清单顺序合并 scoring 覆盖（不覆盖字段沿用 v2，SCORING 本尊不变）。
 * @param {VariantConfig[]} variants
 * @returns {{ list: ReadonlyArray<NonNullable<ReturnType<typeof resolveVariant>>>, scoring: Record<string, number> }}
 */
function resolveVariantList(variants) {
  if (!Array.isArray(variants)) throw new TypeError('variants must be an array');
  /** @type {NonNullable<ReturnType<typeof resolveVariant>>[]} */
  const list = [];
  /** @type {Record<string, number>} */
  const scoring = {};
  const rules = new Set();
  const keys = new Set();
  for (const raw of variants) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError('variants entries must be variant objects');
    }
    const resolved = /** @type {NonNullable<ReturnType<typeof resolveVariant>>} */ (resolveVariant(raw));
    if (rules.has(resolved.rule)) throw new RangeError(`duplicate variant rule: ${resolved.rule}`);
    if (keys.has(resolved.key)) throw new RangeError(`duplicate variant key: ${resolved.key}`);
    rules.add(resolved.rule);
    keys.add(resolved.key);
    if (raw.scoring !== undefined) Object.assign(scoring, raw.scoring);
    list.push(resolved);
  }
  return { list, scoring };
}

/**
 * 解析后的变体列表对应的记忆阶段秒数：仅 memorize 规则覆盖，其余沿用难度包。
 * @param {Difficulty} diff
 * @param {ReadonlyArray<NonNullable<ReturnType<typeof resolveVariant>>>} list
 * @returns {number}
 */
function memorizeSecondsFor(diff, list) {
  const memorize = list.find((entry) => entry.rule === 'memorize');
  return memorize ? memorize.params.seconds : diff.memorize;
}

/**
 * 有效记忆阶段秒数：仅 memorize 规则覆盖难度包默认值，迷雾沿用难度包记忆时长；
 * 支持旧单变体入参与组合变体列表。
 * @param {Difficulty} difficulty
 * @param {VariantConfig | VariantConfig[] | null} [variants]
 * @returns {number}
 */
export function effectiveMemorizeSeconds(difficulty, variants) {
  const diff = resolveDifficulty(difficulty);
  const list = Array.isArray(variants)
    ? resolveVariantList(variants).list
    : [resolveVariant(variants)].filter((entry) => entry !== null);
  return memorizeSecondsFor(diff, list);
}

/**
 * 创建一局游戏：对外只暴露 dispatch（指令）、subscribe（事件流）、getState（深度冻结并缓存的只读快照）。
 * 事件：FLIP / MATCH / MISS / TIMEOUT / CLEAR / GAME_END / COMBO。
 * 指令：START（menu/end → memorize，可带 seed）、FLIP（{card}）、QUIT（→ menu）。
 * @param {GameOptions} options
 */
export function createGame(options) {
  if (!options || typeof options !== 'object') throw new TypeError('options with difficulty is required');
  const diff = resolveDifficulty(options.difficulty);
  /** @type {ReadonlyArray<NonNullable<ReturnType<typeof resolveVariant>>>} */
  let variantList;
  /** @type {Record<string, number> | undefined} */
  let scoringInput;
  if (options.variants !== undefined) {
    if (options.variant !== undefined && options.variant !== null) {
      throw new TypeError('options.variant and options.variants cannot be combined');
    }
    const resolved = resolveVariantList(options.variants);
    variantList = resolved.list;
    scoringInput = Object.keys(resolved.scoring).length > 0 ? resolved.scoring : undefined;
  } else {
    const single = resolveVariant(options.variant);
    variantList = single ? [single] : [];
    scoringInput = single ? single.scoring : undefined;
  }
  const shuffleVariant = variantList.find((entry) => entry.rule === 'shuffle') || null;
  const fogVariant = variantList.find((entry) => entry.rule === 'fog') || null;
  const mirrorVariant = variantList.find((entry) => entry.rule === 'mirror') || null;
  if (shuffleVariant && diff.pairs < 2) {
    throw new RangeError('shuffle variant requires at least 2 pairs');
  }
  const scoring = createScoring(scoringInput);
  const scoringValues = scoring.values;
  const memorizeSeconds = memorizeSecondsFor(diff, variantList);
  const seed = options.seed === undefined ? 0 : options.seed;
  const decideMs = options.decideMs === undefined ? RHYTHM.DECIDE_MS : options.decideMs;
  const judgeLockMs = options.judgeLockMs === undefined ? RHYTHM.JUDGE_LOCK_MS : options.judgeLockMs;
  const clock = options.clock || defaultClock;
  if (!Number.isFinite(seed)) throw new TypeError('seed must be a finite number');
  if (!Number.isFinite(decideMs) || decideMs <= 0) throw new RangeError('decideMs must be > 0');
  if (!Number.isFinite(judgeLockMs) || judgeLockMs < 0) throw new RangeError('judgeLockMs must be >= 0');
  /** @type {number | null} */
  let maxMistakes = null;
  if (options.maxMistakes !== undefined) {
    if (!Number.isInteger(options.maxMistakes) || options.maxMistakes < 1) {
      throw new RangeError('maxMistakes must be an integer >= 1');
    }
    maxMistakes = options.maxMistakes;
  }

  const listeners = new Set();
  /** @type {Record<string, any>} */
  let timers = {};
  let state = menuState();
  /** @type {any} */
  let cachedSnapshot = null;
  /** @type {number[] | null} */
  let mirrorPicks = null;

  function invalidateSnapshot() {
    cachedSnapshot = null;
  }

  function menuState() {
    return {
      phase: /** @type {'menu' | 'memorize' | 'play' | 'end'} */ ('menu'),
      over: false,
      win: false,
      seed: /** @type {number | null} */ (null),
      pairs: diff.pairs,
      cols: diff.cols,
      round: diff.round,
      deck: /** @type {{ id: number, pair: number }[]} */ ([]),
      hiddenIds: /** @type {number[]} */ ([]),
      mirroredIds: /** @type {number[]} */ ([]),
      swappedIds: /** @type {number[]} */ ([]),
      matchedIds: /** @type {Set<number>} */ (new Set()),
      matched: 0,
      firstCard: /** @type {number | null} */ (null),
      judgeLock: false,
      attempts: 0,
      misses: 0,
      timeouts: 0,
      combo: 0,
      maxCombo: 0,
      score: 0,
      bonus: 0,
      timeLeft: diff.round,
      used: 0,
      grade: 0,
    };
  }

  function clearTimers() {
    for (const key of ['memo', 'round', 'decide', 'lock']) {
      if (timers[key] != null) {
        clock.clearTimeout(timers[key]);
        timers[key] = null;
      }
    }
  }

  function mistakeLimitReached() {
    return maxMistakes !== null && state.misses + state.timeouts >= maxMistakes;
  }

  function emit(event) {
    for (const listener of [...listeners]) listener(event);
  }

  /** @param {number[]} picks 每对选中的槽位（按当前 deck 中该对两张牌的 id 升序） */
  function mirroredIdsFor(picks) {
    /** @type {number[]} */
    const mirrored = [];
    for (let pair = 0; pair < diff.pairs; pair++) {
      const ids = state.deck.filter((card) => card.pair === pair).map((card) => card.id);
      mirrored.push(ids[picks[pair]]);
    }
    return mirrored.sort((a, b) => a - b);
  }

  /** 进入对局瞬间的一次性洗牌：独立随机流选位置，只改牌位上的 pair，不改牌数/配对结构。 */
  function applyShuffle() {
    if (!shuffleVariant) return;
    invalidateSnapshot();
    const deck = state.deck;
    const rand = variantRng(state.seed, shuffleVariant.key);
    /** @type {number[]} */
    let moved;
    if (shuffleVariant.params.swap === 'pairs') {
      const pairOrder = shuffle(Array.from({ length: diff.pairs }, (_, index) => index), rand);
      const pairA = pairOrder[0];
      const pairB = pairOrder[1];
      const posA = deck.filter((card) => card.pair === pairA).map((card) => card.id);
      const posB = deck.filter((card) => card.pair === pairB).map((card) => card.id);
      for (let i = 0; i < 2; i++) {
        const tmp = deck[posA[i]].pair;
        deck[posA[i]].pair = deck[posB[i]].pair;
        deck[posB[i]].pair = tmp;
      }
      moved = [...posA, ...posB];
    } else {
      const order = shuffle(Array.from({ length: deck.length }, (_, index) => index), rand);
      const first = order[0];
      const second = order.find((id) => deck[id].pair !== deck[first].pair);
      const tmp = deck[first].pair;
      deck[first].pair = deck[second].pair;
      deck[second].pair = tmp;
      moved = [first, second];
    }
    state.swappedIds = moved.sort((a, b) => a - b);
    if (mirrorPicks) state.mirroredIds = mirroredIdsFor(mirrorPicks);
  }

  function startGame(action) {
    if (state.phase === 'memorize' || state.phase === 'play') return false;
    const startSeed = action.seed === undefined ? seed : action.seed;
    if (!Number.isFinite(startSeed)) return false;
    clearTimers();
    invalidateSnapshot();
    state = menuState();
    state.seed = startSeed;
    state.deck = createDeck(startSeed, diff);
    mirrorPicks = null;
    if (fogVariant) {
      const total = state.deck.length;
      const hideCount = Math.ceil(total * fogVariant.params.hideRatio);
      state.hiddenIds = shuffle(
        Array.from({ length: total }, (_, index) => index),
        variantRng(startSeed, fogVariant.key),
      ).slice(0, hideCount).sort((a, b) => a - b);
    }
    if (mirrorVariant) {
      const rand = variantRng(startSeed, mirrorVariant.key);
      mirrorPicks = [];
      for (let pair = 0; pair < diff.pairs; pair++) mirrorPicks.push(rand() < 0.5 ? 0 : 1);
      state.mirroredIds = mirroredIdsFor(mirrorPicks);
    }
    state.phase = 'memorize';
    const memoMs = memorizeSeconds * 1000;
    timers.memo = clock.setTimeout(() => {
      if (state.phase !== 'memorize' || state.over) return;
      applyShuffle();
      state.phase = 'play';
      invalidateSnapshot();
      scheduleRoundTick();
    }, memoMs);
    return true;
  }

  function scheduleRoundTick() {
    timers.round = clock.setTimeout(() => {
      if (state.phase !== 'play' || state.over) return;
      invalidateSnapshot();
      state.timeLeft -= 1;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        endGame(false, 'time');
        return;
      }
      scheduleRoundTick();
    }, 1000);
  }

  function flip(card) {
    if (state.phase !== 'play' || state.over || state.judgeLock) return false;
    if (!Number.isInteger(card) || card < 0 || card >= state.deck.length) return false;
    if (state.matchedIds.has(card) || card === state.firstCard) return false;
    const pair = state.deck[card].pair;
    emit({ type: 'FLIP', card, pair, phase: state.phase });
    invalidateSnapshot();

    if (state.firstCard === null) {
      state.firstCard = card;
      timers.decide = clock.setTimeout(onDecideTimeout, decideMs);
      return true;
    }

    if (timers.decide != null) {
      clock.clearTimeout(timers.decide);
      timers.decide = null;
    }
    const a = state.firstCard;
    state.attempts += 1;

    if (state.deck[a].pair === pair) {
      state.combo += 1;
      state.maxCombo = Math.max(state.maxCombo, state.combo);
      const points = scoring.matchPoints(state.combo);
      state.score += points;
      state.matched += 1;
      state.matchedIds.add(a);
      state.matchedIds.add(card);
      state.firstCard = null;
      emit({
        type: 'MATCH',
        cards: [a, card],
        combo: state.combo,
        points,
        score: state.score,
        matched: state.matched,
        pairs: state.pairs,
        phase: state.phase,
      });
      emit({ type: 'COMBO', combo: state.combo, maxCombo: state.maxCombo, phase: state.phase });
      if (state.matched === state.pairs) endGame(true, 'clear');
    } else {
      state.judgeLock = true;
      state.misses += 1;
      state.combo = 0;
      state.score = scoring.applyMiss(state.score);
      emit({
        type: 'MISS',
        cards: [a, card],
        penalty: scoringValues.MISS_PEN,
        score: state.score,
        misses: state.misses,
        combo: 0,
        phase: state.phase,
      });
      if (mistakeLimitReached()) {
        state.judgeLock = false;
        endGame(false, 'mistakes');
      } else {
        timers.lock = clock.setTimeout(() => {
          if (state.phase !== 'play' || state.over) return;
          invalidateSnapshot();
          state.firstCard = null;
          state.judgeLock = false;
        }, judgeLockMs);
      }
    }
    return true;
  }

  function onDecideTimeout() {
    if (state.phase !== 'play' || state.over || state.firstCard === null) return;
    invalidateSnapshot();
    const card = state.firstCard;
    state.timeouts += 1;
    state.combo = 0;
    state.firstCard = null;
    emit({ type: 'TIMEOUT', card, timeouts: state.timeouts, combo: 0, phase: state.phase });
    if (mistakeLimitReached()) {
      endGame(false, 'mistakes');
    }
  }

  function endGame(win, endReason) {
    if (state.over) return;
    invalidateSnapshot();
    state.over = true;
    state.win = win;
    state.phase = 'end';
    clearTimers();
    state.used = state.round - state.timeLeft;
    state.grade = gradeFor({ win, matched: state.matched, pairs: state.pairs });
    if (win) {
      state.bonus = scoring.clearBonus(state.timeLeft);
      state.score += state.bonus;
      emit({ type: 'CLEAR', bonus: state.bonus, timeLeft: state.timeLeft, score: state.score, phase: state.phase });
    }
    emit({
      type: 'GAME_END',
      win,
      endReason,
      score: state.score,
      matched: state.matched,
      pairs: state.pairs,
      attempts: state.attempts,
      misses: state.misses,
      timeouts: state.timeouts,
      mistakes: state.misses + state.timeouts,
      maxCombo: state.maxCombo,
      used: state.used,
      timeLeft: state.timeLeft,
      bonus: state.bonus,
      grade: state.grade,
      seed: state.seed,
      phase: state.phase,
    });
  }

  function quit() {
    clearTimers();
    invalidateSnapshot();
    mirrorPicks = null;
    state = menuState();
    return true;
  }

  function dispatch(action) {
    if (!action || typeof action.type !== 'string') return false;
    switch (action.type) {
      case 'START':
        return startGame(action);
      case 'FLIP':
        return flip(action.card);
      case 'QUIT':
        return quit();
      default:
        return false;
    }
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /**
   * 只读快照：首次读取深拷贝并深度冻结，状态未变时复用同一对象供 100ms 计时轮询低成本读取；
   * 任何状态变更（开局、洗牌换位、整秒计时、翻牌、判定锁/超时、终局、退出）都会失效并下次重建。
   * 快照本身与嵌套牌对象/数组均不可变，外部无法污染缓存。
   */
  function getState() {
    if (cachedSnapshot) return cachedSnapshot;
    cachedSnapshot = Object.freeze({
      phase: state.phase,
      over: state.over,
      win: state.win,
      seed: state.seed,
      difficulty: diff,
      pairs: diff.pairs,
      cols: diff.cols,
      round: diff.round,
      decideMs,
      judgeLockMs,
      deck: Object.freeze(state.deck.map((card) => Object.freeze({ ...card }))),
      hiddenIds: Object.freeze([...state.hiddenIds]),
      mirroredIds: Object.freeze([...state.mirroredIds]),
      swappedIds: Object.freeze([...state.swappedIds]),
      markSwapped: Boolean(shuffleVariant && shuffleVariant.params.markSwapped),
      matchedIds: Object.freeze([...state.matchedIds]),
      matched: state.matched,
      firstCard: state.firstCard,
      judgeLock: state.judgeLock,
      attempts: state.attempts,
      misses: state.misses,
      timeouts: state.timeouts,
      mistakes: state.misses + state.timeouts,
      maxMistakes,
      combo: state.combo,
      maxCombo: state.maxCombo,
      score: state.score,
      bonus: state.bonus,
      timeLeft: state.timeLeft,
      used: state.used,
      grade: state.grade,
    });
    return cachedSnapshot;
  }

  return Object.freeze({ dispatch, subscribe, getState });
}
