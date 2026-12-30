import { useEffect, useRef, useState } from 'react';
import ProgressRing from './ProgressRing';
import QuickAdd from './QuickAdd';
import Icon from './Icon';
import Menu, { MenuItem } from './Menu';
import Collapsible from './Collapsible';
import { confirmDialog, toast, haptic } from '../ui/feedback';
import {
  completeTask,
  uncompleteTask,
  abandonTask,
  deleteTask,
  createTask,
  calculateProgress,
  linkToDailyList,
  unlinkFromDailyList,
  isMissed,
} from '../logic/taskLogic';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

// مدة حركة "الإنجاز" قبل أن تنتقل المهمة لقسم المنجزات - تعطي إحساساً
// بالإنجاز بدل اختفاء المهمة فجأة من تحت إصبع المستخدم.
const COMPLETE_DELAY_MS = 380;

function useProgress(taskId, allTasks) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    calculateProgress(taskId).then(setProgress);
  }, [taskId, allTasks]);

  return progress;
}

function Badge({ tone, children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function reportError(err) {
  toast(err?.message || 'حدث خطأ غير متوقع', { tone: 'error' });
}

/**
 * عقدة شجرة قابلة للتكرار: تعرض مهمة واحدة وكل أبنائها المتعشّشة.
 * originLabel: يُستخدم فقط لعرض "(من: ...)" في شاشة اليوم للمهام الفرعية.
 */
export default function TaskTree({ task, allTasks, depth = 0, originLabel }) {
  const [collapsed, setCollapsed] = useState(task.type === 'composite');
  const [addingChild, setAddingChild] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const menuBtnRef = useRef(null);
  const completeTimer = useRef(null);

  const rawChildren = allTasks.filter((t) => t.parent_id === task.id);
  const activeChildren = rawChildren.filter((t) => t.status !== 'completed');
  const completedChildren = rawChildren.filter((t) => t.status === 'completed');

  const hasChildren = rawChildren.length > 0;
  const progress = useProgress(task.id, allTasks);
  const missed = task.status !== 'abandoned' && isMissed(task);
  const isComposite = task.type === 'composite';
  const isProjectHeading = depth === 0 && isComposite;
  // أي مهمة لها أبناء تُعرض كشجرة، حتى لو لم تكن من نوع "مشروع" (بيانات قديمة)
  const canNest = isComposite || hasChildren;
  const isDone = task.status === 'completed';
  // المهمة اليومية المستقلة ليس لها قائمة ولا والد؛ لا نعرض لها زر فك الربط
  // لأن فك الربط سيُخرجها من صفحة اليوم دون أن تنتمي إلى قائمة أخرى.
  const isStandaloneDaily = !task.parent_id && !task.list_id && task.is_in_daily_list;

  // عندما تتغير الحالة فعلياً في القاعدة تنتهي حالة "قيد الإنجاز" المؤقتة.
  useEffect(() => {
    setChecking(false);
  }, [task.status]);

  useEffect(() => () => clearTimeout(completeTimer.current), []);

  function handleCheck(e) {
    if (e.target.checked) {
      haptic(12);
      setChecking(true);
      clearTimeout(completeTimer.current);
      completeTimer.current = setTimeout(() => {
        completeTask(task.id).catch((err) => {
          setChecking(false);
          reportError(err);
        });
      }, COMPLETE_DELAY_MS);
    } else {
      // تراجع سريع قبل انتهاء الحركة، أو إلغاء إنجاز مهمة منجزة
      clearTimeout(completeTimer.current);
      setChecking(false);
      if (isDone) uncompleteTask(task.id).catch(reportError);
    }
  }

  async function handleAddChild({ title, type }) {
    await createTask({ title, type, parentId: task.id, dueDate: todayStr() });
  }

  function toggleAddChild() {
    setAddingChild((v) => !v);
    setCollapsed(false);
  }

  async function toggleDaily() {
    try {
      if (task.is_in_daily_list) {
        await unlinkFromDailyList(task.id);
        toast('أُزيلت من قائمة اليوم', { tone: 'info' });
      } else {
        await linkToDailyList(task.id, todayStr());
        haptic(8);
        toast('أُضيفت إلى قائمة اليوم');
      }
    } catch (err) {
      reportError(err);
    }
  }

  async function handleAbandon() {
    setMenuOpen(false);
    try {
      await abandonTask(task.id);
      toast('تم التخلّي عن المهمة', { tone: 'info' });
    } catch (err) {
      reportError(err);
    }
  }

  async function handleDelete() {
    setMenuOpen(false);
    const ok = await confirmDialog({
      title: 'حذف هذا العنصر؟',
      message: hasChildren
        ? `سيُحذف «${task.title}» مع كل المهام الفرعية بداخله.`
        : `سيُحذف «${task.title}» نهائياً.`,
      confirmText: 'حذف',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteTask(task.id);
      toast('تم الحذف');
    } catch (err) {
      reportError(err);
    }
  }

  const rowClass = [
    'task-row',
    isDone ? 'is-done' : '',
    checking ? 'is-checking' : '',
    task.status === 'abandoned' ? 'is-abandoned' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const titleClass = ['task-title', isProjectHeading ? 'is-project' : isComposite ? 'is-composite' : '']
    .filter(Boolean)
    .join(' ');

  const showMeta = originLabel || task.status === 'abandoned' || missed;

  const row = (
    <div className={rowClass}>
      {canNest && (
        <button
          type="button"
          className="task-toggle"
          onClick={() => setCollapsed((c) => !c)}
          disabled={!hasChildren && !addingChild}
          aria-label={collapsed ? 'فتح الفروع' : 'طي الفروع'}
          aria-expanded={!collapsed}
        >
          <span className={`chevron ${!collapsed ? 'is-open' : ''}`}>
            <Icon name="chevron-left" size={16} strokeWidth={2.4} />
          </span>
        </button>
      )}

      {task.type === 'single' ? (
        <label className="check-hit">
          <input
            type="checkbox"
            className="check"
            checked={isDone || checking}
            onChange={handleCheck}
            aria-label={`إنجاز: ${task.title}`}
          />
        </label>
      ) : (
        <span className="task-ring">
          <ProgressRing percent={progress} size={isProjectHeading ? 32 : 28} />
        </span>
      )}

      <div
        className={`task-main ${hasChildren ? 'is-clickable' : ''}`}
        onClick={hasChildren ? () => setCollapsed((c) => !c) : undefined}
      >
        <div className={titleClass}>
          <span className="strike">{task.title}</span>
        </div>

        {showMeta && (
          <div className="task-meta">
            {originLabel && (
              <span className="task-origin">
                <Icon name="corner" size={13} />
                من: {originLabel}
              </span>
            )}
            {task.status === 'abandoned' && <Badge tone="brick">متروكة</Badge>}
            {missed && (
              <Badge tone={isDone ? 'amber' : 'brick'}>{isDone ? 'أُنجزت متأخرة' : 'ضائعة'}</Badge>
            )}
          </div>
        )}
      </div>

      <div className="task-actions">
        {isComposite && (
          <button
            type="button"
            className={`icon-btn ${addingChild ? 'is-open' : ''}`}
            onClick={toggleAddChild}
            title="أضف مهمة فرعية"
            aria-label="أضف مهمة فرعية"
          >
            <Icon name="plus" size={19} />
          </button>
        )}

        {!isStandaloneDaily && (
          <button
            type="button"
            className={`icon-btn ${task.is_in_daily_list ? 'is-on' : ''}`}
            onClick={toggleDaily}
            aria-pressed={!!task.is_in_daily_list}
            title={task.is_in_daily_list ? 'إزالة من قائمة اليوم' : 'إضافة إلى قائمة اليوم'}
            aria-label={task.is_in_daily_list ? 'إزالة من قائمة اليوم' : 'إضافة إلى قائمة اليوم'}
          >
            <Icon name={task.is_in_daily_list ? 'sun-filled' : 'sun'} size={19} />
          </button>
        )}

        <button
          ref={menuBtnRef}
          type="button"
          className={`icon-btn ${menuOpen ? 'is-open' : ''}`}
          onClick={() => setMenuOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="خيارات أخرى"
          aria-label="خيارات أخرى"
        >
          <Icon name="more" size={19} />
        </button>

        <Menu open={menuOpen} anchorRef={menuBtnRef} onClose={() => setMenuOpen(false)} label="خيارات المهمة">
          {task.status !== 'abandoned' && (
            <MenuItem icon="ban" onSelect={handleAbandon}>
              تخلٍّ عن المهمة
            </MenuItem>
          )}
          <MenuItem icon="trash" danger onSelect={handleDelete}>
            حذف
          </MenuItem>
        </Menu>
      </div>
    </div>
  );

  const childrenBlock = canNest && (
    <>
      {addingChild && (
        <div className="task-children reveal">
          <QuickAdd
            compact
            allowType
            autoFocus
            placeholder="اسم المهمة الفرعية…"
            onAdd={handleAddChild}
            onCancel={() => setAddingChild(false)}
          />
        </div>
      )}

      {hasChildren && (
        <Collapsible open={!collapsed}>
          <div className="task-children">
            {activeChildren.map((child) => (
              <TaskTree key={child.id} task={child} allTasks={allTasks} depth={depth + 1} />
            ))}

            {completedChildren.length > 0 && (
              <>
                <button
                  type="button"
                  className="disclosure is-sm"
                  onClick={() => setShowCompleted((v) => !v)}
                  aria-expanded={showCompleted}
                >
                  <span className={`chevron ${showCompleted ? 'is-open' : ''}`}>
                    <Icon name="chevron-left" size={14} strokeWidth={2.4} />
                  </span>
                  المهام المنجزة
                  <span className="count-chip">{completedChildren.length}</span>
                </button>
                <Collapsible open={showCompleted}>
                  {completedChildren.map((child) => (
                    <TaskTree key={child.id} task={child} allTasks={allTasks} depth={depth + 1} />
                  ))}
                </Collapsible>
              </>
            )}
          </div>
        </Collapsible>
      )}
    </>
  );

  if (depth === 0) {
    return (
      <div className="task-card">
        {row}
        {childrenBlock}
      </div>
    );
  }

  return (
    <div className="task-node">
      {row}
      {childrenBlock}
    </div>
  );
}
