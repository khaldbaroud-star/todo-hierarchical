import { createPortal } from 'react-dom';
import Icon from './Icon';

/**
 * شريطا وضع التحديد: علوي (العدد + تحديد الكل + إنهاء) وسفلي يغطي شريط
 * التبويبات بإجراءات على المحدد. يُرسمان في body: صفحات التطبيق تتحرك أثناء
 * الدخول والسحب (transform)، وهذا كان سيحرّك العناصر الثابتة معها.
 *
 * - total: عدد ما يشمله "تحديد الكل"؛ allSelected: كلها محددة (الزر يصبح "إلغاء")
 * - actions: [{ key, icon, label, onClick, disabled, danger }]
 */
export default function SelectionBar({ count, total, allSelected, onToggleAll, onExit, actions, noun = 'محدد' }) {
  return createPortal(
    <>
      <div className="sel-top" role="toolbar" aria-label="وضع التحديد">
        <div className="sel-top-inner">
          <button type="button" className="icon-btn" onClick={onExit} aria-label="إنهاء التحديد" title="إنهاء التحديد">
            <Icon name="x" size={20} />
          </button>
          <span className="sel-count num" aria-live="polite">
            {count === 0 ? 'اختر عناصر' : `${count} ${noun}`}
          </span>
          <button type="button" className="btn btn-sm sel-all" onClick={onToggleAll} disabled={total === 0}>
            <Icon name={allSelected ? 'x' : 'check-square'} size={16} />
            {allSelected ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
          </button>
        </div>
      </div>

      <div className="sel-actions" role="toolbar" aria-label="إجراءات على المحدد">
        <div className="sel-actions-inner" style={{ '--n': actions.length }}>
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              className={`sel-action ${a.danger ? 'is-danger' : ''}`}
              onClick={a.onClick}
              disabled={count === 0 || a.disabled}
            >
              <Icon name={a.icon} size={21} />
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </>,
    document.body
  );
}
