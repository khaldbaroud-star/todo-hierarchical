import { DEFAULT_LIST_ID } from '../db/db';

/**
 * نموذج الشجرة في الذاكرة: يُبنى مرة واحدة من كل المهام (والقوائم) عند كل
 * تغيير، ثم تقرأ منه كل عقد الشجرة مباشرة دون استعلامات إضافية.
 *
 * قاعدة التقدم (يُشتق منها أيضاً اكتمال المشاريع في taskLogic.js وrepairTree،
 * لأنها كلها تستدعي leafCounts هذه - فلا يختلف ما يُرى عمّا يُحفظ):
 * - الورقة = مهمة بلا أبناء (غير محذوفين)، وكل ورقة لها نفس الوزن.
 * - الورقة المتروكة تبقى في المقام ولا تُحسب منجزة (قاعدة أصلية مقصودة):
 *   مشروع فيه خطوة متروكة لا يكتمل تلقائياً، ويقرّر المستخدم مصيره.
 */

/** نسبة مئوية لا تصل 100 إلا عند الاكتمال الفعلي (199/200 تبقى 99%). */
export function percentOf(done, total) {
  if (!total) return 0;
  return done >= total ? 100 : Math.min(99, Math.round((done / total) * 100));
}

/** ترتيب ثابت ومفهوم: الأقدم أولاً (بدل ترتيب المعرّفات العشوائية). */
export function compareTasks(a, b) {
  const ca = a.created_at || '';
  const cb = b.created_at || '';
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function compareLists(a, b) {
  const oa = a.order ?? 0;
  const ob = b.order ?? 0;
  if (oa !== ob) return oa - ob;
  return (a.created_at || '') < (b.created_at || '') ? -1 : 1;
}

/**
 * يحدّد الوالد الفعلي لكل صف غير محذوف (مهام أو قوائم)، دون أي كتابة:
 * - والده غير موجود محلياً (لم يصل بعد بالمزامنة) => يُعرض كجذري حتى لا يضيع.
 * - والده (أو جدّ له) محذوف => مع hideUnderDeleted يُخفى معه، ويعود تلقائياً
 *   إن أُلغي حذف الوالد (سابقاً كانت repairTree تكتب deleted:true عليه دون
 *   مزامنة، فيبقى مخفياً على هذا الجهاز وحده حتى بعد استعادة والده)؛
 *   وبدونه يصعد للجذر (سلوك القوائم).
 * - حلقة (نقلان متعاكسان على جهازين قبل المزامنة) => تُقطع عند العضو ذي أصغر
 *   id - نفس الاختيار على كل جهاز - فيصير جذرياً بدل أن يختفي الفرع كله.
 *
 * يرجع { parentOf: Map(id -> parentId|null), hidden: Set(id), cycleCuts: [id] }
 */
export function resolveParents(rows, parentKey, { hideUnderDeleted = false } = {}) {
  const rowById = new Map();
  for (const r of rows || []) rowById.set(r.id, r);
  const resolved = new Map(); // id -> { hidden, parent }
  const cycleCuts = [];

  // بعد أن ينتهي كل طريق صعوداً بعقدة محسومة، نحسم العقد في الطريق من الأعلى للأسفل
  function settle(id) {
    const stack = [];
    let cur = id;
    while (!resolved.has(cur)) {
      stack.push(cur);
      cur = rowById.get(cur)[parentKey];
    }
    for (let i = stack.length - 1; i >= 0; i--) {
      const node = stack[i];
      const pid = rowById.get(node)[parentKey];
      resolved.set(node, { hidden: resolved.get(pid).hidden, parent: pid });
    }
  }

  for (const row of rows || []) {
    if (row.deleted || resolved.has(row.id)) continue;
    const path = [];
    const onPath = new Set();
    let cur = row.id;
    for (;;) {
      if (resolved.has(cur)) break;
      if (onPath.has(cur)) {
        const cycle = path.slice(path.indexOf(cur));
        const cut = cycle.reduce((a, b) => (b < a ? b : a));
        resolved.set(cut, { hidden: false, parent: null });
        cycleCuts.push(cut);
        break;
      }
      onPath.add(cur);
      path.push(cur);
      const pid = rowById.get(cur)[parentKey];
      const parent = pid ? rowById.get(pid) : null;
      if (!parent) {
        resolved.set(cur, { hidden: false, parent: null });
        break;
      }
      if (parent.deleted) {
        resolved.set(cur, { hidden: hideUnderDeleted, parent: null });
        break;
      }
      cur = pid;
    }
    settle(row.id);
  }

  const parentOf = new Map();
  const hidden = new Set();
  for (const [id, r] of resolved) {
    if (r.hidden) hidden.add(id);
    else parentOf.set(id, r.parent || null);
  }
  return { parentOf, hidden, cycleCuts };
}

/**
 * يبني فهرساً للمهام الظاهرة (غير المحذوفة، وغير المخفية مع والد محذوف).
 * يحتاج كل الصفوف بما فيها المحذوفة ليميّز "والد محذوف" عن "والد لم يصل بعد".
 * - byId: Map(id -> task)
 * - children(id): الأبناء المباشرون مرتّبين
 * - roots: المهام الجذرية مرتّبة
 * - progress(id): نسبة التقدم 0..100
 * - leafCounts(id): { done, total, lastDoneAt } - lastDoneAt آخر وقت إنجاز ورقة
 * - path(id): سلسلة الأجداد من الجذر حتى الوالد المباشر (بدون المهمة نفسها)
 * - cycleCuts: مهام قُطعت عندها حلقة (تحفظها repairTree)
 */
export function buildTaskIndex(rawTasks) {
  const { parentOf, hidden, cycleCuts } = resolveParents(rawTasks, 'parent_id', { hideUnderDeleted: true });
  // مرتّبة مسبقاً بتاريخ الإنشاء، فتخرج قوائم الأبناء والجذور مرتّبة تلقائياً
  const tasks = (rawTasks || []).filter((t) => !t.deleted && !hidden.has(t.id)).sort(compareTasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const childMap = new Map();
  const roots = [];

  for (const t of tasks) {
    const pid = parentOf.get(t.id) || null;
    if (pid && byId.has(pid)) {
      if (!childMap.has(pid)) childMap.set(pid, []);
      childMap.get(pid).push(t);
    } else {
      roots.push(t);
    }
  }

  const EMPTY = [];
  const leafCache = new Map();

  function children(id) {
    return childMap.get(id) || EMPTY;
  }

  function leafCounts(id) {
    if (leafCache.has(id)) return leafCache.get(id);
    const self = byId.get(id);
    if (!self) return { done: 0, total: 0, lastDoneAt: null };
    const kids = children(id);
    let result;
    if (kids.length === 0) {
      const isDone = self.status === 'completed';
      result = { done: isDone ? 1 : 0, total: 1, lastDoneAt: isDone ? self.completed_at || null : null };
    } else {
      let done = 0;
      let total = 0;
      let lastDoneAt = null;
      for (const k of kids) {
        const c = leafCounts(k.id);
        done += c.done;
        total += c.total;
        if (c.lastDoneAt && (!lastDoneAt || c.lastDoneAt > lastDoneAt)) lastDoneAt = c.lastDoneAt;
      }
      result = { done, total, lastDoneAt };
    }
    leafCache.set(id, result);
    return result;
  }

  function progress(id) {
    const { done, total } = leafCounts(id);
    return percentOf(done, total);
  }

  function path(id) {
    const out = [];
    const seen = new Set([id]);
    let pid = parentOf.get(id) || null;
    while (pid && byId.has(pid) && !seen.has(pid)) {
      seen.add(pid);
      out.unshift(byId.get(pid));
      pid = parentOf.get(pid) || null;
    }
    return out;
  }

  /** الجذر الأعلى للمهمة (نفسها إن كانت جذرية). */
  function rootOf(id) {
    const p = path(id);
    return p.length ? p[0] : byId.get(id);
  }

  /** كل معرّفات الأحفاد (بأي عمق) - لمنع نقل مهمة داخل نفسها. */
  function descendantIds(id) {
    const out = new Set();
    const stack = [...children(id)];
    while (stack.length) {
      const t = stack.pop();
      if (out.has(t.id)) continue;
      out.add(t.id);
      stack.push(...children(t.id));
    }
    return out;
  }

  return { tasks, byId, roots, children, progress, leafCounts, path, rootOf, descendantIds, cycleCuts };
}

/**
 * يبني فهرس القوائم غير المحذوفة: childLists(parentId|null) مرتّبة، وbyId،
 * وlistPath(id) من الجذر حتى القائمة نفسها. القائمة التي والدها محذوف أو
 * مفقود تُعامل كجذرية، والحلقة تُقطع (cycleCuts) بدل أن تختفي القائمتان.
 */
export function buildListIndex(rawLists) {
  const { parentOf, cycleCuts } = resolveParents(rawLists, 'parent_list_id');
  const lists = (rawLists || []).filter((l) => !l.deleted);
  const byId = new Map(lists.map((l) => [l.id, l]));
  const childMap = new Map();

  for (const l of lists) {
    const pid = parentOf.get(l.id) || null;
    const parent = pid && byId.has(pid) ? pid : null;
    if (!childMap.has(parent)) childMap.set(parent, []);
    childMap.get(parent).push(l);
  }
  for (const arr of childMap.values()) arr.sort(compareLists);

  function childLists(parentId = null) {
    return childMap.get(parentId || null) || [];
  }

  function listPath(id) {
    const out = [];
    const seen = new Set();
    let cur = byId.get(id);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out.unshift(cur);
      const pid = parentOf.get(cur.id) || null;
      cur = pid ? byId.get(pid) : null;
    }
    return out;
  }

  return { lists, byId, childLists, listPath, cycleCuts };
}

/**
 * المهام الجذرية المنتمية لقائمة معيّنة. المهام الجذرية بلا قائمة (مثل مهام
 * اليوم المستقلة) تُعرض ضمن القائمة الافتراضية "عام" - نفس سلوك صفحة المشاريع.
 * إن لم تكن "عام" موجودة، تُرجعها rootsWithoutList لعرضها في عقدة مستقلة.
 */
export function rootsOfList(taskIndex, listId, listIndex) {
  const hasDefault = listIndex ? listIndex.byId.has(DEFAULT_LIST_ID) : true;
  return taskIndex.roots.filter((t) => {
    if (t.list_id === listId) return true;
    if (listId === DEFAULT_LIST_ID && hasDefault) {
      return !t.list_id || (listIndex && !listIndex.byId.has(t.list_id));
    }
    return false;
  });
}

/** مهام جذرية لا تنتمي لأي قائمة موجودة (تظهر فقط إن لم تكن "عام" موجودة). */
export function rootsWithoutList(taskIndex, listIndex) {
  if (listIndex.byId.has(DEFAULT_LIST_ID)) return [];
  return taskIndex.roots.filter((t) => !t.list_id || !listIndex.byId.has(t.list_id));
}

/** إحصاء قائمة مع كل قوائمها الفرعية: أوراق منجزة/كلية + عدد المهام المعلّقة. */
export function listStats(listId, taskIndex, listIndex, memo = new Map()) {
  if (memo.has(listId)) return memo.get(listId);
  memo.set(listId, { done: 0, total: 0, pending: 0, count: 0 });
  let done = 0;
  let total = 0;
  let pending = 0;
  let count = 0; // كل المهام الجذرية بأي حالة (قائمة فيها متروكات فقط ليست "فارغة")
  for (const root of rootsOfList(taskIndex, listId, listIndex)) {
    const c = taskIndex.leafCounts(root.id);
    done += c.done;
    total += c.total;
    count += 1;
    if (root.status === 'pending') pending += 1;
  }
  for (const child of listIndex.childLists(listId)) {
    const s = listStats(child.id, taskIndex, listIndex, memo);
    done += s.done;
    total += s.total;
    pending += s.pending;
    count += s.count;
  }
  const result = { done, total, pending, count };
  memo.set(listId, result);
  return result;
}
