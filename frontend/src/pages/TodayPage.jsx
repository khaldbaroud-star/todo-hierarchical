import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import TaskTree from '../components/TaskTree';
import QuickAdd from '../components/QuickAdd';
import PageHeader from '../components/PageHeader';
import ProgressRing from '../components/ProgressRing';
import Collapsible from '../components/Collapsible';
import Icon from '../components/Icon';
import { createTask, isMissed } from '../logic/taskLogic';
import { syncNow } from '../sync/syncEngine';
import { toast } from '../ui/feedback';

const LAST_SYNC_KEY = 'todo_app_last_sync';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function formatToday() {
  try {
    return new Date().toLocaleDateString('ar-DZ', { weekday: 'long', day: 'numeric', month: 'long' });
  } catch {
    return new Date().toLocaleDateString();
  }
}

function heroText(total, done) {
  if (total === 0) return { title: 'يومك صفحة بيضاء', sub: 'أضف أول مهمة لليوم من الأسفل' };
  if (done === total) return { title: 'أنجزت كل مهام اليوم 🎉', sub: `${total} من ${total} — عمل رائع` };
  if (done === 0) return { title: 'لنبدأ اليوم', sub: `${total} ${total === 1 ? 'مهمة تنتظرك' : 'مهام تنتظرك'}` };
  return { title: 'تقدّم جميل، واصل', sub: `أنجزت ${done} من ${total}` };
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

export default function TodayPage() {
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const loaded = rawTasks !== undefined;
  const allTasks = (rawTasks || []).filter((t) => !t.deleted);
  const today = todayStr();

  const [showCompleted, setShowCompleted] = useState(false);
  const [showCompletedMissed, setShowCompletedMissed] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // يمنع عرض المهمة الفرعية كعنصر مستقل إذا كان أحد أجدادها
  // ظاهراً بالفعل في القسم نفسه.
  function hasAncestorMatching(task, predicate) {
    let current = task;

    while (current.parent_id) {
      const parent = allTasks.find((p) => p.id === current.parent_id);
      if (!parent) return false;
      if (predicate(parent)) return true;
      current = parent;
    }

    return false;
  }

  const dailyRootsAll = allTasks.filter(
    (t) =>
      t.due_date === today &&
      t.is_in_daily_list &&
      !isMissed(t) &&
      !hasAncestorMatching(
        t,
        (parent) => parent.is_in_daily_list && parent.due_date === today && !isMissed(parent)
      )
  );

  const dailyRoots = dailyRootsAll.filter((t) => t.status !== 'completed');
  const completedDailyRoots = dailyRootsAll.filter((t) => t.status === 'completed');

  // المهام والمشاريع اليومية التي تجاوز تاريخها ولم تُنجز بعد.
  // لا نغيّر تاريخها ولا نرحّلها إلى اليوم الحالي.
  const missedRoots = allTasks.filter(
    (t) =>
      t.is_in_daily_list &&
      t.status === 'pending' &&
      isMissed(t) &&
      !hasAncestorMatching(
        t,
        (parent) => parent.is_in_daily_list && parent.status === 'pending' && isMissed(parent)
      )
  );

  // سجل العناصر التي فات موعدها ثم أُنجزت لاحقاً.
  const completedMissedRoots = allTasks.filter(
    (t) =>
      t.is_in_daily_list &&
      t.status === 'completed' &&
      isMissed(t) &&
      !hasAncestorMatching(
        t,
        (parent) => parent.is_in_daily_list && parent.status === 'completed' && isMissed(parent)
      )
  );

  function parentTitleOf(task) {
    if (!task.parent_id) return null;
    const parent = allTasks.find((p) => p.id === task.parent_id);
    return parent ? parent.title : null;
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

  const total = dailyRootsAll.length;
  const done = completedDailyRoots.length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const hero = heroText(total, done);

  return (
    <main className="page">
      <PageHeader
        eyebrow={formatToday()}
        title="اليوم"
        actions={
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
            {missedRoots.length > 0 && ` · ${missedRoots.length} ضائعة`}
          </p>
        </div>
      </section>

      <QuickAdd allowType onAdd={handleAdd} placeholder="ماذا ستنجز اليوم؟" />

      <div className="task-list">
        {loaded && dailyRoots.length === 0 && (
          <div className="empty">
            <div className="empty-icon">
              <Icon name={total > 0 ? 'check-circle' : 'sun'} size={26} />
            </div>
            <p className="empty-title">{total > 0 ? 'لا شيء متبقٍّ لليوم' : 'لا توجد مهام لليوم'}</p>
            <p className="empty-text">
              {total > 0
                ? 'كل مهام اليوم منجزة. استرح أو أضف المزيد.'
                : 'أضف مهمة من الأعلى، أو اضغط أيقونة الشمس على أي مهمة في المشاريع.'}
            </p>
          </div>
        )}

        {dailyRoots.map((t) => (
          <TaskTree key={t.id} task={t} allTasks={allTasks} originLabel={parentTitleOf(t)} />
        ))}
      </div>

      {missedRoots.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title is-brick">المهام الضائعة</h2>
            <span className="count-chip is-brick">{missedRoots.length}</span>
          </div>
          <p className="section-note">لم تُنجز في يومها وما زالت تنتظرك. تاريخها الأصلي محفوظ.</p>
          <div className="task-list" style={{ marginTop: 0 }}>
            {missedRoots.map((t) => (
              <TaskTree key={t.id} task={t} allTasks={allTasks} originLabel={parentTitleOf(t)} />
            ))}
          </div>
        </section>
      )}

      {completedDailyRoots.length > 0 && (
        <section className="section" style={{ marginTop: 20 }}>
          <Disclosure
            open={showCompleted}
            onToggle={() => setShowCompleted((v) => !v)}
            label="المنجزة اليوم"
            count={completedDailyRoots.length}
          />
          <Collapsible open={showCompleted}>
            <div className="task-list" style={{ marginTop: 4 }}>
              {completedDailyRoots.map((t) => (
                <TaskTree key={t.id} task={t} allTasks={allTasks} originLabel={parentTitleOf(t)} />
              ))}
            </div>
          </Collapsible>
        </section>
      )}

      {completedMissedRoots.length > 0 && (
        <section className="section" style={{ marginTop: 8 }}>
          <Disclosure
            open={showCompletedMissed}
            onToggle={() => setShowCompletedMissed((v) => !v)}
            label="ضائعة أُنجزت لاحقاً"
            count={completedMissedRoots.length}
          />
          <Collapsible open={showCompletedMissed}>
            <div className="task-list" style={{ marginTop: 4 }}>
              {completedMissedRoots.map((t) => (
                <TaskTree key={t.id} task={t} allTasks={allTasks} originLabel={parentTitleOf(t)} />
              ))}
            </div>
          </Collapsible>
        </section>
      )}
    </main>
  );
}
