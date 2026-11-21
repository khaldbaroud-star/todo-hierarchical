import { getDeviceId } from '../db/deviceId';

const API_BASE = 'https://todo-worker.khaldbaroud.workers.dev';
const GOOGLE_CLIENT_ID = '2066874989-tos3acd82rmura5hcr20cf8lt5qo5nb3.apps.googleusercontent.com';
const SESSION_KEY = 'todo_app_session';

function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// قراءة exp من التوكن لأغراض الواجهة فقط (التحقق الحقيقي يتم في الخادم)
function decodeTokenExp(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(part + '='.repeat((4 - (part.length % 4)) % 4));
    return JSON.parse(json).exp || 0;
  } catch {
    return 0;
  }
}

function markSessionExpired() {
  const s = readSession();
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...s, exp: 0 }));
}

/** 'none' = لا جلسة | 'active' = جلسة سارية | 'expired' = كانت هناك جلسة وانتهت */
export function getAuthStatus() {
  const s = readSession();
  if (!s || !s.session_token) return 'none';
  return Date.now() / 1000 < s.exp ? 'active' : 'expired';
}

export function getSessionEmail() {
  const s = readSession();
  return s ? s.email : null;
}

export function signOut() {
  localStorage.removeItem(SESSION_KEY);
}

export async function signInWithGoogle(credential) {
  const res = await authFetch(`${API_BASE}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `فشل تسجيل الدخول (${res.status})`);

  const session = {
    session_token: data.session_token,
    account_id: data.account_id,
    email: data.email,
    exp: decodeTokenExp(data.session_token),
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

/**
 * بديل authFetch: يضيف Authorization عند وجود جلسة سارية.
 * إذا كانت الجلسة منتهية يرمي خطأً بدل الرجوع بصمت إلى device_id،
 * حتى لا تنقسم بياناتك بين مساحتين مختلفتين على الخادم.
 */
export async function authauthFetch(url, options = {}) {
  const status = getAuthStatus();
  if (status === 'expired') {
    throw new Error('انتهت جلسة تسجيل الدخول، سجّل الدخول من جديد من الإعدادات');
  }

  const headers = new Headers(options.headers || {});
  if (status === 'active') headers.set('Authorization', `Bearer ${readSession().session_token}`);

  const res = await authFetch(url, { ...options, headers });

  if (res.status === 401 && status === 'active') {
    markSessionExpired();
    throw new Error('الجلسة غير صالحة، سجّل الدخول من جديد من الإعدادات');
  }
  return res;
}

/** يربط بيانات هذا الجهاز (UUID القديم) بحساب Google الحالي. آمن للتكرار. */
export async function migrateDeviceData() {
  const res = await authauthFetch(`${API_BASE}/api/account/migrate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: getDeviceId() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `فشل الربط (${res.status})`);
  return data; // { migrated_tasks, migrated_lists }
}

// ---------- زر Google ----------
let gsiPromise = null;

function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiPromise) {
    gsiPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gsiPromise = null;
        reject(new Error('تعذّر تحميل مكتبة Google (تحقق من الاتصال بالإنترنت)'));
      };
      document.head.appendChild(s);
    });
  }
  return gsiPromise;
}

export async function renderGoogleButton(container, onCredential) {
  await loadGoogleScript();
  if (!container) return;
  window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: onCredential });
  container.innerHTML = '';
  window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', locale: 'ar' });
}