/**
 * 服务器排行榜只读客户端（零 DOM）：GET /api/v1/leaderboard。
 * 公开三张榜单（自由局 / 星图 / 联机对战）Top 100；携带已绑定 syncToken 时额外返回 myRanks（我的名次）。
 */
export const LEADERBOARD_BOARDS = Object.freeze(['freeplay', 'starmap', 'room']);
export const LEADERBOARD_BOARD_LABELS = Object.freeze({
  freeplay: '自由挑战',
  starmap: '星图',
  room: '对战',
});
export const LEADERBOARD_POLL_MS = 10000;
const LEADERBOARD_TIMEOUT_MS = 4000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeEntry(raw, index) {
  if (!isPlainObject(raw)) return null;
  if (!Number.isInteger(raw.score) || raw.score < 0) return null;
  if (!Number.isInteger(raw.usedMs) || raw.usedMs < 0) return null;
  if (typeof raw.nickname !== 'string' || raw.nickname === '') return null;
  const str = (key) => (typeof raw[key] === 'string' ? raw[key] : '');
  return {
    rank: Number.isInteger(raw.rank) && raw.rank > 0 ? raw.rank : index + 1,
    nickname: raw.nickname,
    score: raw.score,
    usedMs: raw.usedMs,
    playedAt: typeof raw.playedAt === 'string' ? raw.playedAt : '',
    difficulty: str('difficulty'),
    variant: str('variant'),
    series: str('series'),
    back: str('back'),
    layout: str('layout'),
    levelKey: str('levelKey'),
    stars: Number.isInteger(raw.stars) ? raw.stars : 0,
    players: Number.isInteger(raw.players) ? raw.players : 0,
    mistakes: Number.isInteger(raw.mistakes) ? raw.mistakes : 0,
    maxCombo: Number.isInteger(raw.maxCombo) ? raw.maxCombo : 0,
  };
}

/** 校验并规范化接口响应；非法返回 null。 */
export function normalizeLeaderboardResponse(data) {
  if (!isPlainObject(data) || !isPlainObject(data.boards)) return null;
  const boards = {};
  for (const board of LEADERBOARD_BOARDS) {
    const rawList = data.boards[board];
    if (!Array.isArray(rawList)) return null;
    const list = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const entry = normalizeEntry(rawList[i], i);
      if (!entry) return null;
      list.push(entry);
    }
    boards[board] = list;
  }
  const totals = {};
  for (const board of LEADERBOARD_BOARDS) {
    const value = isPlainObject(data.totals) ? data.totals[board] : undefined;
    totals[board] = Number.isInteger(value) && value >= 0 ? value : boards[board].length;
  }
  let myRanks = null;
  if (isPlainObject(data.myRanks)) {
    myRanks = {};
    for (const board of LEADERBOARD_BOARDS) {
      const value = data.myRanks[board];
      myRanks[board] = Number.isInteger(value) && value > 0 ? value : null;
    }
  }
  return { boards, totals, myRanks };
}

const LOCAL_BOARD_LIMIT = 100;
const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

function toNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** 本机榜旧日期 'YYYY-MM-DD HH:mm'（本地时区）→ ISO；非法返回 ''。 */
function localDateToIso(value) {
  if (typeof value !== 'string') return '';
  const m = LOCAL_DATE_RE.exec(value.trim());
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const date = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(date.getTime())) return '';
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return '';
  return date.toISOString();
}

function mapLocalEntry(raw, difficulty, variant, levelKey) {
  if (!isPlainObject(raw)) return null;
  const nickname = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (nickname === '') return null;
  const score = toNonNegative(raw.score);
  const used = toNonNegative(raw.used);
  if (score === null || used === null) return null;
  return {
    rank: 0,
    nickname,
    score,
    usedMs: Math.round(used * 1000),
    playedAt: localDateToIso(raw.date),
    difficulty: typeof difficulty === 'string' ? difficulty : '',
    variant: typeof variant === 'string' ? variant : '',
    series: '',
    back: '',
    layout: '',
    levelKey: typeof levelKey === 'string' ? levelKey : '',
    stars: 0,
    players: 0,
    mistakes: Number.isInteger(raw.misses) && raw.misses >= 0 ? raw.misses : 0,
    maxCombo: Number.isInteger(raw.combo) && raw.combo >= 0 ? raw.combo : 0,
  };
}

function isBetterLocalEntry(candidate, current) {
  if (candidate.score !== current.score) return candidate.score > current.score;
  return candidate.usedMs < current.usedMs;
}

function compareLocalEntries(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  if (left.usedMs !== right.usedMs) return left.usedMs - right.usedMs;
  if (left.playedAt !== right.playedAt) return left.playedAt < right.playedAt ? -1 : 1;
  return left.nickname < right.nickname ? -1 : left.nickname > right.nickname ? 1 : 0;
}

function rankLocalEntries(entries) {
  const byNickname = new Map();
  for (const entry of entries) {
    const current = byNickname.get(entry.nickname);
    if (!current || isBetterLocalEntry(entry, current)) byNickname.set(entry.nickname, entry);
  }
  return [...byNickname.values()]
    .sort(compareLocalEntries)
    .slice(0, LOCAL_BOARD_LIMIT)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

function readLocalList(loader, keyA, keyB) {
  if (typeof loader !== 'function') return [];
  let list;
  try {
    list = keyA === undefined ? loader() : loader(keyA, keyB);
  } catch {
    return [];
  }
  return Array.isArray(list) ? list : [];
}

function collectLocalFreeplay(manifests, loadBoard) {
  const entries = [];
  const difficulties = manifests && isPlainObject(manifests.difficulties) ? Object.keys(manifests.difficulties) : [];
  const variantKeys = manifests && isPlainObject(manifests.variants) ? Object.keys(manifests.variants) : [];
  const variants = ['classic', ...variantKeys.filter((key) => key !== 'classic')];
  for (const difficulty of difficulties) {
    for (const variant of variants) {
      for (const raw of readLocalList(loadBoard, difficulty, variant)) {
        const entry = mapLocalEntry(raw, difficulty, variant, '');
        if (entry) entries.push(entry);
      }
    }
  }
  return entries;
}

function collectLocalStarmap(manifests, loadLevelBoard) {
  const entries = [];
  const levels = manifests && manifests.levels && Array.isArray(manifests.levels.levels) ? manifests.levels.levels : [];
  for (const level of levels) {
    if (!isPlainObject(level) || typeof level.key !== 'string' || level.key === '') continue;
    for (const raw of readLocalList(loadLevelBoard, level.key)) {
      if (!isPlainObject(raw)) continue;
      const entry = mapLocalEntry(
        raw,
        typeof raw.diff === 'string' ? raw.diff : '',
        typeof raw.variant === 'string' && raw.variant !== '' ? raw.variant : 'classic',
        level.key,
      );
      if (entry) entries.push(entry);
    }
  }
  return entries;
}

function collectLocalRoom(roomBest, nickname) {
  if (!isPlainObject(roomBest) || roomBest.win !== true) return [];
  const score = toNonNegative(roomBest.score);
  const usedMs = toNonNegative(roomBest.usedMs);
  if (score === null || usedMs === null) return [];
  const name = typeof nickname === 'string' && nickname.trim() !== '' ? nickname.trim() : '我';
  return [{
    rank: 1,
    nickname: name,
    score,
    usedMs: Math.round(usedMs),
    playedAt: typeof roomBest.playedAt === 'string' ? roomBest.playedAt : '',
    difficulty: typeof roomBest.difficulty === 'string' ? roomBest.difficulty : '',
    variant: typeof roomBest.variant === 'string' ? roomBest.variant : '',
    series: '',
    back: '',
    layout: '',
    levelKey: '',
    stars: 0,
    players: Number.isInteger(roomBest.players) ? roomBest.players : 0,
    mistakes: Number.isInteger(roomBest.mistakes) ? roomBest.mistakes : 0,
    maxCombo: Number.isInteger(roomBest.maxCombo) ? roomBest.maxCombo : 0,
  }];
}

/**
 * 本机排行快照（服务器排行榜加载前/不可用时的兜底）：复用本机榜与游戏最高记录，不新增存储。
 * 自由局/星图按昵称合并取个人最佳，三榜各截 Top100 编名次；对战仅当前玩家自己的联机最高记录。
 * @param {{ manifests?: any, loadBoard?: Function, loadLevelBoard?: Function, roomBest?: any, nickname?: string }} [input]
 * @returns {{ boards: { freeplay: any[], starmap: any[], room: any[] }, totals: { freeplay: number, starmap: number, room: number }, myRanks: null, source: 'local' }}
 */
export function buildLocalLeaderboard({ manifests, loadBoard, loadLevelBoard, roomBest, nickname } = {}) {
  const boards = {
    freeplay: rankLocalEntries(collectLocalFreeplay(manifests, loadBoard)),
    starmap: rankLocalEntries(collectLocalStarmap(manifests, loadLevelBoard)),
    room: collectLocalRoom(roomBest, nickname),
  };
  const totals = {};
  for (const board of LEADERBOARD_BOARDS) totals[board] = boards[board].length;
  return { boards, totals, myRanks: null, source: 'local' };
}

/**
 * 拉取排行榜；网络错/超时/非 200/坏响应一律返回 { ok:false } 不抛错。
 * @param {{ fetchImpl?: Function, baseUrl?: string, token?: string | null, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: true, boards: any, totals: any, myRanks: any } | { ok: false }>}
 */
export async function fetchLeaderboard({ fetchImpl = globalThis.fetch, baseUrl = '', token = null, timeoutMs = LEADERBOARD_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false };
  const base = (typeof baseUrl === 'string' ? baseUrl : '').replace(/\/+$/, '');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : LEADERBOARD_TIMEOUT_MS;
  const timer = controller && typeof setTimeout === 'function' ? setTimeout(() => controller.abort(), limit) : null;
  try {
    const headers = {};
    if (typeof token === 'string' && token !== '') headers.Authorization = `Bearer ${token}`;
    const res = await fetchImpl(`${base}/api/v1/leaderboard`, {
      method: 'GET',
      headers,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res || res.status !== 200) return { ok: false };
    let data;
    try {
      data = await res.json();
    } catch {
      return { ok: false };
    }
    const normalized = normalizeLeaderboardResponse(data);
    return normalized ? { ok: true, ...normalized } : { ok: false };
  } catch {
    return { ok: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
