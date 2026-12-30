import { useState } from 'react';
import Icon from './Icon';
import { haptic } from '../ui/feedback';

/**
 * إدخال سريع: يكتب المستخدم عنوان المهمة ويضغط Enter (أو زر الإرسال على
 * الهاتف) لإضافتها فوراً. يبقى التركيز في الحقل بعد الإضافة لإدخال عدة مهام
 * متتالية بسرعة. خيار النوع (مهمة / مشروع) يظهر بسلاسة عند التركيز فقط.
 */
export default function QuickAdd({
  onAdd,
  placeholder = 'اكتب مهمة جديدة…',
  allowType = false,
  compact = false,
  autoFocus = false,
  onCancel,
}) {
  const [text, setText] = useState('');
  const [type, setType] = useState('single');
  const [error, setError] = useState('');

  const canSubmit = text.trim().length > 0;

  async function submit() {
    const title = text.trim();
    if (!title) return;

    // نفرّغ الحقل فوراً (قبل انتهاء الحفظ) حتى يستطيع المستخدم كتابة المهمة
    // التالية مباشرة دون أن يُمسح ما يكتبه عند انتهاء الحفظ السابق.
    setText('');
    setError('');
    try {
      await onAdd({ title, type });
      haptic(8);
    } catch (err) {
      // نُرجع النص إذا فشل الحفظ (ما لم يكن المستخدم قد بدأ كتابة شيء آخر).
      setText((current) => (current ? current : title));
      setError(err?.message || 'تعذّرت إضافة العنصر. حاول مرة أخرى.');
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && onCancel) {
      onCancel();
    }
  }

  // نمنع سرقة التركيز من الحقل عند الضغط على الأزرار، حتى لا تُغلق لوحة
  // المفاتيح في الهاتف بين إضافة وأخرى.
  const keepFocus = (e) => e.preventDefault();

  return (
    <div className={`quick-add ${compact ? 'is-compact' : ''} ${text ? 'has-text' : ''}`}>
      <div className="qa-row">
        <span className="qa-lead">
          <Icon name={type === 'composite' ? 'layers' : 'circle'} size={compact ? 18 : 20} />
        </span>
        <input
          className="qa-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={placeholder}
          autoFocus={autoFocus}
          autoComplete="off"
        />
        <button
          type="button"
          className="qa-submit"
          onMouseDown={keepFocus}
          onClick={submit}
          disabled={!canSubmit}
          aria-label="إضافة"
          title="إضافة"
        >
          <Icon name="arrow-up" size={compact ? 17 : 19} strokeWidth={2.4} />
        </button>
      </div>

      {allowType && (
        <div className="qa-options">
          <div className="qa-options-inner">
            <div className="qa-options-row">
              <div className="segmented" role="group" aria-label="نوع العنصر">
                <button
                  type="button"
                  aria-pressed={type === 'single'}
                  onMouseDown={keepFocus}
                  onClick={() => setType('single')}
                >
                  <Icon name="check-circle" size={15} />
                  مهمة
                </button>
                <button
                  type="button"
                  aria-pressed={type === 'composite'}
                  onMouseDown={keepFocus}
                  onClick={() => setType('composite')}
                >
                  <Icon name="layers" size={15} />
                  مشروع
                </button>
              </div>
              <span className="qa-hint">
                {type === 'composite' ? 'يحتوي مهاماً فرعية وتقدّماً محسوباً' : 'عنصر واحد يُنجز بنقرة'}
              </span>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="qa-error">
          {error}
        </div>
      )}
    </div>
  );
}
