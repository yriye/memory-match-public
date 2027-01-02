/**
 * 手机/浏览器返回键与页面内可返回状态统一：用 History API 为每个可返回状态压同 URL 的
 * history.state（不改地址栏，不影响 ?challenge=/?room= 等查询参数）。
 * 浏览器无 history（Node 单测/受限环境）时退化为纯内存栈，行为与旧同步测试一致。
 * 约定：
 * - push(key, onBack)：进入一层可返回状态；onBack 返回 false 表示拒绝离开（引擎 forward 复位）。
 * - replaceTop(key, onBack)：当前这一层状态切换（如对局结束进入结算/下一关），不增加历史深度。
 * - close(key)：页面内按钮/操作已直接关闭该层，从栈里移除 key 及其上层并静默退回历史条目。
 * - popstate：浏览器后退；按目标 state token 弹出上层并调用 onBack（自上而下）。
 */
export function createNavHistory({ win = typeof globalThis !== 'undefined' ? globalThis.window : null } = {}) {
  const history = win && win.history && typeof win.history.pushState === 'function'
    && typeof win.history.back === 'function'
    && typeof win.history.go === 'function'
    && typeof win.history.replaceState === 'function'
    ? win.history
    : null;
  const hasHistory = Boolean(history);
  const prefix = `mm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  let seq = 0;
  /** @type {{ token: string, key: string, onBack: (() => any) | null }[]} */
  const stack = [];
  /** 程序发起的 history.go/back 尚未收到 popstate 的次数（收到后忽略该事件）。 */
  let pendingTraversal = 0;
  /** @type {(() => void)[]} */
  let queued = [];
  let flushing = false;

  function tokenFor(rec) {
    return { __mmNav: rec.token };
  }

  function eventToken(state) {
    return state && typeof state === 'object' && typeof state.__mmNav === 'string' ? state.__mmNav : null;
  }

  function runOrQueue(fn) {
    if (pendingTraversal > 0) {
      queued.push(fn);
      return;
    }
    fn();
  }

  function flushQueued() {
    if (flushing) return;
    flushing = true;
    try {
      while (queued.length > 0 && pendingTraversal === 0) {
        const fn = queued.shift();
        fn();
      }
    } finally {
      flushing = false;
    }
  }

  function goBackSilently(steps) {
    if (!hasHistory || steps <= 0) return;
    const run = () => {
      pendingTraversal += 1;
      try {
        if (steps === 1) history.back();
        else history.go(-steps);
      } catch {
        pendingTraversal = Math.max(0, pendingTraversal - 1);
      }
    };
    runOrQueue(run);
  }

  function push(key, onBack, opts = {}) {
    const rec = { token: `${prefix}-${++seq}`, key: String(key || ''), onBack: typeof onBack === 'function' ? onBack : null };
    if (opts.replace && stack.length > 0) {
      stack[stack.length - 1] = rec;
      if (hasHistory) {
        runOrQueue(() => {
          try { history.replaceState(tokenFor(rec), ''); } catch { /* 受限环境忽略 */ }
        });
      }
      return rec;
    }
    stack.push(rec);
    if (hasHistory) {
      runOrQueue(() => {
        try { history.pushState(tokenFor(rec), ''); } catch { /* 受限环境忽略 */ }
      });
    }
    return rec;
  }

  function replaceTop(key, onBack) {
    if (stack.length === 0) return push(key, onBack);
    return push(key, onBack, { replace: true });
  }

  function close(key) {
    let idx = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].key === key) { idx = i; break; }
    }
    if (idx < 0) return false;
    const removed = stack.splice(idx);
    goBackSilently(removed.length);
    return true;
  }

  function has(key) {
    return stack.some((rec) => rec.key === key);
  }

  function currentKey() {
    return stack.length > 0 ? stack[stack.length - 1].key : null;
  }

  function restoreTop() {
    if (!hasHistory || stack.length === 0) return;
    const top = stack[stack.length - 1];
    if (typeof history.forward === 'function') {
      try { history.forward(); return; } catch { /* 回退 push */ }
    }
    try { history.pushState(tokenFor(top), ''); } catch { /* 忽略 */ }
  }

  function onPopState(event) {
    if (!hasHistory) return;
    if (pendingTraversal > 0) {
      pendingTraversal -= 1;
      flushQueued();
      return;
    }
    const token = eventToken(event ? event.state : history.state);
    let targetIdx = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].token === token) { targetIdx = i; break; }
    }
    if (targetIdx === stack.length - 1) {
      flushQueued();
      return;
    }
    const popped = stack.splice(targetIdx + 1);
    for (let i = popped.length - 1; i >= 0; i -= 1) {
      const rec = popped[i];
      let result;
      try {
        result = rec.onBack ? rec.onBack() : undefined;
      } catch {
        result = undefined;
      }
      if (result === false) {
        // 拒绝离开：恢复该层记录并让浏览器前进回当前状态
        stack.splice(targetIdx + 1, 0, ...popped.slice(0, i + 1));
        restoreTop();
        return;
      }
    }
    flushQueued();
  }

  if (hasHistory && typeof win.addEventListener === 'function') {
    win.addEventListener('popstate', onPopState);
  }

  return {
    push,
    replaceTop,
    close,
    has,
    currentKey,
    /** 仅测试/排障用：当前逻辑栈副本 */
    snapshot: () => stack.map((rec) => ({ key: rec.key, token: rec.token })),
    detach() {
      if (hasHistory && typeof win.removeEventListener === 'function') win.removeEventListener('popstate', onPopState);
    },
  };
}
