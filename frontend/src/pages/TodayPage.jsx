import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import TaskTree from '../components/TaskTree';
import { TaskIndexProvider, TreeOptionsProvider } from '../components/TreeProviders';
import QuickAdd from '../components/QuickAdd';
import PageHeader from '../components/PageHeader';
import ProgressRing from '../components/ProgressRing';
import Collapsible from '../components/Collapsible';
import Icon from '../components/Icon';
import { createTask, isMissed } from '../logic/taskLogic';
import { syncNow } from '../sync/syncEngine';
import { toast } from '../ui/feedback';
import { buildTaskIndex, percentOf } from '../logic/treeModel';
import { addDays, localDateStr, parseDateStr } from '../utils/date';
import { useTodayStr } from '../ui/treeContext';
import { arCount, TASK_FORMS, STEP_FORMS } from '../utils/text';
import TaskSelectionBar from '../components/TaskSelectionBar';
import { SelectionContext, useSelectionState } from '../ui/selection';

const LAST_SYNC_KEY = 'todo_app_last_sync';
// سجل "ضائعة أُنجزت لاحقاً" يعرض آخر أسبوع فقط (الباقي في الإحصائيات)
const LATE_HISTORY_DAYS = 7;

function formatDay(dateStr) {
  const date = parseDateStr(dateStr);
  try {
    return date.toLocaleDateString('ar-DZ', { weekday: 'long', day: 'numeric', month: 'long' });
  } catch {
    return date.toLocaleDateString();
  }
}

/**
 * pending/done = عدد مهام اليوم المعلّقة/المنجزة، وleafDone/leafTotal = خطواتها.
 * نسبة "أنجزت X من Y" بالخطوات - نفس وحدة الحلقة - حتى لا تقول الحلقة 33%
 * والنص "1 من 5".
 */
function heroText(pending, done, leafDone, leafTotal) {
  if (pending + done === 0) return { title: 'يومك صفحة بيضاء', sub: 'أضف أول مهمة لليوم من الأسفل' };
  if (pending === 0) return { title: 'أنجزت كل مهام اليوم 🎉', sub: 'كل خطوات اليوم منجزة — عمل رائع' };
  const waiting = `${arCount(pending, TASK_FORMS)} ${pending === 2 ? 'تنتظرانك' : 'تنتظرك'}`;
  if (leafDone === 0) return { title: 'لنبدأ اليوم', sub: waiting };
  return { title: 'تقدّم جميل، واصل', sub: `أنجزت ${leafDone} من ${arCount(leafTotal, STEP_FORMS)} · ${waiting}` };
}

function Disclosure({ open, onToggle, label, count }) {
  return (
    <button type="button" className="disclosure" onClick={onToggle} aria-expanded={open}>
      <span className={`chevron ${open ? 'is-open' : ''}`}>
        <Icon name="chevron-left" size={16} strokeWidth={2.4} />
      </span>
      {label}
      <span className="count-chip">{count}</span>
    </button>
  );
}

export default function TodayPage({ active = true }) {
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const rawLists = useLiveQuery(() => db.lists.toArray(), []);
  const loaded = rawTasks !== undefined;
  const index = useMemo(() => buildTaskIndex(rawTasks), [rawTasks]);
  const listNames = useMemo(
    () => new Map((rawLists || []).filter((l) => !l.deleted).map((l) => [l.id, l.name])),
    [rawLists]
  );
  // يتحدّث تلقائياً عند منتصف الليل وعند العودة للتطبيق
  const today = useTodayStr();

  const [showCompleted, setShowCompleted] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showAbandoned, setShowAbandoned] = useState(false);
  const [showCompletedMissed, setShowCompletedMissed] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const selection = useSelectionState({ pageActive: active, descendantsOf: (id) => index.descendantIds(id) });

  /**
   * أقسام الشاشة تُبنى حسب التاريخ المخطّط (due_date) وليس حسب "الضياع":
   * - اليوم: كل ما خُطّط لليوم، بما فيه مهمة ضائعة أعدتها لليوم (تحمل شارة
   *   "ضائعة" للأبد، لكنها تعود إلى خطة اليوم بدل أن تُحبس في قسم الضائعة).
   * - الضائعة: معلّقة وتاريخها المخطّط قبل اليوم.
   * - القادمة: مخطّطة لأيام لاحقة.
   * المهمة التي يظهر أحد أجدادها في نفس قسمها تظهر داخل شجرته فقط (TaskTree
   * يعرض كل الفروع)، وكذلك فروع مشروع اليوم المنجزة/المتروكة/القادمة. أما ما
   * يخص قسماً آخر (مهمة لليوم داخل مشروع ضائع، أو خطوة أُنجزت اليوم داخل مشروع
   * قادم) فتظهر في قسمها أيضاً، وإلا اختفت من خطة اليوم وعدّاده.
   */
  const sections = useMemo(() => {
    const lateFrom = addDays(today, -(LATE_HISTORY_DAYS - 1));
    const buckets = {
      today: [],
      done: [],
      abandoned: [],
      missed: [],
      upcoming: [],
      lateDone: [],
    };
    const candidate = new Map(); // id -> bucket

    for (const t of index.tasks) {
      if (!t.is_in_daily_list || !t.due_date) continue;
      // يوم "الإغلاق" (إنجاز أو ترك): ما أُنجز مبكراً من القادمة يُحسب لليوم الذي
      // أُنجز فيه، لا ليومه المخطّط (كان يختفي اليوم ثم يظهر "منجزاً اليوم" غداً).
      const closedOn = t.completed_at ? localDateStr(t.completed_at) : t.due_date;
      let bucket = null;
      if (t.status === 'pending') {
        bucket = t.due_date === today ? 'today' : t.due_date < today ? 'missed' : 'upcoming';
      } else if (t.due_date < today) {
        if (t.status === 'completed' && t.completed_at && isMissed(t, today) && closedOn >= lateFrom) {
          bucket = 'lateDone';
        }
      } else if (closedOn === today) {
        // مهمة قادمة أُغلقت مبكراً تُحسب ليوم إغلاقها فقط (لا يوم تخطيطها أيضاً)
        bucket = t.status === 'completed' ? 'done' : 'abandoned';
      }
      if (bucket) candidate.set(t.id, bucket);
    }

    const covers = (ancestorBucket, bucket) =>
      ancestorBucket === bucket || (ancestorBucket === 'today' && bucket !== 'missed');
    for (const [id, bucket] of candidate) {
      const covered = index.path(id).some((a) => candidate.has(a.id) && covers(candidate.get(a.id), bucket));
      if (!covered) buckets[bucket].push(index.byId.get(id));
    }

    buckets.upcoming.sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
    buckets.missed.sort((a, b) =>
      a.original_due_date < b.original_due_date ? -1 : a.original_due_date > b.original_due_date ? 1 : 0
    );
    return buckets;
  }, [index, today]);

  // "من: القائمة › المشروع › ..." حتى يعرف المستخدم مكان المهمة في شجرته
  function originOf(task) {
    const ancestors = index.path(task.id);
    const root = ancestors.length ? ancestors[0] : task;
    const parts = [];
    if (root.list_id && listNames.has(root.list_id)) parts.push(listNames.get(root.list_id));
    for (const a of ancestors) parts.push(a.title);
    return parts.length ? parts.join(' › ') : null;
  }

  async function handleAdd({ title, type }) {
    await createTask({
      title,
      type,
      parentId: null,
      dueDate: today,
      addToDaily: true,
    });
  }

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      await syncNow();
      localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
      toast('تمت المزامنة');
    } catch (err) {
      toast('فشلت المزامنة: ' + err.message, { tone: 'error' });
    } finally {
      setSyncing(false);
    }
  }

  // الحلقة تُحسب من الخطوات الفعلية (الأوراق) - مشروع من 10 خطوات لا يُحسب كخطوة
  // واحدة؛ والنص يعدّ العناصر. المتروكة لا تدخل في خطة اليوم.
  let leafDone = 0;
  let leafTotal = 0;
  for (const t of [...sections.today, ...sections.done]) {
    const c = index.leafCounts(t.id);
    leafDone += c.done;
    leafTotal += c.total;
  }
  const percent = percentOf(leafDone, leafTotal);
  const hero = heroText(sections.today.length, sections.done.length, leafDone, leafTotal);
  const missedCount = sections.missed.length;

  // "تحديد الكل" يشمل ما يظهر في الصفحة فقط (لا ما في الأقسام المطوية)
  const scopeIds = [
    ...sections.today,
    ...sections.missed,
    ...(showCompleted ? sections.done : []),
    ...(showUpcoming ? sections.upcoming : []),
    ...(showAbandoned ? sections.abandoned : []),
    ...(showCompletedMissed ? sections.lateDone : []),
  ].map((t) => t.id);
  const hasAnyTask = Object.values(sections).some((list) => list.length > 0);

  function renderList(tasks) {
    return tasks.map((t) => <TaskTree key={t.id} task={t} originLabel={originOf(t)} />);
  }

  const page = (
    <TaskIndexProvider index={index}>
      <TreeOptionsProvider openRoots>
        <main className="page">
          <PageHeader
            eyebrow={formatDay(today)}
            title="اليوم"
            actions={
              <>
                {hasAnyTask && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => selection.start()}
                    title="تحديد عدة مهام"
                    aria-label="تحديد عدة مهام"
                  >
                    <Icon name="check-square" size={20} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={handleSync}
                  disabled={syncing}
                  title="مزامنة الآن"
                  aria-label="مزامنة الآن"
                >
                  <Icon name="refresh" size={20} className={syncing ? 'spin' : undefined} />
                </button>
              </>
            }
          />

          <section className="hero" aria-label="تقدّم اليوم">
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
              <p className="hero-title">{hero.title}</p>
              <p className="hero-sub">
                {hero.sub}
                {missedCount > 0 && ` · ${missedCount} ضائعة`}
              </p>
            </div>
          </section>

          <QuickAdd allowType onAdd={handleAdd} placeholder="ماذا ستنجز اليوم؟" />

          <div className="task-list">
            {loaded && sections.today.length === 0 && (
              <div className="empty">
                <div className="empty-icon">
                  <Icon name={sections.done.length > 0 ? 'check-circle' : 'sun'} size={26} />
                </div>
                <p className="empty-title">
                  {sections.done.length > 0 ? 'لا شيء متبقٍّ لليوم' : 'لا توجد مهام لليوم'}
                </p>
                <p className="empty-text">
                  {sections.done.length > 0
                    ? 'كل مهام اليوم منجزة. استرح أو أضف المزيد.'
                    : 'أضف مهمة من الأعلى، أو اضغط أيقونة الشمس على أي مهمة في المشاريع أو الشجرة.'}
                </p>
              </div>
            )}

            {renderList(sections.today)}
          </div>

          {missedCount > 0 && (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title is-brick">المهام الضائعة</h2>
                <span className="count-chip is-brick">{missedCount}</span>
              </div>
              <p className="section-note">
                لم تُنجز في يومها. من قائمة الخيارات ⋯ اختر «أعدها لليوم» لتعود إلى خطتك (وتبقى محسوبة كضائعة).
              </p>
              <div className="task-list" style={{ marginTop: 0 }}>
                {renderList(sections.missed)}
              </div>
            </section>
          )}

          {sections.done.length > 0 && (
            <section className="section" style={{ marginTop: 20 }}>
              <Disclosure
                open={showCompleted}
                onToggle={() => setShowCompleted((v) => !v)}
                label="المنجزة اليوم"
                count={sections.done.length}
              />
              <Collapsible open={showCompleted}>
                <div className="task-list" style={{ marginTop: 4 }}>
                  {renderList(sections.done)}
                </div>
              </Collapsible>
            </section>
          )}

          {sections.upcoming.length > 0 && (
            <section className="section" style={{ marginTop: 8 }}>
              <Disclosure
                open={showUpcoming}
                onToggle={() => setShowUpcoming((v) => !v)}
                label="مخطّطة للأيام القادمة"
                count={sections.upcoming.length}
              />
              <Collapsible open={showUpcoming}>
                <div className="task-list" style={{ marginTop: 4 }}>
                  {renderList(sections.upcoming)}
                </div>
              </Collapsible>
            </section>
          )}

          {sections.abandoned.length > 0 && (
            <section className="section" style={{ marginTop: 8 }}>
              <Disclosure
                open={showAbandoned}
                onToggle={() => setShowAbandoned((v) => !v)}
                label="متروكة اليوم"
                count={sections.abandoned.length}
              />
              <Collapsible open={showAbandoned}>
                <div className="task-list" style={{ marginTop: 4 }}>
                  {renderList(sections.abandoned)}
                </div>
              </Collapsible>
            </section>
          )}

          {sections.lateDone.length > 0 && (
            <section className="section" style={{ marginTop: 8 }}>
              <Disclosure
                open={showCompletedMissed}
                onToggle={() => setShowCompletedMissed((v) => !v)}
                label="ضائعة أُنجزت لاحقاً (آخر أسبوع)"
                count={sections.lateDone.length}
              />
              <Collapsible open={showCompletedMissed}>
                <div className="task-list" style={{ marginTop: 4 }}>
                  {renderList(sections.lateDone)}
                </div>
              </Collapsible>
            </section>
          )}
        </main>
        {selection.active && active && (
          <TaskSelectionBar sel={selection} index={index} today={today} scopeIds={scopeIds} />
        )}
      </TreeOptionsProvider>
    </TaskIndexProvider>
  );

  return <SelectionContext.Provider value={selection}>{page}</SelectionContext.Provider>;
}
