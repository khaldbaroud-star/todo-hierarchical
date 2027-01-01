import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import ListBrowser from './ListBrowser';
import Icon from './Icon';

/**
 * لوحة جانبية منزلقة (Drawer) تحتضن ListBrowser. لا تلمس أي منطق داخلي في
 * ListBrowser - فقط تتحكم في الظهور/الإخفاء وتُغلق تلقائياً بعد اختيار قائمة.
 * تُرسم في body عبر Portal، وتقفل تمرير الصفحة خلفها أثناء فتحها.
 * زر "تحديد" يتيح اختيار عدة قوائم وحذفها معاً (picked: القوائم المختارة).
 */
export default function ListDrawer({ open, onClose, currentListId, onNavigate }) {
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState(() => new Set());

  const exitSelect = useCallback(() => {
    setSelecting(false);
    setPicked(new Set());
  }, []);

  const close = useCallback(() => {
    exitSelect();
    onClose();
  }, [exitSelect, onClose]);

  // إغلاق بمفتاح Escape (وأثناء التحديد: ينهي التحديد أولاً) + قفل تمرير الصفحة الخلفية
  useEffect(() => {
    if (!open) return undefined;
    function handleKey(e) {
      if (e.key !== 'Escape' || document.querySelector('.dialog-backdrop')) return;
      if (selecting) exitSelect();
      else close();
    }
    window.addEventListener('keydown', handleKey);
    document.body.classList.add('is-locked');
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.classList.remove('is-locked');
    };
  }, [open, close, selecting, exitSelect]);

  function handleNavigate(listId) {
    onNavigate(listId);
    close();
  }

  return createPortal(
    <>
      <div className={`drawer-backdrop ${open ? 'is-open' : ''}`} onClick={close} />

      <aside
        className={`drawer ${open ? 'is-open' : ''}`}
        aria-hidden={!open}
        inert={!open}
        aria-label="القوائم"
      >
        <div className="drawer-head">
          <h2 className="drawer-title">{selecting ? 'حدّد القوائم' : 'القوائم'}</h2>
          <button
            type="button"
            className={`icon-btn ${selecting ? 'is-on' : ''}`}
            onClick={() => (selecting ? exitSelect() : setSelecting(true))}
            aria-pressed={selecting}
            title={selecting ? 'إنهاء التحديد' : 'تحديد عدة قوائم'}
            aria-label={selecting ? 'إنهاء التحديد' : 'تحديد عدة قوائم'}
          >
            <Icon name="check-square" size={20} />
          </button>
          <button type="button" className="icon-btn" onClick={close} aria-label="إغلاق">
            <Icon name="x" size={20} />
          </button>
        </div>

        <div className="drawer-body">
          <ListBrowser
            currentListId={currentListId}
            onNavigate={handleNavigate}
            selection={selecting ? { picked, setPicked, exit: exitSelect } : null}
          />
        </div>
      </aside>
    </>,
    document.body
  );
}
