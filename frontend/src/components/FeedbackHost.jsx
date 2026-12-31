import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { subscribe, getSnapshot, resolveDialog, dismissToast, runToastAction } from '../ui/feedback';

function ConfirmDialog({ dialog }) {
  const cancelRef = useRef(null);
  const confirmRef = useRef(null);
  const isDanger = dialog.tone === 'danger';

  useEffect(() => {
    // في العمليات الخطرة نضع التركيز على "إلغاء" افتراضياً
    const target = isDanger ? cancelRef.current : confirmRef.current;
    target?.focus({ preventScroll: true });

    function onKey(e) {
      if (e.key === 'Escape') resolveDialog(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog.id, isDanger]);

  return (
    <div
      className={`dialog-backdrop ${dialog.closing ? 'is-closing' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) resolveDialog(false);
      }}
    >
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <div className={`dialog-icon ${isDanger ? 'is-danger' : ''}`}>
          <Icon name={isDanger ? 'alert' : 'sparkles'} size={22} />
        </div>
        <h2 id="dialog-title" className="dialog-title">
          {dialog.title}
        </h2>
        {dialog.message && <p className="dialog-message">{dialog.message}</p>}
        <div className="dialog-actions">
          <button
            ref={confirmRef}
            type="button"
            className={`btn ${isDanger ? 'btn-danger-solid' : 'btn-primary'}`}
            onClick={() => resolveDialog(true)}
          >
            {dialog.confirmText}
          </button>
          <button ref={cancelRef} type="button" className="btn" onClick={() => resolveDialog(false)}>
            {dialog.cancelText}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * يُعرض مرة واحدة في جذر التطبيق: يرسم رسائل التنبيه ونافذة التأكيد الحالية.
 */
export default function FeedbackHost() {
  const { toasts, dialog } = useSyncExternalStore(subscribe, getSnapshot);

  return createPortal(
    <>
      <div className="toast-host" aria-live="polite" role="status">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast ${t.tone === 'error' ? 'is-error' : ''} ${t.leaving ? 'is-leaving' : ''}`}
            onClick={() => dismissToast(t.id)}
          >
            <span className="toast-icon">
              <Icon name={t.tone === 'error' ? 'alert' : 'check-circle'} size={18} />
            </span>
            <span className="toast-text">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="toast-action"
                onClick={(e) => {
                  e.stopPropagation();
                  runToastAction(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
      {dialog && <ConfirmDialog dialog={dialog} />}
    </>,
    document.body
  );
}
