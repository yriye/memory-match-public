/** HUD 文案/状态更新（照搬 demo：分数/连击/步数/倒计时/记忆数字 + 限错失误计数）。 */

/**
 * @param {Record<string, any>} els
 * @param {boolean} show
 */
export function showHud(els, show) {
  els.hud.classList.toggle('hidden', !show);
  if (els.gameBar) els.gameBar.classList.toggle('hidden', !show);
}

/**
 * @param {Record<string, any>} els
 * @param {{ timeLeft: number, matched?: number, pairs?: number, mistakes?: number, maxMistakes?: number | null }} snapshot
 */
export function resetHud(els, { timeLeft, matched = 0, pairs = 0, mistakes = 0, maxMistakes = null }) {
  els.tval.textContent = String(timeLeft);
  els.tval.classList.remove('danger');
  els.sval.textContent = '0';
  els.cval.textContent = '-';
  els.aval.textContent = '0';
  if (els.gRemain) els.gRemain.textContent = '剩余 ' + (pairs - matched) + ' 对';
  setMistakes(els, mistakes, maxMistakes);
}

/**
 * 有限错关卡显示「失误 当前/上限」；无限错（maxMistakes 非正整数）隐藏。
 * @param {Record<string, any>} els
 * @param {number} mistakes
 * @param {number | null | undefined} maxMistakes
 */
export function setMistakes(els, mistakes = 0, maxMistakes = null) {
  if (!els.hMistakes) return;
  const limited = Number.isInteger(maxMistakes) && /** @type {number} */ (maxMistakes) >= 1;
  els.hMistakes.classList.toggle('hidden', !limited);
  if (!limited) {
    if (els.mval) els.mval.textContent = '';
    els.hMistakes.setAttribute('aria-label', '');
    return;
  }
  const count = Math.max(0, Math.floor(Number.isFinite(mistakes) ? mistakes : 0));
  if (els.mval) els.mval.textContent = count + '/' + maxMistakes;
  els.hMistakes.setAttribute('aria-label', '失误 ' + count + '/' + maxMistakes);
}

/** @param {Record<string, any>} els @param {number} matched @param {number} pairs */
export function setRemain(els, matched, pairs) {
  if (els.gRemain) els.gRemain.textContent = '剩余 ' + Math.max(0, pairs - matched) + ' 对';
}

/** @param {Record<string, any>} els @param {number} timeLeft */
export function setTime(els, timeLeft) {
  els.tval.textContent = String(timeLeft);
  els.tval.classList.toggle('danger', timeLeft <= 10);
}

/** @param {Record<string, any>} els @param {number} score */
export function setScore(els, score) {
  els.sval.textContent = String(score);
}

/** @param {Record<string, any>} els @param {number} combo */
export function setCombo(els, combo) {
  els.cval.textContent = combo > 0 ? '×' + combo : '-';
}

/** @param {Record<string, any>} els @param {number} steps */
export function setSteps(els, steps) {
  els.aval.textContent = String(steps);
}

/** @param {Record<string, any>} els @param {number} n */
export function setMemoNumber(els, n) {
  els.memoNum.textContent = String(n);
}
