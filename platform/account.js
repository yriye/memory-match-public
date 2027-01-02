/**
 * AccountAdapter（适配器接口）：昵称即用（ADR-0009）。
 * P1 无注册流、无凭据、不持久化；昵称只在入榜时输入，并随榜记录保存。
 * P2 换账号实现时接口不变。
 */

export const DEFAULT_NICKNAME = '玩家';

/**
 * 清理输入昵称：去首尾空白，空值回退默认昵称。
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeNickname(value, fallback = DEFAULT_NICKNAME) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

/**
 * 未填昵称时的默认昵称「玩家 + 至少 3 位补零访问序号」：seq=1 → 玩家001，999 后自然 玩家1000；
 * 缺失/非法序号（服务不可达/未领号）兜底 玩家000。仅会话内展示，不落盘、不上传。
 * @param {unknown} seq
 * @returns {string}
 */
export function defaultNicknameForSeq(seq) {
  const n = Number.isSafeInteger(seq) && /** @type {number} */ (seq) > 0 ? /** @type {number} */ (seq) : 0;
  return DEFAULT_NICKNAME + String(n).padStart(3, '0');
}

/**
 * @typedef {Readonly<{ nickname: string }>} AccountUser
 * @typedef {Object} AccountAdapter
 * @property {() => AccountUser | null} getUser 已输入昵称则返回用户，否则 null
 * @property {(nickname: unknown) => AccountUser} login 输入昵称即用（无凭据）
 * @property {() => string} displayName 入榜展示名（未输入时为默认昵称）
 */

/**
 * 创建 AccountAdapter（P1 昵称即用实现）。
 * @param {{ defaultNickname?: string | (() => string) }} [options]
 * @returns {AccountAdapter}
 */
export function createAccountAdapter(options = {}) {
  const fallbackOpt = options.defaultNickname;
  function resolveFallback() {
    if (typeof fallbackOpt === 'function') {
      try {
        const value = fallbackOpt();
        if (typeof value === 'string' && value.trim() !== '') return value.trim();
      } catch {
        // 回退默认
      }
    } else if (typeof fallbackOpt === 'string' && fallbackOpt.trim() !== '') {
      return fallbackOpt.trim();
    }
    return DEFAULT_NICKNAME;
  }
  /** @type {string | null} */
  let nickname = null;

  /** @returns {AccountUser | null} */
  function getUser() {
    return nickname === null ? null : Object.freeze({ nickname });
  }

  return Object.freeze({
    getUser,

    /** @param {unknown} value */
    login(value) {
      nickname = normalizeNickname(value, resolveFallback());
      return /** @type {AccountUser} */ (getUser());
    },

    displayName() {
      return nickname === null ? resolveFallback() : nickname;
    },
  });
}
