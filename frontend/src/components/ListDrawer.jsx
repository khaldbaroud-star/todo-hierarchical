import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import ListBrowser from './ListBrowser';
import Icon from './Icon';

/**
 * لوحة جانبية منزلقة (Drawer) تحتضن ListBrowser. لا تلمس أي منطق داخلي في
 * ListBrowser - فقط تتحكم في الظهور/الإخفاء وتُغلق تلقائياً بعد اختيار قائمة.
 * تُرسم في body عبر Portal، وتقفل تمرير الصفحة خلفها أثناء فتحها.
 */
export default function ListDrawer({ open, onClose, currentListId, onNavigate }) {
  // إغلاق بمفتاح Escape + قفل تمرير الصفحة الخلفية
  useEffect(() => {
    if (!open) return undefined;
    function handleKey(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    document.body.classList.add('is-locked');
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.classList.remove('is-locked');
    };
  }, [open, onClose]);

  function handleNavigate(listId) {
    onNavigate(listId);
    onClose();
  }

  return createPortal(
    <>
      <div className={`drawer-backdrop ${open ? 'is-open' : ''}`} onClick={onClose} />

      <aside
        className={`drawer ${open ? 'is-open' : ''}`}
        aria-hidden={!open}
        inert={!open}
        aria-label="القوائم"
      >
        <div className="drawer-head">
          <h2 className="drawer-title">القوائم</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="إغلاق">
            <Icon name="x" size={20} />
          </button>
        </div>

        <div className="drawer-body">
          <ListBrowser currentListId={currentListId} onNavigate={handleNavigate} />
        </div>
      </aside>
    </>,
    document.body
  );
}
