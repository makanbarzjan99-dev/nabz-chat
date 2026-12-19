import { SUPABASE_URL, SUPABASE_ANON_KEY, APP_EMAIL_DOMAIN } from './config.js';

export const AVATAR_COLORS = [
  '#6366f1',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#ef4444',
  '#3b82f6'
];

export const PRESET_AVATARS = [
  '🦊', '🐼', '🦁', '🦉', '🐙', '🦋',
  '🚀', '⚡', '🎧', '🌙', '🌿', '💎'
];

export function isConfigValid() {
  return (
    typeof SUPABASE_URL === 'string' &&
    SUPABASE_URL.startsWith('https://') &&
    !SUPABASE_URL.includes('YOUR_PROJECT_ID') &&
    typeof SUPABASE_ANON_KEY === 'string' &&
    SUPABASE_ANON_KEY.length > 20 &&
    !SUPABASE_ANON_KEY.includes('YOUR_SUPABASE_ANON_KEY')
  );
}

export function createSupabaseClient() {
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    throw new Error('کتابخانه Supabase بارگذاری نشد. لطفاً اتصال اینترنت خود را بررسی کنید.');
  }
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true
    }
  });
}

export function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function usernameToEmail(rawUsername) {
  const clean = normalizeUsername(rawUsername);
  if (/^[a-z0-9._-]+$/.test(clean)) {
    return `${clean}@${APP_EMAIL_DOMAIN}`;
  }
  const bytes = new TextEncoder().encode(clean);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `u_${hex}@${APP_EMAIL_DOMAIN}`;
}

export function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'ن';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function renderAvatar(el, profile) {
  if (!el) return;
  el.innerHTML = '';
  const type = profile?.avatar_type || 'initials';
  const value = profile?.avatar_value || '';
  const color = profile?.avatar_color || AVATAR_COLORS[0];
  const label = profile?.display_name || profile?.username || 'کاربر';

  el.style.background = color;

  if (type === 'custom' && value) {
    const img = document.createElement('img');
    img.src = value;
    img.alt = label;
    img.loading = 'lazy';
    img.onerror = () => {
      el.innerHTML = '';
      el.textContent = getInitials(label);
    };
    el.appendChild(img);
    return;
  }

  if (type === 'preset' && value) {
    el.textContent = value;
    return;
  }

  el.textContent = getInitials(label);
}

export function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('فایل انتخاب‌شده یک تصویر معتبر نیست.'));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      reject(new Error('حجم تصویر نباید بیشتر از ۲ مگابایت باشد.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خطا در خواندن فایل تصویر.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('خطا در پردازش تصویر انتخاب‌شده.'));
      img.onload = () => {
        const maxSize = 192;
        const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return await res.blob();
}

export async function uploadOrInlineAvatar(supabase, userId, dataUrl) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl || '';
  }
  try {
    const blob = await dataUrlToBlob(dataUrl);
    const path = `${userId}/avatar.jpg`;
    const { error } = await supabase.storage
      .from('avatars')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });

    if (error) {
      return dataUrl;
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    return data?.publicUrl ? `${data.publicUrl}?t=${Date.now()}` : dataUrl;
  } catch {
    return dataUrl;
  }
}

export function translateError(error) {
  if (!navigator.onLine) {
    return 'اتصال اینترنت شما قطع است. لطفاً شبکه را بررسی کنید.';
  }
  const msg = String(error?.message || error || '').toLowerCase();

  if (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('fetch')) {
    return 'خطا در ارتباط با سرور. لطفاً اتصال اینترنت و تنظیمات Supabase را بررسی کنید.';
  }
  if (msg.includes('invalid login credentials')) {
    return 'نام کاربری یا رمز عبور اشتباه است.';
  }
  if (msg.includes('user already registered') || msg.includes('already exists') || msg.includes('duplicate key')) {
    return 'این نام کاربری قبلاً ثبت شده است. نام دیگری انتخاب کنید.';
  }
  if (msg.includes('email not confirmed')) {
    return 'گزینه Confirm Email در تنظیمات Supabase Authentication هنوز فعال است. لطفاً آن را غیرفعال کنید.';
  }
  if (msg.includes('password should be at least')) {
    return 'رمز عبور باید حداقل ۶ کاراکتر باشد.';
  }
  if (msg.includes('row-level security') || msg.includes('permission denied')) {
    return 'دسترسی به این عملیات مجاز نیست. لطفاً سیاست‌های RLS را در Supabase بررسی کنید.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'تعداد درخواست‌ها بیش از حد مجاز است. چند لحظه صبر کنید و دوباره تلاش کنید.';
  }
  return error?.message || 'خطای غیرمنتظره‌ای رخ داد. دوباره تلاش کنید.';
}

export async function signUpUser(supabase, { username, displayName, password, avatar }) {
  const cleanUsername = normalizeUsername(username);
  if (cleanUsername.length < 2 || /\s/.test(cleanUsername)) {
    throw new Error('نام کاربری باید حداقل ۲ حرف و بدون فاصله باشد.');
  }
  if (!password || password.length < 6) {
    throw new Error('رمز عبور باید حداقل ۶ حرف باشد.');
  }

  const email = usernameToEmail(cleanUsername);
  const finalDisplayName = String(displayName || '').trim() || cleanUsername;

  const { data: authData, error: authError } = await supabase.auth.signUp({
    email,
    password
  });

  if (authError) {
    throw new Error(translateError(authError));
  }

  const user = authData?.user;
  if (!user) {
    throw new Error('ثبت‌نام انجام نشد. لطفاً غیرفعال بودن Confirm Email را در Supabase بررسی کنید.');
  }

  let avatarValue = avatar?.value || '';
  if (avatar?.type === 'custom' && avatarValue) {
    avatarValue = await uploadOrInlineAvatar(supabase, user.id, avatarValue);
  }

  const profilePayload = {
    id: user.id,
    username: cleanUsername,
    display_name: finalDisplayName,
    avatar_type: avatar?.type || 'initials',
    avatar_value: avatarValue,
    avatar_color: avatar?.color || AVATAR_COLORS[0],
    is_online: true,
    last_seen: new Date().toISOString()
  };

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .upsert(profilePayload)
    .select()
    .single();

  if (profileError) {
    throw new Error(translateError(profileError));
  }

  return profile;
}

export async function signInUser(supabase, { username, password }) {
  const cleanUsername = normalizeUsername(username);
  if (cleanUsername.length < 2) {
    throw new Error('لطفاً نام کاربری معتبر وارد کنید.');
  }
  if (!password || password.length < 6) {
    throw new Error('رمز عبور باید حداقل ۶ حرف باشد.');
  }

  const email = usernameToEmail(cleanUsername);
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    throw new Error(translateError(error));
  }

  const profile = await fetchMyProfile(supabase, data.user.id);
  if (!profile) {
    throw new Error('پروفایل کاربری یافت نشد. لطفاً دوباره ثبت‌نام کنید.');
  }

  await setOnlineStatus(supabase, data.user.id, true);
  return profile;
}

export async function fetchMyProfile(supabase, userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new Error(translateError(error));
  }
  return data;
}

export async function updateMyProfile(supabase, userId, { displayName, avatar }) {
  const cleanName = String(displayName || '').trim();
  if (!cleanName) {
    throw new Error('نام نمایشی نمی‌تواند خالی باشد.');
  }

  let avatarValue = avatar?.value || '';
  if (avatar?.type === 'custom' && avatarValue.startsWith('data:image/')) {
    avatarValue = await uploadOrInlineAvatar(supabase, userId, avatarValue);
  }

  const { data, error } = await supabase
    .from('profiles')
    .update({
      display_name: cleanName,
      avatar_type: avatar?.type || 'initials',
      avatar_value: avatarValue,
      avatar_color: avatar?.color || AVATAR_COLORS[0]
    })
    .eq('id', userId)
    .select()
    .single();

  if (error) {
    throw new Error(translateError(error));
  }
  return data;
}

export async function setOnlineStatus(supabase, userId, isOnline) {
  if (!supabase || !userId) return;
  try {
    await supabase
      .from('profiles')
      .update({
        is_online: Boolean(isOnline),
        last_seen: new Date().toISOString()
      })
      .eq('id', userId);
  } catch {
    // Ignore transient network errors on status updates
  }
}

export async function signOutUser(supabase, userId) {
  if (userId) {
    await setOnlineStatus(supabase, userId, false);
  }
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(translateError(error));
  }
}
