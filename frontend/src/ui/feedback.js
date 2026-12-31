/**
 * مخزن صغير مستقل عن React لرسائل التنبيه (Toast) ونوافذ التأكيد (Confirm).
 * يمكن استدعاء toast() و confirmDialog() من أي مكان (حتى خارج المكوّنات)،
 * ويعرضها مكوّن FeedbackHost الموضوع مرة واحدة في App.jsx.
 * يعوّض window.alert / window.confirm بواجهة متناسقة مع التطبيق.
 */

let state = { toasts: [], dialog: null };
const listeners = new Set();
let nextId = 1;

function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot() {
  return state;
}

/** اهتزاز خفيف جداً على الهواتف الداعمة (يُتجاهل بصمت في غيرها). */
export function haptic(ms = 10) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    // لا شيء
  }
}

function removeToast(id) {
  setState({ toasts: state.toasts.filter((t) => t.id !== id) });
}

export function dismissToast(id) {
  if (!state.toasts.some((t) => t.id === id && !t.leaving)) return;
  setState({
    toasts: state.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)),
  });
  setTimeout(() => removeToast(id), 220);
}

/**
 * tone: 'success' | 'error' | 'info'
 * action: { label, onClick } اختياري - زر داخل الرسالة (مثل "تراجع").
 * الرسائل ذات الزر تبقى أطول قليلاً حتى يلحق المستخدم الضغط عليها.
 */
export function toast(message, { tone = 'success', duration, action } = {}) {
  const id = nextId++;
  // لا نكدّس أكثر من 3 رسائل في نفس الوقت
  const kept = state.toasts.slice(-2);
  setState({ toasts: [...kept, { id, message, tone, action: action || null, leaving: false }] });
  setTimeout(() => dismissToast(id), duration ?? (action ? 7000 : 3200));
  return id;
}

const ranActions = new Set();

/** يشغّل زر الرسالة مرة واحدة فقط ثم يغلقها (حتى لو ضُغط أثناء حركة الاختفاء). */
export function runToastAction(id) {
  const t = state.toasts.find((x) => x.id === id);
  if (!t || !t.action || ranActions.has(id)) return;
  ranActions.add(id);
  dismissToast(id);
  t.action.onClick();
}

/**
 * نافذة تأكيد تُرجع Promise<boolean>.
 * tone: 'default' | 'danger'
 */
export function confirmDialog({
  title,
  message = '',
  confirmText = 'تأكيد',
  cancelText = 'إلغاء',
  tone = 'default',
}) {
  // إذا كانت هناك نافذة مفتوحة أصلاً نعتبرها ملغاة قبل فتح الجديدة
  if (state.dialog && !state.dialog.closing) {
    state.dialog.resolve(false);
  }
  return new Promise((resolve) => {
    setState({
      dialog: { id: nextId++, title, message, confirmText, cancelText, tone, resolve, closing: false },
    });
  });
}

export function resolveDialog(value) {
  const dialog = state.dialog;
  if (!dialog || dialog.closing) return;
  dialog.resolve(value);
  setState({ dialog: { ...dialog, closing: true } });
  setTimeout(() => {
    if (state.dialog && state.dialog.id === dialog.id) {
      setState({ dialog: null });
    }
  }, 190);
}
