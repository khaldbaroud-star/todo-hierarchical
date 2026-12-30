import { useCallback, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_LIST_ID } from '../db/db';
import TaskTree from '../components/TaskTree';
import QuickAdd from '../components/QuickAdd';
import ListDrawer from '../components/ListDrawer';
import PageHeader from '../components/PageHeader';
import Collapsible from '../components/Collapsible';
import Icon from '../components/Icon';
import { createTask } from '../logic/taskLogic';
import { getChildLists, getListPath } from '../logic/listLogic';

// نتذكّر آخر قائمة فُتحت حتى لا يضطر المستخدم لاختيارها في كل مرة
const CURRENT_LIST_KEY = 'todo_app_current_list';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function readStoredListId() {
  try {
    return localStorage.getItem(CURRENT_LIST_KEY) || DEFAULT_LIST_ID;
  } catch {
    return DEFAULT_LIST_ID;
  }
}

export default function ProjectsPage() {
  const [preferredListId, setPreferredListId] = useState(readStoredListId);
  const [showCompleted, setShowCompleted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // القائمة الفعلية المعروضة: المفضّلة إن كانت موجودة وغير محذوفة، وإلا أول
  // قائمة جذرية متاحة (مثلاً بعد حذف القائمة التي كانت مفتوحة).
  // undefined = ما زال يُحمَّل، null = لا توجد أي قائمة بعد.
  const currentList = useLiveQuery(async () => {
    if (preferredListId) {
      const preferred = await db.lists.get(preferredListId);
      if (preferred && !preferred.deleted) return preferred;
    }
    const roots = await getChildLists(null);
    return roots[0] ?? null;
  }, [preferredListId]);

  const currentListId = currentList ? currentList.id : null;

  const listPath =
    useLiveQuery(() => (currentListId ? getListPath(currentListId) : []), [currentListId, currentList?.name]) ||
    [];
  const parentPath = listPath.slice(0, -1).map((l) => l.name);

  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  const loaded = rawTasks !== undefined && currentList !== undefined;
  const allTasks = (rawTasks || []).filter((t) => !t.deleted);

  // نتحقق أيضاً من (!t.list_id) للتوافق مع أي مهمة جذرية قديمة قد لا تحمل
  // list_id بعد لسبب ما، حتى لا تختفي بصمت عند عرض القائمة الافتراضية.
  const rootTasksAll = allTasks.filter(
    (t) =>
      !t.parent_id &&
      currentListId !== null &&
      (t.list_id === currentListId || (currentListId === DEFAULT_LIST_ID && !t.list_id))
  );
  const rootTasks = rootTasksAll.filter((t) => t.status !== 'completed');
  const completedRootTasks = rootTasksAll.filter((t) => t.status === 'completed');

  const handleNavigate = useCallback((listId) => {
    setPreferredListId(listId);
    setShowCompleted(false);
    try {
      localStorage.setItem(CURRENT_LIST_KEY, listId);
    } catch {
      // لا شيء
    }
  }, []);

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

  return (
    <main className="page">
      <PageHeader eyebrow="المهام الهرمي" title="المشاريع" />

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
                  <p className="empty-text">اكتب مهمة أو مشروعاً في الحقل أعلاه واضغط Enter.</p>
                </div>
              )}
              {rootTasks.map((t) => (
                <TaskTree key={t.id} task={t} allTasks={allTasks} />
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
                      <TaskTree key={t.id} task={t} allTasks={allTasks} />
                    ))}
                  </div>
                </Collapsible>
              </section>
            )}
          </>
        )
      )}
    </main>
  );
}
