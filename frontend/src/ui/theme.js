import { useSyncExternalStore } from 'react';

/**
 * المظهر (نهاري / ليلي): اختيار المستخدم يُحفظ على الجهاز، وبدونه يتبع التطبيق
 * إعداد الجهاز. السمة تُطبَّق كـ data-theme على <html> (والسكربت الصغير في
 * index.html يطبّقها قبل أول رسم حتى لا يومض التطبيق باللون الخطأ).
 */

const KEY = 'todo_app_theme'; // 'light' | 'dark' | غير موجود = حسب الجهاز
const BAR_COLORS = { light: '#f4f6f4', dark: '#0f1311' };

const systemDark = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set();

function readPref() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

let pref = readPref();
// آخر اختيار طُلب ولم يُطبَّق بعد (حركة الكشف تطبّقه بعد لحظة): الضغطات
// السريعة المتتالية تُبنى عليه، وآخرها هو ما يبقى
let target = null;

function resolve(p) {
  if (p === 'light' || p === 'dark') return p;
  return systemDark && systemDark.matches ? 'dark' : 'light';
}

function apply({ quiet = false } = {}) {
  const theme = resolve(pref);
  const root = document.documentElement;
  if (quiet && root.dataset.theme !== theme) {
    // بلا انتقالات لونية أثناء التبديل (تُعاد بعد إطارين)
    root.setAttribute('data-theme-switching', '');
    requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('data-theme-switching')));
  }
  root.dataset.theme = theme;
  const bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.setAttribute('content', BAR_COLORS[theme]);
}

function notify() {
  for (const fn of listeners) fn();
}

if (typeof document !== 'undefined') {
  apply();
  // تغيّر إعداد الجهاز يهم فقط من لم يختر بنفسه
  systemDark?.addEventListener?.('change', () => {
    if (pref === 'system' && target === null) {
      apply({ quiet: true });
      notify();
    }
  });
  // تغيير من تبويب آخر للتطبيق نفسه
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    pref = readPref();
    target = null;
    apply({ quiet: true });
    notify();
  });
}

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function snapshot() {
  return `${pref}|${resolve(pref)}`;
}

/** { pref: 'system'|'light'|'dark', theme: 'light'|'dark' } */
export function useTheme() {
  const [p, theme] = useSyncExternalStore(subscribe, snapshot).split('|');
  return { pref: p, theme };
}

function canAnimate() {
  return (
    typeof document.startViewTransition === 'function' &&
    !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
}

/**
 * يغيّر المظهر. origin (نقطة على الشاشة، عادة مركز الزر) يجعل اللون الجديد
 * ينتشر منها كدائرة تتّسع، حيث يدعم المتصفح ذلك؛ وإلا يتغيّر فوراً.
 */
export function setThemePref(next, origin) {
  const value = next === 'light' || next === 'dark' ? next : 'system';
  const before = resolve(target ?? pref);
  target = value;

  // يطبّق آخر اختيار مطلوب (لا القيمة التي طُلبت مع هذا الاستدعاء): إن جاءت
  // ضغطة ثانية قبل أن تُطبَّق الأولى، يفوز الأحدث مهما كان ترتيب التنفيذ
  const commit = () => {
    if (target === null) return;
    pref = target;
    target = null;
    try {
      if (pref === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, pref);
    } catch {
      // التخزين غير متاح (وضع خاص): يبقى الاختيار لهذه الجلسة فقط
    }
    apply({ quiet: true });
    notify();
  };

  if (!origin || before === resolve(value) || !canAnimate()) {
    commit();
    return;
  }

  const { x, y } = origin;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const transition = document.startViewTransition(commit);
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    })
    .catch(() => {});
}

/** يقلب بين النهاري والليلي (اختيار صريح يُحفظ). */
export function toggleTheme(origin) {
  setThemePref(resolve(target ?? pref) === 'dark' ? 'light' : 'dark', origin);
}
