import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import PageHeader from '../components/PageHeader';
import ProgressRing from '../components/ProgressRing';
import QuickAdd from '../components/QuickAdd';
import Icon from '../components/Icon';
import { buildTaskIndex, buildListIndex, listStats, percentOf, rootsWithoutList } from '../logic/treeModel';
import { buildPackTree, layoutPack, viewFor, interpolateZoom, easeInOutCubic } from '../logic/packModel';
import { createTask, completeTask, uncompleteTask, restoreTask, isMissed } from '../logic/taskLogic';
import { createList } from '../logic/listLogic';
import { useTodayStr } from '../ui/treeContext';
import { toast, haptic } from '../ui/feedback';
import { arCount, STEP_FORMS } from '../utils/text';

const HIDE_DONE_KEY = 'todo_app_tree_hide_done';
const MAX_CANVAS = 620;
const GROUP_FONT = '600 12.5px "IBM Plex Sans Arabic", system-ui, sans-serif';
const LEAF_FONT = '500 11.5px "IBM Plex Sans Arabic", system-ui, sans-serif';
// اسم الدائرة الحاوية داخل حافتها العليا: خط الأساس على بُعد GROUP_LABEL_DY بكسل
// شاشة من الحافة، وأعلى الحروف على بُعد GROUP_LABEL_TOP (عنده يُقاس العرض المتاح)
const GROUP_LABEL_DY = 21;
const GROUP_LABEL_TOP = 10;

const STATE_LABELS = {
  done: 'منجزة',
  today: 'لليوم',
  pending: 'معلّقة',
  missed: 'ضائعة',
  abandoned: 'متروكة',
};

function readHideDone() {
  try {
    return localStorage.getItem(HIDE_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

function prefersReducedMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** حالة خطوة (ورقة) للّون والوصف. */
function leafState(task, today) {
  if (task.status === 'completed') return 'done';
  if (task.status === 'abandoned') return 'abandoned';
  if (isMissed(task, today)) return 'missed';
  if (task.is_in_daily_list && task.due_date === today) return 'today';
  return 'pending';
}

/** دائرة يُدخل إليها: قائمة (حتى الفارغة) أو مشروع (حتى الفارغ). غيرها خطوة تُختار. */
function isContainer(n) {
  return !!n.children || n.data.kind !== 'task' || !!n.data.group;
}

// قياس عرض النص لاختصار الأسماء الطويلة بـ"…" داخل الدائرة
let measureCtx = null;
const graphemes =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? (() => {
        const seg = new Intl.Segmenter('ar', { granularity: 'grapheme' });
        return (text) => Array.from(seg.segment(text), (s) => s.segment);
      })()
    : (text) => Array.from(text);

function fitText(text, font, maxWidth) {
  if (maxWidth < 14) return null;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text;
  measureCtx.font = font;
  if (measureCtx.measureText(text).width <= maxWidth) return text;
  // القصّ على حدود الحروف الكاملة (لا نقسم رمزاً تعبيرياً أو حرفاً مركّباً)
  const chars = graphemes(text);
  const cut = (m) => `${chars.slice(0, m).join('').trimEnd()}…`;
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measureCtx.measureText(cut(mid)).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo >= 2 ? cut(lo) : null;
}

/**
 * الأسماء الظاهرة بعد التكبير على focus: أبناؤه وأحفاده الكبار بما يكفي. اسم
 * الدائرة التي تحوي دوائر أعلاها من الداخل (حتى لا يغطي ما بداخلها)، واسم
 * غيرها في وسطها. k = تكبير العرض النهائي.
 */
function buildLabels(focus, k, percentFor, emptyText) {
  const out = [];

  function add(n, level) {
    const rs = n.r * k;
    if (n.children) {
      if (rs < (level === 1 ? 28 : 46)) return;
      // العرض المتاح = وتر الدائرة عند أعلى الحروف (أضيق نقطة في سطر الاسم)
      const d = rs - GROUP_LABEL_TOP;
      const chord = 2 * Math.sqrt(Math.max(0, rs * rs - d * d)) * 0.92;
      const pct = percentFor(n);
      const full = pct === null ? n.data.name : `${n.data.name} · ${pct}%`;
      const text = fitText(full, GROUP_FONT, chord) === full ? full : fitText(n.data.name, GROUP_FONT, chord);
      if (text) out.push({ key: n.data.key, x: n.x, y: n.y - n.r, dy: GROUP_LABEL_DY, text, group: true });
    } else {
      if (rs < (level === 1 ? 19 : 28)) return;
      const text = fitText(n.data.name, LEAF_FONT, rs * 2 * 0.8);
      if (text) out.push({ key: n.data.key, x: n.x, y: n.y, dy: 0, text, group: false });
    }
  }

  for (const c of focus.children || []) {
    add(c, 1);
    for (const g of c.children || []) add(g, 2);
  }
  if (!focus.children && emptyText) {
    out.push({ key: `${focus.data.key}:empty`, x: focus.x, y: focus.y, dy: 0, text: emptyText, group: false, muted: true });
  }
  return out;
}

/** حقل صغير لإنشاء قائمة (فرعية أو جذرية). */
function NewListForm({ parentListId, onDone }) {
  const [name, setName] = useState('');

  async function submit(e) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    try {
      await createList({ name: clean, parentListId });
      toast(`أُنشئت القائمة «${clean}»`);
      onDone();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  return (
    <form className="inline-form reveal" onSubmit={submit}>
      <input
        className="input input-sm"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDone();
        }}
        placeholder={parentListId ? 'اسم القائمة الفرعية…' : 'اسم القائمة الجديدة…'}
        aria-label="اسم القائمة"
        autoFocus
      />
      <div className="inline-form-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim()}>
          إنشاء
        </button>
        <button type="button" className="btn btn-sm" onClick={onDone}>
          إلغاء
        </button>
      </div>
    </form>
  );
}

/**
 * صفحة "الشجرة": كل مهامك كدوائر متداخلة. اضغط دائرة فتكبر بحركة ناعمة حتى
 * تملأ الشاشة وتظهر ما بداخلها، ثم اضغط داخلها لتنزل أعمق، وهكذا. الضغط خارج
 * الدائرة الحالية (أو زر الرجوع) يصعد مستوى.
 *
 * active: هل التبويب ظاهر. وهو مخفي لا نتابع قاعدة البيانات (لا إعادة حساب
 * لكل الدوائر مع كل تغيير في صفحة أخرى)، ونُحدّث مرة واحدة عند العودة إليه.
 */
export default function TreePage({ active = true }) {
  const cacheRef = useRef(undefined);
  const data = useLiveQuery(async () => {
    if (!active) return cacheRef.current; // لا قراءة = لا اشتراك أثناء الإخفاء
    const tasks = await db.tasks.toArray();
    const lists = await db.lists.toArray();
    cacheRef.current = { tasks, lists };
    return cacheRef.current;
  }, [active]);
  const rawTasks = data?.tasks;
  const rawLists = data?.lists;
  const loaded = data !== undefined;

  const today = useTodayStr();
  const index = useMemo(() => buildTaskIndex(rawTasks), [rawTasks]);
  const listIndex = useMemo(() => buildListIndex(rawLists), [rawLists]);
  const statsMemo = useMemo(() => new Map(), [index, listIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const [hideDone, setHideDone] = useState(readHideDone);
  const root = useMemo(() => layoutPack(buildPackTree(index, listIndex, { hideDone })), [index, listIndex, hideDone]);
  const nodes = useMemo(() => root.descendants(), [root]);
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.data.key, n])), [nodes]);

  const [focusKey, setFocusKey] = useState('root');
  const [trail, setTrail] = useState(['root']); // مسار آخر تكبير - للرجوع لأقرب موجود إن حُذفت الدائرة
  const [selectedKey, setSelectedKey] = useState(null);
  const [adding, setAdding] = useState(null); // 'task' | 'list' | 'step' | null

  const focus = useMemo(() => {
    let n = byKey.get(focusKey);
    for (let i = trail.length - 1; !n && i >= 0; i--) n = byKey.get(trail[i]);
    n = n || root;
    while (n.parent && !isContainer(n)) n = n.parent;
    return n;
  }, [byKey, focusKey, trail, root]);

  // موقع كل دائرة بالنسبة للحالية: ابن مباشر (هدف الضغط)، أعمق (الضغط يمرّ
  // إلى الابن الذي يحويها)، أو خارجها (الضغط يصعد مستوى)
  const focusSubtree = useMemo(() => new Set(focus.descendants()), [focus]);

  const selectedNode = selectedKey ? byKey.get(selectedKey) : null;
  const selected = selectedNode && !isContainer(selectedNode) ? selectedNode : null;

  // ---------- الحجم والتكبير ----------
  const stageRef = useRef(null);
  const worldRef = useRef(null);
  const labelsRef = useRef(null);
  const viewRef = useRef(null);
  const shownKeyRef = useRef(null);
  const frameRef = useRef(0);
  const animatingRef = useRef(false);
  const [size, setSize] = useState(0);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 0) setSize(Math.min(w, MAX_CANVAS));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!size) return;
    const paint = (v) => {
      const k = size / v[2];
      worldRef.current?.setAttribute('transform', `translate(${size / 2 - v[0] * k} ${size / 2 - v[1] * k}) scale(${k})`);
      // --k على طبقة الأسماء فقط: وضعه على كل اللوحة يعيد حساب أنماط كل الدوائر في كل إطار
      labelsRef.current?.style.setProperty('--k', String(k));
    };
    const to = viewFor(focus);
    const from = viewRef.current;
    const sameFocus = shownKeyRef.current === focus.data.key;
    shownKeyRef.current = focus.data.key;
    cancelAnimationFrame(frameRef.current);
    if (!from || sameFocus || prefersReducedMotion()) {
      animatingRef.current = false;
      viewRef.current = to;
      paint(to);
      return;
    }
    const path = interpolateZoom(from, to);
    const duration = Math.min(950, Math.max(480, path.cost * 420));
    const start = performance.now();
    animatingRef.current = true;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const v = path(easeInOutCubic(t));
      viewRef.current = v;
      paint(v);
      if (t < 1) frameRef.current = requestAnimationFrame(step);
      else animatingRef.current = false;
    };
    frameRef.current = requestAnimationFrame(step);
  }, [focus, size]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  // المسار العلوي يُظهر دائماً آخره (الدائرة الحالية) حين يطول
  const crumbsRef = useRef(null);
  useLayoutEffect(() => {
    const el = crumbsRef.current;
    if (el) el.scrollLeft = getComputedStyle(el).direction === 'rtl' ? -el.scrollWidth : el.scrollWidth;
  }, [focus]);

  // لوحة المفاتيح وقارئ الشاشة: بعد الدخول من القائمة ينتقل التركيز لعنوان
  // المستوى الجديد (بدل أن يضيع مع الزر الذي اختفى)، وبعد اختيار خطوة لأزرارها
  const headingRef = useRef(null);
  const selectedRef = useRef(null);
  const pendingFocusRef = useRef(null); // 'heading' | 'card' | null
  useEffect(() => {
    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (target === 'heading') headingRef.current?.focus();
    else if (target === 'card') selectedRef.current?.querySelector('.cp-selected-actions button')?.focus();
  }, [focus, selectedKey]);

  // بطاقة الخطوة المختارة تحت اللوحة: نُظهرها إن كانت خارج الشاشة
  useEffect(() => {
    if (!selectedKey || !selectedRef.current) return;
    selectedRef.current.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [selectedKey]);

  // ---------- الإحصاءات ----------
  function countsOf(n) {
    const { kind, list, task } = n.data;
    if (kind === 'list') return listStats(list.id, index, listIndex, statsMemo);
    // نفس قاعدة بقية التطبيق: المشروع الفارغ يُحسب خطوة واحدة (منجزة إن أُنجز)،
    // فتتطابق نسبته مع ما تعرضه القائمة والمشروع الأب
    if (kind === 'task') return index.leafCounts(task.id);
    const roots = kind === 'root' ? index.roots : rootsWithoutList(index, listIndex);
    let done = 0;
    let total = 0;
    for (const r of roots) {
      const c = index.leafCounts(r.id);
      done += c.done;
      total += c.total;
    }
    return { done, total };
  }

  function percentFor(n) {
    const { done, total } = countsOf(n);
    return total > 0 ? percentOf(done, total) : null;
  }

  const ancestorAbandoned = (task) => index.path(task.id).some((a) => a.status === 'abandoned');
  const inAbandonedBranch = (task) => task.status === 'abandoned' || ancestorAbandoned(task);

  // ---------- التنقل ----------
  function zoomTo(n, { moveFocus = false } = {}) {
    setTrail(n.ancestors().reverse().map((a) => a.data.key));
    setFocusKey(n.data.key);
    setSelectedKey(null);
    setAdding(null);
    if (moveFocus) pendingFocusRef.current = 'heading';
    haptic(6);
  }

  function goUp(opts) {
    if (focus.parent) zoomTo(focus.parent, opts);
  }

  function activate(n, { fromList = false } = {}) {
    if (isContainer(n)) {
      zoomTo(n, { moveFocus: fromList });
      return;
    }
    const picking = selectedKey !== n.data.key;
    setSelectedKey(picking ? n.data.key : null);
    setAdding(null);
    if (fromList && picking) pendingFocusRef.current = 'card';
  }

  function onCanvasClick(e) {
    // أثناء حركة التكبير تتحرك الدوائر تحت الإصبع: نقرة ثانية سريعة كانت تنزل مستويين
    if (animatingRef.current) return;
    const el = e.target.closest ? e.target.closest('[data-key]') : null;
    const n = el ? byKey.get(el.dataset.key) : null;
    if (n === focus) {
      setSelectedKey(null);
      return;
    }
    let stepNode = n;
    while (stepNode && stepNode.parent && stepNode.parent !== focus) stepNode = stepNode.parent;
    if (!stepNode || stepNode.parent !== focus) {
      goUp(); // خارج الدائرة الحالية
      return;
    }
    activate(stepNode);
  }

  function onEscape(e, opts) {
    if (e.key === 'Escape' && focus.parent) {
      e.preventDefault();
      goUp(opts);
    }
  }

  function toggleHideDone() {
    setHideDone((v) => {
      const next = !v;
      try {
        localStorage.setItem(HIDE_DONE_KEY, next ? '1' : '0');
      } catch {
        // لا شيء
      }
      return next;
    });
  }

  // ---------- الإضافة والإجراءات ----------
  const fd = focus.data;
  const focusTask = fd.kind === 'task' ? fd.task : null;
  const focusLocked = !!focusTask && inAbandonedBranch(focusTask); // داخل فرع متروك: لا إضافة
  const canAddTask = fd.kind === 'list' || (!!focusTask && !focusLocked);
  const canAddList = fd.kind === 'list' || fd.kind === 'root';
  const canRestoreFocus = !!focusTask && focusTask.status === 'abandoned' && !ancestorAbandoned(focusTask);
  const focusIsEmptyProject = !!focusTask && index.children(focusTask.id).length === 0;

  async function addIntoFocus({ title, type }) {
    if (fd.kind === 'list') {
      await createTask({ title, type, parentId: null, dueDate: today, listId: fd.list.id });
    } else if (focusTask) {
      await createTask({ title, type, parentId: focusTask.id, dueDate: today });
    }
  }

  async function addStepToSelected({ title, type }) {
    const t = selected.data.task;
    await createTask({ title, type, parentId: t.id, dueDate: today });
    // صارت مشروعاً: ندخل إليها ونبقي حقل الإضافة مفتوحاً لخطوات أخرى
    setTrail(selected.ancestors().reverse().map((a) => a.data.key));
    setFocusKey(selected.data.key);
    setSelectedKey(null);
    setAdding('task');
  }

  async function run(action, success) {
    try {
      await action();
      if (success) toast(success);
    } catch (err) {
      toast(err?.message || 'حدث خطأ غير متوقع', { tone: 'error' });
    }
  }

  function toggleDone(t) {
    if (t.status === 'completed') return run(() => uncompleteTask(t.id));
    haptic(10);
    return run(() => completeTask(t.id), `أُنجزت «${t.title}»`);
  }

  // ---------- العرض ----------
  const crumbs = focus.ancestors().reverse();
  const focusCounts = countsOf(focus);
  const focusPercent = percentOf(focusCounts.done, focusCounts.total);
  const kids = (fd.children || []).map((c) => byKey.get(c.key)).filter(Boolean);
  const isEmptyApp = loaded && !root.children;

  let emptyText = null;
  if (!focus.children) {
    if (focusTask && !focusIsEmptyProject) emptyText = 'خطواتها المنجزة مخفية';
    else if (canAddTask || canAddList) emptyText = 'فارغة — أضف من الأسفل';
    else emptyText = 'فارغة';
  }

  const k = size ? size / viewFor(focus)[2] : 1;
  const labels = size ? buildLabels(focus, k, percentFor, emptyText) : [];

  function focusMeta() {
    const parts = [];
    if (focusTask && focusTask.status === 'abandoned') parts.push('متروك');
    else if (focusTask && ancestorAbandoned(focusTask)) parts.push('داخل مشروع متروك');
    if (focusIsEmptyProject) {
      if (focusTask.status === 'completed') parts.push('مشروع فارغ · منجز');
      else parts.push(canAddTask ? 'مشروع فارغ — أضف أول خطوة' : 'مشروع فارغ');
    }
    else if (focusCounts.total === 0) parts.push(fd.kind === 'root' ? 'لا مهام بعد' : 'فارغة');
    else parts.push(`أُنجز ${focusCounts.done} من ${arCount(focusCounts.total, STEP_FORMS)}`);
    return parts.join(' · ');
  }

  function metaOf(n) {
    const { kind, task } = n.data;
    if (kind === 'task' && !isContainer(n)) return STATE_LABELS[leafState(task, today)];
    const prefix = kind === 'task' && task.status === 'abandoned' ? 'متروك · ' : '';
    if (kind === 'task' && index.children(task.id).length === 0) {
      return `${prefix}مشروع فارغ${task.status === 'completed' ? ' · منجز' : ''}`;
    }
    const { done, total } = countsOf(n);
    if (total === 0) return `${prefix}فارغة`;
    const hidden = kind === 'task' && !n.children ? ' · المنجز مخفي' : ` · ${percentOf(done, total)}%`;
    return `${prefix}${done} من ${arCount(total, STEP_FORMS)}${hidden}`;
  }

  function dotClass(n) {
    const { kind, task } = n.data;
    if (kind === 'list') return 'is-list';
    if (kind === 'orphans') return 'is-orphans';
    if (isContainer(n)) {
      if (task.status === 'completed') return 'is-group is-done';
      if (task.status === 'abandoned') return 'is-group is-abandoned';
      return 'is-group';
    }
    return `is-${leafState(task, today)}`;
  }

  function nodeClass(n) {
    const { kind, task } = n.data;
    let c;
    if (kind === 'root') c = 'cp-node is-root';
    else if (kind === 'list') c = 'cp-node is-list';
    else if (kind === 'orphans') c = 'cp-node is-orphans';
    else if (isContainer(n)) {
      c = `cp-node is-group${n.depth % 2 ? ' is-alt' : ''}`;
      if (task.status === 'completed') c += ' is-done';
      else if (task.status === 'abandoned') c += ' is-abandoned';
    } else c = `cp-node is-leaf is-${leafState(task, today)}`;

    if (n === focus) c += ' is-focus';
    else if (n.parent === focus) c += ' is-target';
    else if (focusSubtree.has(n)) c += ' is-deep';
    else c += ' is-outside';
    if (n.data.key === selectedKey) c += ' is-selected';
    return c;
  }

  const sel = selected ? selected.data.task : null;

  return (
    <main className="page">
      <PageHeader eyebrow="كل مهامك في مكان واحد" title="الشجرة" />

      <nav className="cp-bar" aria-label="موقعك في الشجرة">
        <button
          type="button"
          className="icon-btn cp-back"
          onClick={() => goUp()}
          disabled={!focus.parent}
          aria-label="رجوع مستوى للأعلى"
          title="رجوع"
        >
          <Icon name="chevron-left" size={20} className="is-flipped" />
        </button>
        <ol className="cp-crumbs" ref={crumbsRef}>
          {crumbs.map((a, i) => (
            <li key={a.data.key}>
              {i > 0 && <Icon name="chevron-left" size={14} className="cp-crumb-sep" />}
              <button
                type="button"
                className={`cp-crumb ${a === focus ? 'is-current' : ''}`}
                onClick={() => a !== focus && zoomTo(a)}
                aria-current={a === focus ? 'location' : undefined}
              >
                {a.data.name}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div
        className="cp-stage"
        ref={stageRef}
        onKeyDown={(e) => onEscape(e)}
        tabIndex={0}
        aria-label="دوائر المهام: Escape للرجوع مستوى"
      >
        {size > 0 && (
          <svg
            className={`cp-svg${focus.parent ? ' can-go-up' : ''}`}
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            onClick={onCanvasClick}
            role="img"
            aria-label={`دوائر المهام — أنت في «${fd.name}». استعمل القائمة أسفلها للتنقل بلوحة المفاتيح.`}
          >
            <rect className="cp-bg" width={size} height={size} />
            <g ref={worldRef}>
              {nodes.map((n) => (
                <circle key={n.data.key} data-key={n.data.key} cx={n.x} cy={n.y} r={n.r} className={nodeClass(n)} />
              ))}
              <g ref={labelsRef} className="cp-labels">
                {labels.map((l) => (
                  <g key={l.key} transform={`translate(${l.x} ${l.y})`}>
                    <text
                      className={`cp-label ${l.group ? 'is-group' : 'is-leaf'}${l.muted ? ' is-muted' : ''}`}
                      y={l.dy}
                      textAnchor="middle"
                      dominantBaseline={l.group ? 'auto' : 'central'}
                    >
                      {l.text}
                    </text>
                  </g>
                ))}
              </g>
            </g>
          </svg>
        )}
      </div>

      <div className="cp-legend" aria-hidden="true">
        <span>
          <i className="cp-dot is-done" />
          منجزة
        </span>
        <span>
          <i className="cp-dot is-today" />
          لليوم
        </span>
        <span>
          <i className="cp-dot is-pending" />
          معلّقة
        </span>
        <span>
          <i className="cp-dot is-missed" />
          ضائعة
        </span>
        <span>
          <i className="cp-dot is-abandoned" />
          متروكة
        </span>
      </div>

      <section className="card cp-panel" aria-label={`محتوى «${fd.name}»`}>
        <div className="cp-focus">
          <ProgressRing percent={focusPercent} size={44} />
          <div className="cp-focus-text">
            <h2 className="cp-focus-name" ref={headingRef} tabIndex={-1}>
              {fd.name}
            </h2>
            <p className="cp-focus-meta num">{focusMeta()}</p>
          </div>
          <button
            type="button"
            className={`chip-toggle cp-hide ${hideDone ? 'is-on' : ''}`}
            onClick={toggleHideDone}
            aria-pressed={hideDone}
          >
            <Icon name={hideDone ? 'check-circle' : 'circle'} size={16} />
            إخفاء المنجز
          </button>
        </div>

        {(canAddTask || canAddList || canRestoreFocus || (focusIsEmptyProject && !focusLocked)) && (
          <div className="cp-add-row">
            {canRestoreFocus && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => run(() => restoreTask(focusTask.id), 'استُعيد المشروع')}
              >
                <Icon name="undo" size={16} />
                استعادة المشروع
              </button>
            )}
            {canAddTask && (
              <button
                type="button"
                className={`btn btn-sm ${adding === 'task' ? 'btn-primary' : ''}`}
                onClick={() => setAdding((a) => (a === 'task' ? null : 'task'))}
              >
                <Icon name="plus" size={16} />
                {focusTask ? 'خطوة' : 'مهمة'}
              </button>
            )}
            {canAddList && (
              <button
                type="button"
                className={`btn btn-sm ${adding === 'list' ? 'btn-primary' : ''}`}
                onClick={() => setAdding((a) => (a === 'list' ? null : 'list'))}
              >
                <Icon name="folder-plus" size={16} />
                {fd.kind === 'root' ? 'قائمة جديدة' : 'قائمة فرعية'}
              </button>
            )}
            {focusIsEmptyProject && !focusLocked && (
              <button type="button" className="btn btn-sm" onClick={() => toggleDone(focusTask)}>
                <Icon name={focusTask.status === 'completed' ? 'undo' : 'check'} size={16} />
                {focusTask.status === 'completed' ? 'تراجع عن الإنجاز' : 'إنجاز'}
              </button>
            )}
          </div>
        )}

        {adding === 'task' && canAddTask && (
          <div className="reveal cp-add-form">
            <QuickAdd
              compact
              allowType
              autoFocus
              placeholder={focusTask ? `خطوة في «${fd.name}»…` : `مهمة أو مشروع في «${fd.name}»…`}
              onAdd={addIntoFocus}
              onCancel={() => setAdding(null)}
            />
          </div>
        )}
        {adding === 'list' && canAddList && (
          <NewListForm parentListId={fd.kind === 'list' ? fd.list.id : null} onDone={() => setAdding(null)} />
        )}

        {sel && (
          <div className="cp-selected reveal" ref={selectedRef}>
            <div className="cp-selected-head">
              <i className={`cp-dot ${dotClass(selected)}`} />
              <span className="cp-selected-title">{selected.data.name}</span>
              <span className="cp-selected-state">{metaOf(selected)}</span>
              <button type="button" className="icon-btn" onClick={() => setSelectedKey(null)} aria-label="إغلاق">
                <Icon name="x" size={18} />
              </button>
            </div>
            <div className="cp-selected-actions">
              {sel.status === 'abandoned' ? (
                ancestorAbandoned(sel) ? (
                  <p className="cp-hint">داخل مشروع متروك — استعد المشروع أولاً.</p>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => run(() => restoreTask(sel.id), 'استُعيدت المهمة')}>
                    <Icon name="undo" size={16} />
                    استعادة
                  </button>
                )
              ) : (
                <button
                  type="button"
                  className={`btn btn-sm ${sel.status === 'completed' ? '' : 'btn-primary'}`}
                  onClick={() => toggleDone(sel)}
                >
                  <Icon name={sel.status === 'completed' ? 'undo' : 'check'} size={16} />
                  {sel.status === 'completed' ? 'تراجع عن الإنجاز' : 'إنجاز'}
                </button>
              )}
              {!inAbandonedBranch(sel) && (
                <button
                  type="button"
                  className={`btn btn-sm ${adding === 'step' ? 'btn-primary' : ''}`}
                  onClick={() => setAdding((a) => (a === 'step' ? null : 'step'))}
                >
                  <Icon name="split" size={16} />
                  قسّمها لخطوات
                </button>
              )}
            </div>
            {adding === 'step' && !inAbandonedBranch(sel) && (
              <div className="reveal cp-add-form">
                <QuickAdd
                  compact
                  autoFocus
                  placeholder={`خطوة في «${selected.data.name}»…`}
                  onAdd={addStepToSelected}
                  onCancel={() => setAdding(null)}
                />
              </div>
            )}
          </div>
        )}

        {kids.length > 0 && (
          <ul className="cp-kids" onKeyDown={(e) => onEscape(e, { moveFocus: true })}>
            {kids.map((n) => {
              const container = isContainer(n);
              return (
                <li key={n.data.key}>
                  <button
                    type="button"
                    className={`cp-kid ${n.data.key === selectedKey ? 'is-selected' : ''}`}
                    onClick={() => activate(n, { fromList: true })}
                    aria-pressed={container ? undefined : n.data.key === selectedKey}
                  >
                    <i className={`cp-dot ${dotClass(n)}`} />
                    <span className="cp-kid-text">
                      <span className="cp-kid-name">{n.data.name}</span>
                      <span className="cp-kid-meta num">{metaOf(n)}</span>
                    </span>
                    {container && <Icon name="chevron-left" size={16} className="cp-kid-go" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {isEmptyApp && <p className="cp-note">أنشئ أول قائمة لتبدأ ببناء شجرة مهامك.</p>}
      </section>
    </main>
  );
}
