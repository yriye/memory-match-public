/**
 * 主题音景（T5 juice）：随系列/卡背像素标记（音景 key）切换的四音动机预览（音阶/音色/节奏成套变化），只播一遍、不循环，
 * 避免在背景里被误听成倒计时滴答。全部音符走 sfx.play，mute 单键全局开关天然覆盖；
 * 未知音景 key 走回退音景，不硬编码唯一音景。
 *
 * 背景音乐（BGM）：不按单个牌组写曲，按气质分四类（典雅/自然/欢快/像素复古），牌组映射到类别；
 * 首页/选牌页/回菜单另播首页曲：默认专属欢快幽默曲 HOME（64 秒两遍循环：马林巴弹跳主奏 + 反拍琵琶 + 滑音，
 * 两遍 A' 段各叠钟琴，第二遍另加木块反拍与单簧管对位），每首播 64–120 秒随机后从四首首页曲库
 * （HOME、自然、欢快、像素）随机切到另一首、不连续重复；切歌点对齐小节线且第二遍刚好播完再换，不重奏开头；
 * 不影响对局按系列选曲与典雅曲；
 * 每曲 64–96 步循环，主奏 + 和弦铺底 + 分解和弦 + 低音四层合奏，避免短促"叮"声；
 * 同拍起音强制间距 ≥3 半音（避让式配器），打击乐不参与避让，避免两件乐器同拍发出相近音高像连敲两下。
 * 背景乐走 sfx.playVoice 不受音效静音影响，由独立开关 bgmEnabled 控制；
 * 已购背景音乐商品（「星轨巡游」rock，E 小调双吉他/管风琴/萨克斯；「星轨奔流」storm，D 小调双踩鼓/铜管/双吉他高潮；
 * 「星轨怒潮」tide，G 小调重型鼓/重贝斯/主音电吉他，开场两小节鼓过门；
 * 「星穹夜曲」nocturne，A 小调钢琴主奏与弦乐/大提琴/长笛/竖琴/铜管/定音鼓合奏，终段交响高潮）可由本机偏好选定：选中后固定该曲且新局从第 0 步重头播，
 * 游戏结束回菜单随机起播默认轮播曲库；未选中时已购曲目也加入首页轮播池。
 * 按牌面题材换配器：古典/抽象→钢琴，星际/恐龙→电吉他，节气/动物/海洋→长笛+中提琴对位，
 * 华夏/朝代→古琴+琵琶，麻将→琵琶，美食/国旗→马林巴，像素→芯片波。
 * 情绪层：接近通关（剩 ≤2 对）叠高八度亮层并微加速；残秒（≤15s）低调脉冲鼓点 + 明显加速（心跳仍按 ≤10s）。
 * 每次 startBgm 从 12% 音量渐强到满：对局约 3.2s，避免与开局"当"钟撞在一起；首页/回菜单约 1s 快速起播；
 * 开局 BGM 额外延迟 BGM_START_DELAY_MS 再起，等“当”余音落定（由 app 传入该延迟）。
 * 2026-12-30 WebAudio 预排程：BGM 不再逐拍 setTimeout 立即发声，而是每 BGM_SCHEDULER_INTERVAL_MS
 * 把未来 BGM_LOOKAHEAD_SEC 内的拍点按 AudioContext 时钟提前排好（at 偏移交给 audio.js），
 * 主线程卡顿/GC/重绘不再推迟拍点；切歌淡出也延后到小节边界对齐。
 */

/** 开局“当”余音约 0.7s：背景乐延迟 0.9s 再开始，避免与最后一声重合。 */
export const BGM_START_DELAY_MS = 900;

/** BGM 预排程：提前把未来多少秒内的拍点交给 WebAudio 音频时钟。 */
export const BGM_LOOKAHEAD_SEC = 0.12;
/** BGM 预排程调度器轮询间隔（毫秒）：每 25ms 补排一次未来窗口内的拍点。 */
export const BGM_SCHEDULER_INTERVAL_MS = 25;

/** 首页背景乐曲目键（独立于牌面系列四类曲，只给首页/选牌页/回菜单用）。 */
export const HOME_BGM_KEY = 'home';

/** 首页随机切歌间隔下限/上限（对齐 8 步小节线）：下限 64 秒即首页曲两遍完整一轮，上限 120 秒。 */
export const HOME_SWITCH_MIN_MS = 64_000;
export const HOME_SWITCH_MAX_MS = 120_000;

const DEFAULT_TIMERS = {
  now: () => Date.now(),
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

/** 各风格音景：wave 音色 / notes 音阶 / stepMs 节奏 / dur 音长 / vol 音量。 */
export const STYLE_SOUNDSCAPES = Object.freeze({
  classic: Object.freeze({
    wave: 'sine',
    notes: Object.freeze([523.25, 659.25, 783.99, 1046.5]),
    stepMs: 2600,
    dur: 0.22,
    vol: 0.035,
  }),
  pixel: Object.freeze({
    wave: 'square',
    notes: Object.freeze([392, 523.25, 659.25, 783.99]),
    stepMs: 1500,
    dur: 0.09,
    vol: 0.028,
  }),
});

const FALLBACK_WAVES = Object.freeze(['triangle', 'sine', 'square']);
const FALLBACK_NOTES = Object.freeze([440, 554.37, 659.25, 880]);

const NOTE_SEMITONE = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 });
const CHORD_INTERVALS = Object.freeze({
  maj: Object.freeze([0, 4, 7]),
  min: Object.freeze([0, 3, 7]),
  maj7: Object.freeze([0, 4, 7, 11]),
  min7: Object.freeze([0, 3, 7, 10]),
  dom7: Object.freeze([0, 4, 7, 10]),
  sus4: Object.freeze([0, 5, 7]),
});

/**
 * 音名 → MIDI（如 C5=72、F#4=66、Bb4=70）。
 * @param {string} name
 */
function nameToMidi(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(String(name));
  if (!m) throw new Error(`bad note name: ${name}`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + NOTE_SEMITONE[/** @type {keyof typeof NOTE_SEMITONE} */ (m[1])] + acc;
}

/** @param {number} midi */
function midiToFreq(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

const CHORD_STEPS = 8;

/**
 * 编曲器：把和弦进行 + 主旋律 + 配器层落成 64 步事件表（每步可有多个同时发声事件）。
 * @param {{
 *   id: string, label: string, stepMs: number,
 *   chords: readonly (readonly [number, keyof typeof CHORD_INTERVALS])[],
 *   melody: readonly (readonly [number, string, number])[],
 *   lead: { wave: string, vol: number, gate?: number },
 *   pad?: { wave: string, vol: number },
 *   arp?: { wave: string, vol: number, stride: number, octave: number, order: readonly number[], gate?: number, offset?: number },
 *   bass?: { wave: string, vol: number, pattern: readonly (readonly [number, number, number])[] },
 *   slides?: readonly (readonly [number, string, string, number])[],
 *   extras?: readonly { voice: string, wave: string, vol: number, gate?: number, notes: readonly (readonly [number, string, number])[] }[],
 *   barVol?: readonly number[],
 *   drums?: { kick?: readonly number[], snare?: readonly number[], hat?: readonly number[], hat16?: readonly number[], crash?: readonly number[], tom?: readonly number[], vol?: number },
 *   birds?: readonly number[],
 * }} spec
 */
function buildPiece(spec) {
  const length = spec.chords.length * CHORD_STEPS;
  /** @type {{ f: number, midi: number, durSec: number, wave: string, vol: number, layer: string, voice?: string, slideF?: number }[][]} */
  const steps = Array.from({ length }, () => []);
  /** 接近通关时的欢快叠加层：主旋律高八度轻叠（更亮更雀跃）。 */
  const cheerSteps = Array.from({ length }, () => []);
  /** 时间不够时的紧张叠加层：每和弦四记低沉脉冲鼓点。 */
  const tenseSteps = Array.from({ length }, () => []);
  // 同拍避让：不同声部若在拍点上音高相差 ≤2 半音，后加入的声部让位（休止或省略该和弦音），
  // 避免两件乐器同时发出相近音高被听成"同一乐器连敲两下"；打击乐不走此规则，免得反拍被静默吞掉。
  const barScale = (/** @type {number} */ idx) => spec.barVol ? (spec.barVol[Math.floor(idx / CHORD_STEPS)] ?? 1) : 1;
  /** @param {boolean} [avoid=true] */
  const push = (/** @type {number} */ step, /** @type {number} */ midi, /** @type {number} */ durSteps, /** @type {string} */ wave, /** @type {number} */ vol, /** @type {number} */ gate, /** @type {string} */ layer, /** @type {string} */ voice, avoid = true) => {
    const idx = ((step % length) + length) % length;
    if (avoid && steps[idx].some((e) => Math.abs(e.midi - midi) <= 2)) return false;
    steps[idx].push(Object.freeze({
      f: midiToFreq(midi),
      midi,
      durSec: Number(((durSteps * spec.stepMs / 1000) * gate).toFixed(4)),
      wave,
      vol: Number((vol * barScale(idx)).toFixed(4)),
      layer,
      ...(voice ? { voice } : {}),
    }));
    return true;
  };

  for (const [step, name, len] of spec.melody) {
    const midi = nameToMidi(name);
    push(step, midi, len, spec.lead.wave, spec.lead.vol, spec.lead.gate ?? 0.92, 'lead');
  }
  spec.chords.forEach(([root, quality], bar) => {
    const start = bar * CHORD_STEPS;
    const intervals = CHORD_INTERVALS[quality];
    if (spec.pad) {
      for (const iv of intervals) push(start, root + 12 + iv, CHORD_STEPS, spec.pad.wave, spec.pad.vol, 0.98, 'pad');
    }
    if (spec.bass) {
      for (const [off, semi, len] of spec.bass.pattern) push(start + off, root + semi, len, spec.bass.wave, spec.bass.vol, 0.95, 'bass');
    }
    if (spec.arp) {
      let i = 0;
      // offset 让分解和弦落到反拍（如首页曲的“嘭-嚓”反拍和弦）
      for (let off = spec.arp.offset ?? 0; off < CHORD_STEPS; off += spec.arp.stride) {
        const iv = intervals[spec.arp.order[i % spec.arp.order.length] % intervals.length];
        push(start + off, root + spec.arp.octave + iv, spec.arp.stride, spec.arp.wave, spec.arp.vol, spec.arp.gate ?? 0.9, 'arp');
        i += 1;
      }
    }
    if (spec.counter) {
      const gate = spec.counter.gate ?? 0.96;
      for (const [step, name, len] of spec.counter.notes) {
        if (step < start || step >= start + CHORD_STEPS) continue;
        push(step, nameToMidi(name), len, spec.counter.wave, spec.counter.vol, gate, 'counter');
      }
    }
    for (const off of [0, 2, 4, 6]) {
      // 紧张脉冲：锯齿波在根音下八度，富谐波的小音箱也能听见；与铺底/低音至少隔八度，无同拍近音
      tenseSteps[start + off].push(Object.freeze({
        f: midiToFreq(root - 12),
        midi: root - 12,
        durSec: Number((spec.stepMs * 0.45 / 1000).toFixed(4)),
        wave: 'sawtooth',
        vol: 0.07,
        layer: 'tense',
      }));
    }
  });

  // 幽默滑音：一句收尾的滑哨/“哇”声（f→slideF 滑向目标音高），同拍撞近音则省略
  if (spec.slides) {
    for (const [step, fromName, toName, len] of spec.slides) {
      const idx = ((step % length) + length) % length;
      const fromMidi = nameToMidi(fromName);
      if (steps[idx].some((e) => Math.abs(e.midi - fromMidi) <= 2)) continue;
      steps[idx].push(Object.freeze({
        f: midiToFreq(fromMidi),
        midi: fromMidi,
        slideF: midiToFreq(nameToMidi(toName)),
        durSec: Number((len * spec.stepMs / 1000 * 0.95).toFixed(4)),
        wave: 'sawtooth',
        vol: 0.026,
        layer: 'slide',
      }));
    }
  }

  // 鼓组：底鼓/嗵鼓下潜滑音、军鼓/踩镲/吊镲噪声打击，不参与同拍音高避让
  if (spec.drums) {
    const dvol = spec.drums.vol ?? 1;
    for (const step of spec.drums.kick || []) {
      const idx = ((step % length) + length) % length;
      steps[idx].push(Object.freeze({
        f: midiToFreq(40),
        slideF: midiToFreq(28),
        midi: 40,
        durSec: Number((spec.stepMs * 0.6 / 1000).toFixed(4)),
        wave: 'sine',
        vol: Number((0.16 * dvol * Math.sqrt(barScale(idx))).toFixed(4)),
        layer: 'drum',
        voice: 'kick',
      }));
    }
    for (const step of spec.drums.snare || []) {
      push(step, 62, 1, 'triangle', 0.085 * dvol * Math.sqrt(barScale(step)), 0.6, 'drum', 'snare', false);
    }
    for (const step of (spec.drums.hat || []).concat(spec.drums.hat16 || [])) {
      push(step, 84, 1, 'square', 0.03 * dvol * Math.sqrt(barScale(step)), 0.25, 'drum', 'hat', false);
    }
    for (const step of spec.drums.crash || []) {
      push(step, 90, 3, 'square', 0.1 * dvol, 0.9, 'drum', 'crash', false);
    }
    for (const step of spec.drums.tom || []) {
      const idx = ((step % length) + length) % length;
      steps[idx].push(Object.freeze({
        f: midiToFreq(52),
        slideF: midiToFreq(43),
        midi: 52,
        durSec: Number((spec.stepMs * 0.55 / 1000).toFixed(4)),
        wave: 'sine',
        vol: Number((0.13 * dvol).toFixed(4)),
        layer: 'drum',
        voice: 'tom',
      }));
    }
  }

  // 额外声部（如第二遍循环加入的单簧管、木块）：事件自带乐器 voice，优先于配器档案的 layer 映射
  if (spec.extras) {
    for (const extra of spec.extras) {
      const gate = extra.gate ?? 0.92;
      for (const [step, name, len] of extra.notes) {
        push(step, nameToMidi(name), len, extra.wave, extra.vol, gate, 'extra', extra.voice,
          extra.avoid === false ? false : extra.voice !== 'woodblock');
      }
    }
  }

  // 欢快叠加层：主旋律高八度轻叠，若与同拍其它声部撞近音则省略，保持织体干净
  for (const [step, name, len] of spec.melody) {
    const midi = nameToMidi(name) + 12;
    const idx = ((step % length) + length) % length;
    if (steps[idx].some((e) => Math.abs(e.midi - midi) <= 2)) continue;
    cheerSteps[idx].push(Object.freeze({
      f: midiToFreq(midi),
      midi,
      durSec: Number(Math.min((len * spec.stepMs / 1000) * (spec.lead.gate ?? 0.92), 0.42).toFixed(4)),
      wave: 'sine',
      vol: Number((spec.lead.vol * 0.42).toFixed(4)),
      layer: 'cheer',
    }));
  }

  const freezeLists = (/** @type {any[][]} */ lists) => Object.freeze(lists.map((list) => Object.freeze(list)));
  return Object.freeze({
    id: spec.id,
    label: spec.label,
    stepMs: spec.stepMs,
    length,
    steps: freezeLists(steps),
    cheerSteps: freezeLists(cheerSteps),
    tenseSteps: freezeLists(tenseSteps),
  });
}

/** 典雅：C 大调慢板，古筝/钢琴式分解 + 弦乐铺底（经典科技/朝代/华夏/抽象几何）。 */
const ELEGANT = buildPiece({
  id: 'elegant', label: '典雅', stepMs: 300,
  chords: [[48, 'maj7'], [45, 'min7'], [41, 'maj7'], [43, 'dom7'], [48, 'maj7'], [52, 'min7'], [41, 'maj7'], [43, 'dom7']],
  lead: { wave: 'triangle', vol: 0.04, gate: 0.95 },
  pad: { wave: 'sine', vol: 0.012 },
  arp: { wave: 'triangle', vol: 0.018, stride: 2, octave: 24, order: [0, 1, 2, 3], gate: 0.86 },
  bass: { wave: 'sine', vol: 0.05, pattern: [[0, 0, 4], [4, 0, 3]] },
  melody: [
    [0, 'E5', 3], [3, 'G5', 2], [5, 'A5', 2], [7, 'G5', 1],
    [8, 'E5', 4], [12, 'D5', 2], [14, 'E5', 2],
    [16, 'A4', 3], [19, 'C5', 2], [21, 'D5', 2], [23, 'F5', 1],
    [24, 'D5', 2], [26, 'F5', 2], [28, 'D5', 2], [30, 'B4', 2],
    [32, 'G5', 3], [35, 'E5', 2], [37, 'G5', 2], [39, 'C6', 1],
    [40, 'B5', 3], [43, 'A5', 2], [45, 'G5', 2], [47, 'E5', 1],
    [48, 'A5', 3], [51, 'G5', 2], [53, 'F5', 2], [55, 'D5', 1],
    [56, 'D5', 2], [58, 'F5', 2], [60, 'G5', 2], [62, 'D5', 2],
  ],
});

/**
 * 自然：G 大调慢板田园，12 小节 96 步（约 40 秒一轮），长笛主奏 + 竖琴分解 + 暖垫铺底 + 低音，
 * 中提琴在旋律换气口补一条温柔对位副旋律（替代原先不逼真的鸟鸣）；旋律 F#4–E5 中音区、长音呼吸。
 */
const NATURE = buildPiece({
  id: 'nature', label: '自然', stepMs: 420,
  chords: [
    [55, 'maj7'], [52, 'min7'], [48, 'maj7'], [50, 'maj'], [55, 'maj7'], [47, 'min7'],
    [48, 'maj7'], [45, 'min7'], [50, 'maj'], [55, 'maj7'], [52, 'min7'], [50, 'maj'],
  ],
  lead: { wave: 'triangle', vol: 0.036, gate: 0.96 },
  pad: { wave: 'sine', vol: 0.011 },
  arp: { wave: 'sine', vol: 0.016, stride: 4, octave: 12, order: [0, 2, 1], gate: 0.95 },
  bass: { wave: 'sine', vol: 0.045, pattern: [[0, 0, 4], [4, 7, 2]] },
  counter: {
    wave: 'triangle', vol: 0.024, gate: 0.96,
    notes: [
      [7, 'D4', 2], [15, 'G4', 2], [27, 'F#4', 2], [39, 'F#4', 2],
      [55, 'E4', 2], [68, 'F#4', 2], [82, 'E4', 2], [93, 'D4', 2],
    ],
  },
  melody: [
    [0, 'B4', 3], [3, 'D5', 3], [6, 'B4', 2],
    [8, 'G4', 3], [11, 'B4', 2], [13, 'E5', 3],
    [16, 'D5', 3], [19, 'C5', 2], [21, 'G4', 2],
    [24, 'F#4', 2], [26, 'A4', 3], [29, 'D5', 3],
    [32, 'B4', 3], [35, 'D5', 2], [37, 'B4', 3],
    [40, 'F#4', 3], [43, 'A4', 2], [45, 'D5', 3],
    [48, 'E5', 3], [51, 'C5', 2], [53, 'G4', 3],
    [56, 'A4', 3], [59, 'C5', 2], [61, 'E5', 2],
    [64, 'D5', 3], [67, 'A4', 3], [70, 'F#4', 2],
    [72, 'G4', 3], [75, 'B4', 2], [77, 'D5', 3],
    [80, 'B4', 3], [83, 'G4', 2], [85, 'E5', 2],
    [88, 'D5', 3], [91, 'A4', 3], [94, 'F#4', 2],
  ],
});

/** 欢快：C 大调轻快小曲，三角波主奏 + 拨弦分解（美食/国旗/麻将）。 */
const LIVELY = buildPiece({
  id: 'lively', label: '欢快', stepMs: 240,
  chords: [[48, 'maj'], [45, 'min'], [41, 'maj'], [43, 'maj'], [48, 'maj'], [41, 'maj'], [50, 'min'], [43, 'maj']],
  lead: { wave: 'triangle', vol: 0.042, gate: 0.9 },
  pad: { wave: 'sine', vol: 0.01 },
  arp: { wave: 'triangle', vol: 0.018, stride: 2, octave: 24, order: [0, 2, 1, 2], gate: 0.72 },
  bass: { wave: 'triangle', vol: 0.048, pattern: [[0, 0, 2], [4, 0, 2]] },
  melody: [
    [0, 'G4', 1], [1, 'C5', 1], [2, 'E5', 2], [4, 'G5', 1], [5, 'E5', 1], [6, 'C5', 2],
    [8, 'A4', 1], [9, 'C5', 1], [10, 'E5', 2], [12, 'A5', 1], [13, 'E5', 1], [14, 'C5', 2],
    [16, 'F4', 1], [17, 'A4', 1], [18, 'C5', 2], [20, 'F5', 1], [21, 'A5', 1], [22, 'G5', 2],
    [24, 'G5', 1], [25, 'D5', 1], [26, 'B4', 1], [27, 'D5', 1], [28, 'G5', 2], [30, 'D5', 2],
    [32, 'E5', 2], [34, 'G5', 2], [36, 'C6', 2], [38, 'G5', 2],
    [40, 'A5', 2], [42, 'F5', 2], [44, 'C5', 2], [46, 'A4', 2],
    [48, 'D5', 2], [50, 'F5', 2], [52, 'A5', 2], [54, 'F5', 2],
    [56, 'G5', 2], [58, 'B4', 2], [60, 'D5', 2], [62, 'G5', 2],
  ],
});

/** 像素复古：C 大调芯片协奏，方波主奏 + 三角波低音（像素复古/恐龙时代/星际探索）。 */
const PIXEL = buildPiece({
  id: 'pixel', label: '像素复古', stepMs: 200,
  chords: [[48, 'maj'], [43, 'maj'], [45, 'min'], [41, 'maj'], [48, 'maj'], [43, 'maj'], [41, 'maj'], [43, 'maj']],
  lead: { wave: 'square', vol: 0.022, gate: 0.82 },
  pad: { wave: 'triangle', vol: 0.008 },
  arp: { wave: 'square', vol: 0.012, stride: 2, octave: 24, order: [0, 1, 2, 1], gate: 0.75 },
  bass: { wave: 'triangle', vol: 0.055, pattern: [[0, 0, 2], [2, 0, 1], [4, 0, 2], [6, 0, 1]] },
  melody: [
    [0, 'E5', 1], [1, 'G5', 1], [2, 'C6', 1], [3, 'G5', 1], [4, 'E5', 1], [5, 'G5', 1], [6, 'C6', 2],
    [8, 'D5', 1], [9, 'G5', 1], [10, 'B5', 1], [11, 'G5', 1], [12, 'D5', 1], [13, 'G5', 1], [14, 'B5', 2],
    [16, 'C5', 1], [17, 'E5', 1], [18, 'A5', 1], [19, 'E5', 1], [20, 'C5', 1], [21, 'E5', 1], [22, 'A5', 2],
    [24, 'A4', 1], [25, 'C5', 1], [26, 'F5', 1], [27, 'C5', 1], [28, 'A4', 1], [29, 'C5', 1], [30, 'F5', 2],
    [32, 'E5', 1], [33, 'G5', 1], [34, 'C6', 2], [36, 'B5', 1], [37, 'G5', 1], [38, 'E5', 2],
    [40, 'D5', 1], [41, 'G5', 1], [42, 'B5', 2], [44, 'A5', 1], [45, 'G5', 1], [46, 'D5', 2],
    [48, 'F5', 1], [49, 'A5', 1], [50, 'C6', 2], [52, 'A5', 1], [53, 'F5', 1], [54, 'C5', 2],
    [56, 'G5', 1], [57, 'B5', 1], [58, 'D6', 2], [60, 'B5', 1], [61, 'G5', 1], [62, 'D5', 1], [63, 'G5', 1],
  ],
});

/** 摇滚鼓型：A 段紧拍推进 → B 段副歌全八分踩镲 → 高潮双踩镲、吊镲与嗵鼓过门。 */
function rockDrums() {
  const kick = [];
  const snare = [];
  const hat = [];
  const hat16 = [];
  for (let bar = 0; bar < 16; bar++) {
    const base = bar * 8;
    snare.push(base + 2, base + 6);
    if (bar < 8) {
      kick.push(base, base + 3, base + 4);
      for (const step of [0, 2, 4, 6]) hat.push(base + step);
    } else if (bar < 12) {
      kick.push(base, base + 3, base + 4, base + 6);
      for (let step = 0; step < 8; step++) hat.push(base + step);
    } else {
      kick.push(base, base + 2, base + 3, base + 4, base + 6);
      for (let step = 0; step < 8; step++) hat.push(base + step);
      for (const step of [1, 3, 5, 7]) hat16.push(base + step);
    }
  }
  return { kick, snare, hat, hat16, crash: [64, 96], tom: [120, 122, 124, 126], vol: 1 };
}

/** 副歌/高潮节奏吉他强力和弦拨奏（第二把吉他）。 */
function rockRhythm() {
  const roots = ['E3', 'C3', 'G3', 'D3', 'E3', 'C3', 'D3', 'B2'];
  const notes = [];
  for (let i = 0; i < roots.length; i++) {
    const base = 64 + i * 8;
    for (const off of [0, 3, 4, 6]) notes.push([base + off, roots[i], 1]);
  }
  return notes;
}

/** 副歌/高潮管风琴持续和弦铺底（三和弦长音）。 */
function rockOrgan() {
  const chords = [['E4', 'G4', 'B4'], ['C4', 'E4', 'G4'], ['G4', 'B4', 'D5'], ['D4', 'F#4', 'A4'],
    ['E4', 'G4', 'B4'], ['C4', 'E4', 'G4'], ['D4', 'F#4', 'A4'], ['B3', 'D#4', 'F#4']];
  const notes = [];
  for (let i = 0; i < chords.length; i++) {
    for (const name of chords[i]) notes.push([64 + i * 8, name, 8]);
  }
  return notes;
}

/** 星轨巡游：E 小调多乐器星律摇滚，136 BPM（220ms/步），16 小节三段（主歌→副歌→高潮+属和弦回转，约 28 秒无缝循环）。 */
const ROCK = buildPiece({
  id: 'rock', label: '星轨巡游', stepMs: 220,
  chords: [
    [40, 'min'], [40, 'min'], [36, 'maj'], [38, 'maj'], [40, 'min'], [43, 'maj'], [38, 'maj'], [35, 'dom7'],
    [40, 'min'], [36, 'maj'], [43, 'maj'], [38, 'maj'], [40, 'min'], [36, 'maj'], [38, 'maj'], [35, 'dom7'],
  ],
  barVol: [0.68, 0.7, 0.72, 0.72, 0.74, 0.76, 0.8, 0.86, 1.0, 1.02, 1.04, 1.06, 1.16, 1.2, 1.22, 1.16],
  lead: { wave: 'sawtooth', vol: 0.055, gate: 0.88 },
  pad: { wave: 'sawtooth', vol: 0.014 },
  arp: { wave: 'sawtooth', vol: 0.028, stride: 2, octave: 12, order: [0, 2, 0, 2], gate: 0.82 },
  bass: { wave: 'sawtooth', vol: 0.072, pattern: [[0, 0, 2], [2, 0, 1], [4, 0, 2], [6, 7, 1]] },
  drums: rockDrums(),
  extras: [
    { voice: 'rhythmGuitar', wave: 'sawtooth', vol: 0.03, gate: 0.7, avoid: false, notes: rockRhythm() },
    { voice: 'rockOrgan', wave: 'sine', vol: 0.012, gate: 0.9, notes: rockOrgan() },
    { voice: 'overdrive', wave: 'sawtooth', vol: 0.026, gate: 0.85, notes: [
      [96, 'C5', 2], [98, 'E5', 2], [100, 'G5', 2], [102, 'C6', 2],
      [104, 'E5', 2], [106, 'G5', 2], [108, 'C6', 2], [110, 'B5', 2],
      [112, 'D5', 2], [114, 'F#5', 2], [116, 'A5', 2], [118, 'D6', 2],
      [120, 'E5', 2], [122, 'D#5', 1], [123, 'C#5', 1], [124, 'B4', 2], [126, 'G#4', 2],
    ] },
    // 萨克斯：A 段末尾 B7 低音呼应，高潮段在吉他长音间隙对答独奏
    { voice: 'sax', wave: 'sawtooth', vol: 0.03, gate: 0.92, notes: [
      [56, 'E4', 2], [58, 'G#4', 2], [60, 'B4', 2], [62, 'D5', 1],
      [97, 'B4', 1], [99, 'D5', 1], [101, 'E5', 2], [103, 'G5', 1],
      [105, 'C5', 1], [107, 'E5', 1], [109, 'G5', 2], [111, 'A5', 1],
      [121, 'D#5', 1], [123, 'E5', 1], [125, 'B4', 2],
    ] },
  ],
  melody: [
    // 姊妹动机上行三和弦（E-G-B-E，与「星轨奔流」D-F-A-D 同轮廓）；A 段其余改连续二分音符，连贯不碎
    [0, 'E4', 1], [1, 'G4', 1], [2, 'B4', 1], [3, 'E5', 1], [4, 'B4', 2], [6, 'G4', 2],
    [8, 'E4', 2], [10, 'G4', 2], [12, 'B4', 2], [14, 'E5', 2],
    [16, 'C4', 2], [18, 'E4', 2], [20, 'G4', 2], [22, 'G4', 2],
    [24, 'D4', 2], [26, 'F#4', 2], [28, 'A4', 2], [30, 'A4', 2],
    [32, 'E4', 1], [33, 'G4', 1], [34, 'B4', 1], [35, 'E5', 1], [36, 'B4', 2], [38, 'G4', 2],
    [40, 'G4', 2], [42, 'B4', 2], [44, 'D5', 2], [46, 'D5', 2],
    [48, 'D4', 2], [50, 'F#4', 2], [52, 'A4', 2], [54, 'D5', 2],
    [56, 'B3', 2], [58, 'D#4', 2], [60, 'F#4', 2], [62, 'B4', 2],
    [64, 'E5', 2], [66, 'G5', 2], [68, 'B5', 2], [70, 'A5', 2],
    [72, 'G5', 2], [74, 'E5', 2], [76, 'C5', 2], [78, 'E5', 2],
    [80, 'B5', 2], [82, 'A5', 2], [84, 'G5', 2], [86, 'D5', 2],
    [88, 'F#5', 2], [90, 'A5', 2], [92, 'D6', 2], [94, 'A5', 2],
    [96, 'E5', 2], [98, 'G5', 2], [100, 'B5', 2], [102, 'E6', 2],
    [104, 'G5', 2], [106, 'C6', 2], [108, 'E6', 2], [110, 'D6', 2],
    [112, 'F#5', 2], [114, 'A5', 2], [116, 'D6', 2], [118, 'F#6', 2],
    [120, 'G6', 2], [122, 'F#6', 1], [123, 'E6', 1], [124, 'D#6', 2], [126, 'B5', 2],
  ],
});

/** 星轨奔流鼓型：A 段紧拍推进 → B 段四拍底鼓全八分踩镲 → 高潮双踩十六分与四连嗵鼓过门。 */
function stormDrums() {
  const kick = [];
  const snare = [];
  const hat = [];
  const hat16 = [];
  for (let bar = 0; bar < 16; bar++) {
    const base = bar * 8;
    snare.push(base + 2, base + 6);
    if (bar < 8) {
      kick.push(base, base + 3, base + 4);
      for (const step of [0, 2, 4, 6]) hat.push(base + step);
    } else if (bar < 12) {
      for (const step of [0, 2, 4, 6]) kick.push(base + step);
      for (let step = 0; step < 8; step++) hat.push(base + step);
    } else {
      kick.push(base, base + 1, base + 3, base + 4, base + 5, base + 6);
      for (let step = 0; step < 8; step++) hat.push(base + step);
      for (const step of [1, 3, 5, 7]) hat16.push(base + step);
    }
  }
  return { kick, snare, hat, hat16, crash: [64, 96], tom: [120, 122, 124, 126], vol: 1.12 };
}

/** 星轨奔流副歌/高潮强力和弦：切分反拍更密。 */
function stormRhythm() {
  const roots = ['D3', 'Bb2', 'F3', 'C3', 'D3', 'Bb2', 'C3', 'A2'];
  const notes = [];
  for (let i = 0; i < roots.length; i++) {
    const base = 64 + i * 8;
    for (const off of [0, 1, 3, 4, 6]) notes.push([base + off, roots[i], 1]);
  }
  return notes;
}

/** 星轨奔流副歌/高潮管风琴长和弦。 */
function stormOrgan() {
  const chords = [['D4', 'F4', 'A4'], ['Bb3', 'D4', 'F4'], ['F4', 'A4', 'C5'], ['C4', 'E4', 'G4'],
    ['D4', 'F4', 'A4'], ['Bb3', 'D4', 'F4'], ['C4', 'E4', 'G4'], ['A3', 'C#4', 'E4']];
  const notes = [];
  for (let i = 0; i < chords.length; i++) {
    for (const name of chords[i]) notes.push([64 + i * 8, name, 8]);
  }
  return notes;
}

/** 副歌与高潮入口的铜管短促刺音（与节奏吉他同拍加厚冲击）。 */
function stormBrass() {
  const chords = [['D4', 'F4', 'A4'], ['Bb3', 'D4', 'F4'], ['F4', 'A4', 'C5'], ['C4', 'E4', 'G4'],
    ['D4', 'F4', 'A4'], ['Bb3', 'D4', 'F4'], ['C4', 'E4', 'G4'], ['A3', 'C#4', 'E4']];
  const notes = [];
  for (let i = 0; i < chords.length; i++) {
    for (const name of chords[i]) notes.push([64 + i * 8, name, 1]);
  }
  return notes;
}

/** 星轨奔流：D 小调激烈摇滚，158 BPM（190ms/步），16 小节三段（紧绷主歌→四拍副歌→双踩高潮+A7 回转，约 24 秒无缝循环）。 */
const STORM = buildPiece({
  id: 'storm', label: '星轨奔流', stepMs: 190,
  chords: [
    [38, 'min'], [38, 'min'], [34, 'maj'], [36, 'maj'], [38, 'min'], [41, 'maj'], [36, 'maj'], [33, 'dom7'],
    [38, 'min'], [34, 'maj'], [41, 'maj'], [36, 'maj'], [38, 'min'], [34, 'maj'], [36, 'maj'], [33, 'dom7'],
  ],
  barVol: [0.66, 0.7, 0.74, 0.76, 0.8, 0.82, 0.86, 0.92, 1.04, 1.06, 1.08, 1.1, 1.2, 1.24, 1.26, 1.16],
  lead: { wave: 'sawtooth', vol: 0.055, gate: 0.88 },
  pad: { wave: 'sawtooth', vol: 0.014 },
  arp: { wave: 'sawtooth', vol: 0.024, stride: 2, octave: 12, order: [0, 2, 0, 2], gate: 0.78 },
  bass: { wave: 'sawtooth', vol: 0.072, pattern: [[0, 0, 1], [1, 0, 1], [2, 0, 1], [3, 0, 1], [4, 0, 1], [5, 0, 1], [6, 7, 1], [7, 0, 1]] },
  drums: stormDrums(),
  extras: [
    { voice: 'rhythmGuitar', wave: 'sawtooth', vol: 0.03, gate: 0.7, avoid: false, notes: stormRhythm() },
    { voice: 'rockOrgan', wave: 'sine', vol: 0.012, gate: 0.9, notes: stormOrgan() },
    { voice: 'brass', wave: 'sawtooth', vol: 0.022, gate: 0.45, avoid: false, notes: stormBrass() },
    { voice: 'overdrive', wave: 'sawtooth', vol: 0.026, gate: 0.85, notes: [
      [96, 'F5', 2], [98, 'A5', 2], [100, 'D6', 2], [102, 'F6', 2],
      [104, 'G5', 2], [106, 'Bb5', 2], [108, 'D6', 2], [110, 'Bb5', 2],
      [112, 'A5', 2], [114, 'F5', 2], [116, 'D5', 2], [118, 'F5', 2],
      [120, 'E5', 2], [122, 'D5', 1], [123, 'C#5', 1], [124, 'A4', 2], [126, 'E4', 2],
    ] },
  ],
  melody: [
    // 姊妹动机 D-F-A-D（与「星轨巡游」E-G-B-E 同轮廓，全曲副歌/高潮亦按此上行）
    [0, 'D4', 1], [1, 'F4', 1], [2, 'A4', 1], [3, 'D5', 1], [4, 'A4', 2], [6, 'F4', 2],
    [8, 'D4', 1], [9, 'F4', 1], [10, 'A4', 1], [11, 'D5', 1], [12, 'C5', 2], [14, 'A4', 2],
    [16, 'Bb4', 1], [17, 'Bb4', 1], [18, 'D5', 1], [19, 'F5', 1], [20, 'D5', 2], [22, 'Bb4', 2],
    [24, 'C5', 1], [25, 'C5', 1], [26, 'E5', 1], [27, 'G5', 1], [28, 'E5', 2], [30, 'C5', 2],
    [32, 'D4', 1], [33, 'F4', 1], [34, 'A4', 1], [35, 'D5', 1], [36, 'A4', 2], [38, 'F4', 2],
    [40, 'F4', 1], [41, 'F4', 1], [42, 'A4', 1], [43, 'C5', 1], [44, 'F5', 2], [46, 'C5', 2],
    [48, 'G4', 1], [49, 'G4', 1], [50, 'C5', 1], [51, 'E5', 1], [52, 'G5', 2], [54, 'E5', 2],
    [56, 'A4', 1], [57, 'C#5', 1], [58, 'E5', 1], [59, 'G5', 1], [60, 'E5', 2], [62, 'C#5', 2],
    [64, 'D5', 2], [66, 'F5', 2], [68, 'A5', 2], [70, 'G5', 2],
    [72, 'Bb5', 2], [74, 'A5', 2], [76, 'F5', 2], [78, 'D5', 2],
    [80, 'F5', 2], [82, 'A5', 2], [84, 'C6', 2], [86, 'A5', 2],
    [88, 'G5', 2], [90, 'E5', 2], [92, 'D5', 2], [94, 'C5', 2],
    [96, 'D5', 2], [98, 'F5', 2], [100, 'A5', 2], [102, 'D6', 2],
    [104, 'Bb5', 2], [106, 'D6', 2], [108, 'F6', 2], [110, 'D6', 2],
    [112, 'C6', 2], [114, 'A5', 2], [116, 'F5', 2], [118, 'A5', 2],
    [120, 'G5', 2], [122, 'F5', 1], [123, 'E5', 1], [124, 'C#5', 2], [126, 'A4', 2],
  ],
});

/** 星轨怒潮鼓型：开场两小节过门（重拍起句 + 军鼓/嗵鼓滚奏）→ 主歌推进 → 副歌四拍 → 高潮双踩八连 + 嗵鼓过门。 */
function tideDrums() {
  const kick = [];
  const snare = [];
  const hat = [];
  const hat16 = [];
  const crash = [];
  const tom = [];
  // 开场两小节过门：第 0 小节重拍后嗵鼓引入，第 1 小节全八分嗵鼓 + 军鼓/踩镲十六分滚奏直推主歌
  kick.push(0, 3, 4);
  snare.push(2, 6);
  hat.push(0, 1, 2, 3, 4);
  tom.push(5, 6, 7);
  crash.push(0, 8);
  kick.push(8, 10, 12, 14);
  snare.push(9, 11, 13, 15);
  tom.push(8, 9, 10, 11, 12, 13, 14, 15);
  hat16.push(9, 11, 13, 15);
  // 2–5 小节主歌：稳推底鼓 + 反拍军鼓 + 全八分踩镲（避免半拍空档）
  for (let bar = 2; bar < 6; bar++) {
    const b = bar * 8;
    kick.push(b, b + 3, b + 4, b + 6);
    snare.push(b + 2, b + 6);
    for (let s = 0; s < 8; s++) hat.push(b + s);
  }
  // 6–9 小节主歌加压：底鼓加密 + 全八分踩镲，末小节十六分踩镲与嗵鼓过门推入副歌
  for (let bar = 6; bar < 10; bar++) {
    const b = bar * 8;
    kick.push(b, b + 2, b + 3, b + 4, b + 6);
    snare.push(b + 2, b + 6);
    for (let s = 0; s < 8; s++) hat.push(b + s);
    if (bar === 9) {
      kick.push(b + 7);
      for (const s of [1, 3, 5, 7]) hat16.push(b + s);
      tom.push(b + 4, b + 5, b + 6, b + 7);
    }
  }
  // 10–13 小节副歌：四拍底鼓 + 切分底鼓 + 十六分踩镲
  for (let bar = 10; bar < 14; bar++) {
    const b = bar * 8;
    kick.push(b, b + 2, b + 3, b + 4, b + 6, b + 7);
    snare.push(b + 2, b + 6);
    for (let s = 0; s < 8; s++) hat.push(b + s);
    for (const s of [1, 3, 5, 7]) hat16.push(b + s);
  }
  // 14–17 小节高潮：前 3 小节双踩八连 + 十六分踩镲，末小节嗵鼓过门
  for (let bar = 14; bar < 18; bar++) {
    const b = bar * 8;
    if (bar < 17) {
      for (let s = 0; s < 8; s++) kick.push(b + s);
      snare.push(b + 2, b + 6);
      for (let s = 0; s < 8; s++) hat.push(b + s);
      for (const s of [1, 3, 5, 7]) hat16.push(b + s);
    } else {
      kick.push(b, b + 1, b + 2, b + 3, b + 4);
      snare.push(b + 2, b + 6, b + 7);
      for (let s = 0; s < 4; s++) hat.push(b + s);
      tom.push(b + 4, b + 5, b + 6, b + 7);
    }
  }
  // 18–19 小节尾段保持推进（不松劲）：18 小节延续副歌四拍鼓，19 小节双踩重拍 + 嗵鼓回转过门
  {
    const b = 18 * 8;
    kick.push(b, b + 2, b + 3, b + 4, b + 6, b + 7);
    snare.push(b + 2, b + 6);
    for (let s = 0; s < 8; s++) hat.push(b + s);
    for (const s of [1, 3, 5, 7]) hat16.push(b + s);
  }
  {
    const b = 19 * 8;
    kick.push(b, b + 2, b + 3, b + 4, b + 5, b + 6);
    snare.push(b + 1, b + 2, b + 5, b + 6, b + 7);
    tom.push(b + 1, b + 2, b + 3, b + 4, b + 5, b + 6, b + 7);
    for (let s = 0; s < 8; s++) hat.push(b + s);
    for (const s of [1, 3, 5, 7]) hat16.push(b + s);
  }
  crash.push(16, 48, 80, 112, 144, 152);
  return { kick, snare, hat, hat16, crash, tom, vol: 1.18 };
}

/** 星轨怒潮强力和弦节奏吉他：开场半音符 → 主歌切分 → 副歌加密 → 高潮全八分驱动 → 尾段回落。 */
function tideRhythm() {
  const roots = ['G3', 'D3', 'G3', 'G3', 'Eb3', 'F3', 'G3', 'Bb2', 'Eb3', 'D3', 'G3', 'Eb3', 'Bb2', 'F3', 'G3', 'Eb3', 'C3', 'D3', 'Eb3', 'D3'];
  const notes = [];
  for (let bar = 0; bar < roots.length; bar++) {
    const base = bar * 8;
    let hits;
    if (bar < 2) hits = [0, 4];
    else if (bar < 10) hits = [0, 1, 3, 4, 6];
    else if (bar < 14) hits = [0, 1, 3, 4, 6, 7];
    else if (bar < 17) hits = [0, 1, 2, 3, 4, 5, 6, 7];
    else if (bar === 17) hits = [0, 1, 2, 3];
    else hits = [0, 1, 3, 4, 6];
    for (const off of hits) notes.push([base + off, roots[bar], 1]);
  }
  return notes;
}

/** 星轨怒潮副歌/高潮/尾段和弦（管风琴长音与铜管刺音共用）：Gm–Eb–Bb–F / Gm–Eb–Cm–D7 / Eb–D7。 */
const TIDE_CHORDS = Object.freeze([
  ['G4', 'Bb4', 'D5'], ['Eb4', 'G4', 'Bb4'], ['Bb3', 'D4', 'F4'], ['F4', 'A4', 'C5'],
  ['G4', 'Bb4', 'D5'], ['Eb4', 'G4', 'Bb4'], ['C4', 'Eb4', 'G4'], ['D4', 'F#4', 'A4'],
  ['Eb4', 'G4', 'Bb4'], ['D4', 'F#4', 'C5'],
]);

function tideOrgan() {
  const notes = [];
  for (let i = 0; i < TIDE_CHORDS.length; i++) {
    for (const name of TIDE_CHORDS[i]) notes.push([80 + i * 8, name, 8]);
  }
  return notes;
}

/** 副歌/高潮/尾段每小节正拍与第 3 拍铜管齐奏刺音。 */
function tideBrass() {
  const notes = [];
  for (let i = 0; i < TIDE_CHORDS.length; i++) {
    const base = 80 + i * 8;
    for (const name of TIDE_CHORDS[i]) notes.push([base, name, 1], [base + 4, name, 1]);
  }
  return notes;
}

/** 击弦古钢琴反拍和弦：主歌起就轻切（填满反拍空档），高潮加密到每个反拍（取三音/五音/根音八度，避开节奏吉他根音）。 */
function tideClav() {
  const chords = [
    // 2–5 A1 主歌
    ['Bb3', 'D4', 'G4'], ['Bb3', 'D4', 'G4'], ['G3', 'Bb3', 'Eb4'], ['A3', 'C4', 'F4'],
    // 6–9 A2 加压
    ['Bb3', 'D4', 'G4'], ['D3', 'F3', 'Bb3'], ['G3', 'Bb3', 'Eb4'], ['F#3', 'A3', 'D4'],
    // 10–13 副歌
    ['Bb3', 'D4', 'G4'], ['G3', 'Bb3', 'Eb4'], ['D3', 'F3', 'Bb3'], ['A3', 'C4', 'F4'],
    // 14–17 高潮
    ['Bb3', 'D4', 'G4'], ['G3', 'Bb3', 'Eb4'], ['Eb3', 'G3', 'C4'], ['F#3', 'A3', 'D4'],
    // 18–19 尾段回转
    ['G3', 'Bb3', 'Eb4'], ['F#3', 'A3', 'D4'],
  ];
  const notes = [];
  for (let i = 0; i < chords.length; i++) {
    const base = 16 + i * 8;
    const hits = i >= 12 && i < 16 ? [1, 3, 5, 7] : [1, 5, 7];
    for (const off of hits) for (const name of chords[i]) notes.push([base + off, name, 1]);
  }
  return notes;
}

/** 高潮段主音电吉他的下方三度/和弦和声（第二把失真吉他）。 */
function tideHarmony() {
  return [
    [112, 'D5', 1], [113, 'G5', 1], [114, 'Bb5', 1], [115, 'Eb6', 1], [116, 'D6', 2], [118, 'Bb5', 2],
    [120, 'G5', 1], [121, 'Bb5', 1], [122, 'C6', 1], [123, 'Eb6', 1], [124, 'D6', 2], [126, 'C6', 2],
    [128, 'A5', 1], [129, 'C6', 1], [130, 'Eb6', 1], [131, 'C6', 1], [132, 'A5', 2], [134, 'Eb5', 2],
    [136, 'A5', 1], [137, 'A5', 1], [138, 'F#5', 1], [139, 'D5', 1], [140, 'A4', 2], [142, 'D5', 2],
  ];
}

/** 开场过门贝斯与主音吉他同度齐奏（低八度）；高潮段重贝斯全八分加厚根音。 */
function tideIntroRiffBass() {
  return [
    [0, 'G3', 1], [1, 'Bb3', 1], [2, 'D4', 1], [3, 'G4', 1], [4, 'D4', 2], [6, 'Bb3', 2],
    [8, 'A3', 1], [9, 'C4', 1], [10, 'D4', 1], [11, 'F#4', 1], [12, 'A4', 2], [14, 'D4', 2],
  ];
}

function tideDriveBass() {
  const roots = ['G2', 'Eb2', 'C2', 'D2'];
  const notes = [];
  for (let bar = 0; bar < 4; bar++) {
    for (let off = 0; off < 8; off++) notes.push([112 + bar * 8 + off, roots[bar], 1]);
  }
  return notes;
}

/**
 * 星轨怒潮：G 小调重型摇滚，约 170 BPM（176ms/步），20 小节 / 160 步（约 28 秒无缝循环）。
 * 结构：开场 2 小节特别过门（嗵鼓全八分 + 军鼓/踩镲十六分滚奏 + 主音吉他与贝斯同度上冲 riff）
 * → A1 主歌 4 小节 → A2 主歌加压 4 小节 → B 副歌 4 小节 → C 高潮 4 小节 → 尾段回落 2 小节属和弦回转。
 * 主音三件套为重鼓（底鼓/军鼓/踩镲/十六分踩镲/吊镲/嗵鼓，drums.vol 1.18）、重型电贝斯、重型失真电吉他，
 * 另叠节奏吉他、和声吉他、管风琴、铜管刺音、击弦古钢琴与开场同度贝斯。
 */
const TIDE = buildPiece({
  id: 'tide', label: '星轨怒潮', stepMs: 176,
  chords: [
    [43, 'min'], [38, 'dom7'],
    [43, 'min'], [43, 'min'], [39, 'maj'], [41, 'maj'],
    [43, 'min'], [34, 'maj'], [39, 'maj'], [38, 'dom7'],
    [43, 'min'], [39, 'maj'], [34, 'maj'], [41, 'maj'],
    [43, 'min'], [39, 'maj'], [36, 'min'], [38, 'dom7'],
    [39, 'maj'], [38, 'dom7'],
  ],
  barVol: [
    0.56, 0.74, 0.76, 0.78, 0.82, 0.86, 0.9, 0.94, 0.98, 1.02,
    1.08, 1.1, 1.13, 1.16, 1.24, 1.28, 1.32, 1.36, 1.24, 1.18,
  ],
  lead: { wave: 'sawtooth', vol: 0.056, gate: 0.88 },
  pad: { wave: 'sawtooth', vol: 0.012 },
  bass: { wave: 'sawtooth', vol: 0.08, pattern: [[0, 0, 1], [1, 0, 1], [2, 12, 1], [3, 0, 1], [4, 0, 1], [5, 7, 1], [6, 0, 1], [7, 12, 1]] },
  drums: tideDrums(),
  extras: [
    { voice: 'rhythmGuitar', wave: 'sawtooth', vol: 0.032, gate: 0.66, avoid: false, notes: tideRhythm() },
    { voice: 'rockOrgan', wave: 'sine', vol: 0.013, gate: 0.92, notes: tideOrgan() },
    { voice: 'brass', wave: 'sawtooth', vol: 0.024, gate: 0.45, avoid: false, notes: tideBrass() },
    { voice: 'clavinet', wave: 'sawtooth', vol: 0.02, gate: 0.42, avoid: false, notes: tideClav() },
    { voice: 'overdrive', wave: 'sawtooth', vol: 0.024, gate: 0.82, avoid: false, notes: tideHarmony() },
    { voice: 'ebass', wave: 'sawtooth', vol: 0.03, gate: 0.8, avoid: false, notes: tideIntroRiffBass() },
    { voice: 'heavyBass', wave: 'sawtooth', vol: 0.028, gate: 0.72, avoid: false, notes: tideDriveBass() },
  ],
  melody: [
    // 开场过门 riff：姊妹动机 G-Bb-D-G（G 小调三和弦上行，与「星轨巡游」E-G-B-E 同轮廓移高小三度），D7 上冲接主歌
    [0, 'G4', 1], [1, 'Bb4', 1], [2, 'D5', 1], [3, 'G5', 1], [4, 'D5', 2], [6, 'Bb4', 2],
    [8, 'A4', 1], [9, 'C5', 1], [10, 'D5', 1], [11, 'F#5', 1], [12, 'A5', 2], [14, 'D5', 2],
    // A1 主歌（16–47）：Gm Gm Eb F，低音区切句
    [16, 'G4', 1], [17, 'G4', 1], [18, 'Bb4', 1], [19, 'G4', 1], [20, 'D5', 2], [22, 'Bb4', 2],
    [24, 'G4', 1], [25, 'G4', 1], [26, 'Bb4', 1], [27, 'D5', 1], [28, 'G5', 2], [30, 'D5', 2],
    [32, 'Eb4', 1], [33, 'Eb4', 1], [34, 'G4', 1], [35, 'Bb4', 1], [36, 'Eb5', 2], [38, 'Bb4', 2],
    [40, 'F4', 1], [41, 'F4', 1], [42, 'A4', 1], [43, 'C5', 1], [44, 'F5', 2], [46, 'C5', 2],
    // A2 主歌加压（48–79）：Gm Bb Eb D7，上行琶音逐段抬高
    [48, 'G4', 1], [49, 'Bb4', 1], [50, 'D5', 1], [51, 'G5', 1], [52, 'Bb5', 2], [54, 'G5', 2],
    [56, 'F4', 1], [57, 'Bb4', 1], [58, 'D5', 1], [59, 'F5', 1], [60, 'Bb5', 2], [62, 'F5', 2],
    [64, 'Eb4', 1], [65, 'G4', 1], [66, 'Bb4', 1], [67, 'Eb5', 1], [68, 'G5', 2], [70, 'Eb5', 2],
    [72, 'D4', 1], [73, 'F#4', 1], [74, 'A4', 1], [75, 'C5', 1], [76, 'D5', 2], [78, 'F#5', 2],
    // B 副歌（80–111）：Gm Eb Bb F，四拍大句子
    [80, 'G5', 2], [82, 'Bb5', 2], [84, 'D6', 2], [86, 'C6', 1], [87, 'Bb5', 1],
    [88, 'Bb5', 2], [90, 'G5', 2], [92, 'Eb5', 2], [94, 'G5', 2],
    [96, 'F5', 2], [98, 'Bb5', 2], [100, 'D6', 2], [102, 'C6', 2],
    [104, 'A5', 2], [106, 'C6', 2], [108, 'F5', 2], [110, 'A5', 2],
    // C 高潮（112–143）：Gm Eb Cm D7，G6 冲顶 + 切分高音
    [112, 'G5', 1], [113, 'Bb5', 1], [114, 'D6', 1], [115, 'G6', 1], [116, 'F6', 2], [118, 'D6', 2],
    [120, 'Bb5', 1], [121, 'D6', 1], [122, 'Eb6', 1], [123, 'G6', 1], [124, 'F6', 2], [126, 'Eb6', 2],
    [128, 'C6', 1], [129, 'Eb6', 1], [130, 'G6', 1], [131, 'Eb6', 1], [132, 'C6', 2], [134, 'G5', 2],
    [136, 'D6', 1], [137, 'C6', 1], [138, 'A5', 1], [139, 'F#5', 1], [140, 'D5', 2], [142, 'F#5', 2],
    // 尾段回落（144–159）：Eb D7 逐步下行收束，回转开场
    [144, 'Eb5', 2], [146, 'G5', 2], [148, 'Bb5', 2], [150, 'G5', 2],
    [152, 'D5', 2], [154, 'F#5', 2], [156, 'A5', 2], [158, 'C6', 2],
  ],
});

/** 夜曲 B 段起的高音弦乐持续和弦（相对大调明亮 → 高潮 → 主和弦收束）。 */
const NOCTURNE_STRINGS = Object.freeze([
  ['C5', 'E5', 'G5'], ['B4', 'D5', 'G5'], ['A4', 'C5', 'E5'], ['A4', 'C5', 'F5'],
  ['C5', 'E5', 'G5'], ['B4', 'D5', 'G5'], ['A4', 'C5', 'E5'], ['B4', 'D5', 'G#5'],
  ['A4', 'C5', 'E5'], ['A4', 'D5', 'F5'], ['A4', 'C5', 'F5'], ['B4', 'D5', 'G#5'],
]);

function nocturneStrings() {
  const notes = [];
  for (let i = 0; i < NOCTURNE_STRINGS.length; i++) {
    for (const name of NOCTURNE_STRINGS[i]) notes.push([64 + i * 8, name, 8]);
  }
  return notes;
}

/** 定音鼓与吊镲：B 段轻点，高潮保持大节拍，末小节过门回转。 */
function nocturneDrums() {
  const kick = [];
  for (let bar = 8; bar < 16; bar++) {
    const base = bar * 8;
    kick.push(base, base + 4);
  }
  return { kick, snare: [126, 127], crash: [96], tom: [94, 95, 126, 127], vol: 0.6 };
}

/** 高潮段圆号长音（中低音区厚实托底，不抢钢琴旋律）。 */
function nocturneBrass() {
  return [
    [96, 'C4', 4], [100, 'G3', 4],
    [104, 'G3', 4], [108, 'D4', 4],
    [112, 'A3', 4], [116, 'E4', 4],
    [120, 'E3', 4], [124, 'B3', 4],
  ];
}

/**
 * 星穹夜曲：A 小调浪漫夜曲，240ms/步，20 小节 / 160 步（约 38.4 秒无缝循环）。
 * A1 钢琴独奏歌唱性主题（A4–C5–E5 动机级进）→ A2 长笛与大提琴应答 →
 * B 转相对大调、弦乐与定音鼓渐强 → C 高潮 C–G–Am–E7，三角钢琴低音八度 + 旋律八度叠奏 +
 * 弦乐/长笛/竖琴/圆号/钟琴/定音鼓全奏（E6 顶点）→ 尾声解决回 Am，E7 导音 G# 回转开头。
 */
const NOCTURNE = buildPiece({
  id: 'nocturne', label: '星穹夜曲', stepMs: 240,
  chords: [
    [45, 'min'], [41, 'maj7'], [48, 'maj'], [40, 'dom7'],
    [45, 'min'], [50, 'min7'], [41, 'maj7'], [40, 'dom7'],
    [48, 'maj'], [43, 'maj'], [45, 'min'], [41, 'maj'],
    [48, 'maj'], [43, 'maj'], [45, 'min'], [40, 'dom7'],
    [45, 'min'], [50, 'min7'], [41, 'maj7'], [40, 'dom7'],
  ],
  barVol: [
    0.5, 0.54, 0.58, 0.62, 0.68, 0.72, 0.78, 0.84,
    0.92, 0.98, 1.04, 1.12, 1.24, 1.3, 1.38, 1.34,
    1.04, 0.88, 0.72, 0.58,
  ],
  lead: { wave: 'triangle', vol: 0.058, gate: 0.9 },
  pad: { wave: 'sine', vol: 0.007 },
  arp: { wave: 'triangle', vol: 0.017, stride: 2, octave: 12, order: [0, 1, 2, 1], gate: 0.82 },
  bass: { wave: 'triangle', vol: 0.054, pattern: [[0, 0, 4], [4, 7, 4]] },
  drums: nocturneDrums(),
  counter: {
    wave: 'sine', vol: 0.022, gate: 0.94,
    notes: [
      [37, 'G4', 2], [43, 'C5', 2], [51, 'C5', 2], [59, 'E4', 3],
      [69, 'C5', 2], [77, 'D5', 2], [83, 'C5', 2], [91, 'C5', 3],
      [99, 'G4', 2], [107, 'D5', 2], [115, 'A4', 2], [123, 'E5', 3],
      [130, 'F4', 2], [138, 'A4', 2], [146, 'C5', 2], [154, 'E4', 3],
    ],
  },
  extras: [
    { voice: 'strings', wave: 'sine', vol: 0.009, gate: 0.94, notes: nocturneStrings() },
    { voice: 'strings', wave: 'sine', vol: 0.005, gate: 0.9, notes: [[96, 'G5', 4], [104, 'D6', 4], [112, 'E6', 4], [120, 'D6', 4]] },
    { voice: 'harp', wave: 'sine', vol: 0.014, gate: 0.7, avoid: false, notes: [
      [60, 'E4', 1], [61, 'G#4', 1], [62, 'B4', 1], [63, 'D5', 1],
      [92, 'F4', 1], [93, 'A4', 1], [94, 'C5', 1], [95, 'E5', 1],
      [124, 'E4', 1], [125, 'G#4', 1], [126, 'B4', 1], [127, 'D5', 1],
      [156, 'E4', 1], [157, 'G#4', 1], [158, 'B4', 1], [159, 'D5', 1],
    ] },
    { voice: 'brass', wave: 'sawtooth', vol: 0.014, gate: 0.62, avoid: false, notes: nocturneBrass() },
    { voice: 'glock', wave: 'sine', vol: 0.009, gate: 0.7, avoid: false, notes: [
      [98, 'C6', 1], [104, 'D6', 1], [114, 'E6', 1],
    ] },
    { voice: 'grandPiano', wave: 'triangle', vol: 0.028, gate: 0.85, avoid: false, notes: [
      [96, 'C3', 4], [104, 'G2', 4], [112, 'A2', 4], [120, 'E2', 4],
      [100, 'E5', 3], [114, 'E5', 3],
    ] },
  ],
  melody: [
    // A1 歌唱性主题（0–31）：A4–C5–E5 上行动机 + 级进回落，E7 三音 G#5 导向主音
    [0, 'A4', 2], [2, 'C5', 1], [3, 'E5', 2], [5, 'D5', 1], [6, 'C5', 2],
    [8, 'A5', 2], [10, 'G5', 1], [11, 'F5', 1], [12, 'E5', 2], [14, 'C5', 2],
    [16, 'E5', 2], [18, 'G5', 2], [20, 'C6', 2], [22, 'B5', 1], [23, 'G5', 1],
    [24, 'B4', 2], [26, 'D5', 1], [27, 'E5', 1], [28, 'G#5', 3], [31, 'B4', 1],
    // A2 主题移高变奏 + 长笛/大提琴应答（32–63）
    [32, 'A5', 3], [35, 'G5', 1], [36, 'E5', 2], [38, 'C5', 2],
    [40, 'F5', 2], [42, 'A5', 2], [44, 'C6', 2], [46, 'A5', 2],
    [48, 'C6', 2], [50, 'A5', 1], [51, 'G5', 1], [52, 'F5', 2], [54, 'E5', 2],
    [56, 'G#5', 2], [58, 'B5', 1], [59, 'A5', 1], [60, 'G#5', 2], [62, 'B4', 2],
    // B 转相对大调（64–95）：明朗上行，弦乐与轻定音鼓渐强
    [64, 'C6', 3], [67, 'G5', 1], [68, 'E5', 2], [70, 'G5', 2],
    [72, 'D6', 2], [74, 'B5', 2], [76, 'G5', 2], [78, 'B5', 2],
    [80, 'C6', 2], [82, 'A5', 2], [84, 'E5', 2], [86, 'A5', 2],
    [88, 'A5', 2], [90, 'C6', 2], [92, 'A5', 1], [93, 'G5', 1], [94, 'F5', 2],
    // C 交响高潮（96–127）：C–G–Am–E7，E6 顶点 + 钢琴八度叠奏 + 圆号/全弦乐/定音鼓过门
    [96, 'E5', 1], [97, 'G5', 1], [98, 'C6', 2], [100, 'E6', 3], [103, 'D6', 1],
    [104, 'D6', 2], [106, 'B5', 1], [107, 'A5', 1], [108, 'G5', 2], [110, 'B5', 2],
    [112, 'C6', 2], [114, 'E6', 3], [117, 'D6', 1], [118, 'C6', 2],
    [120, 'B5', 2], [122, 'G#5', 2], [124, 'B5', 1], [125, 'D6', 1], [126, 'B5', 2],
    // 尾声解决回 Am（128–159）：G#4 导音回转开场 A4，不留半音撞音
    [128, 'A5', 3], [131, 'E5', 2], [133, 'C5', 2],
    [136, 'F5', 3], [139, 'A5', 2], [141, 'D5', 2],
    [144, 'C6', 2], [146, 'A5', 2], [148, 'F5', 2], [150, 'E5', 2],
    [152, 'B4', 2], [154, 'G#4', 2], [156, 'B4', 2], [158, 'G#4', 2],
  ],
});

/** 把音符/滑音表整体平移若干步（第二遍循环复用第一遍素材）。 */
function shiftSteps(notes, offset) {
  return notes.map(([step, ...rest]) => [step + offset, ...rest]);
}

/** 首页曲 20 小节和弦：A(8) + B(8) + A'(4)，两遍循环各奏一次（共 40 小节）。 */
const HOME_CHORDS = Object.freeze([
  [48, 'maj'], [45, 'min'], [50, 'min'], [43, 'dom7'], [48, 'maj'], [45, 'min'], [50, 'min'], [41, 'maj'],
  [41, 'maj'], [48, 'maj'], [50, 'min'], [43, 'dom7'], [48, 'maj'], [43, 'dom7'], [48, 'maj'], [43, 'dom7'],
  [48, 'maj'], [45, 'min'], [50, 'min'], [43, 'dom7'],
]);

const HOME_MELODY_A = Object.freeze([
  [0, 'E5', 1], [1, 'G5', 1], [2, 'E5', 1], [3, 'C5', 1], [4, 'D5', 1], [5, 'E5', 1], [6, 'G5', 2],
  [8, 'A5', 1], [9, 'A5', 1], [10, 'G5', 1], [11, 'E5', 1], [12, 'C5', 2], [14, 'D5', 1], [15, 'E5', 1],
  [16, 'F5', 1], [17, 'A5', 1], [18, 'F5', 1], [19, 'D5', 1], [20, 'E5', 1], [21, 'F5', 1], [22, 'A5', 2],
  [24, 'G5', 1], [25, 'B5', 1], [26, 'G5', 1], [27, 'D5', 1], [28, 'F5', 1], [29, 'F#5', 1], [30, 'G5', 2],
  [32, 'G5', 1], [33, 'C6', 1], [34, 'G5', 1], [35, 'E5', 1], [36, 'G5', 1], [37, 'A5', 1], [38, 'G5', 2],
  [40, 'C5', 1], [41, 'E5', 1], [42, 'A5', 1], [43, 'G5', 1], [44, 'E5', 1], [45, 'C5', 1], [46, 'E5', 2],
  [48, 'D5', 1], [49, 'F5', 1], [50, 'A5', 2], [52, 'D5', 1], [53, 'E5', 1], [54, 'F5', 2],
  [56, 'G5', 1], [57, 'F5', 1], [58, 'D5', 2],
]);

const HOME_MELODY_B = Object.freeze([
  // B 段（9–16 小节）：F-C-Dm-G7 / C-G7-C-G7，前 7 小节保持原旋律，仅第 16 小节末尾去掉 B→C→C#→D 半音爬升
  [64, 'A5', 1], [65, 'C6', 1], [66, 'A5', 1], [67, 'F5', 1], [68, 'G5', 1], [69, 'A5', 1], [70, 'C6', 2],
  [72, 'E5', 1], [73, 'G5', 1], [74, 'C6', 2], [76, 'G5', 1], [77, 'E5', 1], [78, 'D5', 2],
  [80, 'D5', 1], [81, 'F5', 1], [82, 'A5', 1], [83, 'F5', 1], [84, 'G5', 1], [85, 'E5', 1], [86, 'D5', 2],
  [88, 'G5', 1], [89, 'B5', 1], [90, 'G5', 1], [91, 'F5', 1], [92, 'E5', 1], [93, 'D5', 1], [94, 'B4', 2],
  [96, 'A5', 1], [97, 'A5', 1], [98, 'G5', 1], [99, 'F5', 1], [100, 'A5', 1], [101, 'C6', 1], [102, 'A5', 2],
  [104, 'B5', 1], [105, 'G5', 1], [106, 'D5', 1], [107, 'G5', 1], [108, 'F5', 1], [109, 'E5', 1], [110, 'D5', 2],
  [112, 'E5', 1], [113, 'G5', 1], [114, 'C6', 1], [115, 'G5', 1], [116, 'E5', 1], [117, 'G5', 1], [118, 'A5', 1], [119, 'G5', 1],
  [120, 'D5', 1], [121, 'G5', 1], [122, 'F5', 1], [123, 'D5', 1], [124, 'B4', 1], [125, 'D5', 1], [126, 'B4', 2],
]);

const HOME_MELODY_A_PRIME = Object.freeze([
  // A' 段（17–20 小节）：主旋律加花变奏（上行小跑、下行回旋、Dm 分解、G7 回声），收在滑哨上接回开头
  [128, 'G5', 1], [129, 'C6', 1], [130, 'G5', 1], [131, 'E5', 1], [132, 'G5', 1], [133, 'A5', 1], [134, 'C6', 1], [135, 'A5', 1],
  [136, 'A5', 1], [137, 'G5', 1], [138, 'E5', 1], [139, 'C5', 1], [140, 'E5', 1], [141, 'G5', 1], [142, 'A5', 2],
  [144, 'F5', 1], [145, 'A5', 1], [146, 'F5', 1], [147, 'D5', 1], [148, 'F5', 1], [149, 'A5', 1], [150, 'D5', 1], [151, 'E5', 1],
  [152, 'G5', 1], [153, 'B5', 1], [154, 'A5', 1], [155, 'G5', 1],
]);

/** 钟琴高音对位：第一遍 A' 与第二遍 A'' 各奏一遍（A'' 在 +160 步处）。 */
const HOME_GLOCK_A_PRIME = Object.freeze([
  [129, 'E6', 1], [131, 'G6', 1], [133, 'E6', 1], [135, 'G6', 1],
  [137, 'E6', 1], [139, 'C6', 1], [141, 'E6', 1], [143, 'C6', 1],
  [145, 'F6', 1], [147, 'D6', 1], [149, 'F6', 1], [151, 'D6', 1],
  [153, 'G6', 1], [155, 'D6', 1], [157, 'B5', 1], [159, 'G6', 1],
]);

/**
 * 单簧管对位（第二遍循环才加）：A 第二遍后半（第 25–28 小节）轻进，
 * B 第二遍（第 29–36 小节）铺满，A''（第 37–40 小节）与钟琴、木块合奏收尾。
 */
const HOME_CLARINET = Object.freeze([
  [194, 'C5', 2], [198, 'E5', 2], [202, 'C5', 2], [206, 'A4', 2], [210, 'D5', 2], [214, 'A4', 2], [218, 'A4', 2],
  [226, 'C5', 2], [230, 'A4', 2], [234, 'E5', 2], [238, 'G4', 2], [242, 'F5', 2], [246, 'A4', 2], [250, 'D5', 2], [254, 'D5', 2],
  [258, 'E5', 2], [262, 'C5', 2], [266, 'B4', 2], [270, 'G4', 2], [274, 'E5', 2], [278, 'C5', 2], [282, 'B4', 2], [286, 'D5', 2],
  [290, 'E5', 2], [294, 'G5', 2], [298, 'C5', 2], [302, 'E5', 2], [306, 'D5', 2], [310, 'A4', 2], [314, 'D5', 2], [318, 'B4', 2],
]);

/** 木块反拍（第二遍循环才加）：20 小节每小节第 2/4 拍各一记轻“嗒”；音高避开钟琴的 G6/E6，不贴着同音连响。 */
const HOME_WOODBLOCK = Object.freeze(
  Array.from({ length: 20 }, (_, bar) => [
    [160 + bar * 8 + 2, 'C7', 1],
    [160 + bar * 8 + 6, 'A6', 1],
  ]).flat(),
);

/** 滑哨：第一遍 3 处（第 30/60/156 拍），第二遍整体平移 160 步后再奏 3 处。 */
const HOME_SLIDES = Object.freeze([
  [30, 'A4', 'C5', 2], [60, 'D5', 'A4', 4], [156, 'D5', 'G4', 4],
  [190, 'A4', 'C5', 2], [220, 'D5', 'A4', 4], [316, 'D5', 'G4', 4],
]);

/**
 * 首页：C 大调欢快幽默小曲，40 小节 320 步、stepMs 200（一轮约 64 秒，约 150 BPM）。
 * 结构：第一遍 A(8)+B(8)+A'(4)（约 32 秒，A' 已有钟琴高音“叮当”）；第二遍同结构再来一次（约 32 秒）并加料：
 * 全段加木块反拍“嗒”，A 后半起加入单簧管长音对位，A'' 再现钟琴，滑哨同步再现。
 * 马林巴短促弹跳主奏 + 琵琶反拍和弦 + 低音“嘭-嚓”根音/五度交替 + 暖垫始终铺底；
 * 乐句里故意放同音“嘿嘿”两下、半音鬼祟上行（F→F#→G）；B 段保留原旋律，只把末小节出戏的半音爬升换成 G7 和弦音；
 * 衔接：A 段末小节收在 F 和弦接 B 段同和弦，B 段后半回到 C 让 G7 正格解决过去。
 */
const HOME = buildPiece({
  id: 'home', label: '首页', stepMs: 200,
  chords: [...HOME_CHORDS, ...HOME_CHORDS],
  lead: { wave: 'sine', vol: 0.045, gate: 0.55 },
  pad: { wave: 'sine', vol: 0.008 },
  arp: { wave: 'triangle', vol: 0.015, stride: 2, offset: 1, octave: 24, order: [0, 1, 2, 1], gate: 0.5 },
  bass: { wave: 'triangle', vol: 0.05, pattern: [[0, 0, 2], [2, 7, 1], [4, 0, 2], [6, 7, 1]] },
  counter: {
    wave: 'sine', vol: 0.02, gate: 0.85,
    notes: [...HOME_GLOCK_A_PRIME, ...shiftSteps(HOME_GLOCK_A_PRIME, 160)],
  },
  extras: [
    { voice: 'clarinet', wave: 'square', vol: 0.022, gate: 0.9, notes: HOME_CLARINET },
    { voice: 'woodblock', wave: 'triangle', vol: 0.02, gate: 0.3, notes: HOME_WOODBLOCK },
  ],
  slides: HOME_SLIDES,
  melody: [
    ...HOME_MELODY_A, ...HOME_MELODY_B, ...HOME_MELODY_A_PRIME,
    ...shiftSteps(HOME_MELODY_A, 160), ...shiftSteps(HOME_MELODY_B, 160), ...shiftSteps(HOME_MELODY_A_PRIME, 160),
  ],
});

/** 四类背景音乐（每类一首循环曲）。 */
export const BGM_CATEGORIES = Object.freeze({
  elegant: ELEGANT,
  nature: NATURE,
  lively: LIVELY,
  pixel: PIXEL,
});

/** 首页随机曲库：专属欢快曲 + 自然/欢快/像素三首（按各自默认配器演奏）。 */
const HOME_PIECE_KEYS = Object.freeze([HOME_BGM_KEY, 'nature', 'lively', 'pixel']);

/** 曲目键 → 曲目（首页轮播直接按曲目键取曲；牌面系列仍按四类映射，互相不干扰）。 */
const PIECE_BY_KEY = Object.freeze({
  [HOME_BGM_KEY]: HOME,
  elegant: ELEGANT,
  nature: NATURE,
  lively: LIVELY,
  pixel: PIXEL,
  rock: ROCK,
  storm: STORM,
  tide: TIDE,
  nocturne: NOCTURNE,
});

/** 曲目键 → 默认配器档案（首页轮播时各曲用代表乐器，不依赖牌面系列）。 */
const PIECE_PROFILE_KEYS = Object.freeze({
  [HOME_BGM_KEY]: 'home',
  elegant: 'piano',
  nature: 'flute',
  lively: 'marimba',
  pixel: 'chip',
  rock: 'rock',
  storm: 'storm',
  tide: 'tide',
  nocturne: 'nocturne',
});

/** 已购背景音乐商品 id → 曲目键（定义与新增登记见 core/sets.js，此处保留原导出路径）。 */
export { BGM_BY_SHOP_ID } from '../../core/sets.js';

/** 牌面系列 → 背景音乐类别（不必每个牌组单独写曲；未登记的新系列回退典雅）。 */
export const BGM_BY_SERIES = Object.freeze({
  classic: 'elegant',
  dynasty: 'elegant',
  huaxia: 'elegant',
  abs: 'elegant',
  animal: 'nature',
  ocean: 'nature',
  solar: 'nature',
  food: 'lively',
  flags: 'lively',
  mahjong: 'lively',
  pix: 'pixel',
  dino: 'pixel',
  space: 'pixel',
});

/**
 * 配器档案（各层用哪件合成乐器）：
 * piano 钢琴；eguitar 电吉他；flute 长笛；guqin 古琴主奏 + 琵琶分解；pipa 琵琶；
 * marimba 马林巴；chip 像素芯片；home 首页马林巴 + 琵琶反拍 + 钟琴对位（第二遍另有单簧管、木块）。
 */
export const BGM_PROFILES = Object.freeze({
  piano: Object.freeze({ lead: 'piano', arp: 'piano', pad: 'strings', bass: 'bass', cheer: 'glock', tense: 'pulse' }),
  eguitar: Object.freeze({ lead: 'eguitar', arp: 'eguitar', pad: 'synthpad', bass: 'ebass', cheer: 'glock', tense: 'pulse' }),
  flute: Object.freeze({ lead: 'flute', arp: 'harp', pad: 'warmpad', bass: 'bass', counter: 'viola', cheer: 'flute', tense: 'pulse' }),
  guqin: Object.freeze({ lead: 'guqin', arp: 'pipa', pad: 'strings', bass: 'bass', cheer: 'glock', tense: 'pulse' }),
  pipa: Object.freeze({ lead: 'pipa', arp: 'pipa', pad: 'strings', bass: 'bass', cheer: 'glock', tense: 'pulse' }),
  marimba: Object.freeze({ lead: 'marimba', arp: 'marimba', pad: 'warmpad', bass: 'bass', cheer: 'glock', tense: 'pulse' }),
  chip: Object.freeze({ lead: 'chipLead', arp: 'chipArp', pad: 'chipPad', bass: 'chipBass', cheer: 'chipArp', tense: 'pulse' }),
  home: Object.freeze({ lead: 'marimba', arp: 'pipa', pad: 'warmpad', bass: 'bass', counter: 'glock', cheer: 'glock', tense: 'pulse' }),
  rock: Object.freeze({ lead: 'overdrive', arp: 'overdrive', pad: 'synthpad', bass: 'ebass', cheer: 'glock', tense: 'pulse' }),
  storm: Object.freeze({ lead: 'overdrive', arp: 'rhythmGuitar', pad: 'rockOrgan', bass: 'ebass', cheer: 'glock', tense: 'pulse' }),
  tide: Object.freeze({ lead: 'leadGuitar', arp: 'rhythmGuitar', pad: 'rockOrgan', bass: 'heavyBass', cheer: 'glock', tense: 'pulse' }),
  nocturne: Object.freeze({ lead: 'grandPiano', arp: 'grandPiano', pad: 'warmpad', bass: 'cello', counter: 'flute', cheer: 'glock', tense: 'pulse' }),
});

/** 牌面系列 → 乐器配器档案（按题材选琴，而不是每牌组一套曲）。 */
export const BGM_PROFILE_BY_SERIES = Object.freeze({
  classic: 'piano',
  abs: 'piano',
  space: 'eguitar',
  dino: 'eguitar',
  solar: 'flute',
  animal: 'flute',
  ocean: 'flute',
  huaxia: 'guqin',
  dynasty: 'guqin',
  mahjong: 'pipa',
  food: 'marimba',
  flags: 'marimba',
  pix: 'chip',
});

/**
 * 牌面系列 → 配器档案；未登记系列回退钢琴。
 * @param {string} seriesKey
 */
export function bgmProfileFor(seriesKey) {
  if (Object.hasOwn(PIECE_PROFILE_KEYS, seriesKey)) return BGM_PROFILES[PIECE_PROFILE_KEYS[seriesKey]];
  const key = BGM_PROFILE_BY_SERIES[seriesKey];
  return (key && BGM_PROFILES[key]) || BGM_PROFILES.piano;
}

/**
 * 当前牌面系列/卡背组合对应的音景 key：任一 `cardFrame === 'pixel'` 用像素音景，否则星穹音景。
 * @param {ReturnType<typeof import('../../content/loader.js').parseManifests>} manifests
 * @param {{ series?: string, back?: string } | null | undefined} selection
 * @returns {'classic' | 'pixel'}
 */
export function soundscapeKeyFor(manifests, selection) {
  const series = manifests && manifests.series && selection ? manifests.series[selection.series] : null;
  const back = manifests && manifests.backs && selection ? manifests.backs[selection.back] : null;
  return (series && series.cardFrame === 'pixel') || (back && back.cardFrame === 'pixel')
    ? 'pixel'
    : 'classic';
}

/**
 * 风格 → 音景配置；未登记的新风格生成确定性回退配置。
 * @param {string} styleKey
 */
export function soundscapeFor(styleKey) {
  if (Object.hasOwn(STYLE_SOUNDSCAPES, styleKey)) return STYLE_SOUNDSCAPES[styleKey];
  let hash = 0;
  const key = String(styleKey || '');
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  const shift = [1, 1.12246, 1.25992][hash % 3];
  return Object.freeze({
    wave: FALLBACK_WAVES[hash % FALLBACK_WAVES.length],
    notes: Object.freeze(FALLBACK_NOTES.map((f) => f * shift)),
    stepMs: 1800 + (hash % 5) * 300,
    dur: 0.12,
    vol: 0.03,
  });
}

/**
 * 牌面系列 → 对应的分类 BGM 曲目；未登记系列回退典雅。
 * @param {string} seriesKey
 */
export function bgmFor(seriesKey) {
  if (Object.hasOwn(PIECE_BY_KEY, seriesKey)) return PIECE_BY_KEY[seriesKey];
  const cat = BGM_BY_SERIES[seriesKey];
  return (cat && BGM_CATEGORIES[cat]) || BGM_CATEGORIES.elegant;
}

/**
 * @param {{
 *   sfx: ReturnType<typeof import('./audio.js').createSfx>,
 *   timers?: { setTimeout: (fn: () => void, ms: number) => any, clearTimeout: (id: any) => void },
 *   random?: () => number,
 * }} options
 */
export function createSoundscape({ sfx, timers = DEFAULT_TIMERS, random = Math.random }) {
  let styleKey = 'classic';
  let active = false;
  let timerId = null;
  let noteIndex = 0;

  let loopKey = 'classic';
  let loopActive = false;
  let loopPending = false;
  /** @type {any} */
  let loopTimerId = null;
  /** @type {(() => void) | null} */
  let readyUnsub = null;
  let loopIndex = 0;
  let loopElapsedMs = 0;
  /** 下一拍在调度器时钟上的预定起音时间（ms），预排程窗口内提前排好。 */
  let nextStepAtMs = 0;
  let bgmEnabled = true;
  let pageHidden = false;
  let moodCheer = false;
  let moodTense = false;
  /** 首页轮播状态：当前曲目键、轮播池与已播时长，到点后随机换下一首（不连续重复）。 */
  let homePieceKey = HOME_BGM_KEY;
  let homePieceKeys = HOME_PIECE_KEYS;
  let homeElapsedMs = 0;
  let homeSwitchMs = 0;

  const BGM_FADE_MS = 3200;
  const HOME_FADE_MS = 1000;
  const BGM_FADE_FLOOR = 0.12;

  function rand01() {
    const v = Number(random());
    return Number.isFinite(v) ? Math.min(0.999999, Math.max(0, v)) : 0;
  }

  function clockNow() {
    const value = typeof timers.now === 'function' ? Number(timers.now()) : Date.now();
    return Number.isFinite(value) ? value : Date.now();
  }

  function nextHomeSwitchMs() {
    const raw = HOME_SWITCH_MIN_MS + Math.round(rand01() * (HOME_SWITCH_MAX_MS - HOME_SWITCH_MIN_MS));
    // 量化到当前曲目的小节线：切歌落在当前曲和弦边界（首页曲 1.6s、自然曲 3.36s 等各不相同），不在小节中间硬切
    const barMs = bgmFor(currentTrackKey()).stepMs * CHORD_STEPS;
    return Math.round(raw / barMs) * barMs;
  }

  function pickNextHomePiece() {
    const others = homePieceKeys.filter((key) => key !== homePieceKey);
    return others[Math.floor(rand01() * others.length)];
  }

  /** 当前实际发声的曲目键：首页轮播时取当前轮到的曲目，其余直接按系列键。 */
  function currentTrackKey() {
    return loopKey === HOME_BGM_KEY ? homePieceKey : loopKey;
  }

  /** 开头先轻后响：对局约 3.2s 让开局“叮”声站住；首页无倒计时，约 1s 快速起播。 */
  function fadeScale() {
    const fadeMs = loopKey === HOME_BGM_KEY ? HOME_FADE_MS : BGM_FADE_MS;
    return Math.min(1, BGM_FADE_FLOOR + (1 - BGM_FADE_FLOOR) * (loopElapsedMs / fadeMs));
  }

  function tempoMsFor(/** @type {any} */ cfg) {
    if (moodTense) return Math.round(cfg.stepMs * 0.68);
    if (moodCheer) return Math.round(cfg.stepMs * 0.86);
    return cfg.stepMs;
  }

  function isSfxReady() {
    return typeof sfx.isReady === 'function' ? sfx.isReady() : true;
  }

  function cancel() {
    if (timerId != null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  }

  function cancelLoop() {
    if (loopTimerId != null) {
      timers.clearTimeout(loopTimerId);
      loopTimerId = null;
    }
  }

  function cancelReadyWait() {
    if (readyUnsub) {
      readyUnsub();
      readyUnsub = null;
    }
  }

  function scheduleNext() {
    if (!active || pageHidden) return;
    const cfg = soundscapeFor(styleKey);
    timerId = timers.setTimeout(tick, cfg.stepMs);
  }

  function tick() {
    timerId = null;
    if (!active || pageHidden) return;
    const cfg = soundscapeFor(styleKey);
    if (!sfx.isMuted()) {
      sfx.play(cfg.notes[noteIndex % cfg.notes.length], cfg.dur, cfg.wave, cfg.vol);
    }
    noteIndex += 1;
    if (noteIndex < cfg.notes.length) scheduleNext();
    else active = false;
  }

  function canRunLoop() {
    return loopActive && !pageHidden && bgmEnabled;
  }

  /** @param {number} [fadeSec] 首页切歌时短促淡出防爆音；其余场景立即切断 @param {number} [delaySec] 相对当前音频时钟的停止延迟 */
  function stopBgmNodes(fadeSec = 0, delaySec = 0) {
    if (typeof sfx.stopBgMusic === 'function') sfx.stopBgMusic(fadeSec, delaySec);
  }

  function scheduleLoop() {
    if (!canRunLoop()) return;
    loopTimerId = timers.setTimeout(() => loopTick(false), BGM_SCHEDULER_INTERVAL_MS);
  }

  function waitForReady() {
    if (typeof sfx.onReady !== 'function') return;
    cancelReadyWait();
    readyUnsub = sfx.onReady(() => {
      readyUnsub = null;
      if (!canRunLoop()) return;
      loopTick(true);
    });
  }

  function startLoopNow() {
    if (!canRunLoop()) return;
    if (isSfxReady()) loopTick(true);
    else waitForReady();
  }

  function resumeLoop() {
    if (!canRunLoop()) return;
    loopPending = false;
    startLoopNow();
  }

  function pauseLoop() {
    loopPending = false;
    cancelLoop();
    cancelReadyWait();
  }

  /**
   * 排定一拍：events 以相对当前音频时钟的 atSec 偏移预交给 WebAudio，精确落在 stepAtMs 拍点。
   * @param {number} stepAtMs 本拍预定起音时刻（调度器时钟 ms）
   * @param {number} nowMs 本次调度 tick 的当前时刻（调度器时钟 ms）
   */
  function scheduleStep(stepAtMs, nowMs) {
    if (loopKey === HOME_BGM_KEY && homeElapsedMs >= homeSwitchMs) {
      // 首页到点切歌：旧曲在拍点边界短促淡出，新曲第 0 拍准点接上（预排程提前调度，淡出对齐边界）
      stopBgmNodes(0.02, Math.max(0, (stepAtMs - nowMs) / 1000));
      homePieceKey = pickNextHomePiece();
      loopIndex = 0;
      homeElapsedMs = 0;
      homeSwitchMs = nextHomeSwitchMs();
    }
    const cfg = bgmFor(currentTrackKey());
    const stepMs = tempoMsFor(cfg);
    // 变速时按比例缩短时值，避免加速后上一小节铺底拖进下一和弦造成浑浊
    const scale = stepMs / cfg.stepMs;
    const fade = fadeScale();
    const profile = bgmProfileFor(currentTrackKey());
    const atSec = Math.max(0, (stepAtMs - nowMs) / 1000);
    /** @param {any} ev */
    const play = (ev) => {
      if (ev.slideF && typeof sfx.playBgmSlide === 'function') {
        sfx.playBgmSlide(ev.f, ev.slideF, ev.durSec * scale, ev.wave, ev.vol * fade, atSec);
        return;
      }
      const voice = ev.voice || profile[ev.layer] || profile.lead;
      sfx.playVoice(voice, ev.f, ev.durSec * scale, ev.vol * fade, atSec);
    };
    for (const ev of cfg.steps[loopIndex]) play(ev);
    if (moodCheer) {
      for (const ev of cfg.cheerSteps[loopIndex]) play(ev);
    }
    if (moodTense) {
      for (const ev of cfg.tenseSteps[loopIndex]) play(ev);
    }
    loopElapsedMs += stepMs;
    if (loopKey === HOME_BGM_KEY) homeElapsedMs += stepMs;
    loopIndex = (loopIndex + 1) % cfg.length;
    nextStepAtMs = stepAtMs + stepMs;
  }

  /**
   * 预排程调度 tick：把落在 lookahead 窗口内的所有拍点提前交给 WebAudio 音频时钟排好，
   * 主线程随后卡顿/GC 也不推迟拍点。
   * @param {boolean} [fresh] 起播或恢复：以当前时刻重新对齐下一拍（不补发卡顿期间的拍）
   */
  function loopTick(fresh = false) {
    loopTimerId = null;
    if (!canRunLoop()) return;
    if (!isSfxReady()) {
      // 浏览器首次手势前/iOS interrupted：不空转排下一拍，等就绪通知后再续播
      waitForReady();
      return;
    }
    const nowMs = clockNow();
    if (fresh || nowMs - nextStepAtMs > 500) {
      // 刚起播/恢复，或主线程卡顿超过 500ms：直接对齐当前时刻，避免积压拍点瞬间连发
      nextStepAtMs = nowMs;
    }
    const horizon = nowMs + BGM_LOOKAHEAD_SEC * 1000;
    let guard = 0;
    while (nextStepAtMs <= horizon && guard < 64) {
      scheduleStep(nextStepAtMs, nowMs);
      guard += 1;
    }
    scheduleLoop();
  }

  /** @param {boolean} value */
  function applyBgmEnabled(value) {
    const next = Boolean(value);
    if (next === bgmEnabled) return bgmEnabled;
    bgmEnabled = next;
    if (!bgmEnabled) {
      pauseLoop();
      stopBgmNodes();
    } else {
      resumeLoop();
    }
    return bgmEnabled;
  }

  return {
    /** 切换风格：改写音阶/音色/节奏；进行中的一遍预览立即按新风格从头重排。 */
    setStyle(nextStyle) {
      const key = String(nextStyle || 'classic');
      if (key === styleKey) return styleKey;
      styleKey = key;
      noteIndex = 0;
      if (active) {
        cancel();
        scheduleNext();
      }
      return styleKey;
    },
    /** 播放一遍四音动机（不循环）；重复调用会从头重播。 @param {string} [style] */
    start(style) {
      if (style !== undefined) styleKey = String(style || 'classic');
      cancel();
      active = false;
      noteIndex = 0;
      if (pageHidden) return;
      active = true;
      scheduleNext();
    },
    stop() {
      active = false;
      cancel();
    },
    isActive() { return active; },
    getStyle() { return styleKey; },
    getConfig() { return soundscapeFor(styleKey); },

    /**
     * 开始按牌面系列所属类别循环播放背景音乐；重复调用先立即切断旧曲再从头播放。
     * @param {string} seriesKey
     * @param {number} [delayMs] 延迟多久再起第一拍（开局避开“当”余音）；缺省 0 立即开始
     * @param {{ ownedBgm?: readonly string[], selectedBgm?: string, randomStart?: boolean, defaultOnly?: boolean }} [opts]
     */
    startBgm(seriesKey, delayMs = 0, opts = {}) {
      const owned = Array.isArray(opts.ownedBgm)
        ? opts.ownedBgm.filter((key) => typeof key === 'string' && Object.hasOwn(PIECE_BY_KEY, key) && key !== HOME_BGM_KEY)
        : [];
      const selected = typeof opts.selectedBgm === 'string' && owned.includes(opts.selectedBgm) ? opts.selectedBgm : null;
      const isHomeLoop = !selected && String(seriesKey || 'classic') === HOME_BGM_KEY;
      loopKey = selected || String(seriesKey || 'classic');
      homePieceKeys = isHomeLoop && !opts.defaultOnly ? [...HOME_PIECE_KEYS, ...owned] : HOME_PIECE_KEYS;
      cancelLoop();
      cancelReadyWait();
      stopBgmNodes();
      loopActive = true;
      loopIndex = 0;
      loopElapsedMs = 0;
      nextStepAtMs = 0;
      // 首页轮播重起播并重新随机首段时长；randomStart 时从默认曲库随机起首曲；选中已购曲目则固定该曲
      homePieceKey = isHomeLoop && opts.randomStart
        ? HOME_PIECE_KEYS[Math.floor(rand01() * HOME_PIECE_KEYS.length)]
        : HOME_BGM_KEY;
      homeElapsedMs = 0;
      homeSwitchMs = isHomeLoop ? nextHomeSwitchMs() : 0;
      const delay = Number(delayMs) > 0 ? Number(delayMs) : 0;
      loopPending = delay > 0;
      if (!canRunLoop()) {
        // 隐藏或关闭期间只记下起播意图，不排延迟/循环定时器，恢复时直接续上
        loopPending = false;
        return;
      }
      if (delay > 0) {
        loopTimerId = timers.setTimeout(() => {
          loopTimerId = null;
          loopPending = false;
          startLoopNow();
        }, delay);
      } else {
        startLoopNow();
      }
    },
    stopBgm() {
      loopActive = false;
      loopPending = false;
      moodCheer = false;
      moodTense = false;
      homePieceKey = HOME_BGM_KEY;
      homePieceKeys = HOME_PIECE_KEYS;
      homeElapsedMs = 0;
      homeSwitchMs = 0;
      cancelLoop();
      cancelReadyWait();
      stopBgmNodes();
    },
    /** 页面隐藏时暂停循环与输出、可见后按原曲目/进度/情绪恢复（不重置对局）。 @param {boolean} hidden */
    setPageHidden(hidden) {
      const next = Boolean(hidden);
      if (next === pageHidden) return pageHidden;
      pageHidden = next;
      if (pageHidden) {
        active = false;
        cancel();
        pauseLoop();
        stopBgmNodes();
      } else {
        resumeLoop();
      }
      return pageHidden;
    },
    isBgmActive() { return loopActive; },
    getBgmKey() { return loopKey; },
    getBgmConfig() { return bgmFor(currentTrackKey()); },
    isBgmEnabled() { return bgmEnabled; },
    setBgmEnabled(value) { return applyBgmEnabled(value); },
    toggleBgm() { return applyBgmEnabled(!bgmEnabled); },

    /**
     * 对局音乐情绪：接近通关（cheer）换更亮的高八度叠层并微提速度；
     * 残秒紧张（tense）进一步加速并加低沉脉冲鼓点。
     * @param {{ cheer?: boolean, tense?: boolean }} mood
     */
    setGameMood(mood) {
      const cheer = !!(mood && mood.cheer);
      const tense = !!(mood && mood.tense);
      if (cheer === moodCheer && tense === moodTense) return { cheer, tense };
      moodCheer = cheer;
      moodTense = tense;
      // 不取消/重排已排好的下一拍：切换情绪时原地等下一拍按新步长继续，避免在拍间插入额外延迟（顿挫感）
      return { cheer, tense };
    },
    getGameMood() { return { cheer: moodCheer, tense: moodTense }; },
    getTempoMs() { return tempoMsFor(bgmFor(currentTrackKey())); },
  };
}
