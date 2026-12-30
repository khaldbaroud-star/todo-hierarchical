import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

/**
 * قائمة منبثقة صغيرة مرتبطة بزر (anchorRef). تُرسم عبر Portal في body حتى
 * لا تُقصّ داخل أي حاوية مطوية، وتنقلب للأعلى تلقائياً إذا لم يتسع لها
 * المكان أسفل الزر. تُغلق بالضغط خارجها، بـ Escape، أو عند التمرير.
 */
export default function Menu({ open, anchorRef, onClose, label, children }) {
  const menuRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const [pos, setPos] = useState(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;

    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;

    // الأزرار في نهاية السطر (يسار الشاشة في RTL): نفتح القائمة نحو الداخل
    let left = r.left;
    left = Math.max(margin, Math.min(left, vw - mw - margin));

    let top = r.bottom + 6;
    let originY = 'top';
    if (top + mh > vh - margin && r.top - mh - 6 > margin) {
      top = r.top - mh - 6;
      originY = 'bottom';
    }
    top = Math.max(margin, Math.min(top, vh - mh - margin));

    setPos({ top, left, origin: `${originY} left` });
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return undefined;

    function close() {
      onCloseRef.current?.();
    }
    function onPointerDown(e) {
      if (menuRef.current?.contains(e.target)) return;
      if (anchorRef.current?.contains(e.target)) return;
      close();
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    function onScroll(e) {
      if (menuRef.current?.contains(e.target)) return;
      close();
    }

    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open, anchorRef]);

  if (!open) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="menu"
      role="menu"
      aria-label={label}
      // الأحداث داخل Portal تصعد في شجرة React لأب المكوّن؛ نوقفها حتى لا
      // يُفعَّل مثلاً النقر على صف القائمة الأب عند اختيار عنصر من هنا.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={
        pos
          ? { top: pos.top, left: pos.left, transformOrigin: pos.origin }
          : { top: 0, left: 0, visibility: 'hidden' }
      }
    >
      {children}
    </div>,
    document.body
  );
}

export function MenuItem({ icon, danger = false, onSelect, children }) {
  return (
    <button type="button" role="menuitem" className={`menu-item ${danger ? 'is-danger' : ''}`} onClick={onSelect}>
      {icon && <Icon name={icon} size={18} />}
      <span>{children}</span>
    </button>
  );
}
