import { Fragment, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_LIST_ID } from '../db/db';
import { buildListIndex, rootsOfList, rootsWithoutList } from '../logic/treeModel';
import { moveTask } from '../logic/taskLogic';
import { useTaskIndex } from '../ui/treeContext';
import { toast, haptic } from '../ui/feedback';
import Icon from './Icon';
import { normalizeForSearch as normalize, arCount, TASK_FORMS } from '../utils/text';

/**
 * نافذة "نقل إلى…": تعرض شجرة القوائم والمهام لاختيار المكان الجديد للمهمة
 * (مع كل فروعها). اختيار قائمة = تصبح مهمة جذرية فيها، واختيار مهمة = تصبح
 * مهمة فرعية تحتها. المهمة نفسها وأحفادها غير قابلة للاختيار (منع الحلقات).
 *
 * task: مهمة واحدة، أو tasks: عدة مهام (من وضع التحديد) تُنقل معاً لنفس المكان.
 * onMoved: يُستدعى بعد نقل ناجح (قبل إغلاق النافذة).
 */
export default function MoveSheet({ task, tasks, onClose, onMoved }) {
  const index = useTaskIndex();
  const rawLists = useLiveQuery(() => db.lists.toArray(), []);
  const listIndex = useMemo(() => buildListIndex(rawLists), [rawLists]);
  const [query, setQuery] = useState('');
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  // لقطة ثابتة عند الفتح: المنقول لا يتغيّر مع كل رسم
  const [items] = useState(() => tasks || [task]);
  const first = items[0];

  const blocked = useMemo(() => {
    const s = new Set();
    for (const t of items) {
      s.add(t.id);
      for (const d of index.descendantIds(t.id)) s.add(d);
    }
    return s;
  }, [index, items]);

  const parentOf = (t) => {
    const p = index.path(t.id);
    return p.length ? p[p.length - 1].id : null;
  };
  // "الموقع الحالي" يُعطَّل فقط إن كان مشتركاً بين كل المنقول
  const parents = items.map(parentOf);
  const currentParentId = parents.every((p) => p === parents[0]) ? parents[0] : undefined;
  // القائمة الحالية فعلاً فقط: مهمة بلا قائمة (مهمة يوم مستقلة) تُعرض داخل "عام"
  // لكنها ليست فيها، فيبقى "عام" هدفاً متاحاً لها (كان معطّلاً فلا مخرج لها).
  const ownListOf = (t) => {
    const root = index.rootOf(t.id) || t;
    return root.list_id && listIndex.byId.has(root.list_id) ? root.list_id : null;
  };
  const isRootNow = currentParentId === null;
  const ownListId = isRootNow && items.every((t) => ownListOf(t) === ownListOf(first)) ? ownListOf(first) : null;
  const isCurrentList = (listId) => isRootNow && ownListId === listId;
  const rootTask = index.rootOf(first.id) || first;
  // فقط لفتح الطريق إلى مكان المهمة الحالي
  const currentRootListId = ownListOf(rootTask) || DEFAULT_LIST_ID;

  // لا نقل داخل فرع متروك (يُستعاد أولاً)
  const abandonedBranch = (t) => t.status === 'abandoned' || index.path(t.id).some((a) => a.status === 'abandoned');

  // نفتح مسبقاً الطريق إلى الموقع الحالي للمهمة
  const [expanded, setExpanded] = useState(() => new Set());
  const [seeded, setSeeded] = useState(false);
  if (!seeded && rawLists) {
    const s = new Set();
    for (const l of listIndex.listPath(currentRootListId)) s.add(`l:${l.id}`);
    for (const t of index.path(first.id)) s.add(`t:${t.id}`);
    setExpanded(s);
    setSeeded(true);
  }

  function toggle(key) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function close() {
    setClosing(true);
    setTimeout(onClose, 180);
  }

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    window.addEventListener('keydown', onKey);
    document.body.classList.add('is-locked');
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.classList.remove('is-locked');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function moveTo(dest, label) {
    if (busy) return;
    setBusy(true);
    let moved = 0;
    let failure = null;
    for (const t of items) {
      try {
        await moveTask(t.id, dest);
        moved++;
      } catch (err) {
        failure = failure || err;
      }
    }
    if (failure && moved === 0) {
      toast(failure.message, { tone: 'error' });
      setBusy(false);
      return;
    }
    haptic(10);
    if (items.length === 1) toast(`نُقلت إلى «${label}»`);
    else if (failure) toast(`نُقلت ${moved} من ${items.length} إلى «${label}» · ${failure.message}`, { tone: 'info' });
    else toast(`نُقلت ${arCount(moved, TASK_FORMS)} إلى «${label}»`);
    onMoved?.();
    close();
  }

  // دوال رسم (وليست مكوّنات متداخلة) حتى لا يُعاد إنشاء الشجرة كاملة في كل رسم
  function renderTask(t, depth) {
    if (blocked.has(t.id)) return null;
    const kids = index.children(t.id).filter((k) => !blocked.has(k.id));
    const key = `t:${t.id}`;
    const open = expanded.has(key);
    const isCurrent = t.id === currentParentId;
    const done = t.status !== 'pending';
    const locked = abandonedBranch(t);
    return (
      <Fragment key={t.id}>
        <div className={`pick-row ${isCurrent ? 'is-current' : ''}`} style={{ paddingInlineStart: 8 + depth * 18 }}>
          <button
            type="button"
            className="task-toggle"
            onClick={() => toggle(key)}
            style={{ visibility: kids.length ? 'visible' : 'hidden' }}
            aria-label={open ? 'طي' : 'فتح'}
          >
            <span className={`chevron ${open ? 'is-open' : ''}`}>
              <Icon name="chevron-left" size={15} strokeWidth={2.4} />
            </span>
          </button>
          <button
            type="button"
            className={`pick-main ${done ? 'is-done' : ''}`}
            disabled={isCurrent || locked || busy}
            onClick={() => moveTo({ parentId: t.id }, t.title)}
          >
            <Icon name={kids.length || t.type === 'composite' ? 'layers' : 'circle'} size={17} />
            <span className="pick-label">{t.title}</span>
            {isCurrent && <span className="pick-tag">الموقع الحالي</span>}
            {!isCurrent && locked && <span className="pick-tag">متروكة</span>}
          </button>
        </div>
        {open && kids.map((k) => renderTask(k, depth + 1))}
      </Fragment>
    );
  }

  function renderList(list, depth) {
    const key = `l:${list.id}`;
    const open = expanded.has(key);
    const childLists = listIndex.childLists(list.id);
    const roots = rootsOfList(index, list.id, listIndex).filter((t) => !blocked.has(t.id));
    const hasKids = childLists.length > 0 || roots.length > 0;
    const isCurrent = isCurrentList(list.id);
    return (
      <Fragment key={list.id}>
        <div className={`pick-row is-list ${isCurrent ? 'is-current' : ''}`} style={{ paddingInlineStart: 8 + depth * 18 }}>
          <button
            type="button"
            className="task-toggle"
            onClick={() => toggle(key)}
            style={{ visibility: hasKids ? 'visible' : 'hidden' }}
            aria-label={open ? 'طي' : 'فتح'}
          >
            <span className={`chevron ${open ? 'is-open' : ''}`}>
              <Icon name="chevron-left" size={15} strokeWidth={2.4} />
            </span>
          </button>
          <button
            type="button"
            className="pick-main"
            disabled={isCurrent || busy}
            onClick={() => moveTo({ listId: list.id }, list.name)}
          >
            <Icon name="folder" size={18} />
            <span className="pick-label">{list.name}</span>
            {isCurrent && <span className="pick-tag">الموقع الحالي</span>}
          </button>
        </div>
        {open && (
          <>
            {childLists.map((c) => renderList(c, depth + 1))}
            {roots.map((t) => renderTask(t, depth + 1))}
          </>
        )}
      </Fragment>
    );
  }

  const q = normalize(query);
  const results = useMemo(() => {
    if (!q) return null;
    const lists = listIndex.lists.filter((l) => normalize(l.name).includes(q));
    const tasks = index.tasks.filter((t) => !blocked.has(t.id) && normalize(t.title).includes(q));
    return { lists: lists.slice(0, 30), tasks: tasks.slice(0, 50) };
  }, [q, listIndex, index, blocked]);

  const orphanRoots = rawLists ? rootsWithoutList(index, listIndex).filter((t) => !blocked.has(t.id)) : [];

  return createPortal(
    <div
      className={`dialog-backdrop ${closing ? 'is-closing' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialog sheet" role="dialog" aria-modal="true" aria-labelledby="move-title">
        <div className="sheet-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="move-title" className="dialog-title">
              نقل إلى…
            </h2>
            <p className="sheet-sub">
              {items.length === 1 ? `«${first.title}»` : arCount(items.length, TASK_FORMS)} مع كل مهامها الفرعية
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="إغلاق">
            <Icon name="x" size={20} />
          </button>
        </div>

        <div className="search-box" style={{ marginBottom: 10 }}>
          <Icon name="search" size={18} />
          <input
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن قائمة أو مشروع…"
            aria-label="بحث"
          />
        </div>

        <div className="sheet-body">
          {results ? (
            results.lists.length === 0 && results.tasks.length === 0 ? (
              <p className="muted" style={{ textAlign: 'center', padding: 20 }}>
                لا نتائج
              </p>
            ) : (
              <>
                {results.lists.map((l) => {
                  const isCurrent = isCurrentList(l.id);
                  return (
                    <div key={l.id} className={`pick-row is-list ${isCurrent ? 'is-current' : ''}`}>
                      <button
                        type="button"
                        className="pick-main"
                        disabled={busy || isCurrent}
                        onClick={() => moveTo({ listId: l.id }, l.name)}
                      >
                        <Icon name="folder" size={18} />
                        <span className="pick-label">
                          {l.name}
                          <span className="pick-path">
                            {listIndex
                              .listPath(l.id)
                              .slice(0, -1)
                              .map((p) => p.name)
                              .join(' › ')}
                          </span>
                        </span>
                        {isCurrent && <span className="pick-tag">الموقع الحالي</span>}
                      </button>
                    </div>
                  );
                })}
                {results.tasks.map((t) => {
                  const isCurrent = t.id === currentParentId;
                  const locked = abandonedBranch(t);
                  return (
                    <div key={t.id} className={`pick-row ${isCurrent ? 'is-current' : ''}`}>
                      <button
                        type="button"
                        className={`pick-main ${t.status !== 'pending' ? 'is-done' : ''}`}
                        disabled={busy || isCurrent || locked}
                        onClick={() => moveTo({ parentId: t.id }, t.title)}
                      >
                        <Icon name={index.children(t.id).length || t.type === 'composite' ? 'layers' : 'circle'} size={17} />
                        <span className="pick-label">
                          {t.title}
                          <span className="pick-path">
                            {index
                              .path(t.id)
                              .map((p) => p.title)
                              .join(' › ')}
                          </span>
                        </span>
                        {isCurrent && <span className="pick-tag">الموقع الحالي</span>}
                        {!isCurrent && locked && <span className="pick-tag">متروكة</span>}
                      </button>
                    </div>
                  );
                })}
              </>
            )
          ) : (
            <>
              {listIndex.childLists(null).map((l) => renderList(l, 0))}
              {orphanRoots.length > 0 && (
                <>
                  <div className="pick-group">بدون قائمة</div>
                  {orphanRoots.map((t) => renderTask(t, 0))}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
