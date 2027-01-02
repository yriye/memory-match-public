/**
 * 本机游戏记录仓库（零 DOM）：最近 10 条逐局记录（含未上传标记）+ 各模式最高记录。
 * 独立键 mm_v2_game_records，不写入 mm_v2_profile 档案快照、不进同步信封；
 * 记录随每次结算本地写入并由调用方上传服务器，换设备时仅同步最近 10 条与最高记录。
 */
export const GAME_RECORDS_KEY = 'mm_v2_game_records';
export const RECENT_RECORDS_LIMIT = 10;
export const RECORD_MODES = Object.freeze(['freeplay', 'level', 'variation', 'room', 'challenge']);
export const RECORD_MODE_LABELS = Object.freeze({
  freeplay: '自由挑战',
  level: '星图关卡',
  variation: '每周变奏',
  room: '联机对战',
  challenge: '挑战',
});
const RECORD_END_REASONS = Object.freeze(['clear', 'time', 'mistakes', 'quit']);
const RECORD_COMMON_KEYS = Object.freeze(['id', 'mode', 'playedAt', 'win', 'endReason', 'score', 'usedMs', 'mistakes', 'attempts', 'maxCombo', 'matched', 'pairs']);
const RECORD_MODE_KEYS = Object.freeze({
  freeplay: ['difficulty', 'variant', 'series', 'back', 'layout', 'trial'],
  level: ['levelKey', 'difficulty', 'variant', 'stars'],
  variation: ['weekKey', 'difficulty', 'variant', 'series'],
  room: ['difficulty', 'variant', 'players'],
  challenge: ['version', 'levelKey', 'difficulty', 'variant', 'stars'],
});
const RECORD_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIsoTimestamp(value) {
  if (typeof value !== 'string') return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  try {
    return new Date(ms).toISOString() === value;
  } catch {
    return false;
  }
}

/** 生成 16 位十六进制记录 id（去重用；优先 Web Crypto，缺失时退回 Math.random）。 */
export function newRecordId(random = Math.random) {
  const cryptoObj = typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function'
    ? globalThis.crypto
    : null;
  if (cryptoObj) {
    const bytes = new Uint8Array(8);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  let out = '';
  for (let i = 0; i < 16; i += 1) {
    out += Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * 16).toString(16);
  }
  return out;
}

/**
 * 校验并规范化一条游戏记录（与服务器白名单一致）；非法返回 null。
 * @param {unknown} input
 * @returns {Record<string, any> | null}
 */
export function normalizeGameRecord(input) {
  if (!isPlainObject(input)) return null;
  const mode = input.mode;
  if (typeof mode !== 'string' || !RECORD_MODES.includes(mode)) return null;
  const allowed = new Set([...RECORD_COMMON_KEYS, ...RECORD_MODE_KEYS[mode]]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) return null;
  }
  const { id, playedAt, win, endReason, score, usedMs, mistakes, attempts, maxCombo, matched, pairs } = input;
  if (typeof id !== 'string' || !RECORD_ID_REGEX.test(id)) return null;
  if (!isIsoTimestamp(playedAt)) return null;
  if (typeof win !== 'boolean') return null;
  if (typeof endReason !== 'string' || !RECORD_END_REASONS.includes(endReason)) return null;
  const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (
    !inRange(score, 0, 100000) ||
    !inRange(usedMs, 0, 86400000) ||
    !inRange(mistakes, 0, 10000) ||
    !inRange(attempts, 0, 100000) ||
    !inRange(maxCombo, 0, 1000) ||
    !inRange(matched, 0, 1000) ||
    !inRange(pairs, 1, 1000)
  ) {
    return null;
  }
  const out = { id, mode, playedAt, win, endReason, score, usedMs, mistakes, attempts, maxCombo, matched, pairs };
  for (const key of ['difficulty', 'variant', 'series', 'back', 'layout', 'levelKey', 'weekKey']) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string' || input[key].length < 1 || input[key].length > 64) return null;
    out[key] = input[key];
  }
  if (out.weekKey !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(out.weekKey)) return null;
  if (input.trial !== undefined) {
    if (typeof input.trial !== 'boolean') return null;
    out.trial = input.trial;
  }
  if (input.stars !== undefined) {
    if (!inRange(input.stars, 0, 3)) return null;
    out.stars = input.stars;
  }
  if (input.players !== undefined) {
    if (!inRange(input.players, 2, 4)) return null;
    out.players = input.players;
  }
  if (input.version !== undefined) {
    if (input.version !== 1 && input.version !== 2) return null;
    out.version = input.version;
  }
  if (mode === 'freeplay') {
    if (!out.difficulty || !out.variant || !out.series || !out.back) return null;
  } else if (mode === 'level') {
    if (!out.levelKey || !out.difficulty || out.stars === undefined) return null;
  } else if (mode === 'variation') {
    if (!out.weekKey || !out.difficulty) return null;
  } else if (mode === 'room') {
    if (!out.difficulty || !out.variant || out.players === undefined) return null;
  } else if (mode === 'challenge') {
    if (out.version === undefined) return null;
    if (out.version === 1 && !out.levelKey) return null;
    if (out.version === 2 && !out.difficulty) return null;
  }
  return out;
}

/** 最高记录比较：分数高者优，同分用时短者优；仅通关/胜局成绩可成为最高记录。 */
export function isBetterRecord(candidate, current) {
  if (!candidate || candidate.win !== true) return false;
  if (!current) return true;
  if (candidate.score !== current.score) return candidate.score > current.score;
  return candidate.usedMs < current.usedMs;
}

function cloneRecord(record) {
  return { ...record };
}

function emptyState() {
  return { recent: [], bests: {} };
}

function sanitizeStoredRecord(raw) {
  if (!isPlainObject(raw)) return null;
  const pending = raw.pending === true;
  const { pending: _ignored, ...rest } = raw;
  const record = normalizeGameRecord(rest);
  if (!record) return null;
  return pending ? { ...record, pending: true } : record;
}

function sanitizeState(parsed) {
  if (!isPlainObject(parsed) || parsed.version !== 1) return emptyState();
  const recent = [];
  if (Array.isArray(parsed.recent)) {
    const seen = new Set();
    for (const raw of parsed.recent) {
      const record = sanitizeStoredRecord(raw);
      if (!record || seen.has(record.id)) continue;
      seen.add(record.id);
      recent.push(record);
      if (recent.length >= RECENT_RECORDS_LIMIT) break;
    }
  }
  const bests = {};
  if (isPlainObject(parsed.bests)) {
    for (const mode of RECORD_MODES) {
      const record = sanitizeStoredRecord(parsed.bests[mode]);
      if (record && record.mode === mode && record.win === true) {
        const { pending: _ignored, ...clean } = record;
        bests[mode] = clean;
      }
    }
  }
  return { recent, bests };
}

function stripPending(record) {
  if (!record || record.pending !== true) return record;
  const { pending: _ignored, ...clean } = record;
  return clean;
}

function sortRecent(list) {
  return list.slice().sort((a, b) => {
    if (a.playedAt !== b.playedAt) return a.playedAt < b.playedAt ? 1 : -1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

/**
 * @param {{ storage: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }, random?: () => number }} options
 */
export function createGameRecordsStore({ storage, random = Math.random } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('storage backend with getItem/setItem is required');
  }
  let state = null;
  function ensure() {
    if (state) return state;
    let raw = null;
    try {
      raw = storage.getItem(GAME_RECORDS_KEY);
    } catch {
      raw = null;
    }
    if (raw == null) {
      state = emptyState();
      return state;
    }
    try {
      state = sanitizeState(JSON.parse(raw));
    } catch {
      state = emptyState();
    }
    return state;
  }
  function persist() {
    try {
      storage.setItem(GAME_RECORDS_KEY, JSON.stringify({ version: 1, recent: state.recent, bests: state.bests }));
      return true;
    } catch {
      return false;
    }
  }
  function mergeBests(incoming) {
    if (!isPlainObject(incoming)) return false;
    let changed = false;
    for (const mode of RECORD_MODES) {
      const record = sanitizeStoredRecord(incoming[mode]);
      if (!record || record.mode !== mode || record.win !== true) continue;
      const { pending: _ignored, ...clean } = record;
      if (isBetterRecord(clean, state.bests[mode])) {
        state.bests[mode] = clean;
        changed = true;
      }
    }
    return changed;
  }
  return {
    /** 当前本机记录与最高记录（副本；recent 条目可能带 pending:true）。 */
    load() {
      const current = ensure();
      return {
        recent: current.recent.map(cloneRecord),
        bests: Object.fromEntries(Object.entries(current.bests).map(([mode, record]) => [mode, cloneRecord(record)])),
      };
    },
    /** 追加一局记录（最近 10 条，带未上传标记）并在通关/胜局时更新最高记录。 */
    add(input) {
      const record = normalizeGameRecord(input);
      if (!record) return null;
      const current = ensure();
      const stored = { ...record, pending: true };
      current.recent = [stored, ...current.recent.filter((entry) => entry.id !== record.id)].slice(0, RECENT_RECORDS_LIMIT);
      if (record.win === true && isBetterRecord(record, current.bests[record.mode])) {
        current.bests[record.mode] = cloneRecord(record);
      }
      persist();
      return stored;
    },
    pendingRecords() {
      const current = ensure();
      return current.recent.filter((record) => record.pending === true).map(stripPending);
    },
    markUploaded(ids) {
      const idSet = new Set(Array.isArray(ids) ? ids : []);
      if (idSet.size === 0) return false;
      const current = ensure();
      let changed = false;
      current.recent = current.recent.map((record) => {
        if (record.pending !== true || !idSet.has(record.id)) return record;
        changed = true;
        return stripPending(record);
      });
      if (changed) persist();
      return changed;
    },
    /** 合并服务器返回的最近记录与最高记录（恢复/日常对账；保留本机未上传标记，按 id 去重）。 */
    mergeServer(payload) {
      if (!isPlainObject(payload)) return false;
      const current = ensure();
      const byId = new Map();
      const incomingRecent = Array.isArray(payload.recent) ? payload.recent : [];
      for (const raw of incomingRecent) {
        const record = sanitizeStoredRecord(raw);
        if (!record) continue;
        const clean = stripPending(record);
        byId.set(clean.id, clean);
      }
      for (const local of current.recent) {
        const existing = byId.get(local.id);
        if (existing && local.pending === true) byId.set(local.id, { ...existing, pending: true });
        else if (!existing) byId.set(local.id, local);
      }
      current.recent = sortRecent([...byId.values()]).slice(0, RECENT_RECORDS_LIMIT);
      mergeBests(payload.bests);
      persist();
      return true;
    },
    /** 换码：直接替换为目标档案的最近记录与最高记录（丢弃原档案未上传记录）。 */
    replaceWithServer(payload) {
      if (!isPlainObject(payload)) return false;
      const incomingRecent = Array.isArray(payload.recent) ? payload.recent : [];
      const recent = [];
      const seen = new Set();
      for (const raw of incomingRecent) {
        const record = sanitizeStoredRecord(raw);
        if (!record) continue;
        const clean = stripPending(record);
        if (seen.has(clean.id)) continue;
        seen.add(clean.id);
        recent.push(clean);
      }
      state = { recent: sortRecent(recent).slice(0, RECENT_RECORDS_LIMIT), bests: {} };
      mergeBests(payload.bests);
      persist();
      return true;
    },
    /** 测试/切换场景用：丢弃内存缓存以便重新读取存储。 */
    reload() {
      state = null;
      return ensure();
    },
    _random: random,
  };
}
