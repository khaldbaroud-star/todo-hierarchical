import { useState } from 'react';
import SelectionBar from './SelectionBar';
import MoveSheet from './MoveSheet';
import { completeTask, uncompleteTask, deleteTask, undeleteTasks, linkToDailyList } from '../logic/taskLogic';
import { confirmDialog, toast, haptic } from '../ui/feedback';
import { addDays } from '../utils/date';
import { arCount, TASK_FORMS, STEP_FORMS } from '../utils/text';
import { effectiveTasks, leavesToComplete, canPlan } from '../logic/bulkLogic';

function reportError(err) {
  toast(err?.message || 'حدث خطأ غير متوقع', { tone: 'error' });
}

function skippedNote(skipped) {
  return skipped > 0 ? ` (وتُركت ${arCount(skipped, TASK_FORMS)} كما هي)` : '';
}

/**
 * شريط التحديد لصفحات المهام (اليوم، المشاريع). scopeIds: ما يشمله "تحديد الكل"
 * (المهام الظاهرة في الصفحة، لا ما في الأقسام المطوية).
 */
export default function TaskSelectionBar({ sel, index, today, scopeIds }) {
  const [moving, setMoving] = useState(null); // لقطة المهام المنقولة
  const [busy, setBusy] = useState(false);

  // المحدد الظاهر فقط: مهمة خرجت من الصفحة (أُنجزت أو نُقلت على جهاز آخر، أو
  // طُوي قسمها) لا يشملها الإجراء ولا العدد
  const inScope = new Set(scopeIds);
  const chosen = effectiveTasks(sel.ids, index).filter(
    (t) => inScope.has(t.id) || index.path(t.id).some((a) => inScope.has(a.id))
  );
  const leaves = leavesToComplete(chosen, index);
  const tomorrow = addDays(today, 1);
  const forToday = chosen.filter((t) => canPlan(t, today, index));
  const forTomorrow = chosen.filter((t) => canPlan(t, tomorrow, index));
  const covered = (id) => sel.ids.has(id) || index.path(id).some((a) => sel.ids.has(a.id));
  const allSelected = scopeIds.length > 0 && scopeIds.every(covered);

  async function guarded(fn) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  const complete = () =>
    guarded(async () => {
      haptic(12);
      const done = [];
      try {
        for (const id of leaves) {
          await completeTask(id);
          done.push(id);
        }
      } catch (err) {
        reportError(err);
      }
      sel.exit();
      if (!done.length) return;
      toast(`تم إنجاز ${arCount(done.length, STEP_FORMS)}`, {
        action: {
          label: 'تراجع',
          onClick: async () => {
            for (const id of [...done].reverse()) await uncompleteTask(id).catch(reportError);
          },
        },
      });
    });

  const plan = (tasks, date, verb) =>
    guarded(async () => {
      let n = 0;
      try {
        for (const t of tasks) {
          await linkToDailyList(t.id, date);
          n++;
        }
      } catch (err) {
        reportError(err);
      }
      sel.exit();
      if (n) {
        haptic(8);
        toast(`${verb} ${arCount(n, TASK_FORMS)}${date === today ? ' إلى اليوم' : ' للغد'}${skippedNote(chosen.length - n)}`);
      }
    });

  const remove = () =>
    guarded(async () => {
      const n = chosen.length;
      const ok = await confirmDialog({
        title: n === 1 ? `حذف «${chosen[0].title}»؟` : `حذف المهام المحددة (${n})؟`,
        message: 'تُحذف مع كل ما بداخلها من مهام فرعية. يمكنك التراجع مباشرة بعد الحذف.',
        confirmText: 'حذف',
        tone: 'danger',
      });
      if (!ok) return;
      const groups = [];
      try {
        for (const t of chosen) {
          const ids = await deleteTask(t.id);
          if (ids.length) groups.push(ids);
        }
      } catch (err) {
        reportError(err);
      }
      sel.exit();
      if (!groups.length) return;
      toast(`حُذفت ${arCount(groups.length, TASK_FORMS)}`, {
        action: {
          label: 'تراجع',
          // كل مجموعة وحدها: undeleteTasks يعيد حساب والد أول عنصر فيها فقط
          onClick: async () => {
            for (const g of groups) await undeleteTasks(g).catch(reportError);
          },
        },
      });
    });

  const actions = [
    { key: 'done', icon: 'check', label: 'إنجاز', onClick: complete, disabled: busy || leaves.length === 0 },
    {
      key: 'today',
      icon: 'sun',
      label: 'لليوم',
      onClick: () => plan(forToday, today, 'أُضيفت'),
      disabled: busy || forToday.length === 0,
    },
    {
      key: 'tomorrow',
      icon: 'clock',
      label: 'للغد',
      onClick: () => plan(forTomorrow, tomorrow, 'خُطّطت'),
      disabled: busy || forTomorrow.length === 0,
    },
    { key: 'move', icon: 'move', label: 'نقل', onClick: () => setMoving(chosen), disabled: busy },
    { key: 'delete', icon: 'trash', label: 'حذف', onClick: remove, disabled: busy, danger: true },
  ];

  return (
    <>
      <SelectionBar
        count={chosen.length}
        total={scopeIds.length}
        allSelected={allSelected}
        onToggleAll={() => sel.setAll(allSelected ? [] : scopeIds)}
        onExit={sel.exit}
        actions={actions}
        noun="محددة"
      />
      {moving && <MoveSheet tasks={moving} onClose={() => setMoving(null)} onMoved={sel.exit} />}
    </>
  );
}
