import { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_LIST_ID } from '../db/db';
import { getChildLists, createList, deleteList, moveList, renameList } from '../logic/listLogic';
import { buildListIndex } from '../logic/treeModel';
import Icon from './Icon';
import Menu, { MenuItem } from './Menu';
import { confirmDialog, toast, haptic } from '../ui/feedback';
import { arCount, LIST_FORMS } from '../utils/text';

/**
 * نموذج صغير لإنشاء قائمة جديدة: مربع إدخال، وأسفله زرا "إضافة" و"إلغاء"
 * (وليس بجانبه) - يُستخدم عند إضافة قائمة جذرية أو قائمة فرعية على حد سواء.
 */
function NewListForm({ placeholder, onSubmit, onCancel }) {
  const [name, setName] = useState('');

  function submit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    setName('');
  }

  return (
    <div className="inline-form reveal">
      <input
        autoFocus
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') onCancel();
        }}
        placeholder={placeholder}
      />
      <div className="inline-form-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={submit} disabled={!name.trim()}>
          إضافة
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          إلغاء
        </button>
      </div>
    </div>
  );
}

/**
 * عقدة قائمة واحدة قابلة للتكرار (تماماً بنفس منطق TaskTree.jsx): تعرض
 * القائمة الحالية مع سهم طي/فتح لعرض فروعها، وتتكرر لعرض كل الفروع المتعشّشة.
 * الضغط على اسم القائمة يحدّدها لعرض مهامها (لا علاقة له بالطي/الفتح).
 */
function ListNode({ list, parentListId, depth, currentListId, onNavigate, dragState, select }) {
  const [collapsed, setCollapsed] = useState(true);
  const [addingChild, setAddingChild] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef(null);

  const children = useLiveQuery(() => getChildLists(list.id), [list.id]) || [];
  const hasChildren = children.length > 0;
  const isSelected = currentListId === list.id;
  // وضع التحديد: الصف كله يختار/يلغي ("عام" لا تُحذف فلا تُختار)
  const picking = !!select;
  const isDefault = list.id === DEFAULT_LIST_ID;
  const isPicked = picking && select.picked.has(list.id);
  const isCovered = picking && !isPicked && select.isCovered(list.id);

  const { dragId, dropHint, startDrag, registerNodeRef, justDraggedRef, registerNodeName } = dragState;
  const isDragging = dragId === list.id;
  const isDropNest = dropHint?.kind === 'nest' && dropHint.parentListId === list.id;
  const isDropBefore = dropHint?.kind === 'reorder' && dropHint.targetId === list.id && dropHint.position === 'before';
  const isDropAfter = dropHint?.kind === 'reorder' && dropHint.targetId === list.id && dropHint.position === 'after';

  // نحدّث خريطة الأسماء الحية في كل رسم حتى تعكس البطاقة العائمة أثناء
  // السحب اسم القائمة الصحيح دائماً، دون قراءته من نص عنصر DOM (الذي
  // يحتوي أيضاً على الأيقونات والأزرار فيختلط النص).
  registerNodeName(list.id, list.name);

  async function handleAddChild(name) {
    try {
      await createList({ name, parentListId: list.id });
      setAddingChild(false);
      setCollapsed(false); // نظهر القائمة الفرعية الجديدة مباشرة
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  async function handleDelete() {
    setMenuOpen(false);
    const ok = await confirmDialog({
      title: `حذف «${list.name}»؟`,
      message: 'سيُحذف كل ما بداخلها من قوائم فرعية ومهام.',
      confirmText: 'حذف القائمة',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteList(list.id);
      toast('تم حذف القائمة');
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  async function finishRename(value) {
    setRenaming(false);
    const trimmed = value.trim();
    if (!trimmed || trimmed === list.name) return;
    try {
      await renameList(list.id, trimmed);
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  function handleClick() {
    if (justDraggedRef.current || renaming) return;
    if (picking) {
      if (!isDefault && !isCovered) select.toggle(list.id);
      return;
    }
    onNavigate(list.id);
  }

  const rowClass = [
    'list-row',
    isSelected && !picking ? 'is-selected' : '', // أثناء التحديد: الأخضر للمختارة فقط
    isDropNest ? 'is-drop-nest' : '',
    isDragging ? 'is-dragging' : '',
    isPicked ? 'is-picked' : '',
    isCovered ? 'is-covered' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div>
      {isDropBefore && <div className="drop-line" />}

      <div
        // الوالد كما تُعرض (قائمة والدها محذوف تظهر في الجذر)، لا parent_list_id
        // الخام: الإفلات بجانبها كان ينقل القائمة إلى ذلك الوالد المحذوف فتختفي
        ref={(el) => registerNodeRef(list.id, el, parentListId)}
        onClick={handleClick}
        className={rowClass}
        role="button"
        tabIndex={0}
        aria-current={isSelected ? 'true' : undefined}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleClick();
          }
        }}
      >
        {picking ? (
          <label className="check-hit list-check" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              className="check sel-check"
              checked={isPicked || isCovered}
              disabled={isDefault || isCovered}
              onChange={() => select.toggle(list.id)}
              title={isDefault ? 'القائمة الافتراضية لا تُحذف' : isCovered ? 'مشمولة بتحديد القائمة الأعلى' : undefined}
              aria-label={`تحديد: ${list.name}`}
            />
          </label>
        ) : (
          <span
            className="drag-handle"
            onPointerDown={(e) => startDrag(e, list.id)}
            onClick={(e) => e.stopPropagation()}
            title="اسحب لنقل القائمة"
            aria-label="اسحب لنقل القائمة"
          >
            <Icon name="grip" size={18} />
          </span>
        )}

        <button
          type="button"
          className="task-toggle"
          onClick={(e) => {
            e.stopPropagation();
            setCollapsed((c) => !c);
          }}
          disabled={!hasChildren}
          style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
          aria-label={collapsed ? 'فتح الفروع' : 'طي الفروع'}
          aria-expanded={!collapsed}
        >
          <span className={`chevron ${!collapsed ? 'is-open' : ''}`}>
            <Icon name="chevron-left" size={15} strokeWidth={2.4} />
          </span>
        </button>

        <span className="list-folder">
          <Icon name="folder" size={19} />
        </span>

        {renaming ? (
          <input
            autoFocus
            className="input input-sm"
            defaultValue={list.name}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = list.name;
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => finishRename(e.currentTarget.value)}
            aria-label="اسم القائمة"
          />
        ) : (
          <span className="list-name">{list.name}</span>
        )}

        <button
          ref={menuBtnRef}
          type="button"
          className={`icon-btn ${menuOpen ? 'is-open' : ''}`}
          hidden={picking}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((o) => !o);
          }}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="خيارات القائمة"
          aria-label="خيارات القائمة"
        >
          <Icon name="more" size={18} />
        </button>
      </div>

      <Menu open={menuOpen && !picking} anchorRef={menuBtnRef} onClose={() => setMenuOpen(false)} label="خيارات القائمة">
        <MenuItem
          icon="folder-plus"
          onSelect={() => {
            setMenuOpen(false);
            setAddingChild(true);
          }}
        >
          قائمة فرعية جديدة
        </MenuItem>
        <MenuItem
          icon="pencil"
          onSelect={() => {
            setMenuOpen(false);
            setRenaming(true);
          }}
        >
          إعادة تسمية
        </MenuItem>
        {list.id !== DEFAULT_LIST_ID && (
          <MenuItem icon="trash" danger onSelect={handleDelete}>
            حذف القائمة
          </MenuItem>
        )}
      </Menu>

      {addingChild && (
        <div className="list-children">
          <NewListForm
            placeholder="اسم القائمة الفرعية…"
            onSubmit={handleAddChild}
            onCancel={() => setAddingChild(false)}
          />
        </div>
      )}

      {isDropAfter && <div className="drop-line" />}

      {!collapsed && hasChildren && (
        <div className="list-children reveal">
          {children.map((child) => (
            <ListNode
              key={child.id}
              list={child}
              parentListId={list.id}
              depth={depth + 1}
              currentListId={currentListId}
              onNavigate={onNavigate}
              dragState={dragState}
              select={select}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * متصفح القوائم كشجرة قابلة للطي/الفتح (بنفس فلسفة TaskTree.jsx)، مع دعم
 * السحب والإفلات (Hold & Drag) عبر كل مستويات الشجرة دفعة واحدة للنقل
 * وإعادة الترتيب. الضغط على اسم قائمة يحدّدها (currentListId) لعرض مهامها.
 *
 * selection (من ListDrawer): { picked, setPicked, exit } أثناء تحديد عدة قوائم
 * لحذفها معاً، أو null.
 */
export default function ListBrowser({ currentListId, onNavigate, selection = null }) {
  const [rootCreating, setRootCreating] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [dragPos, setDragPos] = useState(null); // {x, y}
  const [dropHint, setDropHint] = useState(null); // {kind, parentListId, targetId?, position?}

  const nodeRefs = useRef({}); // listId -> { el, parentListId }
  const nodeNames = useRef({}); // listId -> name (لعرض اسم نظيف في البطاقة العائمة أثناء السحب)
  const rootDropZoneRef = useRef(null);
  const dropHintRef = useRef(null);
  const justDraggedRef = useRef(false);

  const rootLists = useLiveQuery(() => getChildLists(null), []) || [];
  const rawLists = useLiveQuery(() => db.lists.toArray(), []);
  const listIndex = useMemo(() => buildListIndex(rawLists), [rawLists]);
  const [deleting, setDeleting] = useState(false);

  // ---------- تحديد عدة قوائم ----------
  const picked = selection ? selection.picked : null;

  /**
   * مشمولة بحذف قائمة أعلى مختارة. "عام" وما بداخلها لا تُحذف مع أبيها
   * (deleteList يحميها ويعيدها للمستوى الأعلى)، فلا تُعرض مشمولة.
   */
  function isCovered(id) {
    if (!picked || id === DEFAULT_LIST_ID) return false;
    const path = listIndex.listPath(id);
    for (let i = path.length - 2; i >= 0; i--) {
      if (picked.has(path[i].id)) return true;
      if (path[i].id === DEFAULT_LIST_ID) return false;
    }
    return false;
  }

  function descendantsOf(id) {
    const out = [];
    const stack = [...listIndex.childLists(id)];
    while (stack.length) {
      const l = stack.pop();
      if (l.id === DEFAULT_LIST_ID) continue; // "عام" وما بداخلها لا تُحذف مع أبيها
      out.push(l.id);
      stack.push(...listIndex.childLists(l.id));
    }
    return out;
  }

  function togglePick(id) {
    selection.setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else {
        next.add(id);
        for (const d of descendantsOf(id)) next.delete(d); // تُحذف معها على أي حال
      }
      return next;
    });
  }

  // "تحديد الكل" = كل ما يمكن حذفه: القوائم العليا (عدا "عام") وما بداخل "عام"
  const pickAllIds = [
    ...listIndex.childLists(null).filter((l) => l.id !== DEFAULT_LIST_ID),
    ...listIndex.childLists(DEFAULT_LIST_ID),
  ].map((l) => l.id);
  const chosen = picked ? [...picked].filter((id) => listIndex.byId.has(id) && !isCovered(id)) : [];
  const allPicked = pickAllIds.length > 0 && pickAllIds.every((id) => picked && (picked.has(id) || isCovered(id)));

  async function deletePicked() {
    if (!chosen.length || deleting) return;
    const names = chosen.map((id) => listIndex.byId.get(id)?.name);
    const ok = await confirmDialog({
      title: chosen.length === 1 ? `حذف «${names[0]}»؟` : `حذف القوائم المحددة (${chosen.length})؟`,
      message: 'سيُحذف كل ما بداخلها من قوائم فرعية ومهام.',
      confirmText: 'حذف',
      tone: 'danger',
    });
    if (!ok) return;
    setDeleting(true);
    let n = 0;
    try {
      for (const id of chosen) {
        await deleteList(id);
        n++;
      }
    } catch (err) {
      toast(err.message, { tone: 'error' });
    } finally {
      setDeleting(false);
    }
    if (n) toast(`حُذفت ${arCount(n, LIST_FORMS)}`);
    selection.exit();
  }

  const select = selection ? { picked, isCovered, toggle: togglePick } : null;

  function registerNodeRef(id, el, parentListId) {
    if (el) {
      nodeRefs.current[id] = { el, parentListId };
    } else {
      delete nodeRefs.current[id];
    }
  }

  function registerNodeName(id, name) {
    nodeNames.current[id] = name;
  }

  function detectHoverTarget(x, y) {
    // أولاً: هل المؤشر فوق منطقة "الإفلات للمستوى الجذري"؟
    const rootEl = rootDropZoneRef.current;
    if (rootEl) {
      const rect = rootEl.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return { kind: 'nest', parentListId: null };
      }
    }

    // ثانياً: هل المؤشر فوق إحدى بطاقات القوائم (بأي عمق في الشجرة)؟
    for (const [id, entry] of Object.entries(nodeRefs.current)) {
      if (id === dragId) continue;
      const { el, parentListId } = entry;
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        const relativeY = (y - rect.top) / rect.height;

        if (relativeY >= 0.3 && relativeY <= 0.7) {
          // منتصف البطاقة = تعشيش بالداخل (تصبح ابنة لهذه القائمة)
          return { kind: 'nest', parentListId: id };
        }
        if (relativeY < 0.3) {
          // الحافة العلوية = ترتيبها قبل هذه القائمة مباشرة (أخت لها)
          return { kind: 'reorder', parentListId, targetId: id, position: 'before' };
        }
        // الحافة السفلية = ترتيبها بعد هذه القائمة مباشرة (أخت لها)
        return { kind: 'reorder', parentListId, targetId: id, position: 'after' };
      }
    }

    return null;
  }

  /**
   * يحوّل تلميح الإفلات (الذي يُحسب أثناء السحب فوراً) إلى وجهة نهائية دقيقة
   * (parentListId + beforeId) لحظة الإفلات فعلياً - نستعلم عن الإخوة الفعليين
   * بشكل حي هنا (لا بأس بالـ async هنا لأنه يُنفَّذ مرة واحدة فقط عند الإفلات).
   */
  async function resolveDropHint(hint) {
    if (!hint) return null;
    if (hint.kind === 'nest') {
      return { parentListId: hint.parentListId, beforeId: null };
    }
    if (hint.position === 'before') {
      return { parentListId: hint.parentListId, beforeId: hint.targetId };
    }
    // "بعد" الهدف = قبل الأخ التالي له، محسوباً بدون القائمة المسحوبة نفسها
    // (وإلا فإن الإفلات أسفل الأخ السابق مباشرة كان ينقلها لآخر القائمة)
    const siblings = (await getChildLists(hint.parentListId)).filter((l) => l.id !== dragId);
    const idx = siblings.findIndex((l) => l.id === hint.targetId);
    const next = idx === -1 ? null : siblings[idx + 1];
    return { parentListId: hint.parentListId, beforeId: next ? next.id : null };
  }

  function startDrag(e, listId) {
    e.preventDefault();
    e.stopPropagation();
    haptic(10);
    setDragId(listId);
    setDragPos({ x: e.clientX, y: e.clientY });
  }

  useEffect(() => {
    if (!dragId) return undefined;

    function onMove(e) {
      e.preventDefault();
      setDragPos({ x: e.clientX, y: e.clientY });
      const hint = detectHoverTarget(e.clientX, e.clientY);
      dropHintRef.current = hint;
      setDropHint(hint);
    }

    async function onUp() {
      const hint = dropHintRef.current;
      const movedId = dragId;

      justDraggedRef.current = true;
      setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);

      setDragId(null);
      setDragPos(null);
      setDropHint(null);
      dropHintRef.current = null;

      if (hint && movedId) {
        try {
          const destination = await resolveDropHint(hint);
          await moveList(movedId, destination);
          haptic(8);
        } catch (err) {
          toast(err.message, { tone: 'error' });
        }
      }
    }

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId]);

  async function handleAddRootList(name) {
    try {
      await createList({ name, parentListId: null });
      setRootCreating(false);
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
  }

  const dragState = { dragId, dropHint, startDrag, registerNodeRef, justDraggedRef, registerNodeName };
  const draggedListLabel = dragId ? nodeNames.current[dragId] : null;
  const rootDropActive = dropHint?.kind === 'nest' && dropHint.parentListId === null;

  return (
    <div>
      {rootLists.map((list) => (
        <ListNode
          key={list.id}
          list={list}
          parentListId={null}
          depth={0}
          currentListId={currentListId}
          onNavigate={onNavigate}
          dragState={dragState}
          select={select}
        />
      ))}

      {dragId && (
        <div ref={rootDropZoneRef} className={`drop-root reveal ${rootDropActive ? 'is-active' : ''}`}>
          أفلت هنا لنقلها إلى المستوى الأعلى
        </div>
      )}

      {selection ? (
        <div className="list-select-bar">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => selection.setPicked(new Set(allPicked ? [] : pickAllIds))}
            disabled={pickAllIds.length === 0}
          >
            <Icon name={allPicked ? 'x' : 'check-square'} size={16} />
            {allPicked ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={deletePicked}
            disabled={chosen.length === 0 || deleting}
          >
            <Icon name="trash" size={16} />
            {chosen.length ? `حذف (${chosen.length})` : 'حذف'}
          </button>
        </div>
      ) : rootCreating ? (
        <NewListForm
          placeholder="اسم القائمة الجديدة…"
          onSubmit={handleAddRootList}
          onCancel={() => setRootCreating(false)}
        />
      ) : (
        <button type="button" className="add-root-btn" onClick={() => setRootCreating(true)}>
          <Icon name="folder-plus" size={18} />
          قائمة جديدة
        </button>
      )}

      {/* البطاقة العائمة تُرسم في body حتى لا تتأثر بتحويلات (transform) اللوحة الجانبية */}
      {dragId &&
        dragPos &&
        createPortal(
          <div className="drag-ghost" style={{ left: dragPos.x + 14, top: dragPos.y + 14 }}>
            <Icon name="folder" size={16} />
            {draggedListLabel}
          </div>,
          document.body
        )}
    </div>
  );
}
