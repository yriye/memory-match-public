/**
 * 动画与反馈（照搬 demo bump/float/confetti/toast 与决策窗倒计时环）。
 * 0005 juice 可复用同一 effects 挂点或另行订阅事件流，本模块不碰 Core。
 */

const RING_C = 97.39;
const RAINBOW = ['#ff5c8a', '#ff9f43', '#ffd166', '#80ed99', '#4cc9f0', '#b388ff'];
const MAX_TILT_DEG = 10;

/**
 * @param {{
 *   setTimeout?: (fn: () => void, ms: number) => any,
 *   clearTimeout?: (id: any) => void,
 *   raf?: (fn: () => void) => any,
 *   cancelRaf?: (id: any) => void,
 *   now?: () => number,
 * }} [options]
 */
export function createEffects(options = {}) {
  const setT = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
  const clearT = options.clearTimeout || ((id) => clearTimeout(id));
  const now = options.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  /** @type {any} */
  let penaltyTimer = null;
  /** @type {any} */
  let activeToast = null;
  /** @type {(() => void) | null} */
  let dismissToast = null;
  const nativeRaf = typeof requestAnimationFrame === 'function'
    && typeof cancelAnimationFrame === 'function';
  const customRaf = typeof options.raf === 'function' && typeof options.cancelRaf === 'function';
  const raf = customRaf ? options.raf : nativeRaf
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setT(() => fn(now()), 16);
  const cancelRaf = customRaf ? options.cancelRaf : nativeRaf
    ? (id) => cancelAnimationFrame(id)
    : (id) => clearT(id);

  return {
    /** @param {HTMLElement} el */
    bump(el) {
      el.classList.remove('pop');
      void /** @type {any} */ (el).offsetWidth;
      el.classList.add('pop');
    },

    /** @param {Document} doc @param {HTMLElement} el @param {string} txt @param {boolean} neg */
    floatText(doc, el, txt, neg) {
      const f = doc.createElement('div');
      f.className = 'float' + (neg ? ' neg' : '');
      f.textContent = txt;
      el.appendChild(f);
      setT(() => f.remove(), 950);
    },

    /** 泡泡提示持续显示，直到下一次点击/按键或出现新提示。 @param {Document} doc @param {string} msg */
    toast(doc, msg) {
      if (dismissToast) dismissToast();
      const t = doc.createElement('div');
      t.className = 'toast';
      t.setAttribute('role', 'status');
      t.textContent = msg;
      doc.body.appendChild(t);
      activeToast = t;
      const onOperation = () => dismiss();
      const dismiss = () => {
        if (activeToast === t) {
          activeToast = null;
          dismissToast = null;
        }
        if (typeof t.remove === 'function') t.remove();
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('pointerdown', onOperation, true);
          doc.removeEventListener('keydown', onOperation, true);
          doc.removeEventListener('click', onOperation, true);
        }
      };
      dismissToast = dismiss;
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('pointerdown', onOperation, true);
        doc.addEventListener('keydown', onOperation, true);
        doc.addEventListener('click', onOperation, true);
      }
    },

    /** @param {Document} doc */
    confetti(doc) {
      const colors = ['#ffd166', '#ff5c8a', '#4cc9f0', '#80ed99', '#b388ff'];
      for (let i = 0; i < 26; i++) {
        const c = doc.createElement('i');
        c.className = 'cf';
        c.style.left = (Math.random() * 100) + 'vw';
        c.style.background = colors[i % colors.length];
        c.style.animationDelay = (Math.random() * 0.5) + 's';
        c.style.setProperty('--dx', ((Math.random() * 2 - 1) * 180) + 'px');
        doc.body.appendChild(c);
        setT(() => c.remove(), 3000);
      }
    },

    /**
     * 庆祝页持续彩纸：填满容器，由 CSS 无限循环飘落，直到容器被清空/关闭。
     * @param {HTMLElement} container
     * @param {number} [count]
     */
    celebrationConfetti(container, count = 36) {
      if (!container) return;
      const doc = container.ownerDocument || /** @type {any} */ (globalThis.document);
      if (!doc) return;
      container.replaceChildren();
      const colors = ['#ffd166', '#ff5c8a', '#4cc9f0', '#80ed99', '#b388ff', '#ff9f43'];
      const n = Math.max(1, Math.floor(count));
      for (let i = 0; i < n; i++) {
        const c = doc.createElement('i');
        c.className = 'ccf';
        c.style.setProperty('--x', (Math.random() * 100).toFixed(2) + 'vw');
        c.style.setProperty('--w', (6 + Math.random() * 6).toFixed(1) + 'px');
        c.style.setProperty('--h', (10 + Math.random() * 8).toFixed(1) + 'px');
        c.style.setProperty('--c', colors[i % colors.length]);
        c.style.setProperty('--r', Math.random() < 0.3 ? '50%' : '2px');
        c.style.setProperty('--dx', ((Math.random() * 2 - 1) * 120).toFixed(0) + 'px');
        c.style.setProperty('--rot', (360 + Math.random() * 720).toFixed(0) + 'deg');
        c.style.setProperty('--dur', (4 + Math.random() * 3.5).toFixed(2) + 's');
        c.style.setProperty('--delay', (-Math.random() * 5).toFixed(2) + 's');
        container.appendChild(c);
      }
    },

    /** @param {Document} doc @param {readonly HTMLElement[]} [targets] */
    goldenRipple(doc, targets) {
      const list = targets && targets.length ? targets : [doc.body];
      for (const target of list) {
        const r = doc.createElement('i');
        r.className = 'juice-ripple';
        target.appendChild(r);
        setT(() => r.remove(), 700);
      }
    },

    /** @param {Document} doc @param {number} [count] */
    rainbowParticles(doc, count = 18) {
      const n = Math.max(1, count);
      for (let i = 0; i < n; i++) {
        const p = doc.createElement('i');
        p.className = 'juice-rainbow';
        p.style.left = (Math.random() * 100) + 'vw';
        p.style.background = RAINBOW[i % RAINBOW.length];
        p.style.animationDelay = (Math.random() * 0.18) + 's';
        p.style.setProperty('--rbdx', ((Math.random() * 2 - 1) * 140) + 'px');
        doc.body.appendChild(p);
        setT(() => p.remove(), 1100);
      }
    },

    /** @param {Document} doc @param {number} [ms] */
    screenShake(doc, ms = 380) {
      const body = doc.body;
      body.classList.remove('juice-shake');
      void /** @type {any} */ (body).offsetWidth;
      body.classList.add('juice-shake');
      setT(() => body.classList.remove('juice-shake'), ms);
    },

    /** 失误/超时：视口边缘红晕短闪（不震屏、不拦操作）。 */
    penaltyFlash(doc, ms = 300) {
      if (penaltyTimer != null) clearT(penaltyTimer);
      const body = doc.body;
      body.classList.remove('juice-penalty');
      void /** @type {any} */ (body).offsetWidth;
      body.classList.add('juice-penalty');
      penaltyTimer = setT(() => {
        penaltyTimer = null;
        body.classList.remove('juice-penalty');
      }, ms);
    },

    /** @param {Document} doc @param {number} [ms] */
    slowmo(doc, ms = 800) {
      const body = doc.body;
      body.classList.add('juice-slowmo');
      const glow = doc.createElement('div');
      glow.className = 'juice-slowmo-glow';
      glow.innerHTML = '<span>慢镜高光</span>';
      body.appendChild(glow);
      setT(() => {
        body.classList.remove('juice-slowmo');
        glow.remove();
      }, ms);
    },

    /**
     * 翻牌 3D 倾斜随光标：CSS 变量 --tilt-x/--tilt-y 由 .card 的 transform 消费。
     * pointermove 只记录最新坐标，布局读取与计算经 rAF 每帧至多一次（位置/缩放变化下一帧生效）。
     * @param {HTMLElement} card
     * @returns {() => void} 清理函数：取消待办帧、移除监听并归零
     */
    tiltCard(card) {
      /** @type {{ clientX: number, clientY: number } | null} */
      let pending = null;
      /** @type {any} */
      let frame = null;
      const apply = () => {
        frame = null;
        const e = pending;
        pending = null;
        if (!e) return;
        const rect = typeof /** @type {any} */ (card).getBoundingClientRect === 'function'
          ? /** @type {any} */ (card).getBoundingClientRect()
          : null;
        if (!rect || !rect.width || !rect.height) return;
        const x = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
        const y = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
        card.style.setProperty('--tilt-x', (-y * MAX_TILT_DEG).toFixed(2) + 'deg');
        card.style.setProperty('--tilt-y', (x * MAX_TILT_DEG).toFixed(2) + 'deg');
      };
      /** @param {PointerEvent} e */
      const onMove = (e) => {
        pending = { clientX: e.clientX, clientY: e.clientY };
        if (frame == null) frame = raf(apply);
      };
      const cancel = () => {
        pending = null;
        if (frame != null) {
          cancelRaf(frame);
          frame = null;
        }
      };
      const onLeave = () => {
        cancel();
        card.style.setProperty('--tilt-x', '0deg');
        card.style.setProperty('--tilt-y', '0deg');
      };
      card.addEventListener('pointermove', /** @type {any} */ (onMove));
      card.addEventListener('pointerleave', /** @type {any} */ (onLeave));
      return () => {
        cancel();
        card.removeEventListener('pointermove', /** @type {any} */ (onMove));
        card.removeEventListener('pointerleave', /** @type {any} */ (onLeave));
        card.style.setProperty('--tilt-x', '0deg');
        card.style.setProperty('--tilt-y', '0deg');
      };
    },

    /**
     * 决策窗倒计时环（首牌翻开后运行，超时由 Core TIMEOUT 事件收口）。
     * @param {{ ringWrap: HTMLElement, ringFg: HTMLElement, durationMs: number }} ring
     */
    createRing({ ringWrap, ringFg, durationMs }) {
      let rafId = null;
      let running = false;
      let decideStart = 0;
      const loop = () => {
        if (!running) return;
        const p = (now() - decideStart) / durationMs;
        if (p >= 1) {
          /** @type {any} */ (ringFg).style.strokeDashoffset = RING_C.toFixed(1);
          running = false;
          rafId = null;
          return;
        }
        /** @type {any} */ (ringFg).style.strokeDashoffset = (RING_C * p).toFixed(1);
        rafId = raf(loop);
      };
      return {
        start() {
          if (running) cancelRaf(rafId);
          running = true;
          decideStart = now();
          ringWrap.classList.remove('hidden');
          rafId = raf(loop);
        },
        stop() {
          if (rafId != null) cancelRaf(rafId);
          rafId = null;
          running = false;
          ringWrap.classList.add('hidden');
        },
      };
    },
  };
}
