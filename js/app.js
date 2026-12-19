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
  removeContactOrRequest
} from './contacts.js';
import { CallManager } from './call.js';

const state = {
  supabase: null,
  me: null,
  authMode: 'login',
  sidebarTab: 'contacts',
  contacts: [],
  incomingRequests: [],
  outgoingRequests: [],
  onlineUserIds: new Set(),
  activeContact: null,
  messages: [],
  realtimeChannel: null,
  presenceChannel: null,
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
  openAddContactBtn: document.getElementById('open-add-contact-btn'),
  emptyAddContactBtn: document.getElementById('empty-add-contact-btn'),
  logoutBtn: document.getElementById('logout-btn'),

  sidebarTabContacts: document.getElementById('sidebar-tab-contacts'),
  sidebarTabRequests: document.getElementById('sidebar-tab-requests'),
  contactsCountBadge: document.getElementById('contacts-count-badge'),
  requestsCountBadge: document.getElementById('requests-count-badge'),
  contactsSearchWrap: document.getElementById('contacts-search-wrap'),
  contactsFilterInput: document.getElementById('contacts-filter-input'),
  contactsList: document.getElementById('contacts-list'),
  requestsList: document.getElementById('requests-list'),

  chatEmptyState: document.getElementById('chat-empty-state'),
  chatActiveView: document.getElementById('chat-active-view'),
  mobileBackBtn: document.getElementById('mobile-back-btn'),
  chatPeerAvatar: document.getElementById('chat-peer-avatar'),
  chatPeerDot: document.getElementById('chat-peer-dot'),
  chatPeerName: document.getElementById('chat-peer-name'),
  chatPeerStatus: document.getElementById('chat-peer-status'),
  audioCallBtn: document.getElementById('audio-call-btn'),
  videoCallBtn: document.getElementById('video-call-btn'),
  removeContactBtn: document.getElementById('remove-contact-btn'),
  messagesContainer: document.getElementById('messages-container'),
  messageForm: document.getElementById('message-form'),
  messageInput: document.getElementById('message-input'),

  addContactModal: document.getElementById('add-contact-modal'),
  searchContactForm: document.getElementById('search-contact-form'),
  searchContactInput: document.getElementById('search-contact-input'),
  searchContactResult: document.getElementById('search-contact-result'),

  profileModal: document.getElementById('profile-modal'),
  profileForm: document.getElementById('profile-form'),
  profileUsernameReadonly: document.getElementById('profile-username-readonly'),
  profileDisplayName: document.getElementById('profile-display-name'),
  saveProfileBtn: document.getElementById('save-profile-btn')
};

/* ================= UTILITIES ================= */
function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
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

function isPeerOnline(peer) {
  if (!peer) return false;
  return state.onlineUserIds.has(peer.id) || Boolean(peer.is_online);
}

function openModal(modalEl) {
  modalEl?.classList.remove('hidden');
}

function closeModal(modalEl) {
  modalEl?.classList.add('hidden');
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

  state.callManager = new CallManager({
    supabase: state.supabase,
    getMyProfile: () => state.me,
    getPeerById: (id) => state.contacts.find((c) => c.peer.id === id)?.peer || null,
    onToast: showToast
  });

  await reloadContacts();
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
    state.callManager?.endCall(true);
    teardownRealtime();
    await signOutUser(state.supabase, state.me?.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
  state.me = null;
  state.contacts = [];
  state.incomingRequests = [];
  state.outgoingRequests = [];
  state.activeContact = null;
  state.messages = [];
  state.onlineUserIds.clear();

  els.appView.classList.add('hidden');
  els.appView.classList.remove('mobile-chat-open');
  els.chatActiveView.classList.add('hidden');
  els.chatEmptyState.classList.remove('hidden');
  els.authView.classList.remove('hidden');
  els.authPassword.value = '';
}

/* ================= CONTACTS & REQUESTS ================= */
async function reloadContacts() {
  if (!state.me) return;
  try {
    const { accepted, incoming, outgoing } = await fetchContactsAndRequests(
      state.supabase,
      state.me.id
    );
    state.contacts = accepted;
    state.incomingRequests = incoming;
    state.outgoingRequests = outgoing;

    if (state.activeContact) {
      const updated = state.contacts.find((c) => c.peer.id === state.activeContact.peer.id);
      if (updated) {
        state.activeContact = updated;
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
  // Badges
  if (state.contacts.length > 0) {
    els.contactsCountBadge.textContent = String(state.contacts.length);
    els.contactsCountBadge.classList.remove('hidden');
  } else {
    els.contactsCountBadge.classList.add('hidden');
  }

  if (state.incomingRequests.length > 0) {
    els.requestsCountBadge.textContent = String(state.incomingRequests.length);
    els.requestsCountBadge.classList.remove('hidden');
  } else {
    els.requestsCountBadge.classList.add('hidden');
  }

  renderContactsList();
  renderRequestsList();
}

function renderContactsList() {
  const filter = els.contactsFilterInput.value.trim().toLowerCase();
  const filtered = state.contacts.filter((item) => {
    if (!filter) return true;
    return (
      item.peer.username.toLowerCase().includes(filter) ||
      (item.peer.display_name || '').toLowerCase().includes(filter)
    );
  });

  els.contactsList.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = state.contacts.length === 0
      ? 'هنوز مخاطبی اضافه نکرده‌اید. روی دکمه افزودن مخاطب کلیک کنید.'
      : 'مخاطبی با این نام پیدا نشد.';
    els.contactsList.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-item';
    if (state.activeContact?.peer.id === item.peer.id) {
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
      ? item.lastMessage.content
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
    btn.addEventListener('click', () => openChat(item));
    els.contactsList.appendChild(btn);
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
        await reloadContacts();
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
        await reloadContacts();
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
        await reloadContacts();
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
    els.searchContactResult.innerHTML =
      '<p class="helper-text">این نام کاربری خود شماست!</p>';
    return;
  }

  try {
    const found = await searchExactUsername(state.supabase, query);
    if (!found) {
      els.searchContactResult.innerHTML =
        '<p class="helper-text">کاربری با این نام کاربری دقیق پیدا نشد.</p>';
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
          await reloadContacts();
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

/* ================= CHAT ================= */
async function openChat(contactItem) {
  state.activeContact = contactItem;
  els.chatEmptyState.classList.add('hidden');
  els.chatActiveView.classList.remove('hidden');
  els.appView.classList.add('mobile-chat-open');

  renderChatHeader();
  renderContactsList();

  await loadMessages(contactItem.peer.id);
  await markMessagesRead(contactItem.peer.id);
}

function closeActiveChat() {
  state.activeContact = null;
  state.messages = [];
  els.chatActiveView.classList.add('hidden');
  els.chatEmptyState.classList.remove('hidden');
  els.appView.classList.remove('mobile-chat-open');
}

function renderChatHeader() {
  const peer = state.activeContact?.peer;
  if (!peer) return;
  renderAvatar(els.chatPeerAvatar, peer);
  els.chatPeerName.textContent = peer.display_name || peer.username;

  const online = isPeerOnline(peer);
  els.chatPeerDot.className = `status-dot ${online ? 'online' : 'offline'}`;
  els.chatPeerStatus.className = `peer-status ${online ? 'online' : ''}`;
  els.chatPeerStatus.textContent = online ? 'آنلاین' : 'آفلاین';
}

async function loadMessages(peerId) {
  els.messagesContainer.innerHTML = '';
  try {
    const myId = state.me.id;
    const { data, error } = await state.supabase
      .from('messages')
      .select('*')
      .or(
        `and(sender_id.eq.${myId},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${myId})`
      )
      .order('created_at', { ascending: true })
      .limit(200);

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
    empty.textContent = 'هنوز پیامی رد و بدل نشده است. اولین پیام را ارسال کنید!';
    els.messagesContainer.appendChild(empty);
    return;
  }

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

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.textContent = msg.content;

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatTimeFa(msg.created_at);
    meta.appendChild(timeSpan);

    if (isMe) {
      const checkSpan = document.createElement('span');
      checkSpan.textContent = msg.is_read ? '✓✓' : '✓';
      meta.appendChild(checkSpan);
    }

    row.append(bubble, meta);
    els.messagesContainer.appendChild(row);
  }

  els.messagesContainer.scrollTop = els.messagesContainer.scrollHeight;
}

async function markMessagesRead(peerId) {
  if (!state.me || !peerId) return;
  try {
    await state.supabase
      .from('messages')
      .update({ is_read: true })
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

async function handleSendMessage(e) {
  e.preventDefault();
  if (!state.activeContact || !state.me) return;

  const content = els.messageInput.value.trim();
  if (!content) return;

  if (!navigator.onLine) {
    showToast('اتصال اینترنت قطع است. پیام ارسال نشد.', 'error');
    return;
  }

  const peerId = state.activeContact.peer.id;
  els.messageInput.value = '';
  els.messageInput.style.height = 'auto';

  try {
    const { data, error } = await state.supabase
      .from('messages')
      .insert({
        sender_id: state.me.id,
        receiver_id: peerId,
        content
      })
      .select()
      .single();

    if (error) throw new Error(translateError(error));

    if (data && !state.messages.some((m) => m.id === data.id)) {
      state.messages.push(data);
      renderMessages();
    }

    state.activeContact.lastMessage = data;
    renderContactsList();
  } catch (err) {
    els.messageInput.value = content;
    showToast(err.message, 'error');
  }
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

/* ================= REALTIME & PRESENCE ================= */
function teardownRealtime() {
  if (state.realtimeChannel) {
    state.supabase?.removeChannel(state.realtimeChannel);
    state.realtimeChannel = null;
  }
  if (state.presenceChannel) {
    state.supabase?.removeChannel(state.presenceChannel);
    state.presenceChannel = null;
  }
}

function setupRealtime() {
  teardownRealtime();
  const myId = state.me.id;

  // 1. Database Realtime (Messages, Contacts, Profiles, Call Signals)
  state.realtimeChannel = state.supabase
    .channel(`nabz-db-${myId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${myId}` },
      async (payload) => {
        const msg = payload.new;
        if (!msg) return;
        const isCurrentPeer = state.activeContact?.peer.id === msg.sender_id;

        if (isCurrentPeer) {
          if (!state.messages.some((m) => m.id === msg.id)) {
            state.messages.push(msg);
            renderMessages();
          }
          await markMessagesRead(msg.sender_id);
        } else {
          showToast('پیام جدید دریافت شد.', 'info');
        }
        await reloadContacts();
      }
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'messages', filter: `sender_id=eq.${myId}` },
      (payload) => {
        const updated = payload.new;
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
            showToast('درخواست اتصال جدیدی دریافت کردید!', 'info');
          }
          await reloadContacts();
        }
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
          if (state.activeContact?.peer.id === updated.id) {
            state.activeContact.peer = contact.peer;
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
      } else if (status === 'SUBSCRIBED') {
        if (navigator.onLine) els.networkBanner.classList.add('hidden');
      }
    });

  // 2. Realtime Presence for Live Online/Offline Dots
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
}

/* ================= EVENT BINDINGS & INIT ================= */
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

  const openAdd = () => {
    els.searchContactInput.value = '';
    els.searchContactResult.innerHTML = '';
    openModal(els.addContactModal);
    els.searchContactInput.focus();
  };
  els.openAddContactBtn.addEventListener('click', openAdd);
  els.emptyAddContactBtn.addEventListener('click', openAdd);
  els.searchContactForm.addEventListener('submit', handleSearchContact);

  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.dataset.closeModal;
      closeModal(document.getElementById(id));
    });
  });

  els.sidebarTabContacts.addEventListener('click', () => {
    state.sidebarTab = 'contacts';
    els.sidebarTabContacts.classList.add('active');
    els.sidebarTabRequests.classList.remove('active');
    els.contactsSearchWrap.classList.remove('hidden');
    els.contactsList.classList.remove('hidden');
    els.requestsList.classList.add('hidden');
  });

  els.sidebarTabRequests.addEventListener('click', () => {
    state.sidebarTab = 'requests';
    els.sidebarTabRequests.classList.add('active');
    els.sidebarTabContacts.classList.remove('active');
    els.contactsSearchWrap.classList.add('hidden');
    els.contactsList.classList.add('hidden');
    els.requestsList.classList.remove('hidden');
  });

  els.contactsFilterInput.addEventListener('input', renderContactsList);
  els.mobileBackBtn.addEventListener('click', () => {
    els.appView.classList.remove('mobile-chat-open');
  });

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
  });

  els.audioCallBtn.addEventListener('click', () => {
    if (state.activeContact) {
      state.callManager?.startCall(state.activeContact.peer, 'audio');
    }
  });

  els.videoCallBtn.addEventListener('click', () => {
    if (state.activeContact) {
      state.callManager?.startCall(state.activeContact.peer, 'video');
    }
  });

  els.removeContactBtn.addEventListener('click', async () => {
    if (!state.activeContact) return;
    const name = state.activeContact.peer.display_name || state.activeContact.peer.username;
    if (!confirm(`آیا مطمئن هستید که می‌خواهید «${name}» را از لیست مخاطبین حذف کنید؟`)) {
      return;
    }
    try {
      await removeContactOrRequest(state.supabase, state.activeContact.contactRowId);
      showToast('مخاطب حذف شد.', 'info');
      closeActiveChat();
      await reloadContacts();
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
    if (state.me) reloadContacts();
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
