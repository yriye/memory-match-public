/**
 * 音效：WebAudio 合成（频率/时长/波形/音量照搬 demo SFX）+ 四季 CC0 采样文件（ui/sfx/samples/*.wav）。
 * 静音全局开关；init 需在用户手势（开始/再来一局）里调用以解锁 AudioContext。
 * 0005 juice：连击 ≥2 的配对音走 C-E-G-B-C… 逐级八度上行的五度/三度分解和弦（A4=440，C5=523.25）。
 * 0007：超时音为下行两音（区别于翻错的单低音），连击里程碑叠一记短促高音铃（chime）。
 * 0008：残秒心跳为低沉双拍（lub-dub），音量低于配对/胜利音，替代原 ≤5s 滴答。
 * 0013：结算每颗已获星短促上行合成音（按星序升高），0 星不响；沿用全局静音。
 * 音效优化：整体音量提升（SFX_MASTER_GAIN）；win 改为《最终幻想》经典胜利号角旋律（用户确认自用非商用）；
 * 麻将系列配对播一记"啪"的拍牌声；playMusic/playVoice 供背景音乐绕过音效静音（背景乐单独开关）；
 * 记牌倒计时为“咚 咚 咚 当”：3/2/1 各一记 G 调暖木琴鼓点“咚”，归零一记 C 大调钟琴和弦“当”（表示正式开局，BGM 同步淡入不抢声）。
 * 0016：二十四节气按配对牌面所属季节（春夏秋冬四类）播四季采样（ui/sfx/samples/*.wav，CC0）；
 * 采样未就绪/失败时回退默认配对音；有专属配对音的系列（麻将/节气）在专属音可用时替代原配对双音与连击音阶。
 * 2026-12-30 WebAudio 引擎升级：音符起音包络防爆音、按乐器低通/揉弦（VOICE_TONE）、
 * BGM 总线压限后接高低架 EQ + 程序化立体声混响 + 磁带式软削波（全部零外部素材，缺节点时逐级降级）。
 */

import { SOLAR_SEASON_BY_ITEM, SOLAR_SEASON_SAMPLES } from './solar.js';

/** C-E-G-B 四个音在一个八度内的半音偏移（相对 C）。 */
export const COMBO_NOTE_SEMITONES = Object.freeze([0, 4, 7, 11]);
const C5 = 523.2511306011972;
const STAR_BASE = 880; // A5；三颗星按大三和弦上行 → A5 / C#6 / E6
const STAR_SEMITONES = Object.freeze([0, 4, 7]);
/** 全局音量倍率：3.2 → 3.5（用户要求音乐与音效整体再提一点点，约 +0.8dB，峰值仍留余量）。 */
export const SFX_MASTER_GAIN = 3.5;
/** 四季采样播放增益（采样已做 -16 LUFS 归一，不再乘 SFX_MASTER_GAIN 以免削波；0.9 → 0.98 同步略升）。 */
export const SOLAR_SAMPLE_GAIN = 0.98;

/**
 * 连击音高：combo 2 → C5，3 → E5，4 → G5，5 → B5，6 → C6… 逐音严格递增不回落。
 * @param {number} combo
 * @returns {number}
 */
export function comboNoteFrequency(combo) {
  const step = Math.max(0, Math.floor(combo) - 2);
  const octave = Math.floor(step / COMBO_NOTE_SEMITONES.length);
  const semitone = COMBO_NOTE_SEMITONES[step % COMBO_NOTE_SEMITONES.length];
  return C5 * 2 ** octave * 2 ** (semitone / 12);
}

/**
 * 结算逐星音高：第 0/1/2 颗星 → A5 / C#6 / E6，逐颗上行。
 * @param {number} index
 * @returns {number}
 */
export function starNoteFrequency(index) {
  const step = Math.max(0, Math.floor(Number(index)) || 0);
  const semitone = STAR_SEMITONES[Math.min(step, STAR_SEMITONES.length - 1)];
  return STAR_BASE * 2 ** (semitone / 12);
}

/**
 * 乐器音色预设（WebAudio 多泛音合成，无采样文件）：每项 [倍频, 波形, 相对音量, 时值衰减比例]。
 * 供背景音乐按牌面题材换配器：钢琴/电吉他/长笛/琵琶/古琴/马林巴/弦乐铺底/芯片等；
 * 单簧管与木块供首页曲第二遍循环加入新音色。
 */
export const MUSIC_VOICES = Object.freeze({
  piano: Object.freeze([[1, 'triangle', 1, 1], [2, 'sine', 0.34, 0.65], [3, 'sine', 0.12, 0.45], [4, 'sine', 0.05, 0.3]]),
  /** 三角钢琴：微失谐双弦 + 短促击弦高次泛音，比通用 piano 更亮更有颗粒感。 */
  grandPiano: Object.freeze([[1, 'triangle', 0.76, 1], [1.0012, 'triangle', 0.3, 0.92], [2, 'sine', 0.28, 0.55], [3, 'sine', 0.1, 0.35], [5, 'sine', 0.045, 0.14]]),
  eguitar: Object.freeze([[1, 'sawtooth', 0.78, 1], [1.004, 'square', 0.18, 0.95], [2, 'triangle', 0.1, 0.55]]),
  flute: Object.freeze([[1, 'sine', 1, 1], [1, 'triangle', 0.18, 1], [2, 'sine', 0.07, 1]]),
  viola: Object.freeze([[1, 'triangle', 0.72, 1], [1, 'sine', 0.42, 1], [2, 'sine', 0.1, 1]]),
  pipa: Object.freeze([[1, 'triangle', 0.85, 1], [2, 'sine', 0.36, 0.5], [3, 'sawtooth', 0.07, 0.3]]),
  guqin: Object.freeze([[1, 'triangle', 0.92, 1], [2, 'sine', 0.18, 0.55], [3, 'sine', 0.05, 0.4]]),
  marimba: Object.freeze([[1, 'sine', 1, 1], [4, 'sine', 0.22, 0.28], [2, 'triangle', 0.1, 0.4]]),
  strings: Object.freeze([[1, 'sine', 0.8, 1], [1, 'triangle', 0.28, 1], [2, 'sine', 0.06, 1]]),
  cello: Object.freeze([[1, 'triangle', 0.85, 1], [1, 'sine', 0.45, 1], [2, 'sawtooth', 0.12, 0.7], [3, 'sine', 0.06, 0.45]]),
  synthpad: Object.freeze([[1, 'sawtooth', 0.25, 1], [1, 'sine', 0.75, 1], [2, 'triangle', 0.08, 1]]),
  warmpad: Object.freeze([[1, 'sine', 1, 1], [2, 'sine', 0.07, 1]]),
  bass: Object.freeze([[1, 'sine', 1, 1], [2, 'triangle', 0.12, 1]]),
  ebass: Object.freeze([[1, 'triangle', 1, 1], [2, 'square', 0.12, 0.9]]),
  harp: Object.freeze([[1, 'sine', 1, 1], [2, 'sine', 0.18, 0.65], [3, 'triangle', 0.06, 0.45]]),
  glock: Object.freeze([[1, 'sine', 1, 1], [2, 'triangle', 0.18, 0.5]]),
  clarinet: Object.freeze([[1, 'square', 0.22, 0.95], [1, 'triangle', 0.7, 1], [2, 'sine', 0.1, 0.7], [3, 'triangle', 0.05, 0.5]]),
  woodblock: Object.freeze([[1, 'triangle', 1, 0.35], [1.5, 'sine', 0.25, 0.2]]),
  pulse: Object.freeze([[1, 'sawtooth', 1, 1]]),
  chipLead: Object.freeze([[1, 'square', 1, 1]]),
  chipArp: Object.freeze([[1, 'square', 0.7, 1]]),
  chipPad: Object.freeze([[1, 'triangle', 0.8, 1], [2, 'triangle', 0.12, 1]]),
  chipBass: Object.freeze([[1, 'triangle', 1, 1]]),
  /** 失真电吉他：锯齿+微失谐方波制造过载颗粒感，泛音逐步衰减。 */
  overdrive: Object.freeze([[1, 'sawtooth', 0.62, 1], [1.006, 'square', 0.26, 0.92], [2, 'sawtooth', 0.16, 0.6], [3, 'square', 0.06, 0.35]]),
  /** 节奏吉他：短促强力和弦拨奏，颗粒感比主奏更紧。 */
  rhythmGuitar: Object.freeze([[1, 'sawtooth', 0.55, 0.85], [1.008, 'square', 0.22, 0.65], [2, 'sawtooth', 0.12, 0.4]]),
  /** 摇滚管风琴：多档谐波持续铺底，副歌/高潮加入加厚合奏。 */
  rockOrgan: Object.freeze([[1, 'sine', 0.85, 1], [2, 'sine', 0.42, 1], [3, 'triangle', 0.16, 0.9], [4, 'sine', 0.08, 0.8]]),
  /** 中音萨克斯：簧片泛音带微失谐，高潮/过门处做对答独奏。 */
  sax: Object.freeze([[1, 'sawtooth', 0.62, 1], [1.004, 'triangle', 0.28, 0.95], [2, 'sine', 0.2, 0.85], [3, 'triangle', 0.12, 0.65], [5, 'sine', 0.05, 0.45]]),
  /** 铜管齐奏：短促强力和弦刺音，副歌/高潮入口加厚冲击。 */
  brass: Object.freeze([[1, 'sawtooth', 0.55, 0.95], [1.005, 'square', 0.2, 0.8], [2, 'sawtooth', 0.18, 0.55], [3, 'triangle', 0.08, 0.35]]),
  /** 重型主音电吉他：比 overdrive 更厚的高频失真与八度泛音，担当推进主奏。 */
  leadGuitar: Object.freeze([[1, 'sawtooth', 0.58, 1], [1.008, 'square', 0.24, 0.94], [2, 'sawtooth', 0.22, 0.68], [3, 'square', 0.11, 0.45], [4, 'sawtooth', 0.05, 0.3]]),
  /** 重型电贝斯：锯齿基音叠方波中频与八度泛音，厚实推进。 */
  heavyBass: Object.freeze([[1, 'sawtooth', 0.7, 1], [1, 'square', 0.22, 0.95], [2, 'triangle', 0.24, 0.72], [3, 'sine', 0.08, 0.5]]),
  /** 击弦古钢琴（Clav）：短促明亮的反拍和弦颗粒。 */
  clavinet: Object.freeze([[1, 'square', 0.42, 0.85], [2, 'sawtooth', 0.26, 0.55], [3, 'triangle', 0.1, 0.4]]),
  /** 鼓组音体：底鼓用下潜滑音（playBgmSlide），军鼓/踩镲/吊镲另叠滤波白噪声。 */
  kick: Object.freeze([[1, 'sine', 1, 1], [2, 'triangle', 0.18, 0.25]]),
  snare: Object.freeze([[1, 'triangle', 0.32, 0.4], [3, 'sawtooth', 0.22, 0.2]]),
  hat: Object.freeze([[1, 'square', 0.05, 0.15]]),
});

/**
 * 乐器音色塑形（WebAudio 引擎升级）：attack 秒数做无爆音起音，lowpass 低通削掉锯齿毛刺，
 * vibrato 为长音加轻微揉弦（用 detune 自动化，不新增振荡器节点）。芯片波刻意不加滤波保留 8-bit 味。
 */
const VOICE_TONE = Object.freeze({
  piano: Object.freeze({ attack: 0.004, lowpass: 5600 }),
  grandPiano: Object.freeze({ attack: 0.002, lowpass: 6200 }),
  eguitar: Object.freeze({ attack: 0.006, lowpass: 3800 }),
  flute: Object.freeze({ attack: 0.05, lowpass: 5200, vibrato: Object.freeze({ rate: 5, cents: 7 }) }),
  viola: Object.freeze({ attack: 0.06, lowpass: 4200, vibrato: Object.freeze({ rate: 4.8, cents: 8 }) }),
  pipa: Object.freeze({ attack: 0.003, lowpass: 6000 }),
  guqin: Object.freeze({ attack: 0.006, lowpass: 5200 }),
  marimba: Object.freeze({ attack: 0.002, lowpass: 7500 }),
  strings: Object.freeze({ attack: 0.09, lowpass: 4200, vibrato: Object.freeze({ rate: 4.6, cents: 5 }) }),
  cello: Object.freeze({ attack: 0.045, lowpass: 2800, vibrato: Object.freeze({ rate: 4.5, cents: 6 }) }),
  synthpad: Object.freeze({ attack: 0.07, lowpass: 3400, vibrato: Object.freeze({ rate: 4.2, cents: 5 }) }),
  warmpad: Object.freeze({ attack: 0.08, lowpass: 3600 }),
  bass: Object.freeze({ attack: 0.008, lowpass: 1200 }),
  ebass: Object.freeze({ attack: 0.005, lowpass: 1800 }),
  harp: Object.freeze({ attack: 0.003, lowpass: 6500 }),
  glock: Object.freeze({ attack: 0.002, lowpass: 9000 }),
  clarinet: Object.freeze({ attack: 0.035, lowpass: 4000, vibrato: Object.freeze({ rate: 5, cents: 5 }) }),
  woodblock: Object.freeze({ attack: 0.001, lowpass: 8000 }),
  pulse: Object.freeze({ attack: 0.004, lowpass: 2200 }),
  overdrive: Object.freeze({ attack: 0.005, lowpass: 3600 }),
  rhythmGuitar: Object.freeze({ attack: 0.004, lowpass: 3400 }),
  rockOrgan: Object.freeze({ attack: 0.03, lowpass: 5000, vibrato: Object.freeze({ rate: 4.8, cents: 4 }) }),
  sax: Object.freeze({ attack: 0.02, lowpass: 3000, vibrato: Object.freeze({ rate: 5.2, cents: 9 }) }),
  brass: Object.freeze({ attack: 0.012, lowpass: 3400 }),
  leadGuitar: Object.freeze({ attack: 0.004, lowpass: 4000 }),
  heavyBass: Object.freeze({ attack: 0.004, lowpass: 1400 }),
  clavinet: Object.freeze({ attack: 0.002, lowpass: 4600 }),
  snare: Object.freeze({ attack: 0.001, lowpass: 5000 }),
  slide: Object.freeze({ attack: 0.004, lowpass: 3200 }),
});

/** 长音揉弦：在音符中后段用 detune 线性往返摆动，近似正弦揉弦且不额外创建 LFO 振荡器。 */
function applyVibrato(o, t, d, vibrato) {
  if (!vibrato || !o.detune || typeof o.detune.linearRampToValueAtTime !== 'function') return;
  const steps = Math.min(16, Math.floor(d * vibrato.rate * 2));
  if (steps < 2) return;
  const start = t + Math.min(0.18, d * 0.25);
  const span = t + d - start;
  if (span <= 0) return;
  o.detune.setValueAtTime(0, t);
  o.detune.setValueAtTime(0, start);
  for (let i = 1; i <= steps; i++) {
    const cents = i % 2 === 1 ? vibrato.cents : -vibrato.cents;
    o.detune.linearRampToValueAtTime(cents, start + (span * i) / steps);
  }
}

/**
 * @param {{ AudioContext?: any, fetch?: (url: string) => Promise<{ ok?: boolean, arrayBuffer: () => Promise<ArrayBuffer> }> }} [options]
 */
export function createSfx(options = {}) {
  const Ctor = options.AudioContext ||
    (typeof globalThis !== 'undefined' && (globalThis.AudioContext || /** @type {any} */ (globalThis).webkitAudioContext));
  /** @type {any} */
  let ctx = null;
  let muted = false;
  let series = 'classic';
  /** 本局各 pair 对应的牌面 item key（节气专属配对音按它查季节采样）。 */
  let matchItems = [];
  /** 四季采样：原始 ArrayBuffer 与解码后的 AudioBuffer，按季节缓存。 */
  /** @type {Partial<Record<import('./solar.js').SolarSeason, ArrayBuffer>>} */
  const sampleData = {};
  /** @type {Partial<Record<import('./solar.js').SolarSeason, any>>} */
  const sampleBuffers = {};
  /** @type {Set<import('./solar.js').SolarSeason>} */
  const decodingSeasons = new Set();
  /** @type {Set<import('./solar.js').SolarSeason>} */
  const failedSeasons = new Set();
  /** @type {Promise<void> | null} */
  let samplesPromise = null;
  /** 正在发声/已排程的 BGM 音符节点，stopBgMusic 时切断（避免残留长音与新 BGM 叠播）。 */
  /** @type {{ o: any, g: any, end: number }[]} */
  let bgmVoiceNodes = [];
  /** 全部已排程节点（含音效/采样），页面隐藏挂起时立即停止，避免恢复后补响。 */
  /** @type {{ o: any, end: number }[]} */
  let activeNodes = [];
  let pageSuspended = false;
  let stateListenerBound = false;
  let contextPending = false;
  let contextPendingHidden = false;
  let contextReconcileQueued = false;
  let contextOpSeq = 0;
  /** 等待音频解锁的监听：只触发一次，触发后清空。 */
  /** @type {Set<() => void>} */
  const readyListeners = new Set();

  function contextStateReady() {
    return !!ctx && (ctx.state === undefined || ctx.state === 'running');
  }

  /** 就绪 = 未隐藏、无挂起/恢复在飞、且浏览器状态为 running/无 state 测试桩。 */
  function isReady() {
    return !pageSuspended && !contextPending && contextStateReady();
  }

  function notifyReady() {
    if (!isReady() || readyListeners.size === 0) return;
    const listeners = [...readyListeners];
    readyListeners.clear();
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // 监听异常不影响音频解锁
      }
    }
  }

  function isThenable(value) {
    return !!value && typeof value.then === 'function';
  }

  /** statechange 是浏览器现状的可靠信号：作废可能挂起不 settle 的旧操作后按现状与目标收口。 */
  function onContextStateChange() {
    if (!ctx) return;
    contextPending = false;
    contextPendingHidden = false;
    contextReconcileQueued = false;
    contextOpSeq += 1;
    if (pageSuspended) {
      if (ctx.state === 'running') reconcileContext(); // 隐藏期被外部恢复 running -> 重新挂起
      return;
    }
    if (contextStateReady()) {
      notifyReady(); // 可见且 running -> 立即通知等待者
      return;
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') reconcileContext();
  }

  function bindStateChange() {
    if (stateListenerBound || !ctx || typeof ctx.addEventListener !== 'function') return;
    try {
      ctx.addEventListener('statechange', onContextStateChange);
      stateListenerBound = true;
    } catch {
      // 不支持监听时由 resume/init 的 Promise 结果通知就绪
    }
  }

  /** 异步 suspend/resume 完成后按最新页面目标收口（串行，避免乱序竞态）。 @param {number} opId @param {boolean} opHidden */
  function finishContextOp(opId, opHidden) {
    if (opId !== contextOpSeq) return;
    contextPending = false;
    const shouldReconcile = contextReconcileQueued || pageSuspended !== opHidden;
    contextReconcileQueued = false;
    if (shouldReconcile) {
      reconcileContext();
      return;
    }
    if (isReady()) notifyReady();
  }

  /** @param {any} result @param {boolean} opHidden */
  function trackContextOp(result, opHidden) {
    if (!isThenable(result)) return;
    contextPending = true;
    contextPendingHidden = opHidden;
    const opId = ++contextOpSeq;
    Promise.resolve(result).then(
      () => finishContextOp(opId, opHidden),
      () => finishContextOp(opId, opHidden),
    );
  }

  /**
   * 让 AudioContext 追赶 pageSuspended 目标；已有异步操作在飞时按现状判断等待或强制收口。
   * @param {boolean} [forceResume] 用户手势触发的 init：浏览器在未授权时对 resume 返回的 Promise 可能永不 settle，
   *   此时必须在手势内重新 resume，否则会永远卡在旧 pending 上无声。
   */
  function reconcileContext(forceResume = false) {
    if (!ctx) return false;
    if (contextPending) {
      const opSettledByState = contextPendingHidden
        ? ctx.state === 'suspended'
        : contextStateReady();
      const canRetryResume = forceResume && !contextPendingHidden && (ctx.state === 'suspended' || ctx.state === 'interrupted');
      if (!opSettledByState && !canRetryResume) {
        contextReconcileQueued = true;
        return false;
      }
      // 现状已体现飞行中操作的目标（或手势里重新 resume）：作废旧 Promise 追踪并继续按最新页面目标收口
      contextPending = false;
      contextPendingHidden = false;
      contextReconcileQueued = false;
      contextOpSeq += 1;
    }
    bindStateChange();
    if (pageSuspended) {
      if (typeof ctx.suspend !== 'function' || ctx.state !== 'running') return false;
      let result;
      try {
        result = ctx.suspend();
      } catch {
        return false;
      }
      trackContextOp(result, true);
      return true;
    }
    if (isReady()) {
      notifyReady();
      return true;
    }
    if (typeof ctx.resume !== 'function') return false;
    if (ctx.state !== 'suspended' && ctx.state !== 'interrupted') return false;
    let result;
    try {
      result = ctx.resume();
    } catch {
      return false;
    }
    if (isThenable(result)) trackContextOp(result, false);
    else if (isReady()) notifyReady();
    return true;
  }

  /**
   * 抓取四季采样（浏览器默认 fetch，可注入 options.fetch 供测试）；重复调用复用同一进度。
   * @returns {Promise<void>}
   */
  function preloadSamples() {
    if (samplesPromise) return samplesPromise;
    const fetchFn = options.fetch || (typeof globalThis !== 'undefined' && globalThis.fetch);
    if (!fetchFn) {
      samplesPromise = Promise.resolve();
      return samplesPromise;
    }
    const entries = Object.entries(SOLAR_SEASON_SAMPLES);
    samplesPromise = Promise.all(entries.map(async ([season, url]) => {
      try {
        const res = await fetchFn(url);
        if (res && res.ok === false) return;
        sampleData[season] = await res.arrayBuffer();
      } catch {
        // 采样加载失败不影响游戏，配对时回退默认配对音
      }
    })).then(() => decodeSamples());
    return samplesPromise;
  }

  /**
   * 解码已抓取的采样；ctx 尚未 init 或解码失败时留空，配对时回退默认配对音。
   * @returns {Promise<void>}
   */
  function decodeSamples() {
    if (!ctx || typeof ctx.decodeAudioData !== 'function') return Promise.resolve();
    const tasks = Object.entries(sampleData)
      .filter(([season, data]) => data && !sampleBuffers[season] && !failedSeasons.has(season) && !decodingSeasons.has(season))
      .map(async ([season, data]) => {
        decodingSeasons.add(season);
        try {
          sampleBuffers[season] = await ctx.decodeAudioData(data.slice(0));
        } catch {
          // 损坏/不支持的采样标记失败，避免每个手势重复解码
          failedSeasons.add(season);
        } finally {
          decodingSeasons.delete(season);
        }
      });
    return Promise.all(tasks).then(() => undefined);
  }

  /**
   * 播放该季节采样；未解码/静音返回 false 回退默认配对音。
   * @param {import('./solar.js').SolarSeason} season
   * @returns {boolean}
   */
  function playSample(season) {
    const buf = sampleBuffers[season];
    if (!isReady() || muted || !buf) return false;
    try {
      const t = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.setValueAtTime(SOLAR_SAMPLE_GAIN, t);
      src.connect(g);
      g.connect(ctx.destination);
      src.start(t);
      activeNodes = activeNodes.filter((n) => n.end > t);
      activeNodes.push({ o: src, end: t + (Number(buf.duration) || 0.8) });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * @param {number} f
   * @param {number} d
   * @param {string} type
   * @param {number} v
   * @param {number} [at]
   * @param {boolean} [bgm] 为 true 时登记为 BGM 节点，可由 stopBgMusic 立即切断
   * @param {number} [endF] 给定则音高在时值内滑向该频率（滑稽滑音用）
   * @param {{ attack?: number, lowpass?: number, q?: number, vibrato?: { rate: number, cents: number } }} [tone] 乐器塑形
   */
  function playRaw(f, d, type, v, at, bgm, endF, tone) {
    if (!isReady()) return;
    try {
      const now = ctx.currentTime;
      const t = now + (at || 0);
      const peak = Math.min(0.8, (v || 0.12) * SFX_MASTER_GAIN);
      const attack = Math.min(tone && tone.attack ? tone.attack : 0, Math.max(0.001, d * 0.4));
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.value = f;
      if (endF) {
        o.frequency.setValueAtTime(f, t);
        o.frequency.exponentialRampToValueAtTime(endF, t + d * 0.65);
      }
      if (tone && tone.vibrato) applyVibrato(o, t, d, tone.vibrato);
      if (attack > 0) {
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(peak, t + attack);
      } else {
        g.gain.setValueAtTime(peak, t);
      }
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      let tail = o;
      if (tone && tone.lowpass && typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = tone.lowpass;
        if (filter.Q) filter.Q.value = tone.q ?? 0.7;
        o.connect(filter);
        tail = filter;
      }
      tail.connect(g);
      g.connect(bgm ? (ensureBgmBus() || ctx.destination) : ctx.destination);
      o.start(t);
      o.stop(t + d + 0.03);
      activeNodes = activeNodes.filter((n) => n.end > now);
      activeNodes.push({ o, end: t + d + 0.03 });
      if (bgm) {
        bgmVoiceNodes = bgmVoiceNodes.filter((n) => n.end > now);
        bgmVoiceNodes.push({ o, g, end: t + d + 0.03 });
      }
    } catch {
      // 音频节点异常不打断游戏（同 demo）
    }
  }

  /**
   * 下滑音（鼓点用）：频率 f0→f1 快速滑落，模拟鼓皮张力；受静音开关控制。
   * @param {number} f0
   * @param {number} f1
   * @param {number} d
   * @param {string} type
   * @param {number} v
   * @param {number} [at]
   */
  function playDrop(f0, f1, d, type, v, at) {
    if (muted || !isReady()) return;
    try {
      const now = ctx.currentTime;
      const t = now + (at || 0);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + d * 0.6);
      g.gain.setValueAtTime(Math.min(0.8, (v || 0.12) * SFX_MASTER_GAIN), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + d + 0.03);
      activeNodes = activeNodes.filter((n) => n.end > now);
      activeNodes.push({ o, end: t + d + 0.03 });
    } catch {
      // 音频节点异常不打断游戏
    }
  }

  /**
   * 切断全部正在发声/待发声的 BGM 音符（切曲、进入游戏、回菜单时避免两首 BGM 重叠）。
   * @param {number} [fadeSec] 给定则先短促淡出再停（首页切歌防爆音）；缺省立即切断（隐藏/静音场景）
   * @param {number} [delaySec] 淡出/停止相对当前音频时钟的延迟（预排程切歌时对齐小节边界）
   */
  function stopBgMusic(fadeSec = 0, delaySec = 0) {
    if (!ctx) {
      bgmVoiceNodes = [];
      return;
    }
    const delay = Number(delaySec) > 0 ? Number(delaySec) : 0;
    const now = ctx.currentTime + delay;
    const fade = Number(fadeSec) > 0 ? Number(fadeSec) : 0;
    for (const n of bgmVoiceNodes) {
      try {
        if (fade > 0 && typeof n.g.gain.setTargetAtTime === 'function') {
          // 从当前增益值指数收尾，不重置回起音增益（否则淡出瞬间会反而“跳”一下）
          n.g.gain.setTargetAtTime(0.0001, now, fade / 4);
          n.o.stop(now + fade);
        } else if (fade > 0 && typeof n.g.gain.linearRampToValueAtTime === 'function') {
          n.g.gain.linearRampToValueAtTime(0.0001, now + fade);
          n.o.stop(now + fade);
        } else {
          n.o.stop(now);
        }
      } catch {
        // 已停止的节点忽略
      }
    }
    bgmVoiceNodes = [];
  }

  /** 立即停止全部已排程/发声节点（页面隐藏挂起前调用，避免回到前台补响）。 */
  function stopAllAudioNodes() {
    const now = ctx ? ctx.currentTime : 0;
    for (const n of activeNodes) {
      try {
        n.o.stop(now);
      } catch {
        // 已停止的节点忽略
      }
    }
    activeNodes = [];
    bgmVoiceNodes = [];
  }

  /**
   * 程序化混响脉冲（立体声衰减噪声，零素材）：把音量内置于 IR 样本，
   * 使 convolver 可直接并入总线而无需额外增益节点（压限器单节点直出不变）。
   */
  function createReverbImpulse(context) {
    const rate = Math.max(8000, Math.floor(context.sampleRate || 44100));
    const seconds = 1.5;
    const decay = 3.2;
    const len = Math.floor(rate * seconds);
    const buf = context.createBuffer(2, len, rate);
    // 目标湿声 RMS ≈ 0.24：随机噪声 IR 的能量开方即总增益，按长度/衰减反推样本幅度
    const amp = 0.24 * Math.sqrt((3 * (2 * decay + 1)) / len);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let seed = ch === 0 ? 0x1f123bb5 : 0x5a17c0de;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = seed / 0x80000000 - 1;
        data[i] = noise * ((1 - i / len) ** decay) * amp;
      }
    }
    return buf;
  }

  /** BGM 总线：压缩器限幅 → 高低架 EQ 暖化 → 并行程序化混响 + 软削波；音效仍直连 destination。 */
  /** @type {any} */
  let bgmBus = null;
  function ensureBgmBus() {
    if (bgmBus || !ctx || typeof ctx.createDynamicsCompressor !== 'function') return bgmBus;
    try {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 4;
      comp.ratio.value = 12;
      comp.attack.value = 0.002;
      comp.release.value = 0.1;
      let tail = comp;
      if (typeof ctx.createBiquadFilter === 'function') {
        try {
          const low = ctx.createBiquadFilter();
          low.type = 'lowshelf';
          low.frequency.value = 160;
          low.gain.value = 2;
          const high = ctx.createBiquadFilter();
          high.type = 'highshelf';
          high.frequency.value = 5600;
          high.gain.value = 1.5;
          tail.connect(low);
          low.connect(high);
          tail = high;
        } catch {
          tail = comp;
        }
        try {
          if (typeof ctx.createConvolver === 'function' && typeof ctx.createBuffer === 'function') {
            const send = ctx.createBiquadFilter();
            send.type = 'highpass';
            send.frequency.value = 240;
            const conv = ctx.createConvolver();
            conv.normalize = false;
            conv.buffer = createReverbImpulse(ctx);
            tail.connect(send);
            send.connect(conv);
            conv.connect(ctx.destination);
          }
        } catch {
          // 混响不可用时保持干声
        }
      }
      if (typeof ctx.createWaveShaper === 'function' && typeof Float32Array === 'function') {
        try {
          const shaper = ctx.createWaveShaper();
          const size = 1024;
          const curve = new Float32Array(size);
          const drive = 1.8;
          const norm = Math.tanh(drive);
          for (let i = 0; i < size; i++) {
            const x = (i / (size - 1)) * 2 - 1;
            // 轻微软饱和 + 1.18 倍补偿增益，让压限后的总线更饱满不破音
            curve[i] = (Math.tanh(drive * x) / norm) * 1.18;
          }
          shaper.curve = curve;
          shaper.oversample = '2x';
          tail.connect(shaper);
          shaper.connect(ctx.destination);
          bgmBus = comp;
          return bgmBus;
        } catch {
          // 软削波不可用时直出
        }
      }
      tail.connect(ctx.destination);
      bgmBus = comp;
    } catch {
      bgmBus = null;
    }
    return bgmBus;
  }

  /** 缓存白噪声 buffer：军鼓/踩镲的打击噪声用，零外部采样。 */
  let noiseBuffer = null;
  function ensureNoiseBuffer() {
    if (noiseBuffer || !ctx) return noiseBuffer;
    const rate = ctx.sampleRate || 44100;
    noiseBuffer = ctx.createBuffer(1, Math.floor(rate * 0.25), rate);
    const data = noiseBuffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = seed / 0x80000000 - 1;
    }
    return noiseBuffer;
  }

  /** 滤波白噪声打击声：走背景乐通道，受 stopBgMusic/stopAllAudioNodes 切断。 */
  function playNoiseBurst(d, v, at, filterType, freq) {
    if (!isReady()) return;
    try {
      const buf = ensureNoiseBuffer();
      if (!buf) return;
      const now = ctx.currentTime;
      const t = now + (at || 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      let tail = src;
      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = filterType;
        filter.frequency.value = freq;
        src.connect(filter);
        tail = filter;
      }
      const g = ctx.createGain();
      const peak = Math.min(0.8, (v || 0.05) * SFX_MASTER_GAIN);
      const attack = Math.min(0.002, Math.max(0.0005, d * 0.25));
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      tail.connect(g);
      g.connect(ensureBgmBus() || ctx.destination);
      src.start(t);
      src.stop(t + d + 0.02);
      activeNodes = activeNodes.filter((n) => n.end > now);
      activeNodes.push({ o: src, end: t + d + 0.02 });
      bgmVoiceNodes = bgmVoiceNodes.filter((n) => n.end > now);
      bgmVoiceNodes.push({ o: src, g, end: t + d + 0.02 });
    } catch {
      // 音频节点异常不打断游戏
    }
  }

  /**
   * 按乐器预设合成一个音：多层泛音/波形叠加，各泛音按比例缩短时值模拟不同材质衰减。
   * 走背景乐通道（不受音效静音影响）；未登记音色回退钢琴。
   * @param {string} voice
   * @param {number} f
   * @param {number} d
   * @param {number} v
   * @param {number} [at]
   */
  function playVoice(voice, f, d, v, at) {
    if (voice === 'snare') playNoiseBurst(Math.max(0.05, d), v * 0.7, at, 'bandpass', 1800);
    if (voice === 'hat') {
      playNoiseBurst(Math.max(0.02, d), v * 0.5, at, 'highpass', 6500);
      return;
    }
    if (voice === 'crash') {
      playNoiseBurst(Math.max(0.25, d), v * 0.55, at, 'highpass', 4200);
      return;
    }
    const preset = MUSIC_VOICES[/** @type {keyof typeof MUSIC_VOICES} */ (voice)] || MUSIC_VOICES.piano;
    const tone = VOICE_TONE[/** @type {keyof typeof VOICE_TONE} */ (voice)];
    for (const [ratio, wave, gain, decay] of preset) {
      // 下限 0.02 而非 0.05：让木块这类短促打击音保持干脆，其余乐器最短泛音均远大于此
      playRaw(f * ratio, Math.max(0.02, d * decay), wave, (v || 0.03) * gain, at, true, undefined, tone);
    }
  }

  /**
   * @param {number} f
   * @param {number} d
   * @param {string} type
   * @param {number} v
   * @param {number} [at]
   */
  function play(f, d, type, v, at) {
    if (muted) return;
    playRaw(f, d, type, v, at);
  }

  return {
    init() {
      try {
        if (!ctx && Ctor) ctx = new Ctor();
        bindStateChange();
        // 隐藏期间不 resume；若新上下文天生 running 也按目标挂起；手势再次 init 时强制重新 resume
        reconcileContext(true);
      } catch {
        // 无音频能力时静默降级（同 demo）
      }
      // 手势解锁后再解码采样（采样可能在 init 前就已抓完）
      if (ctx && Object.keys(sampleData).some((season) => !sampleBuffers[season] && !failedSeasons.has(season))) {
        void decodeSamples();
      }
    },
    /** 预加载四季采样（节气开局按需调用；失败或无 fetch 时静默，配对时回退合成音）。 */
    preloadSamples,
    play,
    /** 背景音乐专用：不受音效静音影响，由 soundscape 自己的开关控制；登记为 BGM 节点可被 stopBgMusic 立即切断。 */
    playMusic: (f, d, type, v, at) => playRaw(f, d, type, v, at, true),
    /** 背景音乐滑音（首页幽默“哇”声/滑哨/底鼓/嗵鼓）：从 f 滑到 toF，同享 BGM 节点切断与独立开关。 */
    playBgmSlide: (f, toF, d, type, v, at) => playRaw(f, d, type, v, at, true, toF, VOICE_TONE.slide),
    /** 立即停止全部已发声/已排程的 BGM 音符（切换/停止背景乐时调用，防止两首 BGM 叠播）。 */
    stopBgMusic,
    /** 背景音乐乐器音色合成（按牌面题材换配器）。 */
    playVoice,
    /** @param {string} key 当前牌面系列（驱动系列专属音效） */
    setSeries(key) { series = String(key || 'classic'); },
    getSeries() { return series; },
    /** @param {string[]} items 本局按 pair 顺序的牌面 item key（节气专属配对音查表用） */
    setMatchItems(items) { matchItems = Array.isArray(items) ? items.slice() : []; },
    /** 首页按钮/选项的轻点音效。 */
    click() { play(700, 0.05, 'triangle', 0.1); play(1050, 0.06, 'sine', 0.08, 0.025); },
    flip() { play(620, 0.07, 'triangle', 0.09); },
    /**
     * 配对音：有专属配对音的系列在专属音可用时替代原配对音（麻将拍牌啪 / 节气按春夏秋冬采样）；
     * 节气采样未就绪、加载/解码失败或无专属配方时回退原行为：
     * combo 1（或无参）demo 双音；combo ≥2 逐级上行。
     * @param {number} [combo]
     * @param {number} [pair] 配对 pair 索引（查本局牌面所属季节）
     */
    match(combo, pair) {
      if (series === 'mahjong') {
        // 拍牌"啪"：短促高频碰撞 + 低频木响（替代原配对音）
        play(1900, 0.025, 'square', 0.08);
        play(180, 0.07, 'triangle', 0.12, 0.012);
        play(900, 0.04, 'square', 0.06, 0.02);
        return;
      }
      if (series === 'solar') {
        const key = matchItems[/** @type {number} */ (pair)];
        if (key && Object.hasOwn(SOLAR_SEASON_BY_ITEM, key) && playSample(SOLAR_SEASON_BY_ITEM[key])) return;
      }
      if (Number.isFinite(combo) && /** @type {number} */ (combo) >= 2) {
        play(comboNoteFrequency(/** @type {number} */ (combo)), 0.18, 'sine', 0.14);
      } else {
        play(740, 0.12, 'sine', 0.13); play(1108, 0.16, 'sine', 0.13, 0.09);
      }
    },
    miss() { play(170, 0.22, 'sawtooth', 0.09); },
    timeout() { play(330, 0.14, 'triangle', 0.09); play(220, 0.24, 'triangle', 0.09, 0.12); },
    chime() { play(1174.66, 0.12, 'triangle', 0.07); play(1567.98, 0.22, 'sine', 0.07, 0.06); },
    heartbeat() { play(58, 0.12, 'sine', 0.075); play(44, 0.16, 'sine', 0.06, 0.13); },
    /** 记牌倒计时“咚”：G 调暖木琴（G3→D3 鼓皮 + G4/G5 木琴泛音 + 高次亮头），短促圆润。 */
    tick() {
      playDrop(196, 147, 0.17, 'sine', 0.11);
      play(392, 0.14, 'triangle', 0.045);
      play(783.99, 0.06, 'sine', 0.03);
      play(1567.98, 0.035, 'sine', 0.015);
    },
    /** 记牌倒计时归零、开始对局的“当”：C 大调钟琴和弦（C5/E5/G5/C6/G6）+ C3 锣底，明亮悦耳、余音更长。 */
    go() {
      play(523.25, 0.6, 'triangle', 0.045);
      play(659.25, 0.5, 'sine', 0.035);
      play(783.99, 0.55, 'sine', 0.045);
      play(1046.5, 0.7, 'sine', 0.06);
      play(1567.98, 0.4, 'sine', 0.02, 0.012);
      playDrop(196, 130.81, 0.28, 'triangle', 0.035);
    },
    /**
     * 通关庆祝乐：《最终幻想》经典胜利号角（9 音主旋律，约 3.7s），按用户确认自用非商用。
     * 主旋律 C5 C5 C5 C5 Ab4 Bb4 C5 Bb4 C5，三角波 + 低量方波模拟铜管，低音与收尾 C 大三和弦垫底。
     */
    win() {
      const melody = [
        [523.25, 0.15, 0], [523.25, 0.15, 0.16], [523.25, 0.15, 0.31], [523.25, 0.46, 0.46],
        [415.30, 0.46, 0.92], [466.16, 0.46, 1.39], [523.25, 0.17, 1.85], [466.16, 0.11, 2.19],
        [523.25, 1.38, 2.31],
      ];
      for (const [f, d, at] of melody) {
        play(f, d, 'triangle', 0.13, at);
        play(f, d, 'square', 0.02, at);
      }
      const bass = [
        [130.81, 0.46, 0.46], [103.83, 0.46, 0.92], [116.54, 0.46, 1.39],
        [130.81, 0.17, 1.85], [116.54, 0.11, 2.19], [130.81, 1.38, 2.31],
      ];
      for (const [f, d, at] of bass) play(f, d, 'sine', 0.07, at);
      play(329.63, 1.2, 'triangle', 0.02, 2.31);
      play(392, 1.2, 'triangle', 0.02, 2.31);
    },
    lose() { play(440, 0.2, 'sine', 0.12); play(300, 0.34, 'sine', 0.12, 0.18); },
    /** @param {number} [index] 结算逐星短促上行音 */
    star(index) { play(starNoteFrequency(index || 0), 0.12, 'triangle', 0.11); },
    setMuted(value) { muted = Boolean(value); },
    toggleMuted() { muted = !muted; return muted; },
    isMuted() { return muted; },
    /** 音频是否已解锁可发声（无上下文或非 running，含 iOS interrupted；此时背景乐不消耗渐强计时）。 */
    isReady,
    /** 页面隐藏：停止已排程声音并挂起 AudioContext；隐藏期间忽略新声音（不排队，防恢复后补响）。 */
    suspend() {
      pageSuspended = true;
      if (!ctx) return false;
      try {
        stopAllAudioNodes();
      } catch {
        // 节点异常不影响挂起
      }
      reconcileContext();
      return true;
    },
    /** 页面可见：解除隐藏静音并按目标恢复 AudioContext；被自动播放策略拦截时留给下次手势 init 重试。 */
    resume() {
      if (!pageSuspended) return false;
      pageSuspended = false;
      if (!ctx) return false;
      bindStateChange();
      reconcileContext();
      return true;
    },
    /** 订阅首次解锁通知，返回解绑函数；监听只触发一次，重复 init 不重复触发，已解锁后订阅不再触发。 */
    onReady(fn) {
      if (typeof fn !== 'function') return () => {};
      readyListeners.add(fn);
      return () => readyListeners.delete(fn);
    },
  };
}
