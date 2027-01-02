import { SCORING } from '../../core/rules.js';
import { refreshBoard, renderBoard } from '../render/board.js';
import { resetHud, setCombo, setMistakes, setRemain, setScore, setSteps, setTime } from '../render/hud.js';

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
  setInterval: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setInterval(fn, ms),
  clearInterval: (/** @type {any} */ id) => clearInterval(id),
};
const LOCK_REJECT_MS = 220;

/**
 * 对局场景：牌桌/HUD 全部由 Core 事件流驱动更新（FLIP/MATCH/COMBO/MISS/TIMEOUT/CLEAR/GAME_END），
 * 倒计时数字从 Core 只读快照轮询同步；不读写 Core 内部状态。
 * 0005 juice 可另在 app 的 extraEventSubscribers 挂事件订阅，或复用 sfx/effects 挂点。
 * @param {{
 *   doc: Document,
 *   els: Record<string, any>,
 *   sfx: ReturnType<typeof import('../sfx/audio.js').createSfx>,
 *   effects: ReturnType<typeof import('../anim/effects.js').createEffects>,
 *   timers?: typeof defaultTimers,
 *   onGameEnd: (payload: { event: any, difficultyKey: string, baseSum: number, comboSum: number, pen: number }) => void,
 *   onTick?: (snapshot: any) => void,
 * }} options
 */
export function createPlayScene({ doc, els, sfx, effects, timers = defaultTimers, onGameEnd, onTick }) {
  /** @type {Map<number, HTMLElement>} */
  let cards = new Map();
  /** @type {(action: any) => boolean} */
  let dispatch = () => false;
  /** @type {() => any} */
  let getState = () => null;
  let judgeLockMs = 800;
  let difficultyKey = '';
  /** @type {number | null} */
  let pendingFirst = null;
  let attempts = 0;
  let stopped = true;
  /** @type {Readonly<typeof SCORING>} */
  let scoring = SCORING;
  /** @type {any} */
  let ring = null;
  /** @type {any} */
  let timeTimer = null;
  let lastTime = null;
  let stats = { baseSum: 0, comboSum: 0, pen: 0 };
  /** @type {readonly any[]} */
  let currentArts = [];
  /** @type {any} */
  let lockTimer = null;
  let judgeLocked = false;
  /** @type {HTMLElement | null} */
  let lockStatusEl = null;
  /** @type {Map<HTMLElement, any>} */
  let rejectTimers = new Map();

  function announceLock(text) {
    if (!lockStatusEl) {
      lockStatusEl = doc.createElement('span');
      lockStatusEl.id = 'judgeLockStatus';
      lockStatusEl.className = 'sr-only';
      lockStatusEl.setAttribute('role', 'status');
      lockStatusEl.setAttribute('aria-live', 'polite');
      doc.body.appendChild(lockStatusEl);
    }
    lockStatusEl.textContent = text;
  }

  function setBoardJudgeLock(on) {
    judgeLocked = on;
    els.board.classList.toggle('is-judge-lock', on);
    if (on) els.board.setAttribute('aria-busy', 'true');
    else els.board.removeAttribute('aria-busy');
    for (const el of cards.values()) {
      if (on) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    }
    announceLock(on ? '判定中，稍候再翻' : '');
  }

  function clearJudgeLock() {
    if (lockTimer != null) {
      timers.clearTimeout(lockTimer);
      lockTimer = null;
    }
    for (const [el, timer] of rejectTimers) {
      timers.clearTimeout(timer);
      el.classList.remove('lock-reject');
    }
    rejectTimers.clear();
    setBoardJudgeLock(false);
  }

  function pulseLockReject(el) {
    const prev = rejectTimers.get(el);
    if (prev != null) timers.clearTimeout(prev);
    el.classList.add('lock-reject');
    announceLock('稍候再翻牌');
    const timer = timers.setTimeout(() => {
      rejectTimers.delete(el);
      el.classList.remove('lock-reject');
    }, LOCK_REJECT_MS);
    rejectTimers.set(el, timer);
  }

  function pollTime() {
    if (stopped) return;
    const snap = getState();
    if (!snap || snap.timeLeft === lastTime) return;
    lastTime = snap.timeLeft;
    setTime(els, lastTime);
    if (onTick) onTick(snap);
  }

  function syncMistakes() {
    const snap = getState();
    if (snap) setMistakes(els, snap.mistakes, snap.maxMistakes);
  }

  function stop() {
    stopped = true;
    if (timeTimer != null) timers.clearInterval(timeTimer);
    timeTimer = null;
    if (ring) ring.stop();
    ring = null;
    pendingFirst = null;
    clearJudgeLock();
  }

  return {
    /**
     * 按 Core 只读快照渲染牌桌、重置 HUD、绑定翻牌指令；记牌阶段结束前不启动计时轮询。
     * @param {{ snapshot: any, arts: readonly { t: string, v: string, note?: string }[], dispatch: (action: any) => boolean, getState: () => any, difficultyKey: string, judgeLockMs?: number, scoring?: Readonly<typeof SCORING> }} options
     */
    prepare({ snapshot, arts, dispatch: dispatchFn, getState: getStateFn, difficultyKey: diffKey, judgeLockMs: lockMs, scoring: scoringRules }) {
      stop();
      stopped = false;
      dispatch = dispatchFn;
      getState = getStateFn;
      difficultyKey = diffKey;
      judgeLockMs = lockMs == null ? snapshot.judgeLockMs : lockMs;
      scoring = scoringRules || SCORING;
      attempts = 0;
      stats = { baseSum: 0, comboSum: 0, pen: 0 };
      currentArts = arts;
      els.board.dataset.pairs = String(snapshot.pairs);
      cards = renderBoard(doc, els.board, {
        deck: snapshot.deck, cols: snapshot.cols, arts,
        hiddenIds: snapshot.hiddenIds, mirroredIds: snapshot.mirroredIds,
        swappedIds: snapshot.markSwapped ? snapshot.swappedIds : [],
      });
      for (const [id, el] of cards) {
        el.addEventListener('click', () => {
          const accepted = dispatch({ type: 'FLIP', card: id });
          if (!accepted && judgeLocked) pulseLockReject(el);
        });
      }
      resetHud(els, snapshot);
      ring = effects.createRing({ ringWrap: els.ringWrap, ringFg: els.ringFg, durationMs: snapshot.decideMs });
      ring.stop();
    },

    beginPlay() {
      if (stopped) return;
      const snap = getState();
      if (snap && snap.swappedIds && snap.swappedIds.length > 0) {
        refreshBoard(cards, {
          deck: snap.deck,
          arts: currentArts,
          swappedIds: snap.markSwapped ? snap.swappedIds : [],
        });
      }
      for (const el of cards.values()) el.classList.remove('fogged');
      lastTime = snap.timeLeft;
      setTime(els, lastTime);
      if (onTick) onTick(snap);
      timeTimer = timers.setInterval(pollTime, 100);
    },

    /** @param {any} event Core 事件 */
    handleEvent(event) {
      if (stopped) return;
      switch (event.type) {
        case 'FLIP': {
          const el = cards.get(event.card);
          if (!el) return;
          sfx.flip();
          el.classList.add('flipped');
          if (pendingFirst === null) {
            pendingFirst = event.card;
            if (ring) ring.start();
          } else {
            pendingFirst = null;
            if (ring) ring.stop();
            attempts += 1;
            setSteps(els, attempts);
          }
          break;
        }
        case 'MATCH': {
          setRemain(els, event.matched, event.pairs);
          for (const id of event.cards) {
            const el = cards.get(id);
            if (el) {
              el.classList.remove('flipped', 'waiting', 'swapped');
              el.classList.add('matched');
            }
          }
          stats.baseSum += scoring.BASE;
          stats.comboSum += event.points - scoring.BASE;
          // 配对音由 juice 事件订阅按连击分级播放（combo 1 保留 demo 双音）
          setScore(els, event.score);
          effects.bump(els.sval);
          const second = cards.get(event.cards[1]);
          if (second) effects.floatText(doc, second, '+' + event.points, false);
          break;
        }
        case 'COMBO': {
          setCombo(els, event.combo);
          effects.bump(els.cval);
          break;
        }
        case 'MISS': {
          for (const id of event.cards) {
            const el = cards.get(id);
            if (el) {
              el.classList.remove('waiting');
              el.classList.add('wrong');
            }
          }
          sfx.miss();
          stats.pen += event.penalty;
          setScore(els, event.score);
          effects.bump(els.sval);
          setCombo(els, 0);
          syncMistakes();
          const second = cards.get(event.cards[1]);
          if (second) effects.floatText(doc, second, '-' + event.penalty, true);
          const unlockEls = event.cards.map((id) => cards.get(id)).filter(Boolean);
          timers.setTimeout(() => {
            for (const el of unlockEls) el.classList.remove('flipped', 'wrong');
          }, judgeLockMs);
          clearJudgeLock();
          setBoardJudgeLock(true);
          lockTimer = timers.setTimeout(() => {
            lockTimer = null;
            clearJudgeLock();
          }, judgeLockMs);
          break;
        }
        case 'TIMEOUT': {
          clearJudgeLock();
          if (ring) ring.stop();
          pendingFirst = null;
          const el = cards.get(event.card);
          sfx.timeout();
          setCombo(els, 0);
          syncMistakes();
          if (el) {
            el.classList.remove('flipped', 'waiting');
            el.classList.add('wrong');
            timers.setTimeout(() => el.classList.remove('wrong'), 450);
          }
          break;
        }
        case 'CLEAR': {
          sfx.win();
          effects.confetti(doc);
          break;
        }
        case 'GAME_END': {
          setTime(els, event.timeLeft);
          syncMistakes();
          if (!event.win) sfx.lose();
          const payload = { event, difficultyKey, baseSum: stats.baseSum, comboSum: stats.comboSum, pen: stats.pen };
          stop();
          onGameEnd(payload);
          break;
        }
        default:
          break;
      }
    },

    stop,
  };
}
