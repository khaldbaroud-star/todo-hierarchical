import { useState } from 'react';

/**
 * حاوية تُطوى/تُفتح بحركة ناعمة (انتقال الارتفاع عبر grid-template-rows).
 * لا تُنشئ المحتوى إلا عند أول فتح (أداء أفضل مع الأشجار الكبيرة)، ثم تُبقيه
 * لتظهر حركة الطي أيضاً. المحتوى المطوي يصبح inert فلا يصله التركيز.
 */
export default function Collapsible({ open, children }) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  return (
    <div className={`collapse ${open ? 'is-open' : ''}`} inert={!open}>
      <div className="collapse-inner">{mounted ? children : null}</div>
    </div>
  );
}
