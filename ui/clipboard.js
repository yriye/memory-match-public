/**
 * 共享复制 helper：优先 navigator.clipboard.writeText；不可用/非安全上下文/被拒绝时
 * 回退临时只读 textarea + document.execCommand('copy')，复制后清理并恢复焦点/选区/滚动。
 * 全程不抛错，返回 Promise<boolean>。
 * @param {string} text
 * @param {Document | null} [docOverride]
 * @returns {Promise<boolean>}
 */
export async function copyText(text, docOverride = null) {
  const value = text == null ? '' : String(text);
  try {
    const nav = typeof globalThis !== 'undefined' ? globalThis.navigator : null;
    const clipboard = nav && nav.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(value);
        return true;
      } catch {
        // 非安全上下文/权限拒绝：继续走 execCommand 回退
      }
    }
  } catch {
    // 访问 navigator 异常同样走回退
  }
  let doc = docOverride;
  try {
    if (!doc && typeof globalThis !== 'undefined' && globalThis.document) doc = globalThis.document;
  } catch {
    doc = null;
  }
  if (!doc || !doc.body || typeof doc.createElement !== 'function') return false;

  let area = null;
  let active = null;
  let selection = null;
  const savedRanges = [];
  let view = null;
  let scrollX = 0;
  let scrollY = 0;
  try {
    active = doc.activeElement || null;
    if (typeof doc.getSelection === 'function') {
      selection = doc.getSelection();
      if (selection && typeof selection.rangeCount === 'number' && typeof selection.getRangeAt === 'function') {
        for (let i = 0; i < selection.rangeCount; i += 1) {
          const range = selection.getRangeAt(i);
          if (!range) continue;
          savedRanges.push(typeof range.cloneRange === 'function' ? range.cloneRange() : range);
        }
      }
    }
    view = doc.defaultView || (typeof globalThis !== 'undefined' && globalThis.window ? globalThis.window : null);
    if (view) {
      if (Number.isFinite(view.scrollX)) scrollX = view.scrollX;
      if (Number.isFinite(view.scrollY)) scrollY = view.scrollY;
    }
  } catch {
    // 保存现场失败不阻断复制
  }

  let ok = false;
  try {
    area = doc.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.setAttribute('tabindex', '-1');
    const style = area.style;
    if (style) {
      style.position = 'fixed';
      style.top = '0';
      style.left = '0';
      style.width = '1px';
      style.height = '1px';
      style.padding = '0';
      style.border = '0';
      style.outline = '0';
      style.opacity = '0';
      style.pointerEvents = 'none';
      style.fontSize = '16px';
    }
    doc.body.appendChild(area);
    try {
      if (typeof area.focus === 'function') area.focus({ preventScroll: true });
    } catch {
      try {
        area.focus();
      } catch {
        // 忽略聚焦失败
      }
    }
    if (typeof area.select === 'function') {
      try {
        area.select();
      } catch {
        // 忽略选中失败
      }
    }
    if (typeof area.setSelectionRange === 'function') {
      try {
        area.setSelectionRange(0, value.length);
      } catch {
        // 忽略范围选中失败
      }
    }
    if (typeof doc.execCommand === 'function') ok = Boolean(doc.execCommand('copy'));
  } catch {
    ok = false;
  } finally {
    try {
      if (area && typeof area.remove === 'function') area.remove();
      else if (area && doc.body && typeof doc.body.removeChild === 'function' && area.parentNode === doc.body) doc.body.removeChild(area);
    } catch {
      // 忽略清理失败
    }
    try {
      if (active && active !== doc.body && typeof active.focus === 'function') {
        try {
          active.focus({ preventScroll: true });
        } catch {
          active.focus();
        }
      }
    } catch {
      // 忽略焦点恢复失败
    }
    try {
      if (selection && typeof selection.removeAllRanges === 'function') {
        selection.removeAllRanges();
        if (typeof selection.addRange === 'function') {
          for (const range of savedRanges) selection.addRange(range);
        }
      }
    } catch {
      // 忽略选区恢复失败
    }
    try {
      if (view && typeof view.scrollTo === 'function') view.scrollTo(scrollX, scrollY);
    } catch {
      // 忽略滚动恢复失败
    }
  }
  return ok;
}
