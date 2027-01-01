import { db, DEFAULT_LIST_ID } from '../db/db';
import { collectAllDescendantIds } from './taskLogic';
import { buildListIndex } from './treeModel';

function nowISO() {
  return new Date().toISOString();
}

// نتجنّب عمداً .where('parent_list_id').equals(null) لأن استعلام IndexedDB
// المفهرس على قيمة null غير موثوق دائماً بين المتصفحات - نفس النهج المعتمد
// أصلاً في taskLogic.js لمهام الجذر (فلترة في الذاكرة بدل فهرس).
// الوالد الفعلي من buildListIndex: قائمة والدها محذوف أو مفقود تظهر في الجذر
// عند القراءة (دون كتابة)، والحلقة بين قائمتين تُقطع بدل أن تختفيا.
async function getChildListsRaw(parentListId) {
  const allLists = await db.lists.toArray();
  return buildListIndex(allLists).childLists(parentListId || null);
}

/** ختم زمني بعد ختم آخر بجزء من الثانية: نفس النتيجة على كل جهاز. */
function after(iso) {
  const t = Date.parse(iso || '');
  return new Date((Number.isNaN(t) ? 0 : t) + 1).toISOString();
}

// تاريخ قديم ثابت للقائمة الافتراضية المُنشأة محلياً: أي نسخة منها على الخادم
// (ربما أُعيدت تسميتها من جهاز آخر) تكون "أحدث" فتفوز عند المزامنة.
const DEFAULT_LIST_EPOCH = '2000-01-01T00:00:00.000Z';

/**
 * يضمن وجود القائمة الافتراضية "عام". ترقية Dexie (v1 -> v2) التي تنشئها لا
 * تعمل عند تثبيت التطبيق لأول مرة على جهاز جديد، فكانت صفحة المشاريع تبقى
 * بلا أي قائمة، والمهام الجذرية بلا قائمة لا تظهر في أي مكان.
 *
 * وإن كانت محذوفة (الإصدار السابق كان يحذفها إذا سُحبت داخل قائمة ثم حُذفت
 * تلك القائمة) تُعاد للجذر. ختم الإعادة = ختم الحذف + 1ms (لا وقت الآن): كل
 * جهاز يكتب نفس الصف، وأي تعديل حقيقي لاحق عليها من جهاز آخر (إعادة تسمية،
 * نقل) يبقى الأحدث فيفوز بدل أن تمحوه نسخة قديمة أُعيدت قبل السحب.
 */
export async function ensureDefaultList() {
  await db.transaction('rw', db.lists, async () => {
    const existing = await db.lists.get(DEFAULT_LIST_ID);
    if (existing && !existing.deleted) return;
    if (existing) {
      await db.lists.update(DEFAULT_LIST_ID, {
        deleted: false,
        parent_list_id: null,
        updated_at: after(existing.updated_at),
      });
      return;
    }
    await db.lists.add({
      id: DEFAULT_LIST_ID,
      name: 'عام',
      parent_list_id: null,
      order: 0,
      deleted: false,
      created_at: DEFAULT_LIST_EPOCH,
      updated_at: DEFAULT_LIST_EPOCH,
    });
  });
}

/** يرجع القوائم الفرعية المباشرة (غير المحذوفة)، مرتّبة. استخدم null للمستوى الجذري. */
export async function getChildLists(parentListId = null) {
  const lists = await getChildListsRaw(parentListId);
  return lists.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** يرجع مسار القائمة (breadcrumb) من الجذر وصولاً للقائمة الحالية (تشمل نفسها). */
export async function getListPath(listId) {
  const path = [];
  const seen = new Set();
  let current = listId ? await db.lists.get(listId) : null;
  // حماية من حلقة قد تنتج عن نقلين متعاكسين على جهازين قبل المزامنة
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parent_list_id ? await db.lists.get(current.parent_list_id) : null;
  }
  return path;
}

/** ينشئ قائمة جديدة (جذرية أو متعشّشة تحت قائمة أخرى). */
export async function createList({ name, parentListId = null }) {
  if (!name || !name.trim()) {
    throw new Error('اسم القائمة مطلوب');
  }

  const siblings = await getChildListsRaw(parentListId);
  const now = nowISO();
  // بعد الحذف قد توجد فجوات في الترتيب؛ "الأكبر + 1" يضمن أن الجديدة في الآخر
  const nextOrder = siblings.reduce((max, l) => Math.max(max, (l.order ?? 0) + 1), 0);

  const list = {
    id: crypto.randomUUID(),
    name: name.trim(),
    parent_list_id: parentListId,
    order: nextOrder,
    deleted: false,
    created_at: now,
    updated_at: now,
  };

  await db.lists.add(list);
  return list;
}

/** إعادة تسمية قائمة موجودة. */
export async function renameList(listId, newName) {
  if (!newName || !newName.trim()) {
    throw new Error('اسم القائمة مطلوب');
  }
  await db.lists.update(listId, { name: newName.trim(), updated_at: nowISO() });
}

async function collectAllDescendantListIds(listId, seen = new Set([listId])) {
  const children = await getChildListsRaw(listId);
  let ids = [];
  for (const child of children) {
    if (seen.has(child.id)) continue;
    seen.add(child.id);
    ids.push(child.id);
    ids = ids.concat(await collectAllDescendantListIds(child.id, seen));
  }
  return ids;
}

/**
 * ينقل قائمة (listId) لتصبح ضمن أبناء parentListId مباشرة (استخدم null لنقلها
 * لمستوى الجذر الأعلى)، مع تحديد موضعها بين إخوتها الجدد عبر beforeId: إما id
 * القائمة التي يجب أن تسبقها القائمة المنقولة مباشرة، أو null لوضعها في آخر
 * القائمة. تُستخدم هذه الدالة من ميزة السحب والإفلات (hold & drag) في الواجهة،
 * سواء لإعادة الترتيب بين الإخوة أو لتغيير الأب (النقل بين مستويات مختلفة).
 */
export async function moveList(listId, { parentListId: requestedParent = null, beforeId = null } = {}) {
  // وجهة محذوفة أو غير موجودة = الجذر (حتى لا تصير القائمة يتيمة تحت والد محذوف)
  const liveIds = buildListIndex(await db.lists.toArray()).byId;
  const parentListId = requestedParent && liveIds.has(requestedParent) ? requestedParent : null;
  if (listId === parentListId) {
    throw new Error('لا يمكن أن تكون القائمة أباً لنفسها');
  }

  if (parentListId) {
    const descendantIds = await collectAllDescendantListIds(listId);
    if (descendantIds.includes(parentListId)) {
      throw new Error('لا يمكن نقل قائمة إلى داخل إحدى قوائمها الفرعية');
    }
  }

  const now = nowISO();
  const destSiblings = (await getChildListsRaw(parentListId)).filter((l) => l.id !== listId);

  let insertIndex = destSiblings.length;
  if (beforeId) {
    const idx = destSiblings.findIndex((l) => l.id === beforeId);
    if (idx !== -1) insertIndex = idx;
  }

  const ordered = [...destSiblings];
  ordered.splice(insertIndex, 0, { id: listId, __moved: true });

  await db.transaction('rw', db.lists, async () => {
    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      if (entry.__moved) {
        await db.lists.update(listId, {
          parent_list_id: parentListId,
          order: i,
          updated_at: now,
        });
      } else if (entry.order !== i) {
        await db.lists.update(entry.id, { order: i, updated_at: now });
      }
    }
  });
}

/**
 * حذف قائمة (Soft Delete) مع كل تفرّعاتها: القوائم الفرعية بأي عمق،
 * وكل المهام (وأبنائها المتعشّشين) المنتمية لها أو لأي من قوائمها الفرعية.
 * القائمة الافتراضية "عام" محمية من الحذف لأنها المرجع الأساسي لتوافق
 * البيانات القديمة (المهام التي أُنشئت قبل إضافة ميزة القوائم).
 */
export async function deleteList(listId) {
  if (listId === DEFAULT_LIST_ID) {
    throw new Error('لا يمكن حذف القائمة الافتراضية "عام"');
  }

  // "عام" محمية حتى لو سُحبت داخل القائمة المحذوفة: تبقى هي وما بداخلها،
  // وتعود للمستوى الأعلى.
  const allDescendants = await collectAllDescendantListIds(listId);
  const protectedIds = new Set();
  if (allDescendants.includes(DEFAULT_LIST_ID)) {
    protectedIds.add(DEFAULT_LIST_ID);
    for (const id of await collectAllDescendantListIds(DEFAULT_LIST_ID)) protectedIds.add(id);
  }
  const listIdsToDelete = [listId, ...allDescendants.filter((id) => !protectedIds.has(id))];
  const now = nowISO();

  await db.transaction('rw', db.lists, db.tasks, async () => {
    if (protectedIds.size) {
      const roots = await getChildListsRaw(null);
      const nextOrder = roots.reduce((max, l) => Math.max(max, (l.order ?? 0) + 1), 0);
      await db.lists.update(DEFAULT_LIST_ID, { parent_list_id: null, order: nextOrder, updated_at: now });
    }

    for (const lid of listIdsToDelete) {
      await db.lists.update(lid, { deleted: true, updated_at: now });

      const rootTasks = await db.tasks.where('list_id').equals(lid).toArray();
      for (const rootTask of rootTasks) {
        if (rootTask.deleted) continue;
        const idsToDelete = [rootTask.id, ...(await collectAllDescendantIds(rootTask.id))];
        for (const tid of idsToDelete) {
          await db.tasks.update(tid, { deleted: true, updated_at: now });
        }
      }
    }
  });
}

/**
 * "حذف كل شيء": كل المهام وكل القوائم (Soft Delete لتنتشر للأجهزة الأخرى عند
 * المزامنة). القائمة الافتراضية "عام" وحدها تبقى - فارغة وفي المستوى الأعلى -
 * لأن التطبيق يحتاج قائمة واحدة على الأقل (ونفس القاعدة في الاستيراد).
 * يرجع { tasks, lists }: عدد ما حُذف من كل نوع.
 */
export async function resetAllData() {
  const now = nowISO();
  let tasks = 0;
  let lists = 0;
  await db.transaction('rw', db.tasks, db.lists, async () => {
    tasks = await db.tasks.filter((t) => !t.deleted).modify({ deleted: true, updated_at: now });
    lists = await db.lists
      .filter((l) => !l.deleted && l.id !== DEFAULT_LIST_ID)
      .modify({ deleted: true, updated_at: now });
    const def = await db.lists.get(DEFAULT_LIST_ID);
    if (def && !def.deleted && def.parent_list_id) {
      // كانت داخل قائمة حُذفت الآن: تعود للمستوى الأعلى
      await db.lists.update(DEFAULT_LIST_ID, { parent_list_id: null, order: 0, updated_at: now });
    }
  });
  await ensureDefaultList();
  return { tasks, lists };
}
