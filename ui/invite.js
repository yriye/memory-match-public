/**
 * 共用邀请 helper：站点路径净化 URL、系统分享优先/取消静默/复制回退/手动复制文本域，
 * 以及可复用的二维码展开收起展示辅助（生成失败只保留外部链接/房码，不抛错）。
 * 分享内容只含 URL，不添加昵称或其他身份信息；不触碰存储/档案。
 */
import { copyText } from './clipboard.js';
import { buildQrSvgElement, encodeQr } from './qr.js';

export const INVITE_COPY_OK_TEXT = '链接已复制';
export const INVITE_COPY_FAIL_TEXT = '复制失败，请手动选中链接复制';

/**
 * 提取站点路径（origin+pathname），去掉全部查询参数与 hash；相对路径归一为站点路径。
 * 非法/空 base 返回空串。
 * @param {unknown} baseHref
 * @returns {string}
 */
export function siteBaseHref(baseHref) {
  if (typeof baseHref !== 'string') return '';
  const raw = baseHref.trim();
  if (raw === '' || raw.startsWith('?') || raw.startsWith('#') || raw.startsWith('//')) return '';
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
      const url = new URL(raw);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin + url.pathname : '';
    }
    return new URL(raw, 'http://localhost/').pathname;
  } catch {
    return '';
  }
}

/**
 * 构造邀请链接：只保留站点路径（origin+pathname），去掉全部旧查询参数与 hash 后写入当前参数。
 * 相对路径按站点根路径稳定归一；非法/空 base 回退为仅查询串。参数为空返回空串。
 * @param {unknown} baseHref
 * @param {unknown} param
 * @param {unknown} value
 * @returns {string}
 */
export function buildInviteUrl(baseHref, param, value) {
  if (typeof param !== 'string') return '';
  const name = param.trim();
  if (name === '') return '';
  const rawValue = value === null || value === undefined ? '' : String(value);
  const query = new URLSearchParams();
  query.set(name, rawValue);
  return siteBaseHref(baseHref) + '?' + query.toString();
}

/** @returns {any} */
function safeNavigator() {
  try {
    return typeof globalThis !== 'undefined' && globalThis.navigator ? globalThis.navigator : null;
  } catch {
    return null;
  }
}

/** @param {unknown} error */
function isShareAbort(error) {
  if (!error || typeof error !== 'object') return false;
  const err = /** @type {any} */ (error);
  return err.name === 'AbortError' || err.code === 20;
}

/**
 * 生成只读文本域用于手动复制（value/textContent 安全赋值，不解析 HTML）。
 * 无可用 document 或创建失败返回 null。
 * @param {unknown} text
 * @param {any} [docOverride]
 * @returns {any}
 */
export function createManualCopyField(text, docOverride) {
  let doc = docOverride;
  try {
    if (!doc && typeof globalThis !== 'undefined' && globalThis.document) doc = globalThis.document;
  } catch {
    doc = null;
  }
  if (!doc || typeof doc.createElement !== 'function') return null;
  try {
    const value = text === null || text === undefined ? '' : String(text);
    const field = doc.createElement('textarea');
    field.value = value;
    field.textContent = value;
    try {
      field.readOnly = true;
    } catch {
      // 只读属性设置失败时仍保留 readonly 特性
    }
    if (typeof field.setAttribute === 'function') {
      field.setAttribute('readonly', '');
      field.setAttribute('aria-label', '邀请链接（手动复制）');
      field.setAttribute('rows', '2');
    }
    if (field.style) {
      field.style.width = '100%';
      field.style.boxSizing = 'border-box';
    }
    return field;
  } catch {
    return null;
  }
}

/**
 * 系统分享优先；用户取消（AbortError）静默无错误文案；其他失败回退 clipboard 复制；
 * 复制失败返回 `{ ok:false, method:'manual', statusText:失败文案, textarea }` 供展示只读文本域。
 * @param {unknown} url
 * @param {{ nav?: any, doc?: any }} [options]
 * @returns {Promise<{ ok: boolean, method: 'share' | 'copy' | 'manual' | 'none', cancelled: boolean, statusText: string, textarea: any, url: string }>}
 */
export async function shareOrCopy(url, options = {}) {
  const value = typeof url === 'string' ? url : '';
  /** @param {boolean} ok @param {'share'|'copy'|'manual'|'none'} method @param {boolean} cancelled @param {string} statusText @param {any} textarea */
  const result = (ok, method, cancelled, statusText, textarea) => Object.freeze({
    ok, method, cancelled, statusText, textarea, url: value,
  });
  if (value === '') return result(false, 'none', false, '', null);
  const opts = options && typeof options === 'object' ? options : {};
  const nav = opts.nav !== undefined ? opts.nav : safeNavigator();
  if (nav && typeof nav.share === 'function') {
    try {
      await nav.share({ url: value });
      return result(true, 'share', false, '', null);
    } catch (error) {
      if (isShareAbort(error)) return result(true, 'share', true, '', null);
      // 其他分享失败回退复制
    }
  }
  let copied = false;
  try {
    copied = await copyText(value, opts.doc !== undefined ? opts.doc : null);
  } catch {
    copied = false;
  }
  if (copied) return result(true, 'copy', false, INVITE_COPY_OK_TEXT, null);
  const textarea = createManualCopyField(value, opts.doc);
  return result(false, 'manual', false, INVITE_COPY_FAIL_TEXT, textarea);
}

/**
 * 从地址栏移除单个查询参数并保留其他参数/hash/history.state；
 * 浏览器不支持 history.replaceState、地址栏不可用或参数不存在时静默返回 false。
 * @param {string} param
 * @param {{ loc?: any, hist?: any }} [options]
 * @returns {boolean}
 */
export function clearUrlParam(param, options = {}) {
  try {
    if (typeof param !== 'string' || param.trim() === '') return false;
    const opts = options && typeof options === 'object' ? options : {};
    const loc = opts.loc !== undefined
      ? opts.loc
      : (typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location : null);
    const hist = opts.hist !== undefined
      ? opts.hist
      : (typeof globalThis !== 'undefined' && globalThis.history ? globalThis.history : null);
    if (!loc || !hist || typeof hist.replaceState !== 'function') return false;
    const href = typeof loc.href === 'string' && loc.href !== '' ? loc.href : '';
    if (href === '') return false;
    const url = new URL(href, 'http://localhost');
    if (!url.searchParams.has(param)) return false;
    url.searchParams.delete(param);
    hist.replaceState(hist.state === undefined ? null : hist.state, '', url.pathname + url.search + url.hash);
    return true;
  } catch {
    return false;
  }
}

/**
 * 可复用的二维码展开/收起辅助：按钮切换，展开时用纯 DOM/SVG 构建二维码；
 * 生成失败（超长/非法）或环境不可渲染时不插入任何内容，外部仍可展示链接或房码。
 * @param {{ doc?: any, url?: string, label?: string, size?: number, expanded?: boolean }} [options]
 * @returns {{ element: any, button: any, panel: any, setExpanded: (next: boolean) => void, setUrl: (next: string) => void, isExpanded: () => boolean, hasQr: () => boolean } | null}
 */
export function createInviteQrToggle(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  let doc = opts.doc;
  if (!doc) {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.document) doc = globalThis.document;
    } catch {
      doc = null;
    }
  }
  if (!doc || typeof doc.createElement !== 'function') return null;
  const label = opts.label === undefined || opts.label === null || opts.label === ''
    ? '邀请二维码'
    : String(opts.label);
  const pixelSize = opts.size === undefined ? 220 : opts.size;
  const wrap = doc.createElement('div');
  wrap.className = 'invite-qr';
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'invite-qr-toggle';
  const panel = doc.createElement('div');
  panel.className = 'invite-qr-box hidden';
  wrap.appendChild(button);
  wrap.appendChild(panel);

  let url = typeof opts.url === 'string' ? opts.url : '';
  let expanded = Boolean(opts.expanded);
  let qrShown = false;

  const setHidden = (/** @type {boolean} */ hidden) => {
    if (panel.classList && typeof panel.classList.toggle === 'function') {
      panel.classList.toggle('hidden', hidden);
    } else {
      panel.className = hidden ? 'invite-qr-box hidden' : 'invite-qr-box';
    }
  };

  const degrade = () => {
    expanded = false;
    button.hidden = true;
    button.textContent = '展开二维码';
    if (typeof button.setAttribute === 'function') button.setAttribute('aria-expanded', 'false');
    setHidden(true);
    if (typeof panel.replaceChildren === 'function') panel.replaceChildren();
    else panel.textContent = '';
    qrShown = false;
  };

  const render = () => {
    if (typeof panel.replaceChildren === 'function') panel.replaceChildren();
    else panel.textContent = '';
    qrShown = false;
    if (typeof doc.createElementNS !== 'function' || !url) {
      degrade();
      return;
    }
    // 折叠时只展示入口按钮，不提前编码二维码；展开时再编码生成 SVG（展开/收起仍同步生效）
    button.hidden = false;
    button.textContent = expanded ? '收起二维码' : '展开二维码';
    if (typeof button.setAttribute === 'function') button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    setHidden(!expanded);
    if (!expanded) return;
    const encoded = encodeQr(url);
    if (!encoded.ok) {
      degrade();
      return;
    }
    const svg = buildQrSvgElement(doc, encoded, pixelSize, label);
    if (!svg) {
      degrade();
      return;
    }
    panel.appendChild(svg);
    qrShown = true;
  };

  if (typeof button.addEventListener === 'function') {
    button.addEventListener('click', () => {
      expanded = !expanded;
      render();
    });
  }
  render();

  return {
    element: wrap,
    button,
    panel,
    setExpanded(next) {
      expanded = Boolean(next);
      render();
    },
    setUrl(next) {
      url = typeof next === 'string' ? next : '';
      render();
    },
    isExpanded: () => expanded,
    hasQr: () => qrShown,
  };
}
