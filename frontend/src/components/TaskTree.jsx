import { useEffect, useRef, useState } from 'react';
import ProgressRing from './ProgressRing';
import QuickAdd from './QuickAdd';
import Icon from './Icon';
import Menu, { MenuItem } from './Menu';
import Collapsible from './Collapsible';
import MoveSheet from './MoveSheet';
import { confirmDialog, toast, haptic } from '../ui/feedback';
import { useTaskIndex, useTreeOptions, useTodayStr } from '../ui/treeContext';
import { useSelection } from '../ui/selection';
import { addDays, formatRelativeDay, formatShortDate } from '../utils/date';
import {
  completeTask,
  uncompleteTask,
  abandonTask,
  restoreTask,
  deleteTask,
  undeleteTasks,
  createTask,
  renameTask,
  setTaskType,
  linkToDailyList,
  unlinkFromDailyList,
  isMissed,
} from '../logic/taskLogic';

// مدة حركة "الإنجاز" قبل أن تنتقل المهمة لقسم المنجزات - تعطي إحساساً
// بالإنجاز بدل اختفاء المهمة فجأة من تحت إصبع المستخدم.
const COMPLETE_DELAY_MS = 380;
// الضغط المطوّل على مهمة (باللمس) يبدأ وضع التحديد بها
const LONG_PRESS_MS = 450;

function Badge({ tone, children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function reportError(err) {
  toast(err?.message || 'حدث خطأ غير متوقع', { tone: 'error' });
}

/**
 * عقدة شجرة قابلة للتكرار: تعرض مهمة واحدة وكل أبنائها المتعشّشة.
 * تقرأ الأبناء والتقدّم من فهرس الشجرة المشترك (TaskIndexProvider) بدل
 * استعلام قاعدة البيانات لكل عقدة.
 *
 * - originLabel: نص "من: ..." (مسار المهمة) في شاشة اليوم ونتائج البحث.
 * - plain: يعرض العقدة الجذرية بدون بطاقة (داخل صفحة الشجرة).
 */
export default function TaskTree({ task, depth = 0, originLabel, plain = false }) {
  const index = useTaskIndex();
  const { hideDone, expandSignal, expandAll, openRoots } = useTreeOptions();

  const isComposite = task.type === 'composite';
  const [collapsed, setCollapsed] = useState(() => {
    if (expandSignal) return !expandAll;
    if (openRoots && depth === 0) return false;
    return isComposite;
  });
  const [addingChild, setAddingChild] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const menuBtnRef = useRef(null);
  const completeTimer = useRef(null);
  const lastSignal = useRef(expandSignal);
  const press = useRef(null); // ضغط مطوّل جارٍ: { x, y, timer }
  const swallowClick = useRef(false); // النقرة التي تلي الضغط المطوّل لا تُنفَّذ

  // وضع التحديد (من الصفحة): الصف كله يحدّد/يلغي، وتختفي أزرار المهمة
  const selection = useSelection();
  const selecting = !!(selection && selection.active);

  const children = index.children(task.id);
  const activeChildren = children.filter(
    (t) => t.status !== 'completed' && !(hideDone && t.status === 'abandoned')
  );
  const completedChildren = hideDone ? [] : children.filter((t) => t.status === 'completed');

  const hasChildren = children.length > 0;
  const progress = index.progress(task.id);
  const today = useTodayStr();
  const tomorrow = addDays(today, 1);
  const missed = task.status !== 'abandoned' && isMissed(task, today);
  const isProjectHeading = depth === 0 && isComposite;
  const isDone = task.status === 'completed';
  const isAbandoned = task.status === 'abandoned';
  const isPending = task.status === 'pending';
  const ancestors = index.path(task.id);
  // داخل فرع متروك لا إضافة ولا استعادة جزئية: تُستعاد المهمة الأعلى المتروكة
  const ancestorAbandoned = ancestors.some((a) => a.status === 'abandoned');
  const canAddChildren = !isAbandoned && !ancestorAbandoned;
  // المهمة اليومية المستقلة ليس لها قائمة ولا والد؛ لا نعرض لها زر فك الربط
  // لأن فك الربط سيُخرجها من صفحة اليوم دون أن تنتمي إلى قائمة أخرى
  // (يمكن نقلها إلى قائمة من "نقل إلى…").
  const isStandaloneDaily = !task.parent_id && !task.list_id && task.is_in_daily_list;
  // داخل مشروع مربوط باليوم، الربط يُدار من المشروع نفسه (الربط يشمل الفروع)،
  // فلا نعرض الشمس على خطواته - كان فك ربط خطوة لا يغيّر شيئاً ظاهراً.
  // (الجدّ المتروك لا يتحكّم: خطوة معلّقة تحته تُخطَّط بنفسها)
  const ancestorLinked = ancestors.some((a) => a.is_in_daily_list && a.status !== 'abandoned');
  // المهمة الضائعة لا يُفك ربطها: كان ذلك يمحو "الضياع" من الإحصائيات بأثر
  // رجعي - نفس شرط unlinkFromDailyList. والمتروكة لا تُخطَّط (تُستعاد أولاً).
  const showSun = !isStandaloneDaily && !ancestorLinked && !isAbandoned && !isMissed(task, today);
  const canBackToToday = !!task.is_in_daily_list && isPending && task.due_date < today && !ancestorLinked;
  const canPlanTomorrow =
    isPending && !ancestorLinked && !(task.is_in_daily_list && task.due_date === tomorrow);
  const plannedAhead = !!task.is_in_daily_list && isPending && !ancestorLinked && task.due_date > today;
  const isPicked = selecting && selection.ids.has(task.id);
  // داخل مهمة محددة: مشمولة بتحديدها (الإجراء على المشروع يشمل ما بداخله)
  const isCovered = selecting && !isPicked && ancestors.some((a) => selection.ids.has(a.id));

  // عندما تتغير الحالة فعلياً في القاعدة تنتهي حالة "قيد الإنجاز" المؤقتة.
  useEffect(() => {
    setChecking(false);
  }, [task.status]);

  useEffect(
    () => () => {
      clearTimeout(completeTimer.current);
      if (press.current) clearTimeout(press.current.timer);
    },
    []
  );

  // بدء التحديد يغلق ما كان مفتوحاً في الصف (القائمة، حقل الإضافة، إعادة التسمية)
  useEffect(() => {
    if (!selecting) return;
    setMenuOpen(false);
    setAddingChild(false);
    setMoving(false);
  }, [selecting]);

  function cancelPress() {
    if (press.current) {
      clearTimeout(press.current.timer);
      press.current = null;
    }
  }

  // أحداث ورقة "نقل إلى" تصل للصف عبر شجرة React (Portal داخل الصف): لا تخصّه
  const fromRow = (e) => e.currentTarget.contains(e.target);

  function onPointerDown(e) {
    swallowClick.current = false;
    if (!selection || selecting || editing || e.pointerType === 'mouse' || !e.isPrimary || !fromRow(e)) return;
    if (e.target.closest('input:not([type="checkbox"]), textarea')) return;
    cancelPress();
    press.current = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        press.current = null;
        // النقرة التي قد تلي رفع الإصبع لا تُحتسب (تُلغى بعد الرفع بقليل)
        swallowClick.current = true;
        haptic(15);
        selection.start(task.id);
      }, LONG_PRESS_MS),
    };
  }

  function onPointerMove(e) {
    if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress();
  }

  function onPointerEnd() {
    cancelPress();
    if (swallowClick.current) {
      setTimeout(() => {
        swallowClick.current = false;
      }, 350);
    }
  }

  function toggleSelected() {
    if (!isCovered) selection.toggle(task.id);
  }

  // "فتح الكل / طي الكل" من صفحة الشجرة
  useEffect(() => {
    if (expandSignal !== lastSignal.current) {
      lastSignal.current = expandSignal;
      setCollapsed(!expandAll);
    }
  }, [expandSignal, expandAll]);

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
    await createTask({ title, type, parentId: task.id, dueDate: today });
    setCollapsed(false);
  }

  function openAddChild() {
    setMenuOpen(false);
    setAddingChild(true);
    setCollapsed(false);
  }

  async function toggleDaily() {
    try {
      if (task.is_in_daily_list) {
        await unlinkFromDailyList(task.id);
        toast(task.due_date > today ? 'أُلغي التخطيط' : 'أُزيلت من قائمة اليوم', { tone: 'info' });
      } else {
        await linkToDailyList(task.id, today);
        haptic(8);
        toast(hasChildren ? 'أُضيفت إلى اليوم مع مهامها الفرعية' : 'أُضيفت إلى قائمة اليوم');
      }
    } catch (err) {
      reportError(err);
    }
  }

  async function planFor(dateStr, message) {
    setMenuOpen(false);
    try {
      await linkToDailyList(task.id, dateStr);
      haptic(8);
      toast(message);
    } catch (err) {
      reportError(err);
    }
  }

  async function handleAbandon() {
    setMenuOpen(false);
    try {
      const changedIds = await abandonTask(task.id);
      // التراجع يُرجع ما تغيّر بهذا الترك فقط - لا الخطوات المتروكة سابقاً
      toast(hasChildren ? 'تم التخلّي عن المشروع وخطواته المتبقية' : 'تم التخلّي عن المهمة', {
        tone: 'info',
        action: {
          label: 'تراجع',
          onClick: () => restoreTask(task.id, { onlyIds: changedIds }).catch(reportError),
        },
      });
    } catch (err) {
      reportError(err);
    }
  }

  async function handleRestore() {
    setMenuOpen(false);
    try {
      await restoreTask(task.id);
      toast('استُعيدت المهمة');
    } catch (err) {
      reportError(err);
    }
  }

  async function handleMakeSingle() {
    setMenuOpen(false);
    try {
      await setTaskType(task.id, 'single');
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
        : `سيُحذف «${task.title}».`,
      confirmText: 'حذف',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const ids = await deleteTask(task.id);
      toast('تم الحذف', {
        action: ids.length ? { label: 'تراجع', onClick: () => undeleteTasks(ids).catch(reportError) } : undefined,
      });
    } catch (err) {
      reportError(err);
    }
  }

  async function finishRename(value) {
    setEditing(false);
    const title = value.trim();
    if (!title || title === task.title) return;
    try {
      await renameTask(task.id, title);
    } catch (err) {
      reportError(err);
    }
  }

  const rowClass = [
    'task-row',
    isDone ? 'is-done' : '',
    checking ? 'is-checking' : '',
    isAbandoned ? 'is-abandoned' : '',
    selecting ? 'is-selecting' : '',
    isPicked ? 'is-picked' : '',
    isCovered ? 'is-covered' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const titleClass = ['task-title', isProjectHeading ? 'is-project' : isComposite || hasChildren ? 'is-composite' : '']
    .filter(Boolean)
    .join(' ');

  const showMeta =
    !editing && (originLabel || isAbandoned || missed || plannedAhead || (hasChildren && collapsed));
  const leaf = index.leafCounts(task.id);

  const row = (
    <div
      className={rowClass}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={cancelPress}
      onClickCapture={(e) => {
        if (swallowClick.current && fromRow(e)) {
          swallowClick.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onContextMenu={(e) => {
        // قائمة المتصفح (نسخ/تحديد النص) تظهر مع الضغط المطوّل على الهاتف
        if ((press.current || swallowClick.current) && fromRow(e)) e.preventDefault();
      }}
    >
      {(isComposite || hasChildren) && (
        <button
          type="button"
          className="task-toggle"
          onClick={() => setCollapsed((c) => !c)}
          disabled={!hasChildren}
          aria-label={collapsed ? 'فتح الفروع' : 'طي الفروع'}
          aria-expanded={!collapsed}
        >
          <span className={`chevron ${!collapsed && hasChildren ? 'is-open' : ''}`}>
            <Icon name="chevron-left" size={16} strokeWidth={2.4} />
          </span>
        </button>
      )}

      {selecting ? (
        <label className="check-hit">
          <input
            type="checkbox"
            className="check sel-check"
            checked={isPicked || isCovered}
            disabled={isCovered}
            onChange={toggleSelected}
            title={isCovered ? 'مشمولة بتحديد المهمة الأعلى' : undefined}
            aria-label={`تحديد: ${task.title}`}
          />
        </label>
      ) : hasChildren ? (
        <span className="task-ring">
          <ProgressRing percent={progress} size={isProjectHeading ? 32 : 28} />
        </span>
      ) : (
        <label className="check-hit">
          <input
            type="checkbox"
            className="check"
            checked={isDone || checking}
            onChange={handleCheck}
            disabled={isAbandoned}
            title={isAbandoned ? 'مهمة متروكة — استعدها أولاً من قائمة الخيارات' : undefined}
            aria-label={`إنجاز: ${task.title}`}
          />
        </label>
      )}

      <div
        className={`task-main ${(hasChildren || selecting) && !editing ? 'is-clickable' : ''}`}
        onClick={
          selecting
            ? toggleSelected
            : hasChildren && !editing
              ? (e) => {
                  // النقرة الثانية من نقرة مزدوجة (إعادة التسمية) لا تطوي/تفتح مرة أخرى
                  if (e.detail > 1) return;
                  setCollapsed((c) => !c);
                }
              : undefined
        }
        onDoubleClick={(e) => {
          if (selecting) return;
          e.preventDefault();
          // نُلغي أثر النقرة الأولى حتى تبقى الفروع كما كانت
          if (hasChildren && !editing) setCollapsed((c) => !c);
          setEditing(true);
        }}
      >
        {editing ? (
          <input
            className="input input-sm task-edit"
            defaultValue={task.title}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = task.title;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => finishRename(e.currentTarget.value)}
            aria-label="عنوان المهمة"
          />
        ) : (
          <div className={titleClass}>
            <span className="strike">{task.title}</span>
          </div>
        )}

        {showMeta && (
          <div className="task-meta">
            {originLabel && (
              <span className="task-origin">
                <Icon name="corner" size={13} />
                من: {originLabel}
              </span>
            )}
            {hasChildren && collapsed && (
              <span className="task-count num">
                {leaf.done}/{leaf.total}
              </span>
            )}
            {isAbandoned && <Badge tone="brick">متروكة</Badge>}
            {missed && (
              <Badge tone={isDone ? 'amber' : 'brick'}>
                {isDone ? 'أُنجزت متأخرة' : `ضائعة منذ ${formatShortDate(task.original_due_date)}`}
              </Badge>
            )}
            {plannedAhead && (
              <span className="task-plan">
                <Icon name="clock" size={13} />
                {formatRelativeDay(task.due_date, today)}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="task-actions" hidden={selecting}>
        {/* يظهر دائماً أثناء الإضافة (بأي عمق) ليكون زر إغلاقها على الهاتف */}
        {((isComposite && depth === 0 && canAddChildren) || addingChild) && (
          <button
            type="button"
            className={`icon-btn ${addingChild ? 'is-open' : ''}`}
            onClick={() => (addingChild ? setAddingChild(false) : openAddChild())}
            title={addingChild ? 'إغلاق' : 'أضف مهمة فرعية'}
            aria-label={addingChild ? 'إغلاق إضافة مهمة فرعية' : 'أضف مهمة فرعية'}
          >
            <Icon name={addingChild ? 'x' : 'plus'} size={19} />
          </button>
        )}

        {showSun && (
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
          <MenuItem
            icon="pencil"
            onSelect={() => {
              setMenuOpen(false);
              setEditing(true);
            }}
          >
            إعادة تسمية
          </MenuItem>
          {isComposite && depth > 0 && canAddChildren && (
            <MenuItem icon="plus" onSelect={openAddChild}>
              إضافة مهمة فرعية
            </MenuItem>
          )}
          {!isComposite && canAddChildren && (
            <MenuItem icon="split" onSelect={openAddChild}>
              تقسيم إلى مهام فرعية
            </MenuItem>
          )}
          <MenuItem
            icon="move"
            onSelect={() => {
              setMenuOpen(false);
              setMoving(true);
            }}
          >
            نقل إلى…
          </MenuItem>
          {canBackToToday && (
            <MenuItem icon="sun" onSelect={() => planFor(today, 'أُعيدت إلى قائمة اليوم')}>
              أعدها لليوم
            </MenuItem>
          )}
          {canPlanTomorrow && (
            <MenuItem icon="clock" onSelect={() => planFor(tomorrow, 'خُطّطت للغد')}>
              خطّط للغد
            </MenuItem>
          )}
          {isComposite && !hasChildren && (
            <MenuItem icon="circle" onSelect={handleMakeSingle}>
              تحويل إلى مهمة عادية
            </MenuItem>
          )}
          {isAbandoned && !ancestorAbandoned && (
            <MenuItem icon="undo" onSelect={handleRestore}>
              استعادة المهمة
            </MenuItem>
          )}
          {isPending && (
            <MenuItem icon="ban" onSelect={handleAbandon}>
              تخلٍّ عن المهمة
            </MenuItem>
          )}
          <MenuItem icon="trash" danger onSelect={handleDelete}>
            حذف
          </MenuItem>
        </Menu>
      </div>

      {moving && <MoveSheet task={task} onClose={() => setMoving(false)} />}
    </div>
  );

  const childrenBlock = (hasChildren || addingChild) && (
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
              <TaskTree key={child.id} task={child} depth={depth + 1} />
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
                    <TaskTree key={child.id} task={child} depth={depth + 1} />
                  ))}
                </Collapsible>
              </>
            )}

            {activeChildren.length === 0 && hideDone && (
              <p className="muted" style={{ margin: '4px 10px 8px' }}>
                كل المهام الفرعية منجزة
              </p>
            )}
          </div>
        </Collapsible>
      )}
    </>
  );

  if (depth === 0 && !plain) {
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
