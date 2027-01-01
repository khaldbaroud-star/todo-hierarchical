import { useEffect, useRef } from 'react';

// حواف الشاشة محجوزة لإيماءة "رجوع" في النظام (أندرويد/آيفون)
const EDGE = 20;
// مسافة قبل أن نقرر: سحب أفقي (تبديل تبويب) أم تمرير عمودي
const LOCK = 10;
// ما يبدأ عليه السحب ولا يجب أن يبدّل التبويب
const BLOCK =
  'input, textarea, select, [contenteditable="true"], [data-no-swipe], .drag-handle, [role="menu"], [role="dialog"]';

/** هل بين العنصر والغلاف عنصر يتمرّر أفقياً (شريط القوائم الفرعية، مسار الشجرة...)؟ */
function insideHorizontalScroller(el, stop) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 1) {
      const ox = getComputedStyle(n).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}

/**
 * السحب الأفقي بإصبع واحد بين التبويبات. الصفحة الحالية تتبع الإصبع، وعند
 * الإفلات بعد مسافة كافية (أو بسرعة) ننتقل للتبويب المجاور؛ وإلا تعود لمكانها.
 * في الواجهة العربية (RTL) التبويب التالي على اليسار: السحب نحو اليمين يُظهره.
 *
 * opts (تُقرأ في كل حركة، فلا حاجة لإعادة ربط المستمعات):
 *  - enabled(): هل السحب متاح الآن
 *  - canGo(delta): هل يوجد تبويب في هذا الاتجاه (+1 التالي، -1 السابق)
 *  - go(delta): الانتقال
 *  - activeEl(): عنصر الصفحة الظاهرة (لتحريكه مع الإصبع)
 */
export function useSwipeTabs(containerRef, opts) {
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return undefined;
    let g = null; // الإيماءة الجارية
    let frame = 0;
    let suppressClickUntil = 0;

    const rtl = () => getComputedStyle(root).direction === 'rtl';
    // الإصبع نحو اليمين (dx > 0) = التالي في RTL، والسابق في LTR
    const deltaOf = (dx) => ((dx > 0) === rtl() ? 1 : -1);

    function clearStyles(el) {
      if (!el) return;
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
    }

    function springBack(el) {
      if (!el) return;
      el.style.transition = 'transform 0.26s var(--ease-out), opacity 0.26s var(--ease-out)';
      el.style.transform = '';
      el.style.opacity = '';
      setTimeout(() => {
        if (!el.style.transform) el.style.transition = '';
      }, 300);
    }

    function paint() {
      frame = 0;
      if (!g || g.state !== 'swiping' || !g.el) return;
      const w = window.innerWidth || 1;
      const ok = optsRef.current.canGo(deltaOf(g.dx));
      // لا تبويب في هذا الاتجاه: مقاومة خفيفة فقط (يعرف المستخدم أنه الطرف)
      const off = ok ? g.dx * 0.6 : g.dx * 0.16;
      g.el.style.transform = `translate3d(${off}px, 0, 0)`;
      g.el.style.opacity = ok ? String(1 - Math.min(0.45, (Math.abs(g.dx) / w) * 0.7)) : '';
    }

    // بدأ وضع التحديد أو فُتحت لوحة أثناء الإيماءة (ضغط مطوّل ثم سحب): لا تبديل
    function blocked() {
      const body = document.body.classList;
      return body.contains('is-locked') || body.contains('is-selecting');
    }

    function end(e, cancelled) {
      if (!g || (e && e.pointerId !== g.id)) return;
      const gesture = g;
      g = null;
      cancelAnimationFrame(frame);
      frame = 0;
      if (gesture.state !== 'swiping') return;
      // السحب انتهى فوق زر: لا "نقرة" عليه
      suppressClickUntil = performance.now() + 400;
      const { dx } = gesture;
      const w = window.innerWidth || 1;
      // السرعة من آخر ~100ms من الحركة
      const s = gesture.samples;
      const first = s.find((p) => p.t >= s[s.length - 1].t - 100) || s[0];
      const last = s[s.length - 1];
      const v = last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0; // px/ms
      const delta = deltaOf(dx);
      const fast = Math.abs(dx) > 40 && Math.abs(v) > 0.45 && Math.sign(v) === Math.sign(dx);
      const commit =
        !cancelled && !blocked() && optsRef.current.canGo(delta) && (Math.abs(dx) > w * 0.25 || fast);
      if (commit) {
        optsRef.current.go(delta, { swipe: true });
        clearStyles(gesture.el);
      } else {
        springBack(gesture.el);
      }
    }

    function onDown(e) {
      if (e.pointerType !== 'touch' || !e.isPrimary) return;
      // لمسة أولى جديدة = كل لمسة سابقة انتهت. إيماءة عالقة (لم يصل رفع إصبعها
      // إلى هنا، كأن أزيل العنصر الملموس) لا يجب أن تعطّل السحب للأبد.
      if (g) {
        if (g.state === 'swiping') springBack(g.el);
        cancelAnimationFrame(frame);
        frame = 0;
        g = null;
      }
      if (!optsRef.current.enabled()) return;
      // لوحة أو نافذة مفتوحة، أو وضع التحديد: لا تبديل للتبويب
      if (blocked()) return;
      const w = window.innerWidth;
      if (e.clientX < EDGE || e.clientX > w - EDGE) return;
      const t = e.target;
      if (!(t instanceof Element) || t.closest(BLOCK) || insideHorizontalScroller(t, root)) return;
      g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, state: 'pending', el: null, samples: [] };
    }

    function onMove(e) {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x0;
      const dy = e.clientY - g.y0;
      if (g.state === 'pending') {
        if (Math.abs(dx) > LOCK && Math.abs(dx) > Math.abs(dy) * 1.3) {
          if (blocked()) {
            g = null;
            return;
          }
          g.state = 'swiping';
          g.el = optsRef.current.activeEl();
          if (g.el) {
            g.el.style.transition = 'none';
            // حركة الدخول إن كانت جارية تغلب style: نوقفها كي تتبع الصفحة الإصبع
            g.el.getAnimations?.().forEach((a) => a.cancel());
          }
          try {
            root.setPointerCapture(e.pointerId);
          } catch {
            // لا شيء
          }
        } else if (Math.abs(dy) > LOCK) {
          g = null; // تمرير عمودي: نتركه للمتصفح
          return;
        } else {
          return;
        }
      }
      g.dx = dx;
      g.samples.push({ t: e.timeStamp, x: e.clientX });
      if (g.samples.length > 12) g.samples.shift();
      if (!frame) frame = requestAnimationFrame(paint);
    }

    const onUp = (e) => end(e, false);
    // المتصفح أخذ الإيماءة (تمرير عمودي، تكبير بإصبعين...)
    const onCancel = (e) => end(e, true);

    function onClickCapture(e) {
      if (performance.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    }

    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onCancel);
    root.addEventListener('click', onClickCapture, true);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onCancel);
      root.removeEventListener('click', onClickCapture, true);
    };
  }, [containerRef]);
}
