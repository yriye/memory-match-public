/**
 * 玩家面板「游戏记录」区块渲染（纯 HTML 字符串）：各模式最高记录 + 最近 10 条逐局记录。
 */
import { esc } from './html.js';

const MODE_ORDER = Object.freeze(['freeplay', 'level', 'variation', 'room', 'challenge']);
const MODE_LABELS = Object.freeze({
  freeplay: '自由挑战',
  level: '星图关卡',
  variation: '每周变奏',
  room: '联机对战',
  challenge: '挑战',
});

export function recordModeLabel(mode) {
  return MODE_LABELS[mode] || mode || '';
}

export function formatRecordSeconds(usedMs) {
  const seconds = Math.round((Number.isFinite(usedMs) ? usedMs : 0) / 100) / 10;
  return (Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)) + ' 秒';
}

function formatPlayedAt(iso) {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function difficultyLabel(manifests, key) {
  const entry = manifests && manifests.difficulties ? manifests.difficulties[key] : null;
  return entry && entry.label ? entry.label : key || '';
}

function variantLabel(manifests, key) {
  if (!key || key === 'classic') return '经典';
  const entry = manifests && manifests.variants ? manifests.variants[key] : null;
  return entry && entry.label ? entry.label : key;
}

function levelName(manifests, key) {
  const levels = manifests && manifests.levels && Array.isArray(manifests.levels.levels) ? manifests.levels.levels : [];
  const found = levels.find((level) => level && level.key === key);
  return found && found.name ? `${key}「${found.name}」` : key || '';
}

function variantText(manifests, key) {
  if (!key || key === 'classic') return '经典';
  if (manifests && manifests.variants && manifests.variants[key]) return variantLabel(manifests, key);
  return variantLabel(manifests, key);
}

function bestMeta(manifests, record) {
  const parts = [];
  if (record.mode === 'freeplay') {
    parts.push(difficultyLabel(manifests, record.difficulty), variantText(manifests, record.variant));
  } else if (record.mode === 'level') {
    parts.push(levelName(manifests, record.levelKey), difficultyLabel(manifests, record.difficulty));
  } else if (record.mode === 'variation') {
    parts.push(record.weekKey || '', difficultyLabel(manifests, record.difficulty));
  } else if (record.mode === 'room') {
    parts.push(`${record.players || 2} 人对战`, difficultyLabel(manifests, record.difficulty));
  } else if (record.mode === 'challenge') {
    parts.push(record.version === 1 ? `关卡 ${record.levelKey || ''}` : '自由挑战');
  }
  parts.push(formatRecordSeconds(record.usedMs));
  return parts.filter(Boolean).join(' · ');
}

function recentMeta(manifests, record) {
  const parts = [];
  if (record.mode === 'freeplay') {
    parts.push(difficultyLabel(manifests, record.difficulty), variantText(manifests, record.variant));
  } else if (record.mode === 'level') {
    parts.push(levelName(manifests, record.levelKey));
  } else if (record.mode === 'variation') {
    parts.push(record.weekKey || '', difficultyLabel(manifests, record.difficulty));
  } else if (record.mode === 'room') {
    parts.push(`${record.players || 2} 人对战`);
  } else if (record.mode === 'challenge') {
    parts.push(record.version === 1 ? `关卡 ${record.levelKey || ''}` : '自由挑战');
  }
  parts.push(formatRecordSeconds(record.usedMs));
  parts.push(`失误 ${record.mistakes}`);
  const time = formatPlayedAt(record.playedAt);
  if (time) parts.push(time);
  return parts.filter(Boolean).join(' · ');
}

/**
 * @param {any} manifests
 * @param {{ bests?: Record<string, any>, recent?: any[] } | null | undefined} data
 * @returns {{ bestsHtml: string, recentHtml: string }}
 */
export function renderRecordsPanelHtml(manifests, data) {
  const bests = data && data.bests && typeof data.bests === 'object' ? data.bests : {};
  const recent = data && Array.isArray(data.recent) ? data.recent : [];
  const bestItems = [];
  for (const mode of MODE_ORDER) {
    const record = bests[mode];
    if (!record || typeof record !== 'object') continue;
    bestItems.push(
      `<li class="profile-record-best" data-mode="${esc(mode)}">` +
        `<span class="profile-record-best-mode">${esc(recordModeLabel(mode))}</span>` +
        `<b class="profile-record-best-score">${Number(record.score) || 0}<small> 分</small></b>` +
        `<span class="profile-record-best-meta">${esc(bestMeta(manifests, record))}</span>` +
      '</li>',
    );
  }
  const bestsHtml = bestItems.length > 0
    ? `<ul class="profile-records-best-list" aria-label="各模式最高记录">${bestItems.join('')}</ul>`
    : '<p class="profile-records-empty">还没有最高记录，先玩一局吧。</p>';
  const recentHtml = recent.length > 0
    ? '<ol class="profile-records-recent-list" aria-label="最近游戏记录">' + recent.map((record) => {
      const win = record && record.win === true;
      const pending = record && record.pending === true;
      return (
        `<li class="profile-records-recent-item" data-mode="${esc(record.mode)}" data-win="${win}">` +
          `<span class="profile-records-recent-top">` +
            `<span class="profile-records-mode-tag">${esc(recordModeLabel(record.mode))}</span>` +
            `<b class="profile-records-score">${Number(record.score) || 0} 分</b>` +
            `<span class="profile-records-result ${win ? 'is-win' : 'is-lose'}">${win ? '通关' : '未通关'}</span>` +
            (pending ? '<span class="profile-records-pending">待上传</span>' : '') +
          '</span>' +
          `<span class="profile-records-recent-meta">${esc(recentMeta(manifests, record))}</span>` +
        '</li>'
      );
    }).join('') + '</ol>'
    : '<p class="profile-records-empty">还没有游戏记录。</p>';
  return { bestsHtml, recentHtml };
}
