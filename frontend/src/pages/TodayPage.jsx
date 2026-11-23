import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import TaskTree from '../components/TaskTree';
import QuickAdd from '../components/QuickAdd';
import { createTask, isMissed } from '../logic/taskLogic';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

export default function TodayPage() {
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []) || [];
  const allTasks = rawTasks.filter((t) => !t.deleted);
  const today = todayStr();

  const [showCompleted, setShowCompleted] = useState(false);
  const [showCompletedMissed, setShowCompletedMissed] = useState(false);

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
        (parent) =>
          parent.is_in_daily_list &&
          parent.due_date === today &&
          !isMissed(parent)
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
        (parent) =>
          parent.is_in_daily_list &&
          parent.status === 'pending' &&
          isMissed(parent)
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
        (parent) =>
          parent.is_in_daily_list &&
          parent.status === 'completed' &&
          isMissed(parent)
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

  const sectionButtonStyle = {
    border: 'none',
    background: 'none',
    color: 'var(--color-ink-soft)',
    fontSize: 13,
    padding: '4px',
    cursor: 'pointer',
  };

  return (
    <div style={{ maxWidth: 640, margin: '0 auto', padding: '32px 20px 60px' }}>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 36, margin: 0 }}>
        المهام الهرمي
      </h1>

      <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 24, margin: '16px 0 0' }}>
        اليوم
      </h2>

      <p style={{ color: 'var(--color-ink-soft)', marginTop: 4, marginBottom: 20 }}>
        أضف مهمة أو مشروعاً خاصاً بهذا اليوم
      </p>

      <QuickAdd
        allowType
        onAdd={handleAdd}
        placeholder="اكتب مهمة أو مشروعاً واضغط Enter…"
      />

      <div style={{ marginTop: 6 }}>
        {dailyRoots.length === 0 && (
          <p style={{ color: 'var(--color-ink-soft)', padding: '20px 4px' }}>
            لا توجد مهام لليوم. أضف مهمة أو مشروعاً من الأعلى.
          </p>
        )}

        {dailyRoots.map((t) => (
          <TaskTree
            key={t.id}
            task={t}
            allTasks={allTasks}
            originLabel={parentTitleOf(t)}
          />
        ))}
      </div>

      {missedRoots.length > 0 && (
        <section style={{ marginTop: 30 }}>
          <h3
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 19,
              margin: '0 0 8px',
              color: 'var(--color-brick)',
            }}
          >
            المهام الضائعة ({missedRoots.length})
          </h3>
          <p style={{ color: 'var(--color-ink-soft)', fontSize: 12, margin: '0 4px 8px' }}>
            هذه العناصر لم تُنجز في يومها، وما زالت تنتظر إنجازك. تاريخها الأصلي محفوظ.
          </p>
          {missedRoots.map((t) => (
            <TaskTree
              key={t.id}
              task={t}
              allTasks={allTasks}
              originLabel={parentTitleOf(t)}
            />
          ))}
        </section>
      )}

      {completedDailyRoots.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <button
            onClick={() => setShowCompleted((v) => !v)}
            style={sectionButtonStyle}
          >
            {showCompleted ? '▾' : '◀'} المهام المنجزة اليوم ({completedDailyRoots.length})
          </button>

          {showCompleted && (
            <div style={{ marginTop: 8 }}>
              {completedDailyRoots.map((t) => (
                <TaskTree
                  key={t.id}
                  task={t}
                  allTasks={allTasks}
                  originLabel={parentTitleOf(t)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {completedMissedRoots.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <button
            onClick={() => setShowCompletedMissed((v) => !v)}
            style={sectionButtonStyle}
          >
            {showCompletedMissed ? '▾' : '◀'} مهام ضائعة أُنجزت لاحقاً ({completedMissedRoots.length})
          </button>

          {showCompletedMissed && (
            <div style={{ marginTop: 8 }}>
              {completedMissedRoots.map((t) => (
                <TaskTree
                  key={t.id}
                  task={t}
                  allTasks={allTasks}
                  originLabel={parentTitleOf(t)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
