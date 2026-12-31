import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import TaskTree from '../components/TaskTree';
import QuickAdd from '../components/QuickAdd';
import PageHeader from '../components/PageHeader';
import ProgressRing from '../components/ProgressRing';
import Collapsible from '../components/Collapsible';
import Icon from '../components/Icon';
import { TaskIndexProvider, TreeOptionsProvider } from '../components/TreeProviders';
import { buildTaskIndex, buildListIndex, rootsOfList, rootsWithoutList, listStats, percentOf } from '../logic/treeModel';
import { createTask } from '../logic/taskLogic';
import { createList } from '../logic/listLogic';
import { useTreeOptions } from '../ui/treeContext';
import { toast } from '../ui/feedback';
import { todayStr } from '../utils/date';
import { normalizeForSearch, arCount, STEP_FORMS, LIST_FORMS } from '../utils/text';

const HIDE_DONE_KEY = 'todo_app_tree_hide_done';

function readHideDone() {
  try {
    return localStorage.getItem(HIDE_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

/** حقل نصي صغير لإنشاء قائمة (فرعية أو جذرية) مباشرة من الشجرة. */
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
 * عقدة قائمة في الشجرة: رأس القائمة (تقدّم مجمّع لكل ما بداخلها) ثم قوائمها
 * الفرعية ثم مهامها الجذرية، وكل مهمة تعرض شجرتها الكاملة عبر TaskTree.
 */
function ListNode({ list, depth, index, listIndex, statsMemo }) {
  const { hideDone, expandSignal, expandAll } = useTreeOptions();
  const [open, setOpen] = useState(() => (expandSignal ? expandAll : depth === 0));
  const [adding, setAdding] = useState(null); // 'task' | 'list' | null
  const lastSignal = useRef(expandSignal);

  useEffect(() => {
    if (expandSignal !== lastSignal.current) {
      lastSignal.current = expandSignal;
      setOpen(expandAll);
    }
  }, [expandSignal, expandAll]);

  const childLists = listIndex.childLists(list.id);
  const roots = rootsOfList(index, list.id, listIndex);
  const visibleRoots = hideDone ? roots.filter((t) => t.status === 'pending') : roots;
  const hiddenCount = roots.length - visibleRoots.length;
  const stats = listStats(list.id, index, listIndex, statsMemo);
  const percent = percentOf(stats.done, stats.total);
  const isEmpty = childLists.length === 0 && roots.length === 0;

  function startAdding(kind) {
    setAdding((cur) => (cur === kind ? null : kind));
    setOpen(true);
  }

  async function addTask({ title, type }) {
    await createTask({ title, type, parentId: null, dueDate: todayStr(), listId: list.id });
  }

  return (
    <div className={`tree-list ${depth === 0 ? 'is-root' : ''}`}>
      <div className="tree-list-row">
        <button
          type="button"
          className="task-toggle"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? `طي ${list.name}` : `فتح ${list.name}`}
        >
          <span className={`chevron ${open ? 'is-open' : ''}`}>
            <Icon name="chevron-left" size={16} strokeWidth={2.4} />
          </span>
        </button>

        <button type="button" className="tree-list-main" onClick={() => setOpen((o) => !o)}>
          <span className="tree-list-icon">
            <Icon name="folder" size={18} />
          </span>
          <span className="tree-list-text">
            <span className="tree-list-name">{list.name}</span>
            <span className="tree-list-meta num">
              {stats.count === 0
                ? 'فارغة'
                : stats.pending > 0
                  ? `${stats.pending} معلّقة · ${stats.done}/${stats.total}`
                  : stats.done === stats.total
                    ? `${stats.done}/${stats.total} · مكتملة`
                    : `${stats.done}/${stats.total}`}
            </span>
          </span>
        </button>

        {stats.total > 0 && (
          <span className="task-ring">
            <ProgressRing percent={percent} size={28} />
          </span>
        )}

        <div className="task-actions">
          <button
            type="button"
            className={`icon-btn ${adding === 'task' ? 'is-open' : ''}`}
            onClick={() => startAdding('task')}
            title={`أضف مهمة إلى «${list.name}»`}
            aria-label={`أضف مهمة إلى «${list.name}»`}
          >
            <Icon name="plus" size={19} />
          </button>
          <button
            type="button"
            className={`icon-btn ${adding === 'list' ? 'is-open' : ''}`}
            onClick={() => startAdding('list')}
            title="قائمة فرعية جديدة"
            aria-label={`قائمة فرعية جديدة داخل «${list.name}»`}
          >
            <Icon name="folder-plus" size={19} />
          </button>
        </div>
      </div>

      {adding && (
        <div className="tree-children">
          {adding === 'task' ? (
            <div className="reveal" style={{ padding: '4px 0 6px' }}>
              <QuickAdd
                compact
                allowType
                autoFocus
                placeholder={`مهمة أو مشروع في «${list.name}»…`}
                onAdd={addTask}
                onCancel={() => setAdding(null)}
              />
            </div>
          ) : (
            <NewListForm parentListId={list.id} onDone={() => setAdding(null)} />
          )}
        </div>
      )}

      <Collapsible open={open}>
        <div className="tree-children">
          {childLists.map((child) => (
            <ListNode
              key={child.id}
              list={child}
              depth={depth + 1}
              index={index}
              listIndex={listIndex}
              statsMemo={statsMemo}
            />
          ))}
          {visibleRoots.map((t) => (
            <TaskTree key={t.id} task={t} plain />
          ))}
          {isEmpty && !adding && <p className="tree-note">لا شيء هنا بعد — اضغط + لإضافة مهمة.</p>}
          {!isEmpty && visibleRoots.length === 0 && hiddenCount > 0 && childLists.length === 0 && (
            <p className="tree-note">كل مهام هذه القائمة منجزة</p>
          )}
          {hiddenCount > 0 && visibleRoots.length > 0 && (
            <p className="tree-note">+ {hiddenCount} منجزة مخفية</p>
          )}
        </div>
      </Collapsible>
    </div>
  );
}

/**
 * صفحة "الشجرة": كل مهامك في شجرة واحدة: القوائم المتعشّشة ← المشاريع ← المهام
 * الفرعية بأي عمق، مع التقدّم المجمّع على كل مستوى، وبحث سريع وفتح/طي الكل.
 */
export default function TreePage() {
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const rawLists = useLiveQuery(() => db.lists.toArray(), []);
  const index = useMemo(() => buildTaskIndex(rawTasks), [rawTasks]);
  const listIndex = useMemo(() => buildListIndex(rawLists), [rawLists]);
  // ذاكرة مؤقتة لإحصاءات القوائم، تُبنى من جديد عند أي تغيير في البيانات
  const statsMemo = useMemo(() => new Map(), [index, listIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const [query, setQuery] = useState('');
  const [hideDone, setHideDone] = useState(readHideDone);
  const [signal, setSignal] = useState({ n: 0, open: true });
  const [addingRootList, setAddingRootList] = useState(false);

  const loaded = rawTasks !== undefined && rawLists !== undefined;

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

  function expandAllNodes(open) {
    setSignal((s) => ({ n: s.n + 1, open }));
  }

  // الإجمالي على مستوى كل الشجرة
  let done = 0;
  let total = 0;
  for (const root of index.roots) {
    const c = index.leafCounts(root.id);
    done += c.done;
    total += c.total;
  }
  const pendingLeaves = total - done;
  const percent = percentOf(done, total);
  const rootLists = listIndex.childLists(null);
  const orphanRoots = rootsWithoutList(index, listIndex);
  const visibleOrphans = hideDone ? orphanRoots.filter((t) => t.status === 'pending') : orphanRoots;

  const q = normalizeForSearch(query);
  const results = useMemo(() => {
    if (!q) return null;
    return index.tasks.filter((t) => normalizeForSearch(t.title).includes(q));
  }, [q, index]);

  const listNames = useMemo(() => new Map(listIndex.lists.map((l) => [l.id, l.name])), [listIndex]);

  function originOf(task) {
    const ancestors = index.path(task.id);
    const root = ancestors.length ? ancestors[0] : task;
    const parts = [];
    if (root.list_id && listNames.has(root.list_id)) parts.push(listNames.get(root.list_id));
    for (const a of ancestors) parts.push(a.title);
    return parts.length ? parts.join(' › ') : null;
  }

  return (
    <TaskIndexProvider index={index}>
      <TreeOptionsProvider hideDone={hideDone} expandSignal={signal.n} expandAll={signal.open}>
        <main className="page">
          <PageHeader
            eyebrow="كل مهامك في مكان واحد"
            title="الشجرة"
            actions={
              <>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => expandAllNodes(true)}
                  title="فتح الكل"
                  aria-label="فتح كل الفروع"
                >
                  <Icon name="expand-all" size={20} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => expandAllNodes(false)}
                  title="طي الكل"
                  aria-label="طي كل الفروع"
                >
                  <Icon name="collapse-all" size={20} />
                </button>
              </>
            }
          />

          <section className="hero" aria-label="تقدّم كل المهام">
            <ProgressRing
              percent={percent}
              size={58}
              strokeWidth={6}
              color="var(--hero-ink)"
              trackColor="var(--hero-track)"
              labelColor="var(--hero-ink)"
              checkColor="var(--color-growth)"
            />
            <div className="hero-text">
              <p className="hero-title">
                {total === 0 ? 'شجرتك تنتظر أول غصن' : pendingLeaves === 0 ? 'كل الشجرة مكتملة 🌳' : 'شجرة مهامك'}
              </p>
              <p className="hero-sub num">
                {total === 0
                  ? 'أضف مهمة إلى أي قائمة لتبدأ'
                  : `أُنجز ${done} من ${arCount(total, STEP_FORMS)} · ${arCount(rootLists.length, LIST_FORMS)}`}
              </p>
            </div>
          </section>

          <div className="tree-toolbar">
            <div className="search-box">
              <Icon name="search" size={18} />
              <input
                className="search-input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث في كل المهام…"
                aria-label="ابحث في كل المهام"
              />
              {query && (
                <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="مسح البحث">
                  <Icon name="x" size={16} />
                </button>
              )}
            </div>
            <button
              type="button"
              className={`chip-toggle ${hideDone ? 'is-on' : ''}`}
              onClick={toggleHideDone}
              aria-pressed={hideDone}
            >
              <Icon name={hideDone ? 'check-circle' : 'circle'} size={16} />
              إخفاء المنجز
            </button>
          </div>

          {results && (
            <section className="section" style={{ marginTop: 14 }}>
              <div className="section-head">
                <h2 className="section-title">نتائج البحث</h2>
                <span className="count-chip">{results.length}</span>
              </div>
              {results.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon">
                    <Icon name="search" size={26} />
                  </div>
                  <p className="empty-title">لا توجد مهمة بهذا الاسم</p>
                  <p className="empty-text">جرّب كلمة أقصر أو جزءاً من العنوان.</p>
                </div>
              ) : (
                <div className="task-list" style={{ marginTop: 0 }}>
                  {results.slice(0, 80).map((t) => (
                    <TaskTree key={t.id} task={t} originLabel={originOf(t)} />
                  ))}
                  {results.length > 80 && (
                    <p className="tree-note">تُعرض أول 80 نتيجة — خصّص البحث أكثر.</p>
                  )}
                </div>
              )}
            </section>
          )}

          {/* الشجرة تبقى محمّلة أثناء البحث (مخفية فقط) فلا تضيع الفروع المفتوحة
              ولا نص إضافة لم يُحفظ بعد */}
          <div hidden={!!results}>
            <div className="tree">
              {rootLists.map((list) => (
                <ListNode
                  key={list.id}
                  list={list}
                  depth={0}
                  index={index}
                  listIndex={listIndex}
                  statsMemo={statsMemo}
                />
              ))}

              {visibleOrphans.length > 0 && (
                <div className="tree-list is-root">
                  <div className="tree-list-row">
                    <span className="tree-list-icon is-muted">
                      <Icon name="inbox" size={18} />
                    </span>
                    <span className="tree-list-text">
                      <span className="tree-list-name">بدون قائمة</span>
                      <span className="tree-list-meta">انقلها لقائمة من «نقل إلى…»</span>
                    </span>
                  </div>
                  <div className="tree-children">
                    {visibleOrphans.map((t) => (
                      <TaskTree key={t.id} task={t} plain />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {loaded && rootLists.length === 0 && orphanRoots.length === 0 && (
              <div className="empty">
                <div className="empty-icon">
                  <Icon name="tree" size={26} />
                </div>
                <p className="empty-title">لا توجد قوائم بعد</p>
                <p className="empty-text">أنشئ قائمة لتبدأ ببناء شجرة مهامك.</p>
              </div>
            )}

            {addingRootList ? (
              <NewListForm parentListId={null} onDone={() => setAddingRootList(false)} />
            ) : (
              loaded && (
                <button type="button" className="add-root-btn" onClick={() => setAddingRootList(true)}>
                  <Icon name="folder-plus" size={18} />
                  قائمة جديدة
                </button>
              )
            )}
          </div>
        </main>
      </TreeOptionsProvider>
    </TaskIndexProvider>
  );
}
