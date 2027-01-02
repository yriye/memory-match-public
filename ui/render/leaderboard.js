/**
 * 排行榜面板渲染（星图页头玩家按钮左侧入口）：三张榜（自由局 / 星图 / 对战）Top 100 + 我的名次。
 */
import { esc } from './html.js';

export const LEADERBOARD_VIEWS = Object.freeze([
  { key: 'freeplay', label: '自由挑战' },
  { key: 'starmap', label: '星图' },
  { key: 'room', label: '对战' },
]);

const isView = (key) => LEADERBOARD_VIEWS.some((view) => view.key === key);

function formatSeconds(usedMs) {
  const seconds = Math.round((Number.isFinite(usedMs) ? usedMs : 0) / 100) / 10;
  return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + 's';
}

function formatDate(iso) {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function diffLabel(manifests, key) {
  const entry = manifests && manifests.difficulties ? manifests.difficulties[key] : null;
  return entry && entry.label ? entry.label : key || '';
}

function varLabel(manifests, key) {
  if (!key || key === 'classic') return '经典';
  const entry = manifests && manifests.variants ? manifests.variants[key] : null;
  return entry && entry.label ? entry.label : key;
}

function levelLabel(manifests, key) {
  const levels = manifests && manifests.levels && Array.isArray(manifests.levels.levels) ? manifests.levels.levels : [];
  const found = levels.find((level) => level && level.key === key);
  return found && found.name ? `${key}「${found.name}」` : key || '';
}

function entryMeta(manifests, board, entry) {
  const parts = [];
  if (board === 'freeplay') {
    parts.push(diffLabel(manifests, entry.difficulty), varLabel(manifests, entry.variant));
  } else if (board === 'starmap') {
    parts.push(levelLabel(manifests, entry.levelKey));
  } else if (board === 'room') {
    parts.push(`${entry.players || 2} 人对战`, diffLabel(manifests, entry.difficulty), varLabel(manifests, entry.variant));
  }
  parts.push(formatSeconds(entry.usedMs));
  parts.push(`失误 ${entry.mistakes}`);
  parts.push(`连击 ×${entry.maxCombo}`);
  const date = formatDate(entry.playedAt);
  if (date) parts.push(date);
  return parts.filter(Boolean).join(' · ');
}

/**
 * @param {any} manifests
 * @param {{ board?: string, loading?: boolean, error?: boolean }} state
 * @param {{ boards?: Record<string, any[]>, totals?: Record<string, number>, myRanks?: Record<string, number | null> } | null} data
 * @returns {string}
 */
export function renderLeaderboardHtml(manifests, state, data) {
  const activeBoard = state && isView(state.board) ? state.board : 'freeplay';
  const boards = data && data.boards && typeof data.boards === 'object' ? data.boards : null;
  const totals = data && data.totals && typeof data.totals === 'object' ? data.totals : {};
  const myRanks = data && data.myRanks && typeof data.myRanks === 'object' ? data.myRanks : null;
  const isLocal = Boolean(data && data.source === 'local');
  const list = boards && Array.isArray(boards[activeBoard]) ? boards[activeBoard] : [];

  const switcher = LEADERBOARD_VIEWS.map((view) => (
    `<button type="button" class="lb-board-btn${view.key === activeBoard ? ' is-active' : ''}" data-lb-board="${view.key}" aria-pressed="${view.key === activeBoard}">${esc(view.label)}</button>`
  )).join('');

  let bodyHtml = '';
  if (!boards) {
    bodyHtml = state && state.loading
      ? '<p class="lb-empty">排行榜加载中…</p>'
      : '<p class="lb-empty">排行榜暂不可用，稍后自动重试</p>';
  } else if (list.length === 0) {
    bodyHtml = isLocal
      ? '<p class="lb-empty">本机还没有上榜成绩，先玩一局吧。</p>'
      : '<p class="lb-empty">还没有成绩，成为第一个上榜的人吧。</p>';
  } else {
    const myRank = myRanks ? myRanks[activeBoard] : null;
    const rows = list.map((entry, index) => {
      const rank = Number.isInteger(entry.rank) ? entry.rank : index + 1;
      const me = Number.isInteger(myRank) && myRank === rank;
      return (
        `<li class="lb-row${me ? ' is-me' : ''}" data-rank="${rank}">` +
          `<span class="lb-rank">${rank}</span>` +
          `<span class="lb-main">` +
            `<b class="lb-name">${esc(entry.nickname)}${me ? '<em class="lb-me-tag">我</em>' : ''}</b>` +
            `<span class="lb-meta">${esc(entryMeta(manifests, activeBoard, entry))}</span>` +
          '</span>' +
          `<b class="lb-score">${entry.score}<small> 分</small></b>` +
        '</li>'
      );
    }).join('');
    const total = Number.isInteger(totals[activeBoard]) ? totals[activeBoard] : list.length;
    const myRow = Number.isInteger(myRank) && myRank > list.length
      ? `<p class="lb-my-rank" role="status">我的名次：第 <b>${myRank}</b> 名（共 ${total} 人上榜）</p>`
      : Number.isInteger(myRank) && myRank <= list.length
        ? `<p class="lb-my-rank is-in-list" role="status">我的名次：第 <b>${myRank}</b> 名（共 ${total} 人上榜）</p>`
        : '';
    bodyHtml = `<ol class="lb-list" aria-label="${esc(LEADERBOARD_VIEWS.find((v) => v.key === activeBoard).label)}排行榜">${rows}</ol>${myRow}`;
  }

  const status = isLocal
    ? state && state.error
      ? '<p class="lb-status" role="status">服务器排行榜暂不可用，当前显示本机排行 · 稍后自动重试</p>'
      : '<p class="lb-status" role="status">正在加载服务器排行榜，当前先显示本机排行</p>'
    : state && state.error && boards
      ? '<p class="lb-status" role="status">刷新失败，显示上次结果 · 稍后自动重试</p>'
      : '';
  return (
    '<div class="lb-wrap">' +
      '<header class="lb-head">' +
        `<h2 class="lb-title">${isLocal ? '本机排行榜' : '服务器排行榜'}</h2>` +
        `<p class="lb-sub">${isLocal ? '仅这台设备的成绩 · 取自本机榜' : '所有玩家的最佳成绩 · 每 10 秒自动刷新'}</p>` +
      '</header>' +
      `<div class="lb-board-switch" role="group" aria-label="选择榜单">${switcher}</div>` +
      status +
      bodyHtml +
    '</div>'
  );
}
