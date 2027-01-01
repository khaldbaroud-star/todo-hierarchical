import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/**
 * وضع التحديد المتعدد: اختيار عدة مهام (أو قوائم) لتطبيق إجراء واحد عليها
 * دفعة واحدة. لكل صفحة تحديدها الخاص (useSelectionState)، ويصل لمكوّنات
 * الشجرة عبر SelectionContext. خارج أي صفحة تحدد (null) لا شيء يتغيّر.
 */
export const SelectionContext = createContext(null);

export function useSelection() {
  return useContext(SelectionContext);
}

/**
 * - pageActive: الصفحة ظاهرة. مغادرتها (تبويب آخر) تُنهي التحديد.
 * - descendantsOf(id): أحفاد عنصر؛ تحديد عنصر يُغني عن تحديد ما بداخله،
 *   فيُزال من التحديد (ويُعرض "مشمولاً" بتحديد أبيه).
 */
export function useSelectionState({ pageActive = true, descendantsOf } = {}) {
  const [active, setActive] = useState(false);
  const [ids, setIds] = useState(() => new Set());
  const descRef = useRef(descendantsOf);
  useEffect(() => {
    descRef.current = descendantsOf;
  });

  const exit = useCallback(() => {
    setActive(false);
    setIds(new Set());
  }, []);

  const start = useCallback((id) => {
    // حقل نص مفتوح (إعادة تسمية مهمة أخرى، إضافة سريعة): يُغلق كما لو لُمس خارجه،
    // فلا تبقى لوحة المفاتيح فوق شريط الإجراءات
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('input, textarea, [contenteditable="true"]')) focused.blur();
    setActive(true);
    setIds(id ? new Set([id]) : new Set());
  }, []);

  const toggle = useCallback((id) => {
    setIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        const inside = descRef.current ? descRef.current(id) : null;
        if (inside) for (const d of inside) next.delete(d);
      }
      return next;
    });
  }, []);

  const setAll = useCallback((list) => setIds(new Set(list)), []);

  // مغادرة الصفحة تُنهي التحديد (شريط الإجراءات يخص هذه الصفحة وحدها)
  useEffect(() => {
    if (!pageActive) exit();
  }, [pageActive, exit]);

  // أثناء التحديد: لا سحب بين التبويبات، وEscape يُنهيه (إلا إن كانت نافذة مفتوحة فوقه)
  useEffect(() => {
    if (!active) return undefined;
    document.body.classList.add('is-selecting');
    function onKey(e) {
      // نافذة تأكيد، أو لوحة/ورقة مفتوحة فوق الصفحة (is-locked): Escape لها وحدها
      if (e.key !== 'Escape' || document.querySelector('.dialog-backdrop')) return;
      if (document.body.classList.contains('is-locked')) return;
      exit();
    }
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('is-selecting');
      window.removeEventListener('keydown', onKey);
    };
  }, [active, exit]);

  return useMemo(() => ({ active, ids, start, exit, toggle, setAll }), [active, ids, start, exit, toggle, setAll]);
}
