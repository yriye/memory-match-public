import { setMemoNumber } from '../render/hud.js';

/** 屏幕正中倒计时只在最后 3 秒出现（顶部横条仍从记忆开始就显示完整倒数）。 */
export const MEMO_CENTER_START = 3;

/**
 * 记忆阶段倒计时显示值：整秒照搬（5/4/3/…），不足 1 秒显示小数（暗影 0.5s → 0.5）。
 * @param {number} ms
 * @returns {number}
 */
export function memorizeStartNumber(ms) {
  return ms < 1000 ? ms / 1000 : Math.ceil(ms / 1000);
}

const defaultTimers = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
  setInterval: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setInterval(fn, ms),
  clearInterval: (/** @type {any} */ id) => clearInterval(id),
};

/**
 * 记牌场景：翻面展示全部牌面 + 顶部倒计时横条（从一开始显示完整倒数）+ 最后 3 秒牌面中央短促数字闪现
 * （每秒只出现约 0.52s 即淡出，其余时间牌面完全无遮挡）+ 与中央数字同帧的鼓点音效。
 * @param {{
 *   els: Record<string, any>,
 *   timers?: typeof defaultTimers,
 *   sfx?: ReturnType<typeof import('../sfx/audio.js').createSfx> | null,
 * }} options
 */
export function createMemorizeScene({ els, timers = defaultTimers, sfx = null }) {
  /** @type {any} */
  let timeoutId = null;
  /** @type {any[]} */
  let tickIds = [];
  let lastNum = 0;

  function clear() {
    for (const id of tickIds) timers.clearTimeout(id);
    tickIds = [];
    if (timeoutId != null) timers.clearTimeout(timeoutId);
    timeoutId = null;
  }

  function resetCount() {
    lastNum = 0;
    els.memoNum.textContent = '';
    els.memoNum.classList.remove('pop');
    els.memoCount.classList.add('hidden');
    els.memoCount.classList.remove('pop');
    els.memoCount.textContent = '';
  }

  /** @param {number} n */
  function showCount(n) {
    if (n <= 0 || n === lastNum) return;
    lastNum = n;
    setMemoNumber(els, n);
    els.memoNum.classList.remove('pop');
    void els.memoNum.offsetWidth; // 强制回流以重播横条数字弹入
    els.memoNum.classList.add('pop');
    if (n > MEMO_CENTER_START) return; // 前段只更新顶部数字，中央闪现与鼓点留给最后 3 秒
    els.memoCount.classList.remove('hidden');
    els.memoCount.textContent = String(n);
    els.memoCount.classList.remove('pop');
    void els.memoCount.offsetWidth;
    els.memoCount.classList.add('pop');
    if (sfx) sfx.tick();
  }

  return {
    /**
     * @param {{ ms: number, onDone: () => void }} options
     */
    start({ ms, onDone }) {
      clear();
      els.board.classList.add('reveal');
      els.memoTip.classList.remove('hidden');
      els.memoNum.classList.remove('pop');
      els.memoCount.classList.add('hidden');
      els.memoCount.classList.remove('pop');
      els.memoCount.textContent = '';
      lastNum = 0;
      const startNum = memorizeStartNumber(ms);
      showCount(startNum); // 顶部立即显示倒数；<=3 秒时中央闪现与“咚”同帧触发
      // 每秒整点切换数字（与整点严格对齐，无轮询漂移）
      for (let k = 1; k < startNum; k++) {
        const remain = startNum - k;
        const at = ms - remain * 1000;
        tickIds.push(timers.setTimeout(() => {
          showCount(remain);
        }, at));
      }
      timeoutId = timers.setTimeout(() => {
        clear();
        els.board.classList.remove('reveal');
        els.memoTip.classList.add('hidden');
        resetCount();
        if (sfx) sfx.go(); // 归零一记“当”：记牌结束、开始对局
        onDone();
      }, ms);
    },

    cancel() {
      clear();
      els.board.classList.remove('reveal');
      els.memoTip.classList.add('hidden');
      resetCount();
    },
  };
}
