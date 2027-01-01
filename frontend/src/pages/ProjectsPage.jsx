import { useCallback, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_LIST_ID } from '../db/db';
import TaskTree from '../components/TaskTree';
import QuickAdd from '../components/QuickAdd';
import ListDrawer from '../components/ListDrawer';
import PageHeader from '../components/PageHeader';
import Collapsible from '../components/Collapsible';
import ProgressRing from '../components/ProgressRing';
import Icon from '../components/Icon';
import { TaskIndexProvider } from '../components/TreeProviders';
import { createTask } from '../logic/taskLogic';
import { buildTaskIndex, buildListIndex, rootsOfList, listStats, percentOf } from '../logic/treeModel';
import { todayStr } from '../utils/date';
import { useTodayStr } from '../ui/treeContext';
import TaskSelectionBar from '../components/TaskSelectionBar';
import { SelectionContext, useSelectionState } from '../ui/selection';

// نتذكّر آخر قائمة فُتحت حتى لا يضطر المستخدم لاختيارها في كل مرة
const CURRENT_LIST_KEY = 'todo_app_current_list';

function readStoredListId() {
  try {
    return localStorage.getItem(CURRENT_LIST_KEY) || DEFAULT_LIST_ID;
  } catch {
    return DEFAULT_LIST_ID;
  }
}

export default function ProjectsPage({ active = true }) {
  const [preferredListId, setPreferredListId] = useState(readStoredListId);
  const [showCompleted, setShowCompleted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const rawLists = useLiveQuery(() => db.lists.toArray(), []);
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const listIndex = useMemo(() => buildListIndex(rawLists), [rawLists]);
  const index = useMemo(() => buildTaskIndex(rawTasks), [rawTasks]);
  const today = useTodayStr();
  const selection = useSelectionState({ pageActive: active, descendantsOf: (id) => index.descendantIds(id) });
  const exitSelection = selection.exit;

  // القائمة الفعلية المعروضة: المفضّلة إن كانت موجودة وغير محذوفة، وإلا أول
  // قائمة جذرية متاحة (مثلاً بعد حذف القائمة التي كانت مفتوحة).
  // undefined = ما زال يُحمَّل، null = لا توجد أي قائمة بعد.
  let currentList;
  if (rawLists !== undefined) {
    currentList = listIndex.byId.get(preferredListId) || listIndex.childLists(null)[0] || null;
  }

  const currentListId = currentList ? currentList.id : null;
  const parentPath = currentListId
    ? listIndex
        .listPath(currentListId)
        .slice(0, -1)
        .map((l) => l.name)
    : [];

  const loaded = rawTasks !== undefined && currentList !== undefined;

  // المهام الجذرية بلا قائمة (أو قائمتها لم تعد موجودة) تظهر ضمن "عام" حتى لا تختفي بصمت
  const rootTasksAll = currentListId ? rootsOfList(index, currentListId, listIndex) : [];
  const rootTasks = rootTasksAll.filter((t) => t.status !== 'completed');
  const completedRootTasks = rootTasksAll.filter((t) => t.status === 'completed');

  const subLists = currentListId ? listIndex.childLists(currentListId) : [];
  const statsMemo = new Map();

  const handleNavigate = useCallback((listId) => {
    setPreferredListId(listId);
    setShowCompleted(false);
    exitSelection(); // التحديد يخص مهام القائمة التي كانت معروضة
    try {
      localStorage.setItem(CURRENT_LIST_KEY, listId);
    } catch {
      // لا شيء
    }
  }, [exitSelection]);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  async function handleAdd({ title, type }) {
    await createTask({
      title,
      type,
      parentId: null,
      dueDate: todayStr(),
      addToDaily: false,
      listId: currentListId,
    });
  }

  // "تحديد الكل" = مهام القائمة الظاهرة (والمنجزة إن كان قسمها مفتوحاً)
  const scopeIds = [...rootTasks, ...(showCompleted ? completedRootTasks : [])].map((t) => t.id);

  const page = (
    <TaskIndexProvider index={index}>
      <main className="page">
        <PageHeader
          eyebrow="المهام الهرمي"
          title="المشاريع"
          actions={
            rootTasksAll.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => selection.start()}
                title="تحديد عدة مهام"
                aria-label="تحديد عدة مهام"
              >
                <Icon name="check-square" size={20} />
              </button>
            )
          }
        />

        <button type="button" className="list-picker" onClick={() => setDrawerOpen(true)} aria-haspopup="dialog">
          <span className="list-picker-icon">
            <Icon name="folder" size={20} />
          </span>
          <span className="list-picker-text">
            <span className="list-picker-path">
              {parentPath.length ? parentPath.join(' › ') : 'القائمة الحالية'}
            </span>
            <span className="list-picker-name">{currentList ? currentList.name : 'اختر قائمة'}</span>
          </span>
          <Icon name="chevron-left" size={18} />
        </button>

        <ListDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          currentListId={currentListId}
          onNavigate={handleNavigate}
        />

        {subLists.length > 0 && (
          <div className="sublist-strip" role="list" aria-label="القوائم الفرعية">
            {subLists.map((l) => {
              const st = listStats(l.id, index, listIndex, statsMemo);
              const pct = percentOf(st.done, st.total);
              return (
                <button
                  key={l.id}
                  type="button"
                  role="listitem"
                  className="sublist-chip"
                  onClick={() => handleNavigate(l.id)}
                >
                  <ProgressRing percent={pct} size={22} strokeWidth={3} showLabel={false} />
                  <span className="sublist-name">{l.name}</span>
                  {st.pending > 0 && <span className="count-chip">{st.pending}</span>}
                </button>
              );
            })}
          </div>
        )}

        {loaded && currentListId === null ? (
          <div className="empty">
            <div className="empty-icon">
              <Icon name="folder-plus" size={26} />
            </div>
            <p className="empty-title">لا توجد قوائم بعد</p>
            <p className="empty-text">أنشئ أول قائمة لتنظيم مشاريعك ومهامك.</p>
            <button type="button" className="btn btn-primary" onClick={() => setDrawerOpen(true)}>
              <Icon name="plus" size={18} />
              إنشاء قائمة
            </button>
          </div>
        ) : (
          currentListId !== null && (
            <>
              <QuickAdd
                key={currentListId}
                allowType
                onAdd={handleAdd}
                placeholder={`أضف إلى «${currentList.name}»…`}
              />

              <div className="task-list">
                {loaded && rootTasks.length === 0 && (
                  <div className="empty">
                    <div className="empty-icon">
                      <Icon name="inbox" size={26} />
                    </div>
                    <p className="empty-title">
                      {completedRootTasks.length ? 'كل شيء هنا منجز' : 'القائمة فارغة'}
                    </p>
                    <p className="empty-text">
                      اكتب مهمة أو مشروعاً في الحقل أعلاه واضغط Enter. أي مهمة يمكن تقسيمها لاحقاً إلى مهام فرعية.
                    </p>
                  </div>
                )}
                {rootTasks.map((t) => (
                  <TaskTree key={t.id} task={t} />
                ))}
              </div>

              {completedRootTasks.length > 0 && (
                <section className="section" style={{ marginTop: 20 }}>
                  <button
                    type="button"
                    className="disclosure"
                    onClick={() => setShowCompleted((v) => !v)}
                    aria-expanded={showCompleted}
                  >
                    <span className={`chevron ${showCompleted ? 'is-open' : ''}`}>
                      <Icon name="chevron-left" size={16} strokeWidth={2.4} />
                    </span>
                    المهام المنجزة
                    <span className="count-chip">{completedRootTasks.length}</span>
                  </button>
                  <Collapsible open={showCompleted}>
                    <div className="task-list" style={{ marginTop: 4 }}>
                      {completedRootTasks.map((t) => (
                        <TaskTree key={t.id} task={t} />
                      ))}
                    </div>
                  </Collapsible>
                </section>
              )}
            </>
          )
        )}
      </main>
      {selection.active && active && (
        <TaskSelectionBar sel={selection} index={index} today={today} scopeIds={scopeIds} />
      )}
    </TaskIndexProvider>
  );

  return <SelectionContext.Provider value={selection}>{page}</SelectionContext.Provider>;
}
