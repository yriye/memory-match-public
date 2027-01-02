/**
 * 玩家与档案码面板场景（0053/0137）：统一玩家入口（头像 + 昵称）打开的面板，
 * 承载昵称修改 + 档案码全状态机（恢复/生成/切换确认/查看码同步）+ 生成成功页 + 轻量提醒条。
 * 绑定读写一律经注入的 profile-sync 接口（不直连 Web Storage，不直接 fetch，码不落 URL/日志/埋点）。
 */
import { CODE_LENGTH, hasSubstantiveProgress, isValidCode, normalizeCode } from '../../platform/profile-sync.js';
import { copyText } from '../clipboard.js';

const PROFILE_CODE_COPY = Object.freeze({
  DESC: '本机进度自动保存；输入 4 位档案码恢复进度（本机已有进度会合并），或用当前进度生成档案码（需先填写昵称，昵称随码同步且之后不可修改）。不收集手机号、邮箱或实名。档案码是唯一凭证，丢失无法找回。',
  BOUND_DESC: '每局结束自动同步；换设备时输入这个档案码即可继续。同一个档案码可在多台设备同时使用，进度自动合并。',
  CHARSET_HINT: '4 位小写字母或数字（不含 i、l、o、0、1）',
  TITLE_PLAYER: '档案码',
  TITLE_PREFS: '我的配置',
  ENTRY_LINK: '保存游戏',
  ENTRY_LINK_BOUND: '更换账号',
  NICK_SAVE: '保存昵称',
  NICK_SAVED: '已保存昵称',
  NICK_DEFAULT: '已恢复默认昵称',
  NICK_REQUIRED: '生成档案码前请先填写昵称',
  NICK_SAVE_FAILED: '昵称保存失败，请稍后再试',
  STAR_THEME_TITLE: '界面风格',
  STAR_THEME_CLASSIC: '标准',
  STAR_THEME_BRIGHT: '明亮',
  STAR_THEME_NOTE: '全站即时预览 · 仅本机保存',
  STAR_THEME_LOCKED: '未解锁 · 到星尘商店「皮肤」组用 10 星尘购买「明亮皮肤」后可选',
  STAR_THEME_LOCKED_LABEL: '明亮 · 未解锁（星尘商店「皮肤」组购买「明亮皮肤」后可选）',
  RESTORE: '恢复进度',
  GENERATE_LINK: '用当前进度生成档案码',
  ZERO_NOTE: '先玩一局，再生成档案码',
  CONFIRM: '将用当前进度与昵称生成 4 位档案码；昵称随档案码同步，生成后不可修改。已有档案码？请直接输入旧码恢复。档案码是唯一凭证，丢失无法找回。',
  CONFIRM_OK: '生成档案码',
  CANCEL: '取消',
  COPY: '复制档案码',
  SAVE_CHECK: '我已记下或截图保存',
  CLOSE: '关闭',
  CREATED_TITLE: '档案码已生成',
  SYNC_NOW: '立即同步',
  SWITCH_BTN: '切换档案码',
  SWITCH_BACK: '← 返回',
  SWITCH_SUBMIT: '切换档案',
  SWITCH_CONFIRM: '切换到另一个档案码后，将显示该码对应的进度；当前进度仍保存在原码中。',
  SWITCH_DESC: '输入要切换到的 4 位档案码。',
  SWITCH_SAME: '这已经是当前使用的档案码',
  SWITCH_SYNC_FAILED: '当前进度尚未同步，请稍后再切换',
  SWITCHED: '已切换档案',
  REMINDER: '换设备或换人？生成档案码取回进度',
  REMINDER_SAVE: '生成档案码',
  REMINDER_CLOSE: '×',
  REMINDER_CLOSE_LABEL: '关闭提醒',
  RESTORE_FAILED: '档案码无效，请核对后重试',
  UNAVAILABLE: '档案码服务暂不可用，请稍后再试',
  GENERATE_FAILED: '生成失败，请稍后再试',
  RESTORED_MERGED: '已恢复，并合并了本机进度',
  RESTORED_MERGED_NO_BACKUP: '已恢复，并合并了本机进度',
  RESTORED: '已恢复',
  COPIED: '已复制档案码',
  COPY_FAILED: '复制失败，请手动选中档案码复制',
  SYNC_PENDING: '待同步',
  SYNC_UNAVAILABLE: '同步暂不可用',
  SYNC_JUST_NOW: '刚刚同步',
});

/** 专用展示页副文案（码在主位大字展示，不重复拼入正文）。 */
function createdCodeText() {
  return '换设备或换人时输入它即可取回进度与昵称。';
}

/** @param {unknown} retryAfter */
function rateLimitText(retryAfter) {
  const n = Number.isFinite(retryAfter) && /** @type {number} */ (retryAfter) >= 0 ? Math.floor(/** @type {number} */ (retryAfter)) : 0;
  return `操作太频繁，请 ${n} 秒后再试`;
}

const defaultTimers = {
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {any} */ id) => clearTimeout(id),
};

const INPUT_ATTRS = Object.freeze({
  inputmode: 'text',
  autocapitalize: 'off',
  autocorrect: 'off',
  autocomplete: 'off',
  spellcheck: 'false',
  maxlength: String(CODE_LENGTH),
  enterkeyhint: 'go',
});

/** @param {any} node @param {boolean} hidden */
function setHidden(node, hidden) {
  if (node && node.classList) node.classList.toggle('hidden', hidden);
}

/** @param {any} node @param {boolean} disabled */
function setDisabled(node, disabled) {
  if (!node) return;
  node.disabled = disabled;
  if (node.classList) node.classList.toggle('is-disabled', disabled);
  if (typeof node.setAttribute === 'function') node.setAttribute('aria-disabled', String(disabled));
}

/** @param {any} node */
function focusNode(node) {
  if (node && typeof node.focus === 'function') {
    try {
      node.focus();
    } catch {
      // 聚焦失败不影响状态
    }
  }
}

/**
 * @param {{
 *   doc: Document,
 *   els: Record<string, any>,
 *   profileSync?: any,
 *   effects?: any,
 *   timers?: typeof defaultTimers,
 *   loadProfile?: () => any,
 *   now?: () => Date,
 *   getNicknameValue?: () => string,
 *   getNicknameDisplay?: () => string,
 *   getNicknameHint?: (bound?: boolean) => string,
 *   hasExplicitNickname?: () => boolean,
 *   saveNickname?: (raw: string) => { explicit: boolean, displayName: string } | null,
 *   getStarmapTheme?: () => string,
 *   setStarmapTheme?: (theme: string) => void,
 *   isBrightSkinOwned?: () => boolean,
 *   renderRecords?: () => { bestsHtml: string, recentHtml: string },
 *   onProfileChanged?: (kind?: string) => void,
 *   onSyncSuccess?: () => void,
 * }} options
 */
export function createProfileCodeScene({
  doc,
  els,
  profileSync = null,
  effects = null,
  timers = defaultTimers,
  loadProfile = () => null,
  now = () => new Date(),
  getNicknameValue = () => '',
  getNicknameDisplay = () => '',
  getNicknameHint = () => '',
  hasExplicitNickname = null,
  saveNickname = null,
  getStarmapTheme = () => 'classic',
  setStarmapTheme = null,
  isBrightSkinOwned = () => true,
  renderRecords = null,
  onProfileChanged = null,
  onSyncSuccess = null,
  historyNav = null,
}) {
  const get = (/** @type {string} */ id) => els[id] || (doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);

  let reachable = null; // null=未知/未探测；true=可达；false=不可达
  let syncUnavailable = false;
  let pendingSync = false;
  let restoreBusy = false;
  let restoring = false;
  let generateBusy = false;
  let syncBusy = false;
  let copyBusy = false;
  let modalCopyBusy = false;
  let panelOpen = false;
  let panelView = 'player';
  let confirmOpen = false;
  /** @type {'generate' | 'switch'} */
  let confirmMode = 'generate';
  let switchMode = false;
  let switchBusy = false;
  let codeModalOpen = false;
  let createdCode = '';
  /** @type {any} */
  let openerEl = null;
  const restoreTarget = { inputId: 'profileCodeInput', btnId: 'profileRestoreBtn', msgId: 'profilePanelMsg' };
  /** @type {any} */
  let saveReminderTimer = null;
  /** @type {WeakSet<object>} */
  const handledKeyEvents = new WeakSet();

  if (!profileSync) {
    return {
      refresh() {},
      refreshEntry() {},
      setReachable() {},
      markLocalChange() {},
      handleSyncResult() {},
      isRestoring() {
        return false;
      },
      isPromptBlocked() {
        return false;
      },
      isSaveReminderVisible() {
        return false;
      },
      showSaveReminder() {},
      dismissSaveReminder() {},
      open() {},
    };
  }

  function safeBinding() {
    try {
      return profileSync.getBinding();
    } catch {
      return null;
    }
  }

  function safeLoadProfile() {
    try {
      return typeof loadProfile === 'function' ? loadProfile() : null;
    } catch {
      return null;
    }
  }

  function hasBound() {
    const binding = safeBinding();
    return Boolean(binding && binding.stage === 'bound');
  }

  /** @param {string} text */
  function setPanelMsg(text) {
    const node = get('profilePanelMsg');
    if (!node) return;
    node.textContent = text;
    setHidden(node, text === '');
  }

  /** @returns {'classic' | 'bright'} */
  function currentStarmapTheme() {
    try {
      return typeof getStarmapTheme === 'function' && getStarmapTheme() === 'bright' ? 'bright' : 'classic';
    } catch {
      return 'classic';
    }
  }

  function brightSkinOwned() {
    try {
      return typeof isBrightSkinOwned === 'function' ? Boolean(isBrightSkinOwned()) : true;
    } catch {
      return false;
    }
  }

  function syncStarThemeButtons() {
    const theme = currentStarmapTheme();
    const locked = !brightSkinOwned();
    for (const [id, value] of [['profileStarThemeClassic', 'classic'], ['profileStarThemeBright', 'bright']]) {
      const btn = get(id);
      if (!btn) continue;
      btn.setAttribute('aria-pressed', String(theme === value));
    }
    const brightBtn = get('profileStarThemeBright');
    if (brightBtn) {
      brightBtn.setAttribute('aria-disabled', String(locked));
      if (brightBtn.classList) brightBtn.classList.toggle('is-locked', locked);
      brightBtn.setAttribute('aria-label', locked ? PROFILE_CODE_COPY.STAR_THEME_LOCKED_LABEL : PROFILE_CODE_COPY.STAR_THEME_BRIGHT);
    }
    const note = get('profileStarThemeNote');
    if (note) note.textContent = locked ? PROFILE_CODE_COPY.STAR_THEME_LOCKED : PROFILE_CODE_COPY.STAR_THEME_NOTE;
  }

  /** @param {'classic' | 'bright'} theme */
  function selectStarmapTheme(theme) {
    const value = theme === 'bright' ? 'bright' : 'classic';
    if (value === 'bright' && !brightSkinOwned()) {
      syncStarThemeButtons();
      focusNode(get('profileStarThemeBright'));
      return;
    }
    try {
      if (typeof setStarmapTheme === 'function') setStarmapTheme(value);
    } catch {
      // 写失败不阻断本次会话使用所选模式
    }
    syncStarThemeButtons();
    focusNode(get(value === 'bright' ? 'profileStarThemeBright' : 'profileStarThemeClassic'));
  }

  function initStaticUi() {
    const starTitle = get('profileStarThemeTitle');
    if (starTitle) starTitle.textContent = PROFILE_CODE_COPY.STAR_THEME_TITLE;
    const starClassic = get('profileStarThemeClassic');
    if (starClassic) starClassic.textContent = PROFILE_CODE_COPY.STAR_THEME_CLASSIC;
    const starBright = get('profileStarThemeBright');
    if (starBright) starBright.textContent = PROFILE_CODE_COPY.STAR_THEME_BRIGHT;
    syncStarThemeButtons();
    const desc = get('profilePanelDesc');
    if (desc) desc.textContent = PROFILE_CODE_COPY.DESC;
    const restoreBtn = get('profileRestoreBtn');
    if (restoreBtn) restoreBtn.textContent = PROFILE_CODE_COPY.RESTORE;
    const gen = get('profileGenerateLink');
    if (gen) gen.textContent = PROFILE_CODE_COPY.GENERATE_LINK;
    const charset = get('profileCharsetHint');
    if (charset) charset.textContent = PROFILE_CODE_COPY.CHARSET_HINT;
    const step1ArchiveLink = get('step1ArchiveLink');
    if (step1ArchiveLink) step1ArchiveLink.textContent = PROFILE_CODE_COPY.ENTRY_LINK;
    const viewPlayer = get('profileViewPlayer');
    if (viewPlayer) viewPlayer.textContent = PROFILE_CODE_COPY.TITLE_PLAYER;
    const viewPrefs = get('profileViewPrefs');
    if (viewPrefs) viewPrefs.textContent = PROFILE_CODE_COPY.TITLE_PREFS;
    const nickSaveBtn = get('profileNickSaveBtn');
    if (nickSaveBtn) nickSaveBtn.textContent = PROFILE_CODE_COPY.NICK_SAVE;
    const nickInput = get('profileNickInput');
    if (nickInput) {
      for (const [name, value] of Object.entries({
        inputmode: 'text', enterkeyhint: 'done', autocomplete: 'off', maxlength: '10',
      })) nickInput.setAttribute(name, value);
      nickInput.value = '';
    }
    syncNicknameHint();
    const genNote = get('profileGenerateNote');
    if (genNote) genNote.textContent = PROFILE_CODE_COPY.ZERO_NOTE;
    const copyBtn = get('profileCopyBtn');
    if (copyBtn) copyBtn.textContent = PROFILE_CODE_COPY.COPY;
    const syncBtn = get('profileSyncNowBtn');
    if (syncBtn) syncBtn.textContent = PROFILE_CODE_COPY.SYNC_NOW;
    const switchBtn = get('profileSwitchBtn');
    if (switchBtn) switchBtn.textContent = PROFILE_CODE_COPY.SWITCH_BTN;
    const switchBack = get('profileSwitchBackBtn');
    if (switchBack) switchBack.textContent = PROFILE_CODE_COPY.SWITCH_BACK;
    const confirmText = get('profileConfirmText');
    if (confirmText) confirmText.textContent = PROFILE_CODE_COPY.CONFIRM;
    const confirmOk = get('profileConfirmBtn');
    if (confirmOk) confirmOk.textContent = PROFILE_CODE_COPY.CONFIRM_OK;
    const confirmCancel = get('profileConfirmCancelBtn');
    if (confirmCancel) confirmCancel.textContent = PROFILE_CODE_COPY.CANCEL;
    const createdCopy = get('profileCreatedCopyBtn');
    if (createdCopy) createdCopy.textContent = PROFILE_CODE_COPY.COPY;
    const createdText = get('profileCodeModalText');
    if (createdText) createdText.textContent = createdCodeText();
    const createdTitle = get('profileCreatedTitle');
    if (createdTitle) createdTitle.textContent = PROFILE_CODE_COPY.CREATED_TITLE;
    const checkLabel = get('profileSavedCheckLabel');
    if (checkLabel) checkLabel.textContent = PROFILE_CODE_COPY.SAVE_CHECK;
    const createdClose = get('profileCreatedCloseBtn');
    if (createdClose) createdClose.textContent = PROFILE_CODE_COPY.CLOSE;
    const input = get(restoreTarget.inputId);
    if (input) {
      for (const [name, value] of Object.entries(INPUT_ATTRS)) input.setAttribute(name, value);
      input.value = '';
    }
    setDisabled(get(restoreTarget.btnId), true);
    setMsgNode(restoreTarget.msgId, '');
    setHidden(get('profileConfirmLayer'), true);
    setHidden(get('profileCodeModal'), true);
    dismissSaveReminder();
    setHidden(get('profileSwitchBackBtn'), true);
    setHidden(get('profileBoundSecondary'), true);
    setHidden(get('profileSwitchBtn'), true);
    setDisabled(get('profileGenerateLink'), false);
    setDisabled(get('profileCreatedCloseBtn'), true);
    setDisabled(get('profilePanelClose'), false);
    const check = get('profileSavedCheck');
    if (check) check.checked = false;
    const reminder = get('saveProgressReminder');
    if (reminder) {
      reminder.setAttribute('role', 'status');
      reminder.setAttribute('aria-live', 'polite');
    }
    const reminderText = get('saveReminderText');
    if (reminderText) reminderText.textContent = PROFILE_CODE_COPY.REMINDER;
    const reminderSave = get('saveReminderSaveBtn');
    if (reminderSave) reminderSave.textContent = PROFILE_CODE_COPY.REMINDER_SAVE;
    const reminderClose = get('saveReminderCloseBtn');
    if (reminderClose) {
      reminderClose.textContent = PROFILE_CODE_COPY.REMINDER_CLOSE;
      reminderClose.setAttribute('aria-label', PROFILE_CODE_COPY.REMINDER_CLOSE_LABEL);
    }
    syncPanelTitle();
  }

  function updateSyncStatus() {
    const node = get('profileSyncStatus');
    if (!node) return;
    const binding = safeBinding();
    if (!binding || binding.stage !== 'bound') {
      node.textContent = '';
      return;
    }
    if (reachable === false || syncUnavailable) {
      node.textContent = PROFILE_CODE_COPY.SYNC_UNAVAILABLE;
      return;
    }
    if (pendingSync) {
      node.textContent = PROFILE_CODE_COPY.SYNC_PENDING;
      return;
    }
    const savedMs = typeof binding.savedAt === 'string' ? Date.parse(binding.savedAt) : NaN;
    const current = typeof now === 'function' ? now() : new Date();
    const currentMs = current instanceof Date ? current.getTime() : NaN;
    if (Number.isFinite(savedMs) && Number.isFinite(currentMs)) {
      const minutes = Math.max(0, Math.floor((currentMs - savedMs) / 60000));
      node.textContent = minutes < 1 ? PROFILE_CODE_COPY.SYNC_JUST_NOW : `已同步 ${minutes} 分钟前`;
    } else {
      node.textContent = PROFILE_CODE_COPY.SYNC_PENDING;
    }
  }

  /** @param {string} id @param {string} text */
  function setMsgNode(id, text) {
    const node = get(id);
    if (!node) return;
    node.textContent = text;
    setHidden(node, text === '');
  }

  function updateEntry() {
    const bound = hasBound();
    if (bound) dismissSaveReminder();
    const link = get('step1ArchiveLink');
    if (link) link.textContent = bound ? PROFILE_CODE_COPY.ENTRY_LINK_BOUND : PROFILE_CODE_COPY.ENTRY_LINK;
  }

  function syncNicknameHint() {
    const hint = get('profileNickHint');
    if (!hint) return;
    let text = '';
    try {
      text = typeof getNicknameHint === 'function' ? String(getNicknameHint(hasBound()) || '') : '';
    } catch {
      text = '';
    }
    hint.textContent = text;
  }

  function boundNicknameText() {
    const profile = safeLoadProfile();
    const stored = profile && typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
    if (stored !== '') return stored;
    try {
      return typeof getNicknameDisplay === 'function' ? String(getNicknameDisplay() || '') : '';
    } catch {
      return '';
    }
  }

  /** 昵称区：未绑定可编辑；已绑定（创建成功/恢复/换码后）仅只读展示档案昵称。 */
  function syncNicknameSection() {
    const bound = hasBound();
    const input = get('profileNickInput');
    const saveBtn = get('profileNickSaveBtn');
    const row = get('profileNickEditRow');
    const valueNode = get('profileNickValue');
    setHidden(row, bound);
    setHidden(input, bound);
    setHidden(saveBtn, bound);
    setHidden(valueNode, !bound);
    if (bound) {
      if (valueNode) valueNode.textContent = boundNicknameText();
      if (input) input.value = '';
    } else if (input) {
      let value = '';
      try {
        value = typeof getNicknameValue === 'function' ? String(getNicknameValue() || '') : '';
      } catch {
        value = '';
      }
      input.value = value;
    }
    syncNicknameHint();
  }

  /** 玩家面板保存昵称：空白恢复默认，非空即显式并写入档案；更新胶囊显示与反馈文案。 */
  function saveNicknameFromPanel() {
    if (hasBound()) return;
    const input = get('profileNickInput');
    const raw = input && typeof input.value === 'string' ? input.value : '';
    let result = null;
    try {
      result = typeof saveNickname === 'function' ? saveNickname(raw) : null;
    } catch {
      result = null;
    }
    const explicit = Boolean(result && result.explicit);
    const displayName = result && typeof result.displayName === 'string' ? result.displayName : '';
    if (input) input.value = explicit ? displayName : '';
    syncNicknameHint();
    syncPanelTitle();
    const msg = get('profileNickMsg');
    if (msg) {
      msg.textContent = result && result.saved === false
        ? PROFILE_CODE_COPY.NICK_SAVE_FAILED
        : (raw.trim() === '' ? PROFILE_CODE_COPY.NICK_DEFAULT : PROFILE_CODE_COPY.NICK_SAVED);
    }
  }

  function nicknameIsExplicit() {
    try {
      if (typeof hasExplicitNickname === 'function') return Boolean(hasExplicitNickname());
    } catch {
      // 回退 getter
    }
    try {
      return typeof getNicknameValue === 'function' && String(getNicknameValue() || '').trim() !== '';
    } catch {
      return false;
    }
  }

  /** 生成档案码前强制显式昵称：面板输入框已填则直接保存，否则提示并聚焦昵称输入框。 */
  function storedProfileNickname() {
    const profile = safeLoadProfile();
    return profile && typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
  }

  function ensureNicknameForGenerate() {
    if (hasBound()) return true;
    const input = get('profileNickInput');
    const inputRaw = input && typeof input.value === 'string' ? input.value.trim() : '';
    let desired = inputRaw;
    if (desired === '') {
      try {
        desired = typeof getNicknameValue === 'function' ? String(getNicknameValue() || '').trim() : '';
      } catch {
        desired = '';
      }
    }
    if (desired === '') {
      const msg = get('profileNickMsg');
      if (msg) msg.textContent = PROFILE_CODE_COPY.NICK_REQUIRED;
      focusNode(get('profileNickInput'));
      return false;
    }
    if (storedProfileNickname() === desired) return true;
    if (inputRaw !== '' && !nicknameIsExplicit()) saveNicknameFromPanel();
    try {
      if (typeof saveNickname === 'function') saveNickname(desired);
    } catch {
      // 下面按档案是否落盘判定
    }
    if (storedProfileNickname() !== desired) {
      const msg = get('profileNickMsg');
      if (msg) msg.textContent = PROFILE_CODE_COPY.NICK_SAVE_FAILED;
      focusNode(get('profileNickInput'));
      return false;
    }
    syncPanelTitle();
    return true;
  }

  function syncRestoreButton() {
    const input = get(restoreTarget.inputId);
    const btn = get(restoreTarget.btnId);
    const value = input ? normalizeCode(input.value) : '';
    const valid = value.length === CODE_LENGTH && isValidCode(value);
    setDisabled(btn, !valid || restoreBusy || switchBusy);
  }

  function defaultOpener() {
    const step1 = get('menuStep1');
    if (step1 && !step1.classList.contains('hidden')) return get('step1ArchiveLink');
    const levels = get('levelsView');
    if (levels && !levels.classList.contains('hidden')) {
      return get('starPlayerChip') || get('step1ArchiveLink');
    }
    return get('playerChip') || get('step1ArchiveLink');
  }

  /** 渲染玩家面板「游戏记录」区块（各模式最高记录 + 最近 10 条）。 */
  function renderRecordsSection() {
    const bestsEl = get('profileRecordsBests');
    const recentEl = get('profileRecordsRecent');
    if (!bestsEl && !recentEl) return;
    let html = null;
    try {
      html = typeof renderRecords === 'function' ? renderRecords() : null;
    } catch {
      html = null;
    }
    if (!html || typeof html !== 'object') html = { bestsHtml: '', recentHtml: '' };
    if (bestsEl) bestsEl.innerHTML = typeof html.bestsHtml === 'string' ? html.bestsHtml : '';
    if (recentEl) recentEl.innerHTML = typeof html.recentHtml === 'string' ? html.recentHtml : '';
  }

  /** 面板顶部标题固定为玩家昵称，不随分栏/换码态变化。 */
  function panelTitleText() {
    let name = '';
    try {
      name = typeof getNicknameDisplay === 'function' ? String(getNicknameDisplay() || '').trim() : '';
    } catch {
      name = '';
    }
    return name || '玩家000';
  }

  function syncPanelTitle() {
    const title = get('profilePanelTitle');
    if (title) title.textContent = panelTitleText();
  }

  /** @param {'player' | 'prefs'} view */
  function selectPanelView(view) {
    panelView = view === 'prefs' ? 'prefs' : 'player';
    renderPanelState(false);
    focusNode(get(panelView === 'prefs' ? 'profileViewPrefs' : 'profileViewPlayer'));
  }

  function renderPanelState(resetInput) {
    const binding = safeBinding();
    const bound = Boolean(binding && binding.stage === 'bound');
    if (!bound) switchMode = false;
    const switching = bound && switchMode;
    const prefsView = !switching && panelView === 'prefs';
    syncPanelTitle();
    setHidden(get('profileViewSwitch'), switching);
    for (const [id, active] of [['profileViewPlayer', !prefsView], ['profileViewPrefs', prefsView]]) {
      const tabBtn = get(id);
      if (!tabBtn) continue;
      tabBtn.classList.toggle('is-active', active);
      tabBtn.setAttribute('aria-pressed', String(active));
    }
    setHidden(get('profilePlayerPane'), prefsView);
    setHidden(get('profilePrefsPane'), !prefsView);
    setHidden(get('profileRecordsSection'), switching || prefsView);
    renderRecordsSection();
    syncStarThemeButtons();
    if (prefsView) return;
    setHidden(get('profileNickSection'), switching);
    syncNicknameSection();
    const desc = get('profilePanelDesc');
    if (desc) {
      desc.textContent = switching
        ? PROFILE_CODE_COPY.SWITCH_DESC
        : (bound ? PROFILE_CODE_COPY.BOUND_DESC : PROFILE_CODE_COPY.DESC);
      setHidden(desc, false);
    }
    const charset = get('profileCharsetHint');
    if (charset) {
      charset.textContent = PROFILE_CODE_COPY.CHARSET_HINT;
      setHidden(charset, bound && !switching);
    }
    setHidden(get('profileUnboundView'), bound && !switching);
    setHidden(get('profileBoundView'), !bound || switching);
    setHidden(get('profileBoundSecondary'), !bound || switching);
    setHidden(get('profileSwitchBtn'), !bound || switching);
    setHidden(get('profileSwitchBackBtn'), !switching);
    setHidden(get('profileGenRow'), switching);
    setHidden(get('profileGenerateLink'), switching);
    const restoreBtn = get(restoreTarget.btnId);
    if (restoreBtn) restoreBtn.textContent = switching ? PROFILE_CODE_COPY.SWITCH_SUBMIT : PROFILE_CODE_COPY.RESTORE;
    if (switching) {
      const input = get(restoreTarget.inputId);
      if (resetInput) {
        if (input) input.value = '';
        setPanelMsg('');
      } else if (input && input.value) {
        input.value = normalizeCode(input.value);
      }
      syncRestoreButton();
      return;
    }
    if (bound) {
      const codeNode = get('profileBoundCode');
      if (codeNode) codeNode.textContent = binding.code;
      updateSyncStatus();
      setHidden(get('profileConfirmLayer'), true);
      confirmOpen = false;
      if (historyNav) historyNav.close('profileConfirm');
    } else {
      if (resetInput) {
        const input = get('profileCodeInput');
        if (input) input.value = '';
        setPanelMsg('');
        const copyMsg = get('profileCopyMsg');
        if (copyMsg) copyMsg.textContent = '';
      }
      const canGenerate = hasSubstantiveProgress(safeLoadProfile());
      setDisabled(get('profileGenerateLink'), !canGenerate);
      setHidden(get('profileGenerateNote'), canGenerate);
      const input = get('profileCodeInput');
      if (input && resetInput && input.value) input.value = normalizeCode(input.value);
      syncRestoreButton();
    }
  }

  /** 退出换码输入态时清空草稿与提示，避免下次进入残留。 */
  function resetSwitchDraft() {
    const input = get(restoreTarget.inputId);
    if (input) input.value = '';
    setPanelMsg('');
    const copyMsg = get('profileCopyMsg');
    if (copyMsg) copyMsg.textContent = '';
    setDisabled(get('profileSwitchBackBtn'), false);
    syncRestoreButton();
  }

  /** @param {boolean} open */
  function setReminderOpen(open) {
    if (doc && doc.body && doc.body.classList) doc.body.classList.toggle('save-reminder-open', open);
  }

  function dismissSaveReminder() {
    if (saveReminderTimer != null) {
      try {
        timers.clearTimeout(saveReminderTimer);
      } catch {
        // 清定时失败不影响清理
      }
      saveReminderTimer = null;
    }
    setHidden(get('saveProgressReminder'), true);
    setReminderOpen(false);
  }

  function showSaveReminder() {
    const bar = get('saveProgressReminder');
    if (!bar) return;
    if (saveReminderTimer != null) {
      try {
        timers.clearTimeout(saveReminderTimer);
      } catch {
        // 忽略
      }
    }
    setHidden(bar, false);
    setReminderOpen(true);
    saveReminderTimer = timers.setTimeout(() => {
      saveReminderTimer = null;
      dismissSaveReminder();
    }, 12000);
  }

  function isSaveReminderVisible() {
    const bar = get('saveProgressReminder');
    return Boolean(bar && !bar.classList.contains('hidden'));
  }

  /** 面板/确认层/恢复或生成进行中不弹保存提醒。 */
  function isPromptBlocked() {
    return restoring || panelOpen || confirmOpen || codeModalOpen || generateBusy || restoreBusy || switchBusy || syncBusy;
  }

  /** @param {any} [opener] @param {'player' | 'prefs'} [view] */
  function open(opener, view = 'player') {
    if (!profileSync) return;
    if (opener !== undefined) openerEl = opener || null;
    const bound = hasBound();
    const targetView = view === 'prefs' ? 'prefs' : 'player';
    if (panelOpen) {
      panelView = targetView;
      renderPanelState(false);
      return;
    }
    dismissSaveReminder();
    panelOpen = true;
    panelView = targetView;
    if (historyNav) historyNav.push('profilePanel', () => close());
    setHidden(get('profileCodePanel'), false);
    const panel = get('profileCodePanel');
    if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-hidden', 'false');
    // 重置瞬时层
    confirmOpen = false;
    confirmMode = 'generate';
    switchMode = false;
    codeModalOpen = false;
    createdCode = '';
    setHidden(get('profileConfirmLayer'), true);
    setHidden(get('profileCodeModal'), true);
    setDisabled(get('profileConfirmBtn'), false);
    setDisabled(get('profileConfirmCancelBtn'), false);
    setDisabled(get('profileSwitchBackBtn'), false);
    setDisabled(get('profileCreatedCloseBtn'), true);
    const inputElOpen = get(restoreTarget.inputId);
    if (inputElOpen) inputElOpen.value = '';
    syncNicknameSection();
    const nickMsgOpen = get('profileNickMsg');
    if (nickMsgOpen) nickMsgOpen.textContent = '';
    const check = get('profileSavedCheck');
    if (check) check.checked = false;
    const boundCopyMsg = get('profileCopyMsg');
    if (boundCopyMsg) boundCopyMsg.textContent = '';
    const createdCopyMsg = get('profileCreatedCopyMsg');
    if (createdCopyMsg) createdCopyMsg.textContent = '';
    setPanelMsg('');
    renderPanelState(true);
    if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('keydown', onKeydown);
    updateEntry();
    focusNode(panelView === 'prefs' ? get('profileViewPrefs') : (bound ? get('profileCopyBtn') : get('profileCodeInput')));
  }

  function close() {
    if (!panelOpen) return;
    if (codeModalOpen) return;
    panelOpen = false;
    confirmOpen = false;
    switchMode = false;
    const inputElClose = get(restoreTarget.inputId);
    if (inputElClose) inputElClose.value = '';
    setPanelMsg('');
    setDisabled(get('profileSwitchBackBtn'), false);
    setHidden(get('profileCodePanel'), true);
    const panel = get('profileCodePanel');
    if (panel && typeof panel.setAttribute === 'function') panel.setAttribute('aria-hidden', 'true');
    setHidden(get('profileConfirmLayer'), true);
    if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('keydown', onKeydown);
    if (historyNav) historyNav.close('profilePanel');
    updateEntry();
    focusNode(openerEl || defaultOpener());
  }

  /** @param {any} [opener] */
  function openGenerateFlow(opener) {
    if (opener !== undefined) openerEl = opener || null;
    if (!profileSync || generateBusy || hasBound()) return;
    if (!hasSubstantiveProgress(safeLoadProfile())) {
      updateEntry();
      return;
    }
    open();
    if (!ensureNicknameForGenerate()) return;
    openConfirm();
  }

  /** @param {'generate' | 'switch'} mode */
  function showConfirm(mode) {
    const layer = get('profileConfirmLayer');
    if (!layer) return;
    const wasOpen = confirmOpen;
    confirmMode = mode;
    confirmOpen = true;
    const text = get('profileConfirmText');
    if (text) text.textContent = mode === 'switch' ? PROFILE_CODE_COPY.SWITCH_CONFIRM : PROFILE_CODE_COPY.CONFIRM;
    const ok = get('profileConfirmBtn');
    if (ok) ok.textContent = mode === 'switch' ? PROFILE_CODE_COPY.SWITCH_BTN : PROFILE_CODE_COPY.CONFIRM_OK;
    const cancel = get('profileConfirmCancelBtn');
    if (cancel) cancel.textContent = PROFILE_CODE_COPY.CANCEL;
    setDisabled(ok, false);
    setDisabled(cancel, false);
    setHidden(layer, false);
    if (!wasOpen && historyNav) {
      historyNav.push('profileConfirm', () => {
        if ((confirmMode === 'generate' && generateBusy) || (confirmMode === 'switch' && switchBusy)) return false;
        cancelConfirm();
        return true;
      });
    }
    focusNode(ok);
  }

  function openConfirm() {
    if (!profileSync || generateBusy || hasBound()) return;
    if (!hasSubstantiveProgress(safeLoadProfile())) return;
    if (!ensureNicknameForGenerate()) return;
    showConfirm('generate');
  }

  function openSwitchConfirm() {
    if (!profileSync || switchBusy || !hasBound()) return;
    showConfirm('switch');
  }

  function enterSwitchState() {
    if (!profileSync || switchBusy || !hasBound()) return;
    confirmOpen = false;
    setHidden(get('profileConfirmLayer'), true);
    if (historyNav) historyNav.close('profileConfirm');
    switchMode = true;
    renderPanelState(true);
    focusNode(get(restoreTarget.inputId));
  }

  function backToBoundView() {
    if (switchBusy) return;
    switchMode = false;
    resetSwitchDraft();
    syncNicknameSection();
    const nickMsg = get('profileNickMsg');
    if (nickMsg) nickMsg.textContent = '';
    renderPanelState(false);
    focusNode(get('profileSwitchBtn'));
  }

  function closeConfirm(restoreFocus = true) {
    const mode = confirmMode;
    confirmOpen = false;
    setHidden(get('profileConfirmLayer'), true);
    if (historyNav) historyNav.close('profileConfirm');
    if (restoreFocus) focusNode(mode === 'switch' ? get('profileSwitchBtn') : get('profileGenerateLink'));
  }

  function cancelConfirm() {
    if ((confirmMode === 'generate' && generateBusy) || (confirmMode === 'switch' && switchBusy)) return;
    closeConfirm(true);
  }

  async function submitSwitch() {
    if (!profileSync || switchBusy) return;
    if (!hasBound()) {
      switchMode = false;
      renderPanelState(false);
      updateEntry();
      return;
    }
    const input = get(restoreTarget.inputId);
    const code = input ? normalizeCode(input.value) : '';
    if (code.length !== CODE_LENGTH || !isValidCode(code)) {
      syncRestoreButton();
      return;
    }
    const currentBinding = safeBinding();
    if (currentBinding && currentBinding.code === code) {
      setPanelMsg(PROFILE_CODE_COPY.SWITCH_SAME);
      syncRestoreButton();
      focusNode(input);
      return;
    }
    switchBusy = true;
    restoring = true;
    syncRestoreButton();
    setDisabled(get('profileSwitchBackBtn'), true);
    setPanelMsg('');
    let result;
    try {
      result = await profileSync.switchCode(code);
    } catch {
      result = { status: 'failed' };
    }
    switchBusy = false;
    restoring = false;
    setDisabled(get('profileSwitchBackBtn'), false);
    if (!result || typeof result !== 'object') result = { status: 'failed' };
    if (result.status === 'switched') {
      switchMode = false;
      reachable = true;
      syncUnavailable = false;
      pendingSync = false;
      resetSwitchDraft();
      if (typeof onProfileChanged === 'function') onProfileChanged('switched');
      renderPanelState(false);
      updateEntry();
      if (effects && typeof effects.toast === 'function') effects.toast(doc, PROFILE_CODE_COPY.SWITCHED);
      focusNode(panelOpen ? get('profileCopyBtn') : (openerEl || defaultOpener()));
      return;
    }
    if (result.status === 'unbound') {
      switchMode = false;
      pendingSync = false;
      syncUnavailable = false;
      resetSwitchDraft();
      if (typeof onProfileChanged === 'function') onProfileChanged();
      renderPanelState(false);
      updateEntry();
      focusNode(panelOpen ? get('profilePanelClose') : (openerEl || defaultOpener()));
      return;
    }
    if (!switchMode) return;
    syncRestoreButton();
    const refocus = () => {
      if (panelOpen && switchMode) focusNode(input);
    };
    if (result.status === 'same') {
      setPanelMsg(PROFILE_CODE_COPY.SWITCH_SAME);
      refocus();
      return;
    }
    if (result.status === 'invalid') {
      setPanelMsg(PROFILE_CODE_COPY.RESTORE_FAILED);
      refocus();
      return;
    }
    if (result.status === 'rate-limited') {
      setPanelMsg(rateLimitText(result.retryAfter));
      refocus();
      return;
    }
    if (result.status === 'sync-failed') {
      setPanelMsg(PROFILE_CODE_COPY.SWITCH_SYNC_FAILED);
      refocus();
      return;
    }
    if (result.status === 'unavailable' || result.status === 'failed') {
      setReachable(false);
      setPanelMsg(PROFILE_CODE_COPY.UNAVAILABLE);
      refocus();
      return;
    }
    setPanelMsg(PROFILE_CODE_COPY.UNAVAILABLE);
    refocus();
  }

  async function submitInput() {
    if (switchMode) {
      await submitSwitch();
      return;
    }
    await submitRestore();
  }

  async function submitRestore() {
    if (!profileSync || restoreBusy) return;
    const input = get(restoreTarget.inputId);
    const code = input ? normalizeCode(input.value) : '';
    if (code.length !== CODE_LENGTH || !isValidCode(code)) {
      syncRestoreButton();
      return;
    }
    restoreBusy = true;
    restoring = true;
    syncRestoreButton();
    setPanelMsg('');
    let result;
    try {
      result = await profileSync.restore(code);
    } catch {
      result = { status: 'failed' };
    }
    restoreBusy = false;
    restoring = false;
    if (!result || typeof result !== 'object') result = { status: 'failed' };
    if (result.status === 'restored' || result.status === 'merged') {
      reachable = true;
      syncUnavailable = false;
      pendingSync = false;
      if (typeof onProfileChanged === 'function') onProfileChanged('restored');
      renderPanelState(true);
      updateEntry();
      let message = PROFILE_CODE_COPY.RESTORED;
      if (result.merged) {
        message = result.backedUp === false
          ? PROFILE_CODE_COPY.RESTORED_MERGED_NO_BACKUP
          : PROFILE_CODE_COPY.RESTORED_MERGED;
      }
      if (effects && typeof effects.toast === 'function') effects.toast(doc, message);
      focusNode(panelOpen ? get('profileCopyBtn') : (openerEl || defaultOpener()));
      return;
    }
    if (result.status === 'rate-limited') {
      setPanelMsg(rateLimitText(result.retryAfter));
      syncRestoreButton();
      return;
    }
    if (result.status === 'invalid') {
      setPanelMsg(PROFILE_CODE_COPY.RESTORE_FAILED);
      syncRestoreButton();
      return;
    }
    if (result.status === 'unavailable' || result.status === 'failed') {
      setReachable(false);
      setPanelMsg(PROFILE_CODE_COPY.UNAVAILABLE);
      syncRestoreButton();
      return;
    }
    syncRestoreButton();
  }

  function setConfirmBusy(busy) {
    setDisabled(get('profileConfirmBtn'), busy);
    setDisabled(get('profileConfirmCancelBtn'), busy);
  }

  async function confirmGenerate() {
    if (!profileSync || generateBusy) return;
    if (hasBound()) {
      closeConfirm(false);
      renderPanelState(false);
      updateEntry();
      return;
    }
    if (!hasSubstantiveProgress(safeLoadProfile())) {
      closeConfirm(true);
      renderPanelState(false);
      return;
    }
    if (!ensureNicknameForGenerate()) {
      closeConfirm(false);
      renderPanelState(false);
      return;
    }
    generateBusy = true;
    setConfirmBusy(true);
    setPanelMsg('');
    let result;
    try {
      result = await profileSync.createCode();
    } catch {
      result = { status: 'failed' };
    }
    generateBusy = false;
    setConfirmBusy(false);
    if (!result || typeof result !== 'object') result = { status: 'failed' };
    if (result.status === 'created') {
      closeConfirm(false);
      const binding = safeBinding();
      const code = typeof result.code === 'string' && result.code !== ''
        ? result.code
        : (binding && typeof binding.code === 'string' ? binding.code : '');
      reachable = true;
      syncUnavailable = false;
      pendingSync = false;
      if (typeof onProfileChanged === 'function') onProfileChanged('created');
      renderPanelState(true);
      updateEntry();
      showCreatedModal(code);
      return;
    }
    closeConfirm(true);
    renderPanelState(false);
    if (result.status === 'rate-limited') {
      setPanelMsg(rateLimitText(result.retryAfter));
      return;
    }
    if (result.status === 'unavailable') {
      setPanelMsg(PROFILE_CODE_COPY.UNAVAILABLE);
      setReachable(false);
      syncRestoreButton();
      return;
    }
    // failed（含网络错/404/非法响应/409 重试耗尽）：明确提示并保持未绑定可重试，不持久化 pending
    setPanelMsg(PROFILE_CODE_COPY.GENERATE_FAILED);
  }

  function syncSavedCheck() {
    const check = get('profileSavedCheck');
    const closeBtn = get('profileCreatedCloseBtn');
    const checked = Boolean(check && check.checked);
    setDisabled(closeBtn, !checked);
  }

  function showCreatedModal(code) {
    const modal = get('profileCodeModal');
    if (!modal) return;
    createdCode = typeof code === 'string' ? code : '';
    const wasOpen = codeModalOpen;
    codeModalOpen = true;
    const text = get('profileCodeModalText');
    if (text) text.textContent = createdCodeText();
    const codeNode = get('profileCreatedCode');
    if (codeNode) codeNode.textContent = createdCode;
    const copyMsg = get('profileCreatedCopyMsg');
    if (copyMsg) copyMsg.textContent = '';
    const check = get('profileSavedCheck');
    if (check) check.checked = false;
    setDisabled(get('profileCreatedCloseBtn'), true);
    setDisabled(get('profilePanelClose'), true);
    setHidden(modal, false);
    if (!wasOpen && historyNav) {
      historyNav.push('profileCreated', () => {
        const check = get('profileSavedCheck');
        if (!check || !check.checked) return false;
        closeCreatedModal();
        return true;
      });
    }
    focusNode(get('profileCreatedCopyBtn'));
  }

  function closeCreatedModal() {
    if (!codeModalOpen) return;
    const check = get('profileSavedCheck');
    if (!check || !check.checked) return;
    codeModalOpen = false;
    setHidden(get('profileCodeModal'), true);
    if (historyNav) historyNav.close('profileCreated');
    setDisabled(get('profilePanelClose'), false);
    renderPanelState(false);
    updateEntry();
    focusNode(get('profilePanelClose'));
  }

  /** 复制档案码并给轻反馈（失败不抛错）。 */
  async function copyWithFeedback(text, isBusy, setBusy, buttonId, msgId) {
    if (isBusy()) return;
    setBusy(true);
    setDisabled(get(buttonId), true);
    let ok = false;
    try {
      ok = await copyText(text, doc);
    } catch {
      ok = false;
    }
    setBusy(false);
    setDisabled(get(buttonId), false);
    const msg = get(msgId);
    if (msg) msg.textContent = ok ? PROFILE_CODE_COPY.COPIED : PROFILE_CODE_COPY.COPY_FAILED;
  }

  async function copyBoundCode() {
    const binding = safeBinding();
    if (!binding || binding.stage !== 'bound' || typeof binding.code !== 'string') return;
    await copyWithFeedback(
      binding.code,
      () => copyBusy,
      (value) => { copyBusy = value; },
      'profileCopyBtn',
      'profileCopyMsg',
    );
  }

  async function copyCreatedCode() {
    if (!codeModalOpen || createdCode === '') return;
    await copyWithFeedback(
      createdCode,
      () => modalCopyBusy,
      (value) => { modalCopyBusy = value; },
      'profileCreatedCopyBtn',
      'profileCreatedCopyMsg',
    );
  }

  async function runSyncNow() {
    if (!profileSync || syncBusy) return;
    if (!hasBound()) {
      renderPanelState(false);
      updateEntry();
      return;
    }
    syncBusy = true;
    setDisabled(get('profileSyncNowBtn'), true);
    setPanelMsg('');
    let result;
    try {
      result = await profileSync.syncNow();
    } catch {
      result = { status: 'failed' };
    }
    syncBusy = false;
    setDisabled(get('profileSyncNowBtn'), false);
    if (result && result.status === 'rate-limited') {
      setPanelMsg(rateLimitText(result.retryAfter));
    }
    if (result && result.status === 'synced' && typeof onSyncSuccess === 'function') {
      try {
        void onSyncSuccess();
      } catch {
        // 记录补传失败不影响同步状态
      }
    }
    handleSyncResult(result);
  }

  function handleSyncResult(result) {
    const status = result && typeof result === 'object' ? result.status : undefined;
    if (status === 'unbound') {
      pendingSync = false;
      syncUnavailable = false;
      updateEntry();
      if (panelOpen) renderPanelState(false);
      return;
    }
    if (status === 'synced') {
      pendingSync = false;
      syncUnavailable = false;
      reachable = true;
      updateEntry();
      if (panelOpen) {
        renderPanelState(false);
      }
      return;
    }
    if (status === 'unavailable' || status === 'failed') {
      syncUnavailable = true;
      if (hasBound()) pendingSync = true;
      updateEntry();
      if (panelOpen && hasBound()) renderPanelState(false);
      return;
    }
    if (status === 'rate-limited') {
      updateEntry();
      if (panelOpen && hasBound()) renderPanelState(false);
      return;
    }
    // 其余静默
  }

  function setReachable(next) {
    reachable = Boolean(next);
    if (reachable) syncUnavailable = false;
    updateEntry();
    if (!panelOpen) return;
    renderPanelState(false);
  }

  function markLocalChange() {
    if (!hasBound()) return;
    pendingSync = true;
    updateEntry();
    if (panelOpen) renderPanelState(false);
  }

  function onInput() {
    const input = get(restoreTarget.inputId);
    if (!input) return;
    const normalized = normalizeCode(typeof input.value === 'string' ? input.value : '');
    if (input.value !== normalized) input.value = normalized;
    setPanelMsg('');
    syncRestoreButton();
  }

  /** 粘贴时先归一化再取 4 位，避免 maxlength=4 在去空格/连字符前截断合法档案码。 */
  function onPaste(/** @type {any} */ event) {
    const input = get(restoreTarget.inputId);
    if (!input) return;
    const text = event && event.clipboardData && typeof event.clipboardData.getData === 'function'
      ? event.clipboardData.getData('text')
      : '';
    const pasted = normalizeCode(typeof text === 'string' ? text : '').slice(0, CODE_LENGTH);
    if (pasted === '') return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    input.value = pasted;
    onInput();
  }

  /** 当前模态层内可聚焦且未隐藏/禁用的元素（显式 ID 列表，兼容无 querySelectorAll 的测试 DOM）。 */
  function trapFocusables() {
    const ids = [];
    if (codeModalOpen) {
      ids.push('profileCreatedCopyBtn', 'profileSavedCheck', 'profileCreatedCloseBtn');
    } else if (confirmOpen) {
      ids.push('profileConfirmCancelBtn', 'profileConfirmBtn');
    } else if (panelOpen) {
      const bound = hasBound();
      const switching = bound && switchMode;
      const prefsView = !switching && panelView === 'prefs';
      ids.push('profilePanelClose');
      if (!switching) ids.push('profileViewPlayer', 'profileViewPrefs');
      if (prefsView) {
        ids.push('profileStarThemeClassic', 'profileStarThemeBright');
      } else if (switching) {
        ids.push('profileCodeInput', 'profileRestoreBtn', 'profileSwitchBackBtn');
      } else {
        ids.push('profileNickInput', 'profileNickSaveBtn');
        if (bound) ids.push('profileCopyBtn', 'profileSyncNowBtn', 'profileSwitchBtn');
        else ids.push('profileCodeInput', 'profileRestoreBtn', 'profileGenerateLink');
      }
    }
    return ids.map(get).filter((el) => el && el.disabled !== true && !(el.classList && el.classList.contains('hidden')));
  }

  /** @param {any} event */
  function trapTab(event) {
    const list = trapFocusables();
    if (list.length === 0) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    const active = doc && doc.activeElement ? doc.activeElement : null;
    const current = list.indexOf(active);
    const nextIndex = event.shiftKey
      ? (current <= 0 ? list.length - 1 : current - 1)
      : (current < 0 || current >= list.length - 1 ? 0 : current + 1);
    focusNode(list[nextIndex]);
  }

  function onKeydown(/** @type {any} */ event) {
    if (!panelOpen || !event) return;
    if (typeof event === 'object') {
      if (handledKeyEvents.has(event)) return;
      handledKeyEvents.add(event);
    }
    const key = event.key;
    if (key === 'Tab') {
      trapTab(event);
      return;
    }
    if (key !== 'Escape' && key !== 'Esc') return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (codeModalOpen) {
      closeCreatedModal();
      return;
    }
    if (confirmOpen) {
      cancelConfirm();
      return;
    }
    close();
  }

  /** @param {any} event */
  function onInputKeydownFor(event) {
    if (!event) return;
    if (event.key === 'Enter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      void submitInput();
      return;
    }
    if (event.key === 'Escape' || event.key === 'Esc') onKeydown(event);
  }

  // 初始绑定与事件接线
  initStaticUi();
  const panelClose = get('profilePanelClose');
  if (panelClose) panelClose.addEventListener('click', () => close());
  const panelEl = get('profileCodePanel');
  if (panelEl) {
    panelEl.addEventListener('keydown', onKeydown);
    panelEl.addEventListener('click', (event) => {
      if (event && event.target === panelEl) close();
    });
  }
  const confirmLayer = get('profileConfirmLayer');
  if (confirmLayer) {
    confirmLayer.addEventListener('click', (event) => {
      if (event && event.target === confirmLayer) cancelConfirm();
    });
  }
  const inputEl = get(restoreTarget.inputId);
  if (inputEl) {
    inputEl.addEventListener('input', onInput);
    inputEl.addEventListener('paste', onPaste);
    inputEl.addEventListener('keydown', onInputKeydownFor);
  }
  const restoreBtn = get(restoreTarget.btnId);
  if (restoreBtn) restoreBtn.addEventListener('click', () => { void submitInput(); });
  const genLink = get('profileGenerateLink');
  if (genLink) genLink.addEventListener('click', () => openConfirm());
  const switchBtn = get('profileSwitchBtn');
  if (switchBtn) switchBtn.addEventListener('click', () => openSwitchConfirm());
  const switchBackBtn = get('profileSwitchBackBtn');
  if (switchBackBtn) switchBackBtn.addEventListener('click', () => backToBoundView());
  for (const id of ['playerChip', 'starPlayerChip']) {
    const chip = get(id);
    if (chip) chip.addEventListener('click', () => open(chip, 'prefs'));
  }
  const step1ArchiveLink = get('step1ArchiveLink');
  if (step1ArchiveLink) step1ArchiveLink.addEventListener('click', () => open(step1ArchiveLink));
  for (const [id, view] of [['profileViewPlayer', 'player'], ['profileViewPrefs', 'prefs']]) {
    const tabBtn = get(id);
    if (!tabBtn) continue;
    tabBtn.addEventListener('click', () => selectPanelView(view));
    tabBtn.addEventListener('keydown', (event) => {
      if (!event || (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar')) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      selectPanelView(view);
    });
  }
  const nickSaveBtn = get('profileNickSaveBtn');
  if (nickSaveBtn) nickSaveBtn.addEventListener('click', () => saveNicknameFromPanel());
  for (const [id, theme] of [['profileStarThemeClassic', 'classic'], ['profileStarThemeBright', 'bright']]) {
    const btn = get(id);
    if (!btn) continue;
    btn.addEventListener('click', () => selectStarmapTheme(theme));
    btn.addEventListener('keydown', (event) => {
      if (!event || (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar')) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      selectStarmapTheme(theme);
    });
  }
  const nickInput = get('profileNickInput');
  if (nickInput) {
    nickInput.addEventListener('keydown', (event) => {
      if (!event || event.key !== 'Enter') return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      saveNicknameFromPanel();
    });
    nickInput.addEventListener('input', () => {
      const msg = get('profileNickMsg');
      if (msg && msg.textContent === PROFILE_CODE_COPY.NICK_REQUIRED) msg.textContent = '';
    });
  }
  const reminderSave = get('saveReminderSaveBtn');
  if (reminderSave) {
    reminderSave.addEventListener('click', () => {
      dismissSaveReminder();
      if (!hasBound() && hasSubstantiveProgress(safeLoadProfile())) openGenerateFlow(reminderSave);
      else open(reminderSave);
    });
  }
  const reminderClose = get('saveReminderCloseBtn');
  if (reminderClose) reminderClose.addEventListener('click', () => dismissSaveReminder());
  const confirmOk = get('profileConfirmBtn');
  if (confirmOk) {
    confirmOk.addEventListener('click', () => {
      if (confirmMode === 'switch') enterSwitchState();
      else void confirmGenerate();
    });
  }
  const confirmCancel = get('profileConfirmCancelBtn');
  if (confirmCancel) confirmCancel.addEventListener('click', () => cancelConfirm());
  const copyBtn = get('profileCopyBtn');
  if (copyBtn) copyBtn.addEventListener('click', () => { void copyBoundCode(); });
  const syncNowBtn = get('profileSyncNowBtn');
  if (syncNowBtn) syncNowBtn.addEventListener('click', () => { void runSyncNow(); });
  const createdCopy = get('profileCreatedCopyBtn');
  if (createdCopy) createdCopy.addEventListener('click', () => { void copyCreatedCode(); });
  const check = get('profileSavedCheck');
  if (check) {
    check.addEventListener('change', syncSavedCheck);
    check.addEventListener('input', syncSavedCheck);
    check.addEventListener('click', syncSavedCheck);
  }
  const createdClose = get('profileCreatedCloseBtn');
  if (createdClose) createdClose.addEventListener('click', () => closeCreatedModal());
  updateEntry();

  return {
    refresh() {
      updateEntry();
      if (panelOpen) renderPanelState(false);
    },
    refreshEntry() {
      updateEntry();
    },
    refreshRecords() {
      if (panelOpen && panelView === 'player') renderRecordsSection();
    },
    setReachable,
    markLocalChange,
    handleSyncResult,
    open,
    isRestoring() {
      return restoring;
    },
    isPromptBlocked,
    isSaveReminderVisible,
    showSaveReminder,
    dismissSaveReminder,
  };
}
