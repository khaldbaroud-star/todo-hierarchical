import { useEffect, useState } from 'react';

/**
 * تواريخ "اليوم" بالتوقيت المحلي للجهاز (وليس UTC).
 *
 * سابقاً كان التطبيق يستخدم new Date().toISOString().slice(0, 10) وهو تاريخ
 * UTC: في الجزائر أو تركيا (UTC+1..+3) كانت المهمة المضافة بعد منتصف الليل
 * تأخذ تاريخ "الأمس"، فتظهر فوراً كضائعة أو تختفي من شاشة اليوم.
 */

function pad(n) {
  return String(n).padStart(2, '0');
}

/** "YYYY-MM-DD" بالتوقيت المحلي لتاريخ معيّن (Date أو نص ISO). */
export function localDateStr(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** تاريخ اليوم المحلي "YYYY-MM-DD". */
export function todayStr() {
  return localDateStr(new Date());
}

/** يحوّل "YYYY-MM-DD" إلى Date محلي (منتصف ليل ذلك اليوم). */
export function parseDateStr(dateStr) {
  const [y, m, d] = (dateStr || '').split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** يضيف أياماً لتاريخ "YYYY-MM-DD" ويرجع "YYYY-MM-DD" (يراعي تغيّر الشهر/السنة). */
export function addDays(dateStr, days) {
  const d = parseDateStr(dateStr);
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

export function tomorrowStr() {
  return addDays(todayStr(), 1);
}

/** تاريخ قصير بالعربية: "3 مارس". */
export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  try {
    return parseDateStr(dateStr).toLocaleDateString('ar-DZ', { day: 'numeric', month: 'long' });
  } catch {
    return dateStr;
  }
}

/** "اليوم" / "غداً" / "أمس" أو التاريخ القصير. */
export function formatRelativeDay(dateStr, today = todayStr()) {
  if (dateStr === today) return 'اليوم';
  if (dateStr === addDays(today, 1)) return 'غداً';
  if (dateStr === addDays(today, -1)) return 'أمس';
  return formatShortDate(dateStr);
}

/** عدد الميلي ثانية المتبقية حتى منتصف الليل المحلي القادم. */
function msUntilMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return next.getTime() - now.getTime();
}

/**
 * يرجع تاريخ اليوم ويتحدّث تلقائياً عند منتصف الليل، وعند عودة التطبيق
 * للواجهة (مثلاً فتح الهاتف صباحاً والتطبيق ما زال مفتوحاً من الأمس).
 */
export function useToday() {
  const [today, setToday] = useState(todayStr);

  useEffect(() => {
    let timer;
    function refresh() {
      setToday(todayStr());
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        refresh();
        schedule();
      }, msUntilMidnight());
    }
    function onVisible() {
      if (document.visibilityState === 'visible') {
        refresh();
        schedule();
      }
    }

    schedule();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  return today;
}
