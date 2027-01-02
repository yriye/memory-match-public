/**
 * 同题挑战链接纯函数协议：匿名载荷编解码、URL 拼装与本地对比（零 DOM，Node 可测）。
 * v1 关卡白名单 { v:1, l, s, t, st }（行为不变）；
 * v2 自由对局白名单 { v:2, m:'free', d, va, se, bk, ly, sd, s, t }；
 * 均不含昵称/账号/身份字段，任何多余字段、越界、未知 key、坏编码或坏版本一律结构化失败。
 */

/**
 * @typedef {Readonly<{ v: 1, l: string, s: number, t: number, st: number }>} ChallengePayloadV1
 * @typedef {Readonly<{ v: 2, m: 'free', d: string, va: string, se: string, bk: string, ly: string, sd: number, s: number, t: number }>} ChallengePayloadV2
 * @typedef {ChallengePayloadV1 | ChallengePayloadV2} ChallengePayload
 * @typedef {Readonly<{ win: boolean, score: number, usedMs: number, stars: number }>} ChallengeResult
 * @typedef {Readonly<{ outcome: 'win' | 'lose' | 'tie', scoreDiff: number, starsDiff: number, usedMsDiff: number }>} ChallengeComparison
 * @typedef {{
 *   levels?: Iterable<string> | Record<string, unknown>,
 *   difficulties?: Iterable<string> | Record<string, unknown>,
 *   variants?: Iterable<string> | Record<string, unknown>,
 *   series?: Iterable<string> | Record<string, unknown>,
 *   backs?: Iterable<string> | Record<string, unknown>,
 *   layouts?: Iterable<string> | Record<string, unknown>,
 * }} ChallengeKeyCatalog
 */

export const CHALLENGE_PARAM = 'challenge';
export const CHALLENGE_VERSION = 1;
export const CHALLENGE_VERSION_V2 = 2;
export const CHALLENGE_MAX_PARAM_LENGTH = 512;
export const CHALLENGE_LIMITS = Object.freeze({
  scoreMin: 0,
  scoreMax: 100000,
  usedMsMin: 0,
  usedMsMax: 86400000,
  starsMin: 1,
  starsMax: 3,
  seedMin: 0,
  seedMax: 4294967295,
});

const PAYLOAD_FIELDS = Object.freeze(['v', 'l', 's', 't', 'st']);
const V2_PAYLOAD_FIELDS = Object.freeze(['v', 'm', 'd', 'va', 'se', 'bk', 'ly', 'sd', 's', 't']);
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

/** @param {string} reason */
function fail(reason) {
  return Object.freeze({ ok: false, reason });
}

/** @param {unknown} value */
function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/**
 * 将 Set/数组/字符串/清单对象解析为字符串 key 集合；非法输入按空集合处理。
 * @param {unknown} source
 * @returns {ReadonlySet<string>}
 */
function resolveKeySet(source) {
  /** @type {Set<string>} */
  const set = new Set();
  if (!source || typeof source === 'string') return set;
  try {
    if (typeof (/** @type {any} */ (source)[Symbol.iterator]) === 'function') {
      for (const key of /** @type {Iterable<unknown>} */ (source)) {
        if (typeof key === 'string') set.add(key);
      }
      return set;
    }
    if (isPlainObject(source)) {
      for (const key of Object.keys(/** @type {Record<string, unknown>} */ (source))) set.add(key);
    }
  } catch {
    return new Set();
  }
  return set;
}

/**
 * 解析调用方提供的合法 key 集合：兼容旧版仅传关卡 key 列表/Set，以及完整 catalog 对象。
 * @param {unknown} source
 */
function resolveChallengeKeys(source) {
  if (isPlainObject(source)) {
    const record = /** @type {Record<string, unknown>} */ (source);
    return {
      levels: resolveKeySet(record.levels),
      difficulties: resolveKeySet(record.difficulties),
      variants: resolveKeySet(record.variants),
      series: resolveKeySet(record.series),
      backs: resolveKeySet(record.backs),
      layouts: resolveKeySet(record.layouts),
    };
  }
  return {
    levels: resolveKeySet(source),
    difficulties: new Set(),
    variants: new Set(),
    series: new Set(),
    backs: new Set(),
    layouts: new Set(),
  };
}

/**
 * @param {Record<string, unknown>} record
 * @param {readonly string[]} fields
 * @returns {string | null}
 */
function whitelistError(record, fields) {
  for (const key of Object.keys(record)) {
    if (!fields.includes(key)) return 'extra_fields';
  }
  for (const key of fields) {
    if (!Object.hasOwn(record, key)) return 'missing_fields';
  }
  return null;
}

/** @param {unknown} value @param {number} min @param {number} max */
function inIntRange(value, min, max) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= min && /** @type {number} */ (value) <= max;
}

/**
 * 校验 v1 匿名载荷白名单字段与取值，返回规范化的冻结对象。
 * @param {Record<string, unknown>} record
 * @param {ReadonlySet<string>} levelKeys
 * @returns {{ ok: true, challenge: ChallengePayloadV1 } | { ok: false, reason: string }}
 */
function validateV1Payload(record, levelKeys) {
  const fieldError = whitelistError(record, PAYLOAD_FIELDS);
  if (fieldError) return fail(fieldError);
  if (!Number.isInteger(record.v) || record.v !== CHALLENGE_VERSION) return fail('bad_version');
  if (typeof record.l !== 'string' || !levelKeys.has(record.l)) return fail('bad_level');
  if (!inIntRange(record.s, CHALLENGE_LIMITS.scoreMin, CHALLENGE_LIMITS.scoreMax)) return fail('bad_score');
  if (!inIntRange(record.t, CHALLENGE_LIMITS.usedMsMin, CHALLENGE_LIMITS.usedMsMax)) return fail('bad_time');
  if (!inIntRange(record.st, CHALLENGE_LIMITS.starsMin, CHALLENGE_LIMITS.starsMax)) return fail('bad_stars');
  return Object.freeze({
    ok: true,
    challenge: Object.freeze({
      v: CHALLENGE_VERSION,
      l: /** @type {string} */ (record.l),
      s: /** @type {number} */ (record.s),
      t: /** @type {number} */ (record.t),
      st: /** @type {number} */ (record.st),
    }),
  });
}

/**
 * 校验 v2 自由对局载荷白名单、版本与各 key 集合成员、数值范围。
 * @param {Record<string, unknown>} record
 * @param {ReturnType<typeof resolveChallengeKeys>} keys
 * @returns {{ ok: true, challenge: ChallengePayloadV2 } | { ok: false, reason: string }}
 */
function validateV2Payload(record, keys) {
  if (record.v !== CHALLENGE_VERSION_V2) return fail('bad_version');
  const fieldError = whitelistError(record, V2_PAYLOAD_FIELDS);
  if (fieldError) return fail(fieldError);
  if (record.m !== 'free') return fail('bad_mode');
  if (typeof record.d !== 'string' || !keys.difficulties.has(record.d)) return fail('bad_difficulty');
  if (typeof record.va !== 'string' || !keys.variants.has(record.va)) return fail('bad_variant');
  if (typeof record.se !== 'string' || !keys.series.has(record.se)) return fail('bad_series');
  if (typeof record.bk !== 'string' || !keys.backs.has(record.bk)) return fail('bad_back');
  if (typeof record.ly !== 'string' || !keys.layouts.has(record.ly)) return fail('bad_layout');
  if (!inIntRange(record.sd, CHALLENGE_LIMITS.seedMin, CHALLENGE_LIMITS.seedMax)) return fail('bad_seed');
  if (!inIntRange(record.s, CHALLENGE_LIMITS.scoreMin, CHALLENGE_LIMITS.scoreMax)) return fail('bad_score');
  if (!inIntRange(record.t, CHALLENGE_LIMITS.usedMsMin, CHALLENGE_LIMITS.usedMsMax)) return fail('bad_time');
  return Object.freeze({
    ok: true,
    challenge: Object.freeze({
      v: CHALLENGE_VERSION_V2,
      m: 'free',
      d: /** @type {string} */ (record.d),
      va: /** @type {string} */ (record.va),
      se: /** @type {string} */ (record.se),
      bk: /** @type {string} */ (record.bk),
      ly: /** @type {string} */ (record.ly),
      sd: /** @type {number} */ (record.sd),
      s: /** @type {number} */ (record.s),
      t: /** @type {number} */ (record.t),
    }),
  });
}

/**
 * 按版本字段判别 v1/v2 并做严格校验。
 * @param {unknown} input
 * @param {ReturnType<typeof resolveChallengeKeys>} keys
 * @returns {{ ok: true, challenge: ChallengePayload } | { ok: false, reason: string }}
 */
function validatePayload(input, keys) {
  if (!isPlainObject(input)) return fail('bad_payload');
  const record = /** @type {Record<string, unknown>} */ (input);
  if (!Object.hasOwn(record, 'v')) return fail('missing_fields');
  if (record.v === CHALLENGE_VERSION) return validateV1Payload(record, keys.levels);
  if (record.v === CHALLENGE_VERSION_V2) return validateV2Payload(record, keys);
  return fail('bad_version');
}

/** @param {Uint8Array} bytes */
function encodeBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 严格解码 base64url → UTF-8 文本；非规范编码/非法 UTF-8 返回 null。
 * @param {string} param
 * @returns {string | null}
 */
function decodeBase64Url(param) {
  if (!BASE64URL_RE.test(param)) return null;
  try {
    const padded = param.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (param.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (/** @type {string} */ ch) => ch.charCodeAt(0));
    if (encodeBase64Url(bytes) !== param) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * 编码匿名挑战载荷为 base64url 参数串（不含 URL 前缀）。v1/v2 由载荷 v 判别。
 * @param {unknown} input
 * @param {Iterable<string> | ChallengeKeyCatalog} keys
 * @returns {{ ok: true, param: string } | { ok: false, reason: string }}
 */
export function encodeChallenge(input, keys) {
  try {
    const checked = validatePayload(input, resolveChallengeKeys(keys));
    if (!checked.ok) return checked;
    const bytes = new TextEncoder().encode(JSON.stringify(checked.challenge));
    const param = encodeBase64Url(bytes);
    if (param.length > CHALLENGE_MAX_PARAM_LENGTH) return fail('too_long');
    return Object.freeze({ ok: true, param });
  } catch {
    return fail('invalid');
  }
}

/**
 * 解析匿名挑战参数（v1 关卡 / v2 自由对局按版本判别）；任何坏版本/未知 key/越界/非整数/多余字段/坏编码/超长均结构化失败，不抛错。
 * @param {unknown} param
 * @param {Iterable<string> | ChallengeKeyCatalog} keys
 * @returns {{ ok: true, challenge: ChallengePayload } | { ok: false, reason: string }}
 */
export function decodeChallenge(param, keys) {
  try {
    if (typeof param !== 'string') return fail('bad_param');
    if (param.length === 0) return fail('empty');
    if (param.length > CHALLENGE_MAX_PARAM_LENGTH) return fail('too_long');
    const json = decodeBase64Url(param);
    if (json === null) return fail('bad_encoding');
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      return fail('bad_json');
    }
    return validatePayload(parsed, resolveChallengeKeys(keys));
  } catch {
    return fail('invalid');
  }
}

/**
 * 生成挑战 URL：以 baseHref 为基底写入/替换 challenge 参数（保留其他查询参数）；baseHref 缺省时返回相对 `?challenge=...`。
 * @param {unknown} input
 * @param {Iterable<string> | ChallengeKeyCatalog} keys
 * @param {string} [baseHref]
 * @returns {{ ok: true, url: string, param: string } | { ok: false, reason: string }}
 */
export function buildChallengeUrl(input, keys, baseHref) {
  try {
    const encoded = encodeChallenge(input, keys);
    if (!encoded.ok) return encoded;
    const param = encoded.param;
    if (typeof baseHref !== 'string' || baseHref.trim() === '') {
      return Object.freeze({ ok: true, url: '?' + CHALLENGE_PARAM + '=' + param, param });
    }
    let url;
    try {
      url = new URL(baseHref);
    } catch {
      return fail('bad_url');
    }
    url.searchParams.set(CHALLENGE_PARAM, param);
    return Object.freeze({ ok: true, url: url.toString(), param });
  } catch {
    return fail('invalid');
  }
}

/**
 * 构造回战载荷：仅在本次通关（win）时返回；v1 保留关卡与星级，v2 保留同设置同 seed 并换成本次分数/用时。
 * @param {unknown} challenge
 * @param {unknown} result
 * @returns {ChallengePayload | null}
 */
export function buildReplyPayload(challenge, result) {
  try {
    if (!isPlainObject(challenge) || !isPlainObject(result)) return null;
    const c = /** @type {Record<string, unknown>} */ (challenge);
    const r = /** @type {Record<string, unknown>} */ (result);
    if (r.win !== true) return null;
    if (c.v === CHALLENGE_VERSION) {
      return Object.freeze({
        v: CHALLENGE_VERSION,
        l: c.l,
        s: r.score,
        t: r.usedMs,
        st: r.stars,
      });
    }
    if (c.v === CHALLENGE_VERSION_V2 && c.m === 'free') {
      return Object.freeze({
        v: CHALLENGE_VERSION_V2,
        m: 'free',
        d: c.d,
        va: c.va,
        se: c.se,
        bk: c.bk,
        ly: c.ly,
        sd: c.sd,
        s: r.score,
        t: r.usedMs,
      });
    }
  } catch {
    // 非法输入按无回战载荷处理
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {ChallengeResult}
 */
function validateResult(value, name) {
  if (!value || typeof value !== 'object') throw new TypeError(`${name} result is required`);
  const record = /** @type {Record<string, unknown>} */ (value);
  if (typeof record.win !== 'boolean') throw new TypeError(`${name}.win must be a boolean`);
  for (const field of ['score', 'usedMs']) {
    if (!Number.isFinite(record[field]) || /** @type {number} */ (record[field]) < 0) {
      throw new RangeError(`${name}.${field} must be a finite number >= 0`);
    }
  }
  if (!Number.isInteger(record.stars) || /** @type {number} */ (record.stars) < 0 || /** @type {number} */ (record.stars) > 3) {
    throw new RangeError(`${name}.stars must be an integer 0..3`);
  }
  return {
    win: /** @type {boolean} */ (record.win),
    score: /** @type {number} */ (record.score),
    usedMs: /** @type {number} */ (record.usedMs),
    stars: /** @type {number} */ (record.stars),
  };
}

/**
 * 本地对比：通关优先于未通关；双方通关分数高者胜，同分用时短者胜，仍同分平局。
 * 差值统一为「我的 − 好友的」：scoreDiff > 0 我分更高，usedMsDiff > 0 我用时更长（更慢）。
 * @param {ChallengeResult} mine
 * @param {ChallengeResult} theirs
 * @returns {ChallengeComparison}
 */
export function compareChallengeResults(mine, theirs) {
  const a = validateResult(mine, 'mine');
  const b = validateResult(theirs, 'theirs');
  /** @type {'win' | 'lose' | 'tie'} */
  let outcome;
  if (a.win !== b.win) outcome = a.win ? 'win' : 'lose';
  else if (!a.win) outcome = 'tie';
  else if (a.score !== b.score) outcome = a.score > b.score ? 'win' : 'lose';
  else if (a.usedMs !== b.usedMs) outcome = a.usedMs < b.usedMs ? 'win' : 'lose';
  else outcome = 'tie';
  return Object.freeze({
    outcome,
    scoreDiff: a.score - b.score,
    starsDiff: a.stars - b.stars,
    usedMsDiff: a.usedMs - b.usedMs,
  });
}
