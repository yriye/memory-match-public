/**
 * Juice（T5 局内感官反馈强化）：全部作为 Core 事件流与时间快照的旁观订阅者挂在 UI 层。
 * 零计分影响、不读写 Core 内部状态；所有声音走 sfx（mute 单键全局覆盖），动画走 effects。
 * 阈值：连击 ≥2 配对音上行；≥3 暖色边框；≥5 呼吸闪烁+金色波纹；≥8 急闪高热+全屏微震+彩虹粒子；
 * 剩最后 1 对且时间 <10s 触发 0.8s 慢镜高光；3/5/8 里程碑叠一记铃音；失误/超时清热度并红晕短闪。
 * 0008：最后 10 秒残秒紧张感（倒计时红闪 + 内缘暗角 + 合成心跳 10–6s 每秒一组 / 5–1s 每 0.5s 一组）。
 */

import { comboNoteFrequency } from '../sfx/audio.js';

export const JUICE = Object.freeze({
  COMBO_NOTE_MIN: 2,
  HEAT_WARM_MIN: 3,
  HEAT_HOT_MIN: 5,
  HEAT_BLAZE_MIN: 8,
  MILESTONES: Object.freeze([3, 5, 8]),
  RIPPLE_MIN: 5,
  SHAKE_MIN: 8,
  RAINBOW_COUNT: 18,
  SLOWMO_MS: 800,
  SLOWMO_TIME_LIMIT: 10,
  SLOWMO_REMAIN_PAIRS: 1,
  FINAL_TENSION_SECONDS: 10,
  FINAL_FAST_SECONDS: 5,
  FINAL_FAST_MID_MS: 500,
});

const HEAT_CLASSES = ['heat-warm', 'heat-hot', 'heat-blaze'];

/** @param {number} combo @returns {'none' | 'warm' | 'hot' | 'blaze'} */
function heatTierFor(combo) {
  if (combo >= JUICE.HEAT_BLAZE_MIN) return 'blaze';
  if (combo >= JUICE.HEAT_HOT_MIN) return 'hot';
  if (combo >= JUICE.HEAT_WARM_MIN) return 'warm';
  return 'none';
}

/**
 * @param {{
 *   doc: Document,
 *   els: Record<string, any>,
 *   sfx: ReturnType<typeof import('../sfx/audio.js').createSfx>,
 *   effects: ReturnType<typeof import('../anim/effects.js').createEffects>,
 *   timers?: { setTimeout: (fn: () => void, ms: number) => any, clearTimeout: (id: any) => void },
 * }} options
 */
export function createJuice({ doc, els, sfx, effects, timers }) {
  const t = timers || {
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
    clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
  };
  let slowmoTriggered = false;
  let slowmoCount = 0;
  let lastCombo = 0;
  let lastTier = 'none';
  let heat = 'none';
  /** @type {{ combo: number, tier: string, freqs: number[] }[]} */
  let history = [];
  let finalActive = false;
  let finalLastTime = null;
  /** @type {any} */
  let finalMidTimer = null;

  // 整页连击热度覆盖层：纯装饰、固定定位、pointer-events:none，不参与布局也不拦点击。
  const heatEl = doc.createElement('div');
  heatEl.className = 'juice-heat';
  doc.body.appendChild(heatEl);

  // 残秒内缘暗角覆盖层：显隐/节奏由 body 上的 final-tension / final-slow / final-fast 驱动。
  const finalEl = doc.createElement('div');
  finalEl.className = 'juice-final';
  doc.body.appendChild(finalEl);

  /** @type {(() => void)[]} */
  const tiltCleanups = [];

  function clearTilts() {
    while (tiltCleanups.length) tiltCleanups.pop()();
  }

  function clearFinalMid() {
    if (finalMidTimer != null) {
      t.clearTimeout(finalMidTimer);
      finalMidTimer = null;
    }
  }

  function clearFinalTension() {
    clearFinalMid();
    finalActive = false;
    finalLastTime = null;
    doc.body.classList.remove('final-tension', 'final-slow', 'final-fast');
  }

  /** @param {any} snapshot Core 只读快照；仅 play 且 0<timeLeft≤10 生效，心跳随整秒切换并在快拍补半拍。 */
  function updateFinalTension(snapshot) {
    const inTension = !!snapshot
      && snapshot.phase === 'play'
      && snapshot.timeLeft > 0
      && snapshot.timeLeft <= JUICE.FINAL_TENSION_SECONDS;
    if (!inTension) {
      if (finalActive) clearFinalTension();
      return;
    }
    const tier = snapshot.timeLeft <= JUICE.FINAL_FAST_SECONDS ? 'fast' : 'slow';
    if (!finalActive) {
      finalActive = true;
      doc.body.classList.add('final-tension');
    }
    if (!doc.body.classList.contains('final-' + tier)) {
      doc.body.classList.toggle('final-slow', tier === 'slow');
      doc.body.classList.toggle('final-fast', tier === 'fast');
    }
    if (snapshot.timeLeft !== finalLastTime) {
      finalLastTime = snapshot.timeLeft;
      clearFinalMid();
      sfx.heartbeat();
      if (tier === 'fast') {
        finalMidTimer = t.setTimeout(() => {
          finalMidTimer = null;
          if (finalActive) sfx.heartbeat();
        }, JUICE.FINAL_FAST_MID_MS);
      }
    }
  }

  /** @param {'none' | 'warm' | 'hot' | 'blaze'} tier */
  function setHeat(tier) {
    heat = tier;
    for (const cls of HEAT_CLASSES) heatEl.classList.remove(cls);
    if (tier !== 'none') heatEl.classList.add('heat-' + tier);
  }

  function clearHeat() {
    setHeat('none');
    doc.body.classList.remove('juice-penalty');
  }

  function cardElements(ids) {
    const out = [];
    const cards = Array.from(els.board.children);
    for (const id of ids || []) {
      const el = cards.find((/** @type {any} */ c) => c.dataset && c.dataset.card === String(id));
      if (el) out.push(el);
    }
    return out;
  }

  function triggerSlowmo() {
    if (slowmoTriggered) return;
    slowmoTriggered = true;
    slowmoCount += 1;
    effects.slowmo(doc, JUICE.SLOWMO_MS);
  }

  function checkSlowmo(snapshot) {
    if (!snapshot || slowmoTriggered) return;
    if (snapshot.pairs > 0
      && snapshot.matched === snapshot.pairs - JUICE.SLOWMO_REMAIN_PAIRS
      && snapshot.timeLeft < JUICE.SLOWMO_TIME_LIMIT) {
      triggerSlowmo();
    }
  }

  return {
    /** 新一局：重置触发状态，并给当前牌桌挂上随光标的 3D 倾斜。 */
    prepare() {
      slowmoTriggered = false;
      slowmoCount = 0;
      lastCombo = 0;
      lastTier = 'none';
      history = [];
      clearHeat();
      clearFinalTension();
      clearTilts();
      for (const card of els.board.children) {
        const dispose = effects.tiltCard(card);
        if (typeof dispose === 'function') tiltCleanups.push(dispose);
      }
    },

    /** 中途退出/离开对局：清空热度、惩罚层、残秒紧张感与牌桌倾斜（下次 prepare 重新挂载）。 */
    reset() {
      lastCombo = 0;
      lastTier = 'none';
      clearHeat();
      clearFinalTension();
      clearTilts();
    },

    /**
     * 事件流旁观订阅：MATCH 按连击分级触发音阶/里程碑铃/边框热度/波纹/微震粒子；
     * MISS/TIMEOUT 清热度并红晕短闪；GAME_END 清热度；并检查终局慢镜条件。
     * @param {any} event
     * @param {{ game?: { getState: () => any } }} [context]
     */
    onEvent(event, context) {
      if (!event) return;
      if (event.type === 'MISS' || event.type === 'TIMEOUT') {
        lastCombo = 0;
        clearHeat();
        effects.penaltyFlash(doc);
        return;
      }
      // 退出对局由 app.quitToMenu 调 reset() 清热度（Core 的 QUIT 不发事件）
      if (event.type === 'GAME_END') {
        clearHeat();
        clearFinalTension();
        return;
      }
      if (event.type !== 'MATCH') return;
      const combo = event.combo;
      lastCombo = combo;
      const targets = cardElements(event.cards);
      const snapshot = context && context.game && typeof context.game.getState === 'function'
        ? context.game.getState()
        : null;
      const first = snapshot && snapshot.deck ? snapshot.deck[event.cards[0]] : null;

      // 配对音：有专属配对音的系列（麻将/节气）由 sfx.match 按 pair 替代；其余 combo 1 保留 demo 双音，combo ≥2 逐级上行
      sfx.match(combo, first ? first.pair : undefined);
      if (JUICE.MILESTONES.includes(combo)) sfx.chime();
      let freqs = combo >= JUICE.COMBO_NOTE_MIN ? [comboNoteFrequency(combo)] : [740, 1108];

      setHeat(heatTierFor(combo));

      let tier = 'base';
      if (combo >= JUICE.COMBO_NOTE_MIN) tier = 'note';
      if (combo >= JUICE.RIPPLE_MIN) {
        effects.goldenRipple(doc, targets.length ? targets : undefined);
        tier = 'ripple';
      }
      if (combo >= JUICE.SHAKE_MIN) {
        effects.screenShake(doc);
        effects.rainbowParticles(doc, JUICE.RAINBOW_COUNT);
        tier = 'shake';
      }
      lastTier = tier;
      history.push({ combo, tier, freqs });

      if (snapshot) checkSlowmo(snapshot);
    },

    /** 对局计时轮询快照（Core 只读 getState）：时间跌破阈值时检查慢镜条件并驱动残秒紧张感。 */
    onTick(snapshot) {
      checkSlowmo(snapshot);
      updateFinalTension(snapshot);
    },

    getState() {
      return {
        lastCombo,
        lastTier,
        heat,
        slowmoTriggered,
        slowmoCount,
        history: history.map((entry) => ({ ...entry, freqs: [...entry.freqs] })),
      };
    },
  };
}
