import {
  AVATAR_COLORS,
  PRESET_AVATARS,
  isConfigValid,
  createSupabaseClient,
  renderAvatar,
  compressImageFile,
  signUpUser,
  signInUser,
  fetchMyProfile,
  updateMyProfile,
  setOnlineStatus,
  signOutUser,
  translateError
} from './auth.js';
import {
  searchExactUsername,
  fetchContactsAndRequests,
  sendContactRequest,
  acceptContactRequest,
  removeContactOrRequest,
  fetchMyGroups,
  createPrivateGroup,
  addMemberToGroup,
  removeMemberFromGroup,
  deletePrivateGroup
} from './contacts.js';
import { CallManager } from './call.js';

const QUICK_REACTIONS = ['❤️', '👍', '😂', '🔥'];

const state = {
  supabase: null,
  me: null,
  authMode: 'login',
  sidebarTab: 'contacts',
  contacts: [],
  groups: [],
  incomingRequests: [],
  outgoingRequests: [],
  savedLastMessage: null,
  onlineUserIds: new Set(),
  activeChat: null, // { type: 'direct' | 'saved' | 'group', id, contact?, group? }
  messages: [],
  replyToMessage: null,
  editingMessage: null,
  realtimeChannel: null,
  presenceChannel: null,
  typingChannel: null,
  typingTimers: new Map(),
  lastTypingSentAt: 0,
  notificationsEnabled: localStorage.getItem('nabz_notif') !== 'off',
  notifAudioCtx: null,
  mediaRecorder: null,
  voiceChunks: [],
  voiceTimerInterval: null,
  voiceStartAt: 0,
  voiceCancelled: false,
  callManager: null,
  signupAvatar: { type: 'initials', value: '', color: AVATAR_COLORS[0] },
  profileAvatar: { type: 'initials', value: '', color: AVATAR_COLORS[0] }
};

const els = {
  networkBanner: document.getElementById('network-banner'),
  networkBannerText: document.getElementById('network-banner-text'),
  toastContainer: document.getElementById('toast-container'),

  authView: document.getElementById('auth-view'),
  configWarning: document.getElementById('config-warning'),
  tabLogin: document.getElementById('tab-login'),
  tabSignup: document.getElementById('tab-signup'),
  authForm: document.getElementById('auth-form'),
  authUsername: document.getElementById('auth-username'),
  authDisplayName: document.getElementById('auth-display-name'),
  authPassword: document.getElementById('auth-password'),
  signupExtra: document.getElementById('signup-extra-fields'),
  authError: document.getElementById('auth-error'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),

  appView: document.getElementById('app-view'),
  meAvatar: document.getElementById('me-avatar'),
  meDisplayName: document.getElementById('me-display-name'),
  meUsername: document.getElementById('me-username'),
  openProfileBtn: document.getElementById('open-profile-btn'),
  toggleNotifBtn: document.getElementById('toggle-notif-btn'),
  openCreateGroupBtn: document.getElementById('open-create-group-btn'),
  openAddContactBtn: document.getElementById('open-add-contact-btn'),
  emptyAddContactBtn: document.getElementById('empty-add-contact-btn'),
  emptySavedBtn: document.getElementById('empty-saved-btn'),
  logoutBtn: document.getElementById('logout-btn'),

  sidebarTabContacts: document.getElementById('sidebar-tab-contacts'),
  sidebarTabGroups: document.getElementById('sidebar-tab-groups'),
  sidebarTabRequests: document.getElementById('sidebar-tab-requests'),
  contactsCountBadge: document.getElementById('contacts-count-badge'),
  groupsCountBadge: document.getElementById('groups-count-badge'),
  requestsCountBadge: document.getElementById('requests-count-badge'),
  contactsSearchWrap: document.getElementById('contacts-search-wrap'),
  contactsFilterInput: document.getElementById('contacts-filter-input'),
  contactsList: document.getElementById('contacts-list'),
  groupsList: document.getElementById('groups-list'),
  requestsList: document.getElementById('requests-list'),

  chatEmptyState: document.getElementById('chat-empty-state'),
  chatActiveView: document.getElementById('chat-active-view'),
  mobileBackBtn: document.getElementById('mobile-back-btn'),
  chatPeerAvatar: document.getElementById('chat-peer-avatar'),
  chatPeerDot: document.getElementById('chat-peer-dot'),
  chatPeerName: document.getElementById('chat-peer-name'),
  chatPeerStatus: document.getElementById('chat-peer-status'),
  groupInfoBtn: document.getElementById('group-info-btn'),
  audioCallBtn: document.getElementById('audio-call-btn'),
  videoCallBtn: document.getElementById('video-call-btn'),
  removeContactBtn: document.getElementById('remove-contact-btn'),
  messagesContainer: document.getElementById('messages-container'),

  typingIndicator: document.getElementById('typing-indicator'),
  typingIndicatorText: document.getElementById('typing-indicator-text'),
  composerContextBar: document.getElementById('composer-context-bar'),
  composerContextTitle: document.getElementById('composer-context-title'),
  composerContextSnippet: document.getElementById('composer-context-snippet'),
  composerContextCancel: document.getElementById('composer-context-cancel'),

  voiceRecordingBar: document.getElementById('voice-recording-bar'),
  voiceRecTimer: document.getElementById('voice-rec-timer'),
  cancelVoiceBtn: document.getElementById('cancel-voice-btn'),
  sendVoiceBtn: document.getElementById('send-voice-btn'),

  messageForm: document.getElementById('message-form'),
  mediaFileInput: document.getElementById('media-file-input'),
  attachFileBtn: document.getElementById('attach-file-btn'),
  recordVoiceBtn: document.getElementById('record-voice-btn'),
  messageInput: document.getElementById('message-input'),

  addContactModal: document.getElementById('add-contact-modal'),
  searchContactForm: document.getElementById('search-contact-form'),
  searchContactInput: document.getElementById('search-contact-input'),
  searchContactResult: document.getElementById('search-contact-result'),

  createGroupModal: document.getElementById('create-group-modal'),
  createGroupForm: document.getElementById('create-group-form'),
  groupNameInput: document.getElementById('group-name-input'),
  groupMemberPicker: document.getElementById('group-member-picker'),
  createGroupSubmitBtn: document.getElementById('create-group-submit-btn'),

  groupInfoModal: document.getElementById('group-info-modal'),
  groupMembersList: document.getElementById('group-members-list'),
  groupAddMemberSection: document.getElementById('group-add-member-section'),
  groupAddableContacts: document.getElementById('group-addable-contacts'),
  leaveGroupBtn: document.getElementById('leave-group-btn'),
  deleteGroupBtn: document.getElementById('delete-group-btn'),

  profileModal: document.getElementById('profile-modal'),
  profileForm: document.getElementById('profile-form'),
  profileUsernameReadonly: document.getElementById('profile-username-readonly'),
  profileDisplayName: document.getElementById('profile-display-name'),
  saveProfileBtn: document.getElementById('save-profile-btn'),

  imageLightbox: document.getElementById('image-lightbox'),
  lightboxImg: document.getElementById('lightbox-img')
};

/* ================= UTILITIES ================= */
function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function formatTimeFa(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDateFa(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  } catch {
    return '';
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
}

function messagePreviewText(msg) {
  if (!msg) return '';
  if (msg.is_deleted) return 'این پیام حذف شده است';
  if (msg.message_type === 'image') return '🖼️ تصویر';
  if (msg.message_type === 'voice') return '🎤 پیام صوتی';
  if (msg.message_type === 'file') return `📎 ${msg.media_name || 'فایل'}`;
  return msg.content || '';
}

function isPeerOnline(peer) {
  if (!peer) return false;
  return state.onlineUserIds.has(peer.id) || Boolean(peer.is_online);
}

function getActiveChatKey() {
  if (!state.activeChat || !state.me) return null;
  if (state.activeChat.type === 'group') return `group:${state.activeChat.id}`;
  if (state.activeChat.type === 'direct') {
    const pair = [state.me.id, state.activeChat.id].sort();
    return `dm:${pair[0]}:${pair[1]}`;
  }
  return null;
}

function openModal(modalEl) {
  modalEl?.classList.remove('hidden');
}

function closeModal(modalEl) {
  modalEl?.classList.add('hidden');
}

/* ================= NOTIFICATIONS (AUDIO + DESKTOP) ================= */
function updateNotifButtonUI() {
  els.toggleNotifBtn.classList.toggle('active-toggle', state.notificationsEnabled);
  els.toggleNotifBtn.title = state.notificationsEnabled
    ? 'اعلان‌ها فعال است (برای بی‌صدا کلیک کنید)'
    : 'اعلان‌ها غیرفعال است (برای فعال‌سازی کلیک کنید)';
}

function playNotificationChime() {
  if (!state.notificationsEnabled) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    state.notifAudioCtx = state.notifAudioCtx || new Ctx();
    const ctx = state.notifAudioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch {
    // Browser may require a user gesture first
  }
}

function notifyIncomingMessage(title, body) {
  if (!state.notificationsEnabled) return;
  playNotificationChime();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, dir: 'rtl', lang: 'fa' });
    } catch {
      // Ignore desktop notification errors
    }
  }
}

/* ================= AVATAR PICKER UI ================= */
function setupAvatarPicker(scope) {
  const swatchesEl = document.getElementById(`${scope}-color-swatches`);
  const presetGridEl = document.getElementById(`${scope}-preset-grid`);
  const fileInputEl = document.getElementById(`${scope}-avatar-file`);
  const targetObj = () => (scope === 'signup' ? state.signupAvatar : state.profileAvatar);

  swatchesEl.innerHTML = '';
  AVATAR_COLORS.forEach((color) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch';
    btn.style.background = color;
    btn.dataset.color = color;
    btn.addEventListener('click', () => {
      targetObj().color = color;
      updateAvatarPickerUI(scope);
    });
    swatchesEl.appendChild(btn);
  });

  presetGridEl.innerHTML = '';
  PRESET_AVATARS.forEach((emoji) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-item';
    btn.textContent = emoji;
    btn.dataset.preset = emoji;
    btn.addEventListener('click', () => {
      targetObj().type = 'preset';
      targetObj().value = emoji;
      updateAvatarPickerUI(scope);
    });
    presetGridEl.appendChild(btn);
  });

  document.querySelectorAll(`[data-avatar-mode][data-scope="${scope}"]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.avatarMode;
      targetObj().type = mode;
      if (mode === 'preset' && !PRESET_AVATARS.includes(targetObj().value)) {
        targetObj().value = PRESET_AVATARS[0];
      }
      updateAvatarPickerUI(scope);
    });
  });

  fileInputEl.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      targetObj().type = 'custom';
      targetObj().value = dataUrl;
      updateAvatarPickerUI(scope);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      fileInputEl.value = '';
    }
  });

  updateAvatarPickerUI(scope);
}

function updateAvatarPickerUI(scope) {
  const cfg = scope === 'signup' ? state.signupAvatar : state.profileAvatar;
  const previewEl = document.getElementById(`${scope}-avatar-preview`);
  const nameFallback =
    scope === 'signup'
      ? els.authDisplayName.value || els.authUsername.value || 'ن'
      : els.profileDisplayName.value || state.me?.username || 'ن';

  renderAvatar(previewEl, {
    display_name: nameFallback,
    avatar_type: cfg.type,
    avatar_value: cfg.value,
    avatar_color: cfg.color
  });

  document.querySelectorAll(`[data-avatar-mode][data-scope="${scope}"]`).forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.avatarMode === cfg.type);
  });

  document.querySelectorAll(`[data-panel][data-scope="${scope}"]`).forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.panel !== cfg.type);
  });

  document.querySelectorAll(`#${scope}-color-swatches .color-swatch`).forEach((sw) => {
    sw.classList.toggle('selected', sw.dataset.color === cfg.color);
  });

  document.querySelectorAll(`#${scope}-preset-grid .preset-item`).forEach((item) => {
    item.classList.toggle('selected', item.dataset.preset === cfg.value);
  });
}

/* ================= AUTH FLOW ================= */
function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === 'signup';
  els.tabLogin.classList.toggle('active', !isSignup);
  els.tabSignup.classList.toggle('active', isSignup);
  els.signupExtra.classList.toggle('hidden', !isSignup);
  els.authSubmitBtn.textContent = isSignup ? 'ساخت حساب و ورود' : 'ورود به نبض چت';
  els.authPassword.autocomplete = isSignup ? 'new-password' : 'current-password';
  els.authError.classList.add('hidden');
  if (isSignup) updateAvatarPickerUI('signup');
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  els.authError.classList.add('hidden');

  if (!state.supabase) {
    els.authError.textContent = 'تنظیمات Supabase در فایل js/config.js تکمیل نشده است.';
    els.authError.classList.remove('hidden');
    return;
  }

  const username = els.authUsername.value.trim();
  const displayName = els.authDisplayName.value.trim();
  const password = els.authPassword.value;

  els.authSubmitBtn.disabled = true;
  try {
    let profile;
    if (state.authMode === 'signup') {
      profile = await signUpUser(state.supabase, {
        username,
        displayName,
        password,
        avatar: state.signupAvatar
      });
      showToast('حساب شما با موفقیت ساخته شد!', 'success');
    } else {
      profile = await signInUser(state.supabase, { username, password });
    }
    await enterApp(profile);
  } catch (err) {
    els.authError.textContent = err.message || translateError(err);
    els.authError.classList.remove('hidden');
  } finally {
    els.authSubmitBtn.disabled = false;
  }
}

/* ================= ENTER / EXIT APP ================= */
async function enterApp(profile) {
  state.me = profile;
  els.authView.classList.add('hidden');
  els.appView.classList.remove('hidden');

  renderMeHeader();
  updateNotifButtonUI();

  state.callManager = new CallManager({
    supabase: state.supabase,
    getMyProfile: () => state.me,
    getPeerById: (id) => state.contacts.find((c) => c.peer.id === id)?.peer || null,
    onToast: showToast
  });

  await reloadAllSidebarData();
  setupRealtime();
}

function renderMeHeader() {
  if (!state.me) return;
  renderAvatar(els.meAvatar, state.me);
  els.meDisplayName.textContent = state.me.display_name || state.me.username;
  els.meUsername.textContent = `@${state.me.username}`;
}

async function handleLogout() {
  try {
    cancelVoiceRecording();
    state.callManager?.endCall(true);
    teardownRealtime();
    await signOutUser(state.supabase, state.me?.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
  state.me = null;
  state.contacts = [];
  state.groups = [];
  state.incomingRequests = [];
  state.outgoingRequests = [];
  state.savedLastMessage = null;
  state.activeChat = null;
  state.messages = [];
  state.onlineUserIds.clear();

  els.appView.classList.add('hidden');
  els.appView.classList.remove('mobile-chat-open');
  els.chatActiveView.classList.add('hidden');
  els.chatEmptyState.classList.remove('hidden');
  els.authView.classList.remove('hidden');
  els.authPassword.value = '';
}

/* ================= SIDEBAR DATA (CONTACTS, GROUPS, REQUESTS, SAVED) ================= */
async function reloadAllSidebarData() {
  if (!state.me) return;
  try {
    const [contactData, groups] = await Promise.all([
      fetchContactsAndRequests(state.supabase, state.me.id),
      fetchMyGroups(state.supabase, state.me.id)
    ]);

    state.contacts = contactData.accepted;
    state.incomingRequests = contactData.incoming;
    state.outgoingRequests = contactData.outgoing;
    state.savedLastMessage = contactData.savedLastMessage;
    state.groups = groups;

    if (state.activeChat?.type === 'direct') {
      const updated = state.contacts.find((c) => c.peer.id === state.activeChat.id);
      if (updated) {
        state.activeChat.contact = updated;
        renderChatHeader();
      } else {
        closeActiveChat();
      }
    } else if (state.activeChat?.type === 'group') {
      const updated = state.groups.find((g) => g.id === state.activeChat.id);
      if (updated) {
        state.activeChat.group = updated;
        renderChatHeader();
      } else {
        closeActiveChat();
      }
    }

    renderSidebar();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderSidebar() {
  els.contactsCountBadge.textContent = String(state.contacts.length);
  els.contactsCountBadge.classList.toggle('hidden', state.contacts.length === 0);

  els.groupsCountBadge.textContent = String(state.groups.length);
  els.groupsCountBadge.classList.toggle('hidden', state.groups.length === 0);

  els.requestsCountBadge.textContent = String(state.incomingRequests.length);
  els.requestsCountBadge.classList.toggle('hidden', state.incomingRequests.length === 0);

  renderContactsList();
  renderGroupsList();
  renderRequestsList();
}

function renderContactsList() {
  const filter = els.contactsFilterInput.value.trim().toLowerCase();
  els.contactsList.innerHTML = '';

  // Pinned Saved Messages Entry
  if (!filter || 'پیام‌های ذخیره‌شده'.includes(filter) || 'saved'.includes(filter)) {
    const savedBtn = document.createElement('button');
    savedBtn.type = 'button';
    savedBtn.className = 'contact-item saved-item';
    if (state.activeChat?.type === 'saved') savedBtn.classList.add('active');

    const av = document.createElement('div');
    av.className = 'avatar avatar-md';
    av.style.background = 'linear-gradient(135deg, #06b6d4, #6366f1)';
    av.textContent = '🔖';

    const body = document.createElement('div');
    body.className = 'contact-body';
    const top = document.createElement('div');
    top.className = 'contact-top-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'contact-name';
    nameEl.textContent = 'پیام‌های ذخیره‌شده';
    const timeEl = document.createElement('span');
    timeEl.className = 'contact-time';
    timeEl.textContent = state.savedLastMessage ? formatTimeFa(state.savedLastMessage.created_at) : '';
    top.append(nameEl, timeEl);

    const bottom = document.createElement('div');
    bottom.className = 'contact-bottom-row';
    const prev = document.createElement('span');
    prev.className = 'contact-preview';
    prev.textContent = state.savedLastMessage
      ? messagePreviewText(state.savedLastMessage)
      : 'یادداشت‌ها، عکس‌ها و فایل‌های شخصی شما';
    bottom.appendChild(prev);

    body.append(top, bottom);
    savedBtn.append(av, body);
    savedBtn.addEventListener('click', () => openSavedChat());
    els.contactsList.appendChild(savedBtn);
  }

  const filtered = state.contacts.filter((item) => {
    if (!filter) return true;
    return (
      item.peer.username.toLowerCase().includes(filter) ||
      (item.peer.display_name || '').toLowerCase().includes(filter)
    );
  });

  if (filtered.length === 0 && state.contacts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = 'هنوز مخاطبی اضافه نکرده‌اید. روی دکمه افزودن مخاطب کلیک کنید.';
    els.contactsList.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-item';
    if (state.activeChat?.type === 'direct' && state.activeChat.id === item.peer.id) {
      btn.classList.add('active');
    }

    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'avatar-status-wrap';
    const avatarEl = document.createElement('div');
    avatarEl.className = 'avatar avatar-md';
    renderAvatar(avatarEl, item.peer);
    const dot = document.createElement('span');
    dot.className = `status-dot ${isPeerOnline(item.peer) ? 'online' : 'offline'}`;
    avatarWrap.append(avatarEl, dot);

    const body = document.createElement('div');
    body.className = 'contact-body';
    const topRow = document.createElement('div');
    topRow.className = 'contact-top-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'contact-name';
    nameEl.textContent = item.peer.display_name || item.peer.username;
    const timeEl = document.createElement('span');
    timeEl.className = 'contact-time';
    timeEl.textContent = item.lastMessage ? formatTimeFa(item.lastMessage.created_at) : '';
    topRow.append(nameEl, timeEl);

    const bottomRow = document.createElement('div');
    bottomRow.className = 'contact-bottom-row';
    const previewEl = document.createElement('span');
    previewEl.className = 'contact-preview';
    previewEl.textContent = item.lastMessage
      ? messagePreviewText(item.lastMessage)
      : `@${item.peer.username}`;
    bottomRow.appendChild(previewEl);

    if (item.unreadCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-accent';
      badge.textContent = String(item.unreadCount);
      bottomRow.appendChild(badge);
    }

    body.append(topRow, bottomRow);
    btn.append(avatarWrap, body);
    btn.addEventListener('click', () => openDirectChat(item));
    els.contactsList.appendChild(btn);
  });
}

function renderGroupsList() {
  const filter = els.contactsFilterInput.value.trim().toLowerCase();
  const filtered = state.groups.filter((g) => !filter || g.name.toLowerCase().includes(filter));
  els.groupsList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent =
      state.groups.length === 0
        ? 'هنوز عضو گروه خصوصی نیستید. از دکمه بالای سایدبار گروه جدید بسازید.'
        : 'گروهی با این نام پیدا نشد.';
    els.groupsList.appendChild(empty);
    return;
  }

  filtered.forEach((group) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-item';
    if (state.activeChat?.type === 'group' && state.activeChat.id === group.id) {
      btn.classList.add('active');
    }

    const av = document.createElement('div');
    av.className = 'avatar avatar-md';
    av.style.background = group.avatar_color || AVATAR_COLORS[0];
    av.textContent = group.name.slice(0, 2);

    const body = document.createElement('div');
    body.className = 'contact-body';
    const top = document.createElement('div');
    top.className = 'contact-top-row';
    const nameEl = document.createElement('span');
    nameEl.className = 'contact-name';
    nameEl.textContent = group.name;
    const timeEl = document.createElement('span');
    timeEl.className = 'contact-time';
    timeEl.textContent = group.lastMessage ? formatTimeFa(group.lastMessage.created_at) : '';
    top.append(nameEl, timeEl);

    const bottom = document.createElement('div');
    bottom.className = 'contact-bottom-row';
    const prev = document.createElement('span');
    prev.className = 'contact-preview';
    prev.textContent = group.lastMessage
      ? messagePreviewText(group.lastMessage)
      : `${group.members.length} عضو`;
    bottom.appendChild(prev);

    body.append(top, bottom);
    btn.append(av, body);
    btn.addEventListener('click', () => openGroupChat(group));
    els.groupsList.appendChild(btn);
  });
}

function renderRequestsList() {
  els.requestsList.innerHTML = '';

  if (state.incomingRequests.length === 0 && state.outgoingRequests.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = 'درخواست اتصالی در انتظار نیست.';
    els.requestsList.appendChild(empty);
    return;
  }

  state.incomingRequests.forEach((req) => {
    const card = document.createElement('div');
    card.className = 'request-card';

    const top = document.createElement('div');
    top.className = 'request-card-top';
    const av = document.createElement('div');
    av.className = 'avatar avatar-sm';
    renderAvatar(av, req.peer);

    const info = document.createElement('div');
    info.className = 'me-meta';
    const n = document.createElement('span');
    n.className = 'me-name';
    n.textContent = req.peer.display_name || req.peer.username;
    const h = document.createElement('span');
    h.className = 'me-handle';
    h.textContent = `@${req.peer.username} • درخواست ورودی`;
    info.append(n, h);
    top.append(av, info);

    const actions = document.createElement('div');
    actions.className = 'request-actions';

    const acceptBtn = document.createElement('button');
    acceptBtn.type = 'button';
    acceptBtn.className = 'btn btn-primary btn-sm';
    acceptBtn.textContent = 'پذیرفتن';
    acceptBtn.addEventListener('click', async () => {
      try {
        await acceptContactRequest(state.supabase, req.contactRowId);
        showToast(`${req.peer.display_name || req.peer.username} به مخاطبین اضافه شد.`, 'success');
        await reloadAllSidebarData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const rejectBtn = document.createElement('button');
    rejectBtn.type = 'button';
    rejectBtn.className = 'btn btn-secondary btn-sm';
    rejectBtn.textContent = 'رد';
    rejectBtn.addEventListener('click', async () => {
      try {
        await removeContactOrRequest(state.supabase, req.contactRowId);
        showToast('درخواست رد شد.', 'info');
        await reloadAllSidebarData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    actions.append(acceptBtn, rejectBtn);
    card.append(top, actions);
    els.requestsList.appendChild(card);
  });

  state.outgoingRequests.forEach((req) => {
    const card = document.createElement('div');
    card.className = 'request-card';
    const top = document.createElement('div');
    top.className = 'request-card-top';
    const av = document.createElement('div');
    av.className = 'avatar avatar-sm';
    renderAvatar(av, req.peer);
    const info = document.createElement('div');
    info.className = 'me-meta';
    const n = document.createElement('span');
    n.className = 'me-name';
    n.textContent = req.peer.display_name || req.peer.username;
    const h = document.createElement('span');
    h.className = 'me-handle';
    h.textContent = `@${req.peer.username} • در انتظار تأیید`;
    info.append(n, h);
    top.append(av, info);

    const actions = document.createElement('div');
    actions.className = 'request-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary btn-sm';
    cancelBtn.textContent = 'لغو درخواست';
    cancelBtn.addEventListener('click', async () => {
      try {
        await removeContactOrRequest(state.supabase, req.contactRowId);
        showToast('درخواست لغو شد.', 'info');
        await reloadAllSidebarData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    actions.appendChild(cancelBtn);
    card.append(top, actions);
    els.requestsList.appendChild(card);
  });
}

async function handleSearchContact(e) {
  e.preventDefault();
  const query = els.searchContactInput.value.trim();
  els.searchContactResult.innerHTML = '';

  if (query.toLowerCase() === state.me?.username.toLowerCase()) {
    els.searchContactResult.innerHTML = '<p class="helper-text">این نام کاربری خود شماست!</p>';
    return;
  }

  try {
    const found = await searchExactUsername(state.supabase, query);
    if (!found) {
      els.searchContactResult.innerHTML = '<p class="helper-text">کاربری با این نام کاربری دقیق پیدا نشد.</p>';
      return;
    }

    const alreadyContact = state.contacts.some((c) => c.peer.id === found.id);
    const alreadyPending =
      state.incomingRequests.some((r) => r.peer.id === found.id) ||
      state.outgoingRequests.some((r) => r.peer.id === found.id);

    const card = document.createElement('div');
    card.className = 'found-user-card';
    const info = document.createElement('div');
    info.className = 'found-user-info';
    const av = document.createElement('div');
    av.className = 'avatar avatar-sm';
    renderAvatar(av, found);

    const text = document.createElement('div');
    text.className = 'me-meta';
    const nameEl = document.createElement('span');
    nameEl.className = 'me-name';
    nameEl.textContent = found.display_name || found.username;
    const handleEl = document.createElement('span');
    handleEl.className = 'me-handle';
    handleEl.textContent = `@${found.username}`;
    text.append(nameEl, handleEl);
    info.append(av, text);

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'btn btn-primary btn-sm';
    if (alreadyContact) {
      actionBtn.textContent = 'در مخاطبین است';
      actionBtn.disabled = true;
    } else if (alreadyPending) {
      actionBtn.textContent = 'درخواست ثبت شده';
      actionBtn.disabled = true;
    } else {
      actionBtn.textContent = 'ارسال درخواست';
      actionBtn.addEventListener('click', async () => {
        actionBtn.disabled = true;
        try {
          await sendContactRequest(state.supabase, state.me.id, found.id);
          showToast('درخواست اتصال با موفقیت ارسال شد.', 'success');
          actionBtn.textContent = 'ارسال شد';
          await reloadAllSidebarData();
        } catch (err) {
          showToast(err.message, 'error');
          actionBtn.disabled = false;
        }
      });
    }

    card.append(info, actionBtn);
    els.searchContactResult.appendChild(card);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ================= PRIVATE GROUP MODALS ================= */
function openCreateGroupModal() {
  els.groupNameInput.value = '';
  els.groupMemberPicker.innerHTML = '';

  if (state.contacts.length === 0) {
    const p = document.createElement('p');
    p.className = 'helper-text';
    p.textContent = 'برای افزودن اعضا ابتدا حداقل یک مخاطب داشته باشید (یا گروه را خالی بسازید).';
    els.groupMemberPicker.appendChild(p);
  } else {
    state.contacts.forEach((c) => {
      const row = document.createElement('div');
      row.className = 'member-row';
      const label = document.createElement('label');
      label.className = 'member-check-label';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = c.peer.id;
      const av = document.createElement('div');
      av.className = 'avatar avatar-sm';
      renderAvatar(av, c.peer);
      const span = document.createElement('span');
      span.textContent = `${c.peer.display_name || c.peer.username} (@${c.peer.username})`;
      label.append(cb, av, span);
      row.appendChild(label);
      els.groupMemberPicker.appendChild(row);
    });
  }

  openModal(els.createGroupModal);
  els.groupNameInput.focus();
}

async function handleCreateGroupSubmit(e) {
  e.preventDefault();
  const name = els.groupNameInput.value.trim();
  const selectedIds = Array.from(
    els.groupMemberPicker.querySelectorAll('input[type="checkbox"]:checked')
  ).map((cb) => cb.value);

  els.createGroupSubmitBtn.disabled = true;
  try {
    const grp = await createPrivateGroup(state.supabase, state.me.id, name, selectedIds);
    closeModal(els.createGroupModal);
    showToast(`گروه «${grp.name}» ساخته شد.`, 'success');
    await reloadAllSidebarData();
    const created = state.groups.find((g) => g.id === grp.id);
    if (created) openGroupChat(created);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    els.createGroupSubmitBtn.disabled = false;
  }
}

function openGroupInfoModal() {
  if (state.activeChat?.type !== 'group') return;
  const group = state.activeChat.group;
  const isAdmin = group.myRole === 'admin' || group.created_by === state.me.id;

  els.groupMembersList.innerHTML = '';
  group.members.forEach((m) => {
    const row = document.createElement('div');
    row.className = 'member-row';
    const info = document.createElement('div');
    info.className = 'found-user-info';
    const av = document.createElement('div');
    av.className = 'avatar avatar-sm';
    renderAvatar(av, m.profile);
    const meta = document.createElement('div');
    meta.className = 'me-meta';
    const nameEl = document.createElement('span');
    nameEl.className = 'me-name';
    nameEl.textContent =
      (m.profile.display_name || m.profile.username) + (m.role === 'admin' ? ' (مدیر)' : '');
    const handleEl = document.createElement('span');
    handleEl.className = 'me-handle';
    handleEl.textContent = `@${m.profile.username}`;
    meta.append(nameEl, handleEl);
    info.append(av, meta);
    row.appendChild(info);

    if (isAdmin && m.profile.id !== state.me.id) {
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'btn btn-secondary btn-sm';
      kickBtn.textContent = 'حذف';
      kickBtn.addEventListener('click', async () => {
        try {
          await removeMemberFromGroup(state.supabase, group.id, m.profile.id);
          showToast('عضو از گروه حذف شد.', 'info');
          await reloadAllSidebarData();
          openGroupInfoModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      row.appendChild(kickBtn);
    }

    els.groupMembersList.appendChild(row);
  });

  // Addable accepted contacts (for admin)
  const memberIdSet = new Set(group.members.map((m) => m.profile.id));
  const addable = state.contacts.filter((c) => !memberIdSet.has(c.peer.id));
  els.groupAddableContacts.innerHTML = '';

  if (isAdmin && addable.length > 0) {
    els.groupAddMemberSection.classList.remove('hidden');
    addable.forEach((c) => {
      const row = document.createElement('div');
      row.className = 'member-row';
      const info = document.createElement('div');
      info.className = 'found-user-info';
      const av = document.createElement('div');
      av.className = 'avatar avatar-sm';
      renderAvatar(av, c.peer);
      const span = document.createElement('span');
      span.textContent = c.peer.display_name || c.peer.username;
      info.append(av, span);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn-primary btn-sm';
      addBtn.textContent = 'افزودن';
      addBtn.addEventListener('click', async () => {
        try {
          await addMemberToGroup(state.supabase, group.id, c.peer.id);
          showToast(`${c.peer.display_name || c.peer.username} به گروه اضافه شد.`, 'success');
          await reloadAllSidebarData();
          openGroupInfoModal();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      row.append(info, addBtn);
      els.groupAddableContacts.appendChild(row);
    });
  } else {
    els.groupAddMemberSection.classList.add('hidden');
  }

  els.deleteGroupBtn.classList.toggle('hidden', !isAdmin);
  openModal(els.groupInfoModal);
}

/* ================= CHAT OPEN / HEADER / MESSAGES ================= */
async function openDirectChat(contactItem) {
  clearComposerContext();
  state.activeChat = { type: 'direct', id: contactItem.peer.id, contact: contactItem };
  showActiveChatShell();
  await loadMessages();
  await markMessagesRead(contactItem.peer.id);
}

async function openSavedChat() {
  clearComposerContext();
  state.activeChat = { type: 'saved', id: state.me.id };
  showActiveChatShell();
  await loadMessages();
}

async function openGroupChat(group) {
  clearComposerContext();
  state.activeChat = { type: 'group', id: group.id, group };
  showActiveChatShell();
  await loadMessages();
}

function showActiveChatShell() {
  els.chatEmptyState.classList.add('hidden');
  els.chatActiveView.classList.remove('hidden');
  els.appView.classList.add('mobile-chat-open');
  hideTypingIndicator();
  renderChatHeader();
  renderSidebar();
}

function closeActiveChat() {
  clearComposerContext();
  cancelVoiceRecording();
  state.activeChat = null;
  state.messages = [];
  els.chatActiveView.classList.add('hidden');
  els.chatEmptyState.classList.remove('hidden');
  els.appView.classList.remove('mobile-chat-open');
}

function renderChatHeader() {
  if (!state.activeChat) return;
  const { type } = state.activeChat;

  els.audioCallBtn.classList.toggle('hidden', type !== 'direct');
  els.videoCallBtn.classList.toggle('hidden', type !== 'direct');
  els.removeContactBtn.classList.toggle('hidden', type !== 'direct');
  els.groupInfoBtn.classList.toggle('hidden', type !== 'group');
  els.chatPeerDot.classList.toggle('hidden', type !== 'direct');

  if (type === 'saved') {
    els.chatPeerAvatar.innerHTML = '';
    els.chatPeerAvatar.style.background = 'linear-gradient(135deg, #06b6d4, #6366f1)';
    els.chatPeerAvatar.textContent = '🔖';
    els.chatPeerName.textContent = 'پیام‌های ذخیره‌شده';
    els.chatPeerStatus.className = 'peer-status';
    els.chatPeerStatus.textContent = 'فضای خصوصی یادداشت‌ها و فایل‌های شما';
    return;
  }

  if (type === 'group') {
    const g = state.activeChat.group;
    els.chatPeerAvatar.innerHTML = '';
    els.chatPeerAvatar.style.background = g.avatar_color || AVATAR_COLORS[0];
    els.chatPeerAvatar.textContent = g.name.slice(0, 2);
    els.chatPeerName.textContent = g.name;
    els.chatPeerStatus.className = 'peer-status';
    els.chatPeerStatus.textContent = `${g.members.length} عضو • گروه خصوصی`;
    return;
  }

  const peer = state.activeChat.contact.peer;
  renderAvatar(els.chatPeerAvatar, peer);
  els.chatPeerName.textContent = peer.display_name || peer.username;
  const online = isPeerOnline(peer);
  els.chatPeerDot.className = `status-dot ${online ? 'online' : 'offline'}`;
  els.chatPeerStatus.className = `peer-status ${online ? 'online' : ''}`;
  els.chatPeerStatus.textContent = online ? 'آنلاین' : 'آفلاین';
}

function getSenderDisplayName(senderId) {
  if (senderId === state.me?.id) return 'شما';
  if (state.activeChat?.type === 'direct') {
    const p = state.activeChat.contact.peer;
    return p.display_name || p.username;
  }
  if (state.activeChat?.type === 'group') {
    const member = state.activeChat.group.members.find((m) => m.profile.id === senderId);
    if (member) return member.profile.display_name || member.profile.username;
  }
  const c = state.contacts.find((x) => x.peer.id === senderId);
  return c ? c.peer.display_name || c.peer.username : 'کاربر';
}

async function loadMessages() {
  if (!state.activeChat || !state.me) return;
  els.messagesContainer.innerHTML = '';
  try {
    let query = state.supabase.from('messages').select('*');
    if (state.activeChat.type === 'group') {
      query = query.eq('group_id', state.activeChat.id);
    } else if (state.activeChat.type === 'saved') {
      query = query.is('group_id', null).eq('sender_id', state.me.id).eq('receiver_id', state.me.id);
    } else {
      const myId = state.me.id;
      const peerId = state.activeChat.id;
      query = query
        .is('group_id', null)
        .or(
          `and(sender_id.eq.${myId},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${myId})`
        );
    }

    const { data, error } = await query.order('created_at', { ascending: true }).limit(250);
    if (error) throw new Error(translateError(error));
    state.messages = data || [];
    renderMessages();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderMessages() {
  els.messagesContainer.innerHTML = '';

  if (state.messages.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent =
      state.activeChat?.type === 'saved'
        ? 'یادداشت، لینک، تصویر یا پیام صوتی خود را اینجا ذخیره کنید.'
        : 'هنوز پیامی رد و بدل نشده است. اولین پیام را ارسال کنید!';
    els.messagesContainer.appendChild(empty);
    return;
  }

  const msgById = new Map(state.messages.map((m) => [m.id, m]));
  let lastDateLabel = '';

  for (const msg of state.messages) {
    const dateLabel = formatDateFa(msg.created_at);
    if (dateLabel !== lastDateLabel) {
      lastDateLabel = dateLabel;
      const divider = document.createElement('div');
      divider.className = 'date-divider';
      divider.textContent = dateLabel;
      els.messagesContainer.appendChild(divider);
    }

    const isMe = msg.sender_id === state.me.id;
    const row = document.createElement('div');
    row.className = `msg-row ${isMe ? 'me' : 'peer'}`;
    row.dataset.msgId = msg.id;

    if (state.activeChat?.type === 'group' && !isMe) {
      const senderLabel = document.createElement('span');
      senderLabel.className = 'msg-sender-label';
      senderLabel.textContent = getSenderDisplayName(msg.sender_id);
      row.appendChild(senderLabel);
    }

    const bubble = document.createElement('div');
    bubble.className = `msg-bubble ${msg.is_deleted ? 'deleted' : ''}`;

    if (msg.is_deleted) {
      bubble.textContent = 'این پیام حذف شده است';
    } else {
      // Reply Quote
      if (msg.reply_to_id) {
        const quoted = msgById.get(msg.reply_to_id);
        if (quoted) {
          const quoteBox = document.createElement('div');
          quoteBox.className = 'msg-reply-quote';
          const qAuthor = document.createElement('strong');
          qAuthor.textContent = getSenderDisplayName(quoted.sender_id);
          const qText = document.createElement('span');
          qText.textContent = messagePreviewText(quoted);
          quoteBox.append(qAuthor, qText);
          quoteBox.addEventListener('click', () => {
            const target = els.messagesContainer.querySelector(`[data-msg-id="${quoted.id}"]`);
            target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
          bubble.appendChild(quoteBox);
        }
      }

      // Media content
      if (msg.message_type === 'image' && msg.media_url) {
        const img = document.createElement('img');
        img.className = 'msg-image';
        img.src = msg.media_url;
        img.alt = msg.media_name || 'تصویر';
        img.loading = 'lazy';
        img.addEventListener('click', () => {
          els.lightboxImg.src = msg.media_url;
          openModal(els.imageLightbox);
        });
        bubble.appendChild(img);
      } else if (msg.message_type === 'voice' && msg.media_url) {
        const audio = document.createElement('audio');
        audio.className = 'msg-audio';
        audio.controls = true;
        audio.preload = 'metadata';
        audio.src = msg.media_url;
        bubble.appendChild(audio);
      } else if (msg.message_type === 'file' && msg.media_url) {
        const link = document.createElement('a');
        link.className = 'msg-file-card';
        link.href = msg.media_url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.download = msg.media_name || 'file';

        const icon = document.createElement('span');
        icon.className = 'msg-file-icon';
        icon.textContent = '📎';

        const fMeta = document.createElement('div');
        fMeta.className = 'msg-file-meta';
        const fName = document.createElement('span');
        fName.className = 'msg-file-name';
        fName.textContent = msg.media_name || 'دانلود فایل';
        const fSize = document.createElement('span');
        fSize.className = 'msg-file-size';
        fSize.textContent = formatBytes(msg.media_size);
        fMeta.append(fName, fSize);
        link.append(icon, fMeta);
        bubble.appendChild(link);
      }

      if (msg.content) {
        const textNode = document.createElement('div');
        textNode.textContent = msg.content;
        bubble.appendChild(textNode);
      }
    }

    row.appendChild(bubble);

    // Reactions
    const reactionsObj = msg.reactions && typeof msg.reactions === 'object' ? msg.reactions : {};
    const reactionEntries = Object.entries(reactionsObj).filter(([, users]) => Array.isArray(users) && users.length > 0);
    if (!msg.is_deleted && reactionEntries.length > 0) {
      const reactRow = document.createElement('div');
      reactRow.className = 'msg-reactions';
      reactionEntries.forEach(([emoji, users]) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `reaction-chip ${users.includes(state.me.id) ? 'mine' : ''}`;
        chip.textContent = `${emoji} ${users.length}`;
        chip.addEventListener('click', () => handleToggleReaction(msg.id, emoji));
        reactRow.appendChild(chip);
      });
      row.appendChild(reactRow);
    }

    // Hover Actions (Reply / Edit / Delete / Quick Reactions)
    if (!msg.is_deleted) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      QUICK_REACTIONS.forEach((emoji) => {
        const rBtn = document.createElement('button');
        rBtn.type = 'button';
        rBtn.className = 'msg-act-btn';
        rBtn.textContent = emoji;
        rBtn.addEventListener('click', () => handleToggleReaction(msg.id, emoji));
        actions.appendChild(rBtn);
      });

      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'msg-act-btn';
      replyBtn.textContent = 'پاسخ';
      replyBtn.addEventListener('click', () => startReply(msg));
      actions.appendChild(replyBtn);

      if (isMe && msg.message_type === 'text') {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'msg-act-btn';
        editBtn.textContent = 'ویرایش';
        editBtn.addEventListener('click', () => startEdit(msg));
        actions.appendChild(editBtn);
      }

      if (isMe) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'msg-act-btn danger';
        delBtn.textContent = 'حذف';
        delBtn.addEventListener('click', () => handleDeleteMessage(msg.id));
        actions.appendChild(delBtn);
      }

      row.appendChild(actions);
    }

    // Meta (Time, Edited, Read Check)
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatTimeFa(msg.created_at);
    meta.appendChild(timeSpan);

    if (msg.edited_at && !msg.is_deleted) {
      const edSpan = document.createElement('span');
      edSpan.textContent = 'ویرایش‌شده';
      meta.appendChild(edSpan);
    }

    if (isMe && state.activeChat?.type === 'direct') {
      const checkSpan = document.createElement('span');
      checkSpan.textContent = msg.is_read ? '✓✓' : '✓';
      meta.appendChild(checkSpan);
    }

    row.appendChild(meta);
    els.messagesContainer.appendChild(row);
  }

  els.messagesContainer.scrollTop = els.messagesContainer.scrollHeight;
}

/* ================= REPLY / EDIT / DELETE / REACTIONS ================= */
function startReply(msg) {
  state.editingMessage = null;
  state.replyToMessage = msg;
  els.composerContextTitle.textContent = `پاسخ به ${getSenderDisplayName(msg.sender_id)}`;
  els.composerContextSnippet.textContent = messagePreviewText(msg);
  els.composerContextBar.classList.remove('hidden');
  els.messageInput.focus();
}

function startEdit(msg) {
  state.replyToMessage = null;
  state.editingMessage = msg;
  els.composerContextTitle.textContent = 'ویرایش پیام';
  els.composerContextSnippet.textContent = msg.content;
  els.composerContextBar.classList.remove('hidden');
  els.messageInput.value = msg.content;
  els.messageInput.focus();
}

function clearComposerContext() {
  state.replyToMessage = null;
  state.editingMessage = null;
  els.composerContextBar.classList.add('hidden');
}

async function handleDeleteMessage(msgId) {
  try {
    const { data, error } = await state.supabase
      .from('messages')
      .update({
        is_deleted: true,
        content: '',
        media_url: null,
        media_name: null,
        reactions: {}
      })
      .eq('id', msgId)
      .eq('sender_id', state.me.id)
      .select()
      .single();

    if (error) throw new Error(translateError(error));
    if (data) {
      const idx = state.messages.findIndex((m) => m.id === msgId);
      if (idx !== -1) state.messages[idx] = data;
      renderMessages();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleToggleReaction(msgId, emoji) {
  try {
    const { data, error } = await state.supabase.rpc('toggle_message_reaction', {
      p_message_id: msgId,
      p_emoji: emoji
    });
    if (error) throw new Error(translateError(error));
    const idx = state.messages.findIndex((m) => m.id === msgId);
    if (idx !== -1 && data) {
      state.messages[idx] = { ...state.messages[idx], reactions: data };
      renderMessages();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ================= SEND TEXT / MEDIA / VOICE ================= */
async function markMessagesRead(peerId) {
  if (!state.me || !peerId) return;
  try {
    await state.supabase
      .from('messages')
      .update({ is_read: true })
      .is('group_id', null)
      .eq('sender_id', peerId)
      .eq('receiver_id', state.me.id)
      .eq('is_read', false);

    const item = state.contacts.find((c) => c.peer.id === peerId);
    if (item && item.unreadCount > 0) {
      item.unreadCount = 0;
      renderContactsList();
    }
  } catch {
    // Non-blocking
  }
}

async function insertMessagePayload(payload) {
  if (!state.activeChat || !state.me) return null;
  const base = {
    sender_id: state.me.id,
    receiver_id:
      state.activeChat.type === 'group'
        ? null
        : state.activeChat.type === 'saved'
          ? state.me.id
          : state.activeChat.id,
    group_id: state.activeChat.type === 'group' ? state.activeChat.id : null,
    reply_to_id: state.replyToMessage ? state.replyToMessage.id : null,
    ...payload
  };

  const { data, error } = await state.supabase.from('messages').insert(base).select().single();
  if (error) throw new Error(translateError(error));

  clearComposerContext();
  if (data && !state.messages.some((m) => m.id === data.id)) {
    state.messages.push(data);
    renderMessages();
  }
  await reloadAllSidebarData();
  return data;
}

async function handleSendMessage(e) {
  e.preventDefault();
  if (!state.activeChat || !state.me) return;

  const content = els.messageInput.value.trim();
  if (!content) return;

  if (!navigator.onLine) {
    showToast('اتصال اینترنت قطع است. پیام ارسال نشد.', 'error');
    return;
  }

  // Edit mode
  if (state.editingMessage) {
    const editId = state.editingMessage.id;
    els.messageInput.value = '';
    els.messageInput.style.height = 'auto';
    try {
      const { data, error } = await state.supabase
        .from('messages')
        .update({ content, edited_at: new Date().toISOString() })
        .eq('id', editId)
        .eq('sender_id', state.me.id)
        .select()
        .single();
      if (error) throw new Error(translateError(error));
      clearComposerContext();
      const idx = state.messages.findIndex((m) => m.id === editId);
      if (idx !== -1 && data) state.messages[idx] = data;
      renderMessages();
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  els.messageInput.value = '';
  els.messageInput.style.height = 'auto';
  broadcastTyping(false);

  try {
    await insertMessagePayload({ content, message_type: 'text' });
  } catch (err) {
    els.messageInput.value = content;
    showToast(err.message, 'error');
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('خطا در خواندن فایل.'));
    reader.readAsDataURL(blob);
  });
}

async function uploadMediaBlob(blob, fileName, contentType) {
  const safeExt = (fileName.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
  const path = `${state.me.id}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;

  const { error } = await state.supabase.storage
    .from('chat-media')
    .upload(path, blob, { contentType: contentType || 'application/octet-stream', upsert: false });

  if (!error) {
    const { data } = state.supabase.storage.from('chat-media').getPublicUrl(path);
    if (data?.publicUrl) return data.publicUrl;
  }

  // Graceful fallback for small images/voice notes if Storage bucket isn't configured yet
  if (blob.size <= 750 * 1024 && (contentType.startsWith('image/') || contentType.startsWith('audio/'))) {
    return await blobToDataUrl(blob);
  }

  throw new Error('آپلود فایل ناموفق بود. لطفاً از اجرای اسکریپت باکت chat-media در Supabase مطمئن شوید.');
}

async function handleFileSelected(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !state.activeChat) return;

  if (file.size > 10 * 1024 * 1024) {
    showToast('حداکثر حجم مجاز برای ارسال فایل ۱۰ مگابایت است.', 'error');
    return;
  }

  showToast('در حال آپلود فایل...', 'info');
  try {
    const isImage = file.type.startsWith('image/');
    const mediaUrl = await uploadMediaBlob(file, file.name, file.type);
    await insertMessagePayload({
      content: '',
      message_type: isImage ? 'image' : 'file',
      media_url: mediaUrl,
      media_name: file.name,
      media_size: file.size
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ================= VOICE NOTE RECORDER ================= */
async function startVoiceRecording() {
  if (!state.activeChat) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showToast('مرورگر شما از ضبط پیام صوتی پشتیبانی نمی‌کند.', 'error');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.voiceChunks = [];
    state.voiceCancelled = false;

    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    state.mediaRecorder = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.voiceChunks.push(ev.data);
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      stopVoiceTimer();
      els.voiceRecordingBar.classList.add('hidden');

      if (state.voiceCancelled || state.voiceChunks.length === 0) return;
      const type = recorder.mimeType || 'audio/webm';
      const blob = new Blob(state.voiceChunks, { type });
      const ext = type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm';

      showToast('در حال ارسال پیام صوتی...', 'info');
      try {
        const mediaUrl = await uploadMediaBlob(blob, `voice.${ext}`, type);
        await insertMessagePayload({
          content: '',
          message_type: 'voice',
          media_url: mediaUrl,
          media_name: `پیام صوتی.${ext}`,
          media_size: blob.size
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    recorder.start();
    state.voiceStartAt = Date.now();
    els.voiceRecTimer.textContent = '00:00';
    els.voiceRecordingBar.classList.remove('hidden');
    state.voiceTimerInterval = setInterval(() => {
      const sec = Math.floor((Date.now() - state.voiceStartAt) / 1000);
      els.voiceRecTimer.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    }, 500);
  } catch {
    showToast('دسترسی به میکروفون رد شد یا میکروفونی یافت نشد.', 'error');
  }
}

function stopVoiceTimer() {
  if (state.voiceTimerInterval) {
    clearInterval(state.voiceTimerInterval);
    state.voiceTimerInterval = null;
  }
}

function cancelVoiceRecording() {
  state.voiceCancelled = true;
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
  stopVoiceTimer();
  els.voiceRecordingBar.classList.add('hidden');
}

function finishAndSendVoice() {
  state.voiceCancelled = false;
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
}

/* ================= TYPING INDICATOR (BROADCAST) ================= */
function broadcastTyping(isTyping) {
  const chatKey = getActiveChatKey();
  if (!chatKey || !state.typingChannel || !state.me) return;
  const now = Date.now();
  if (isTyping && now - state.lastTypingSentAt < 1800) return;
  state.lastTypingSentAt = now;

  state.typingChannel
    .send({
      type: 'broadcast',
      event: 'typing',
      payload: {
        chatKey,
        senderId: state.me.id,
        senderName: state.me.display_name || state.me.username,
        isTyping
      }
    })
    .catch(() => {});
}

function hideTypingIndicator() {
  els.typingIndicator.classList.add('hidden');
}

function handleIncomingTyping(payload) {
  if (!payload || payload.senderId === state.me?.id) return;
  const currentKey = getActiveChatKey();
  if (!currentKey || payload.chatKey !== currentKey) return;

  if (!payload.isTyping) {
    hideTypingIndicator();
    return;
  }

  els.typingIndicatorText.textContent =
    state.activeChat?.type === 'group'
      ? `${payload.senderName} در حال نوشتن...`
      : 'در حال نوشتن...';
  els.typingIndicator.classList.remove('hidden');

  clearTimeout(state.typingTimers.get(payload.senderId));
  state.typingTimers.set(
    payload.senderId,
    setTimeout(() => hideTypingIndicator(), 3200)
  );
}

/* ================= PROFILE MODAL ================= */
function openProfileModal() {
  if (!state.me) return;
  els.profileUsernameReadonly.value = `@${state.me.username}`;
  els.profileDisplayName.value = state.me.display_name || state.me.username;
  state.profileAvatar = {
    type: state.me.avatar_type || 'initials',
    value: state.me.avatar_value || '',
    color: state.me.avatar_color || AVATAR_COLORS[0]
  };
  updateAvatarPickerUI('profile');
  openModal(els.profileModal);
}

async function handleProfileSave(e) {
  e.preventDefault();
  els.saveProfileBtn.disabled = true;
  try {
    const updated = await updateMyProfile(state.supabase, state.me.id, {
      displayName: els.profileDisplayName.value,
      avatar: state.profileAvatar
    });
    state.me = updated;
    renderMeHeader();
    closeModal(els.profileModal);
    showToast('پروفایل با موفقیت ذخیره شد.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    els.saveProfileBtn.disabled = false;
  }
}

/* ================= REALTIME, PRESENCE & BROADCAST ================= */
function teardownRealtime() {
  if (state.realtimeChannel) {
    state.supabase?.removeChannel(state.realtimeChannel);
    state.realtimeChannel = null;
  }
  if (state.presenceChannel) {
    state.supabase?.removeChannel(state.presenceChannel);
    state.presenceChannel = null;
  }
  if (state.typingChannel) {
    state.supabase?.removeChannel(state.typingChannel);
    state.typingChannel = null;
  }
}

function isMessageForActiveChat(msg) {
  if (!state.activeChat || !msg) return false;
  if (state.activeChat.type === 'group') {
    return msg.group_id === state.activeChat.id;
  }
  if (state.activeChat.type === 'saved') {
    return !msg.group_id && msg.sender_id === state.me.id && msg.receiver_id === state.me.id;
  }
  const myId = state.me.id;
  const peerId = state.activeChat.id;
  return (
    !msg.group_id &&
    ((msg.sender_id === peerId && msg.receiver_id === myId) ||
      (msg.sender_id === myId && msg.receiver_id === peerId))
  );
}

function setupRealtime() {
  teardownRealtime();
  const myId = state.me.id;

  // 1. Database Realtime
  state.realtimeChannel = state.supabase
    .channel(`nabz-db-${myId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages' },
      async (payload) => {
        const msg = payload.new;
        if (!msg) return;
        const fromOther = msg.sender_id !== myId;

        if (isMessageForActiveChat(msg)) {
          if (!state.messages.some((m) => m.id === msg.id)) {
            state.messages.push(msg);
            renderMessages();
          }
          if (fromOther && state.activeChat.type === 'direct') {
            await markMessagesRead(msg.sender_id);
          }
          if (fromOther && document.hidden) {
            notifyIncomingMessage(getSenderDisplayName(msg.sender_id), messagePreviewText(msg));
          } else if (fromOther) {
            playNotificationChime();
          }
        } else if (fromOther) {
          const senderName = getSenderDisplayName(msg.sender_id);
          notifyIncomingMessage(`پیام جدید از ${senderName}`, messagePreviewText(msg));
          showToast(`پیام جدید از ${senderName}`, 'info');
        }

        await reloadAllSidebarData();
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'messages' },
      (payload) => {
        const updated = payload.new;
        if (!updated) return;
        const idx = state.messages.findIndex((m) => m.id === updated.id);
        if (idx !== -1) {
          state.messages[idx] = updated;
          renderMessages();
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'contacts' },
      async (payload) => {
        const row = payload.new || payload.old;
        if (row && (row.requester_id === myId || row.addressee_id === myId)) {
          if (payload.eventType === 'INSERT' && row.addressee_id === myId) {
            playNotificationChime();
            showToast('درخواست اتصال جدیدی دریافت کردید!', 'info');
          }
          await reloadAllSidebarData();
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'group_members' },
      async () => {
        await reloadAllSidebarData();
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'profiles' },
      (payload) => {
        const updated = payload.new;
        if (!updated) return;
        const contact = state.contacts.find((c) => c.peer.id === updated.id);
        if (contact) {
          contact.peer = { ...contact.peer, ...updated };
          renderContactsList();
          if (state.activeChat?.type === 'direct' && state.activeChat.id === updated.id) {
            state.activeChat.contact.peer = contact.peer;
            renderChatHeader();
          }
        }
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'call_signals', filter: `callee_id=eq.${myId}` },
      (payload) => {
        if (payload.new) {
          state.callManager?.handleIncomingSignal(payload.new);
        }
      }
    )
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        els.networkBannerText.textContent = 'ارتباط لحظه‌ای با سرور دچار اختلال شد. در حال تلاش مجدد...';
        els.networkBanner.classList.remove('hidden');
      } else if (status === 'SUBSCRIBED' && navigator.onLine) {
        els.networkBanner.classList.add('hidden');
      }
    });

  // 2. Presence Channel
  state.presenceChannel = state.supabase.channel('nabz-presence', {
    config: { presence: { key: myId } }
  });
  state.presenceChannel
    .on('presence', { event: 'sync' }, () => {
      const presenceState = state.presenceChannel.presenceState();
      state.onlineUserIds = new Set(Object.keys(presenceState));
      renderContactsList();
      renderChatHeader();
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await state.presenceChannel.track({ online_at: new Date().toISOString() });
        await setOnlineStatus(state.supabase, myId, true);
      }
    });

  // 3. Typing Broadcast Channel (zero DB overhead)
  state.typingChannel = state.supabase.channel('nabz-typing');
  state.typingChannel
    .on('broadcast', { event: 'typing' }, ({ payload }) => handleIncomingTyping(payload))
    .subscribe();
}

/* ================= EVENT BINDINGS & INIT ================= */
function switchSidebarTab(tab) {
  state.sidebarTab = tab;
  els.sidebarTabContacts.classList.toggle('active', tab === 'contacts');
  els.sidebarTabGroups.classList.toggle('active', tab === 'groups');
  els.sidebarTabRequests.classList.toggle('active', tab === 'requests');

  els.contactsList.classList.toggle('hidden', tab !== 'contacts');
  els.groupsList.classList.toggle('hidden', tab !== 'groups');
  els.requestsList.classList.toggle('hidden', tab !== 'requests');
  els.contactsSearchWrap.classList.toggle('hidden', tab === 'requests');
}

function bindEvents() {
  els.tabLogin.addEventListener('click', () => setAuthMode('login'));
  els.tabSignup.addEventListener('click', () => setAuthMode('signup'));
  els.authForm.addEventListener('submit', handleAuthSubmit);

  els.authUsername.addEventListener('input', () => updateAvatarPickerUI('signup'));
  els.authDisplayName.addEventListener('input', () => updateAvatarPickerUI('signup'));
  els.profileDisplayName.addEventListener('input', () => updateAvatarPickerUI('profile'));

  els.logoutBtn.addEventListener('click', handleLogout);
  els.openProfileBtn.addEventListener('click', openProfileModal);
  els.profileForm.addEventListener('submit', handleProfileSave);

  els.toggleNotifBtn.addEventListener('click', async () => {
    state.notificationsEnabled = !state.notificationsEnabled;
    localStorage.setItem('nabz_notif', state.notificationsEnabled ? 'on' : 'off');
    updateNotifButtonUI();
    if (state.notificationsEnabled && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {});
    }
    showToast(
      state.notificationsEnabled ? 'اعلان‌های صوتی و دسکتاپ فعال شد.' : 'اعلان‌ها بی‌صدا شد.',
      'info'
    );
  });

  const openAdd = () => {
    els.searchContactInput.value = '';
    els.searchContactResult.innerHTML = '';
    openModal(els.addContactModal);
    els.searchContactInput.focus();
  };
  els.openAddContactBtn.addEventListener('click', openAdd);
  els.emptyAddContactBtn.addEventListener('click', openAdd);
  els.emptySavedBtn.addEventListener('click', () => openSavedChat());
  els.searchContactForm.addEventListener('submit', handleSearchContact);

  els.openCreateGroupBtn.addEventListener('click', openCreateGroupModal);
  els.createGroupForm.addEventListener('submit', handleCreateGroupSubmit);
  els.groupInfoBtn.addEventListener('click', openGroupInfoModal);

  els.leaveGroupBtn.addEventListener('click', async () => {
    if (state.activeChat?.type !== 'group') return;
    if (!confirm('آیا می‌خواهید از این گروه خارج شوید؟')) return;
    try {
      await removeMemberFromGroup(state.supabase, state.activeChat.id, state.me.id);
      closeModal(els.groupInfoModal);
      closeActiveChat();
      showToast('از گروه خارج شدید.', 'info');
      await reloadAllSidebarData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.deleteGroupBtn.addEventListener('click', async () => {
    if (state.activeChat?.type !== 'group') return;
    if (!confirm('آیا مطمئن هستید که می‌خواهید کل گروه و پیام‌های آن را حذف کنید؟')) return;
    try {
      await deletePrivateGroup(state.supabase, state.activeChat.id);
      closeModal(els.groupInfoModal);
      closeActiveChat();
      showToast('گروه حذف شد.', 'info');
      await reloadAllSidebarData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => closeModal(document.getElementById(el.dataset.closeModal)));
  });

  els.sidebarTabContacts.addEventListener('click', () => switchSidebarTab('contacts'));
  els.sidebarTabGroups.addEventListener('click', () => switchSidebarTab('groups'));
  els.sidebarTabRequests.addEventListener('click', () => switchSidebarTab('requests'));

  els.contactsFilterInput.addEventListener('input', () => {
    renderContactsList();
    renderGroupsList();
  });

  els.mobileBackBtn.addEventListener('click', () => {
    els.appView.classList.remove('mobile-chat-open');
  });

  els.composerContextCancel.addEventListener('click', () => {
    if (state.editingMessage) els.messageInput.value = '';
    clearComposerContext();
  });

  els.attachFileBtn.addEventListener('click', () => els.mediaFileInput.click());
  els.mediaFileInput.addEventListener('change', handleFileSelected);
  els.recordVoiceBtn.addEventListener('click', startVoiceRecording);
  els.cancelVoiceBtn.addEventListener('click', cancelVoiceRecording);
  els.sendVoiceBtn.addEventListener('click', finishAndSendVoice);

  els.messageForm.addEventListener('submit', handleSendMessage);
  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      els.messageForm.requestSubmit();
    }
  });
  els.messageInput.addEventListener('input', () => {
    els.messageInput.style.height = 'auto';
    els.messageInput.style.height = `${Math.min(els.messageInput.scrollHeight, 130)}px`;
    if (els.messageInput.value.trim()) broadcastTyping(true);
  });

  els.audioCallBtn.addEventListener('click', () => {
    if (state.activeChat?.type === 'direct') {
      state.callManager?.startCall(state.activeChat.contact.peer, 'audio');
    }
  });

  els.videoCallBtn.addEventListener('click', () => {
    if (state.activeChat?.type === 'direct') {
      state.callManager?.startCall(state.activeChat.contact.peer, 'video');
    }
  });

  els.removeContactBtn.addEventListener('click', async () => {
    if (state.activeChat?.type !== 'direct') return;
    const peer = state.activeChat.contact.peer;
    if (!confirm(`آیا مطمئن هستید که می‌خواهید «${peer.display_name || peer.username}» را حذف کنید؟`)) {
      return;
    }
    try {
      await removeContactOrRequest(state.supabase, state.activeChat.contact.contactRowId);
      showToast('مخاطب حذف شد.', 'info');
      closeActiveChat();
      await reloadAllSidebarData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  window.addEventListener('offline', () => {
    els.networkBannerText.textContent = 'اتصال اینترنت قطع شد. پیام‌ها و تماس‌ها تا وصل شدن مجدد کار نمی‌کنند.';
    els.networkBanner.classList.remove('hidden');
  });

  window.addEventListener('online', () => {
    els.networkBanner.classList.add('hidden');
    showToast('اتصال اینترنت برقرار شد.', 'success');
    if (state.me) reloadAllSidebarData();
  });

  window.addEventListener('beforeunload', () => {
    if (state.me && state.supabase) {
      setOnlineStatus(state.supabase, state.me.id, false);
    }
  });
}

async function init() {
  setupAvatarPicker('signup');
  setupAvatarPicker('profile');
  bindEvents();

  if (!isConfigValid()) {
    els.configWarning.classList.remove('hidden');
    return;
  }

  try {
    state.supabase = createSupabaseClient();
    const { data } = await state.supabase.auth.getSession();
    if (data?.session?.user) {
      const profile = await fetchMyProfile(state.supabase, data.session.user.id);
      if (profile) {
        await enterApp(profile);
      }
    }
  } catch (err) {
    showToast(translateError(err), 'error');
  }
}

init();
