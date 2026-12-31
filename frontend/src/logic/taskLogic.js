import { db, DEFAULT_LIST_ID } from '../db/db';
import { todayStr, localDateStr } from '../utils/date';
import { buildTaskIndex, buildListIndex } from './treeModel';

// ============================================================
// أدوات مساعدة داخلية
// ============================================================

function nowISO() {
  return new Date().toISOString();
}

async function getChildren(parentId) {
  const children = await db.tasks.where('parent_id').equals(parentId).toArray();
  return children.filter((t) => !t.deleted);
}

async function getLiveTask(taskId) {
  const task = await db.tasks.get(taskId);
  return task && !task.deleted ? task : null;
}

/** أجداد المهمة من الوالد المباشر صعوداً (مع حماية من الحلقات). */
async function getAncestors(task) {
  const out = [];
  const seen = new Set([task.id]);
  let pid = task.parent_id;
  while (pid && !seen.has(pid)) {
    seen.add(pid);
    const p = await db.tasks.get(pid);
    if (!p || p.deleted) break;
    out.push(p);
    pid = p.parent_id;
  }
  return out;
}

/** ختم زمني بعد ختم آخر بجزء من الثانية: نفس النتيجة على كل جهاز. */
function after(iso) {
  const t = Date.parse(iso || '');
  return new Date((Number.isNaN(t) ? 0 : t) + 1).toISOString();
}

function maxIso(...values) {
  let best = null;
  for (const v of values) if (v && (!best || v > best)) best = v;
  return best;
}

/**
 * تخطيط الفرع الذي ستدخله مهمة جديدة أو منقولة: أقرب مهمة مربوطة باليوم (غير
 * متروكة) من المكان الهدف صعوداً - نفس قاعدة الواجهة لـ"مربوطة ضمن مشروعها".
 * يرجع تاريخها إن كان اليوم أو لاحقاً، وإلا null (خطة فائتة لا تُورَّث).
 * المهمة المنجزة المربوطة بيوم فات تُتخطّى: تاريخها بقي من يوم إنجازها (إعادة
 * تخطيط المشروع لا تمس المنجز)، والخطة الحالية عند من فوقها. وإن لم توجد خطة
 * فوقها وكانت قد أُنجزت في وقتها فالعمل الجديد فيها لليوم (هي ستُفتح من جديد).
 */
async function inheritedPlan(target) {
  const today = todayStr();
  let skippedOnTime = false;
  for (const node of [target, ...(await getAncestors(target))]) {
    if (node.status === 'abandoned') return null;
    if (!node.is_in_daily_list) continue;
    if (node.due_date >= today) return node.due_date;
    if (node.status === 'pending') return null;
    if (!isMissed(node)) skippedOnTime = true;
  }
  return skippedOnTime ? today : null;
}

/**
 * مهمة منجزة تعود "معلّقة" (تراجع عن إنجازها، أو خطوة جديدة داخل مشروع منجز)
 * داخل فرع مخطّط لليوم أو لاحقاً: تأخذ تخطيط فرعها بدل تاريخ يوم إنجازها القديم،
 * وإلا ظهرت "ضائعة" رغم أنها أُنجزت في وقتها. ما أُنجز متأخراً يبقى ضائعاً
 * (يُقيَّم بـ completed_at قبل مسحه).
 * newWork: مشروع أُعيد فتحه لعمل جديد (خطوة أُضيفت أو نُقلت إليه) وأُنجز في وقته
 * يصير لليوم إن لم توجد خطة فوقه - العمل الجديد ليس تقصيراً. أما التراجع عن
 * إنجاز مهمة مستقلة فيعني أنها لم تُنجز في يومها، فتبقى كما هي.
 */
async function reopenPatch(task, { newWork = false } = {}) {
  if (!task.is_in_daily_list || !(task.due_date < todayStr())) return {};
  const parent = task.parent_id ? await getLiveTask(task.parent_id) : null;
  let plan = parent ? await inheritedPlan(parent) : null;
  if (!plan && newWork && !isMissed(task)) plan = todayStr();
  if (!plan) return {};
  return isMissed(task) ? { due_date: plan } : { due_date: plan, original_due_date: plan };
}

/** هل المهمة نفسها أو أحد أجدادها متروك؟ (لا إضافة ولا نقل داخل فرع متروك) */
async function isInAbandonedBranch(task) {
  if (task.status === 'abandoned') return true;
  return (await getAncestors(task)).some((a) => a.status === 'abandoned');
}

/**
 * يجمع IDs كل الأحفاد (وليس الأوراق فقط) تحت مهمة معيّنة، بأي عمق تعشيش.
 * يُستخدم لتفعيل "الربط التصاعدي" باليوميات: ربط/فك ربط مركبة يشمل كل فروعها،
 * وأيضاً لحذف قائمة كاملة (listLogic.js) حيث نحتاج حذف كل أبناء كل مهمة جذرية.
 */
export async function collectAllDescendantIds(taskId, seen = new Set()) {
  if (seen.has(taskId)) return [];
  seen.add(taskId);

  const children = await getChildren(taskId);
  let ids = [];
  for (const child of children) {
    if (seen.has(child.id)) continue;
    ids.push(child.id);
    const nested = await collectAllDescendantIds(child.id, seen);
    ids = ids.concat(nested);
  }
  return ids;
}

// ============================================================
// قاعدة 2: دائرة التقدم النسبية (من الأوراق فقط، بوزن متساوٍ)
// ============================================================

/**
 * عدّ أوراق شجرة مهمة بنفس دالة الواجهة وrepairTree (treeModel.leafCounts)،
 * حتى لا يختلف "متى يكتمل المشروع" بين ما يراه المستخدم وما يُحفظ.
 */
async function subtreeLeafCounts(taskId) {
  const ids = [taskId, ...(await collectAllDescendantIds(taskId))];
  const rows = (await db.tasks.bulkGet(ids)).filter(Boolean);
  return buildTaskIndex(rows).leafCounts(taskId);
}

/**
 * يرجع نسبة الإنجاز (0-100) لمهمة، محسوبة من أوراقها بوزن متساوٍ
 * (الخطوة المتروكة تبقى في المقام ولا تُحسب منجزة). الواجهة تحسبها عبر treeModel.js.
 */
export async function calculateProgress(taskId) {
  const ids = [taskId, ...(await collectAllDescendantIds(taskId))];
  const rows = (await db.tasks.bulkGet(ids)).filter(Boolean);
  return buildTaskIndex(rows).progress(taskId);
}

// ============================================================
// قاعدة 3 + 4: الاكتمال التصاعدي + الاكتمال التلقائي للمركبة
// ============================================================

/**
 * يضبط حالة مهمة لها أبناء حسب أوراقها: 100% => "منجزة"، وأقل => "معلّقة".
 * - المهمة "المتروكة" قرار صريح من المستخدم: لا نغيّر حالتها تلقائياً أبداً
 *   (سابقاً كان إنجاز آخر ورقة داخل مشروع متروك يحوّله إلى "منجز").
 * - لا نكتب شيئاً إذا لم تتغير الحالة فعلاً. سابقاً كان كل إنجاز يحدّث
 *   updated_at لكل الأجداد بلا داعٍ، فتعيد المزامنة (آخر كتابة تفوز) إحياء
 *   مشروع حُذف للتو على جهاز آخر.
 */
async function settleStatus(taskId) {
  const task = await db.tasks.get(taskId);
  if (!task || task.deleted || task.status === 'abandoned') return;

  const children = await getChildren(taskId);
  if (children.length === 0) return;

  // عدّ دقيق بدل النسبة المقرّبة (199 من 200 = 99.5% كانت تُقرَّب إلى 100%).
  // الخطوة المتروكة تبقى في المقام، فمشروع فيه خطوة متروكة لا يكتمل تلقائياً.
  const { done, total } = await subtreeLeafCounts(taskId);
  if (total === 0) return;
  const full = done === total;
  const now = nowISO();

  if (full && task.status !== 'completed') {
    // كل الأوراق اكتملت -> المركبة تكتمل تلقائياً الآن: ما أكملها فعل محلي يحدث
    // الآن (إنجاز آخر خطوة، أو حذف/نقل آخر خطوة معلّقة، أو استعادة). وقت آخر
    // خطوة منجزة كان يرجّع التاريخ للوراء فيمحو "ضياع" مشروع فاته موعده.
    await db.tasks.update(taskId, { status: 'completed', completed_at: now, updated_at: now });
  } else if (!full && task.status === 'completed') {
    // أُضيفت ورقة جديدة غير مكتملة (أو تراجع عن ورقة) بعد اكتمال المركبة
    const realign = await reopenPatch(task, { newWork: true });
    await db.tasks.update(taskId, { status: 'pending', completed_at: null, ...realign, updated_at: now });
  }
}

/**
 * يُعاد حساب حالة مهمة معيّنة ثم يصعد لوالدها المباشر ويكرر نفس الشيء، وهكذا
 * حتى الجذر. يعمل على أي مهمة لها أبناء (حتى لو كان نوعها "single" في بيانات
 * قديمة)، ولا يتوقف الصعود عند مهمة بلا أبناء.
 */
async function recalcAndBubbleUp(taskId, seen = new Set()) {
  if (!taskId || seen.has(taskId)) return;
  seen.add(taskId);

  const task = await db.tasks.get(taskId);
  if (!task || task.deleted) return;

  await settleStatus(taskId);

  if (task.parent_id) {
    await recalcAndBubbleUp(task.parent_id, seen);
  }
}

/**
 * إنجاز مهمة (فردية أو فرعية ورقية). يُشغّل الاكتمال التصاعدي لكل الأجداد.
 */
export async function completeTask(taskId) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');

  const now = nowISO();
  await db.tasks.update(taskId, {
    status: 'completed',
    completed_at: now,
    updated_at: now,
  });

  if (task.parent_id) {
    await recalcAndBubbleUp(task.parent_id);
  }
}

/**
 * التراجع عن الإنجاز. يعيد حساب الأجداد أيضاً لأن اكتمال المركبة التلقائي
 * قد يحتاج إلغاء.
 */
export async function uncompleteTask(taskId) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');

  const realign = task.status === 'completed' ? await reopenPatch(task) : {};
  await db.tasks.update(taskId, {
    status: 'pending',
    completed_at: null,
    ...realign,
    updated_at: nowISO(),
  });

  if (task.parent_id) {
    await recalcAndBubbleUp(task.parent_id);
  }
}

// ============================================================
// الترك اليدوي (Abandoned) - بقرار صريح فقط، لا يوجد تلقائي
// ============================================================

/**
 * التخلّي عن مهمة. التخلّي عن مشروع يشمل خطواته التي لم تُنجز بعد (المنجزة
 * تبقى منجزة، والمتروكة سابقاً تبقى بقرارها الأصلي)، حتى لا تتناثر خطواته
 * المعلّقة لاحقاً كمهام "ضائعة" منفصلة.
 *
 * completed_at يحفظ لحظة الترك (وقت "إغلاق" المهمة): تاريخ ثابت للإحصائيات لا
 * يتحرك مع أي تعديل لاحق، ويميّز خطوات هذا الترك نفسه عند الاستعادة.
 * يرجع معرّفات كل ما تغيّر فعلاً (لزر "تراجع").
 */
export async function abandonTask(taskId) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');
  if (task.status === 'completed') throw new Error('لا يمكن التخلّي عن مهمة منجزة');
  if (task.status === 'abandoned') return [];

  const descendantIds = await collectAllDescendantIds(taskId);
  const now = nowISO();
  const changed = [taskId];

  await db.transaction('rw', db.tasks, async () => {
    await db.tasks.update(taskId, { status: 'abandoned', completed_at: now, updated_at: now });
    for (const id of descendantIds) {
      const t = await db.tasks.get(id);
      if (t && !t.deleted && t.status === 'pending') {
        await db.tasks.update(id, { status: 'abandoned', completed_at: now, updated_at: now });
        changed.push(id);
      }
    }
  });

  // ملاحظة مقصودة: المهمة المتروكة تبقى محسوبة ضمن مقام الأوراق عند حساب
  // تقدم والدها، لكنها لن تُحتسب كمكتملة - وبالتالي لن تصل المركبة الأم
  // لـ 100% تلقائياً طالما توجد ورقة متروكة بداخلها (سلوك متعمّد ومنطقي).
  if (task.parent_id) {
    await recalcAndBubbleUp(task.parent_id);
  }
  return changed;
}

/**
 * التراجع عن الترك: تعود المهمة "معلّقة" ومعها خطواتها التي تُركت بنفس
 * الترك فقط - onlyIds (من زر "تراجع") أو نفس لحظة الترك completed_at
 * (المتروكة قديماً بلا completed_at تعود وحدها).
 * الخطوات التي تركها المستخدم قبل ذلك بقرار منفصل تبقى متروكة (سابقاً كانت
 * الاستعادة تُرجع كل متروك تحتها). ثم تُضبط الحالة من الأسفل للأعلى.
 */
export async function restoreTask(taskId, { onlyIds = null } = {}) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');
  if (task.status !== 'abandoned') return;
  // داخل مشروع متروك تبدأ الاستعادة من الأعلى. استثناء: "تراجع" (onlyIds) عن ترك
  // خطوة كانت معلّقة داخل مشروع متروك قبلها (بيانات قديمة) يعكس الفعل حرفياً؛
  // أما إن تُرك المشروع بعدها فالتراجع كان سيترك خطوة معلّقة داخل مشروع متروك.
  const abandonedAbove = (await getAncestors(task)).filter((a) => a.status === 'abandoned');
  const abandonedBefore = (a) => !a.completed_at || (!!task.completed_at && a.completed_at < task.completed_at);
  if (abandonedAbove.length && !(onlyIds && abandonedAbove.every(abandonedBefore))) {
    throw new Error('المشروع الأعلى متروك؛ استعده هو أولاً');
  }

  // ترتيب ما قبل الأحفاد (الأب قبل أبنائه)؛ نعكسه لاحقاً لضبط الحالة من الأسفل
  const descendantIds = await collectAllDescendantIds(taskId);
  const targets = onlyIds ? new Set(onlyIds) : null;
  const stamp = task.completed_at;
  const now = nowISO();

  await db.transaction('rw', db.tasks, async () => {
    for (const id of [taskId, ...descendantIds]) {
      const t = await db.tasks.get(id);
      if (!t || t.deleted || t.status !== 'abandoned') continue;
      if (id !== taskId) {
        const sameAction = targets ? targets.has(id) : !!stamp && t.completed_at === stamp;
        if (!sameAction) continue;
      }
      await db.tasks.update(id, { status: 'pending', completed_at: null, updated_at: now });
    }
  });

  for (const id of [...descendantIds].reverse()) {
    await settleStatus(id);
  }
  await recalcAndBubbleUp(taskId);
}

// ============================================================
// إنشاء وتعديل وحذف المهام
// ============================================================

/**
 * ينشئ مهمة جديدة (فردية أو مركبة، جذر أو فرعية).
 *
 * listId: مطلوب فقط عند إنشاء مهمة جذرية (parentId = null)، لأن كل مهمة
 * جذرية يجب أن تنتمي لقائمة (إلا مهام اليوم المستقلة). المهام الفرعية ترث
 * انتماءها لقائمة أقرب جد جذري لها ضمنياً.
 *
 * عند الإضافة تحت مهمة أم:
 * - إذا كانت الأم "مهمة عادية" تتحوّل تلقائياً إلى "مشروع" (تقسيم المهمة).
 * - إذا كانت الأم مربوطة بيوم قادم/اليوم، يرث الابن الربط ونفس التاريخ
 *   (نفس قاعدة "الربط التصاعدي": ربط مركّبة يشمل كل فروعها).
 * - يُعاد حساب الأم فوراً حتى تتراجع عن حالة "منجزة" إن كانت مكتملة.
 */
export async function createTask({
  title,
  type = 'single',
  parentId = null,
  dueDate,
  addToDaily = false,
  listId = null,
}) {
  const cleanTitle = (title || '').trim();
  if (!cleanTitle || !dueDate) {
    throw new Error('العنوان وتاريخ الاستحقاق مطلوبان');
  }
  // المهام اليومية المستقلة لا تحتاج إلى الانتماء لقائمة.
  // أما المهام الجذرية العادية فما زالت تحتاج إلى listId.
  if (!parentId && !listId && !addToDaily) {
    throw new Error('المهام الجذرية يجب أن تنتمي لقائمة (listId مطلوب)');
  }

  let parent = null;
  if (parentId) {
    parent = await getLiveTask(parentId);
    if (!parent) throw new Error('المهمة الأم غير موجودة');
    if (await isInAbandonedBranch(parent)) {
      throw new Error('لا يمكن الإضافة داخل مهمة متروكة؛ استعدها أولاً');
    }
  }

  // الابن يرث تخطيط فرعه (أقرب أمّ/جدّ مربوط) إن كان لليوم أو لاحقاً، حتى لو
  // كانت ضائعة أُعيدت لليوم؛ أما الخطة الفائتة فتُربط فروعها عند "أعدها لليوم".
  const plan = parent ? await inheritedPlan(parent) : null;
  const inheritDaily = !!plan;
  const finalDueDate = plan || dueDate;

  const now = nowISO();
  const task = {
    id: crypto.randomUUID(),
    title: cleanTitle,
    type,
    parent_id: parentId,
    list_id: parentId ? null : listId || null,
    due_date: finalDueDate,
    original_due_date: finalDueDate,
    status: 'pending',
    is_in_daily_list: !!(addToDaily || inheritDaily),
    completed_at: null,
    deleted: false,
    created_at: now,
    updated_at: now,
  };

  await db.transaction('rw', db.tasks, async () => {
    await db.tasks.add(task);
    if (parent && parent.type !== 'composite') {
      await db.tasks.update(parent.id, { type: 'composite', updated_at: now });
    }
  });

  if (parentId) {
    await recalcAndBubbleUp(parentId);
  }

  return task;
}

/** تعديل عنوان مهمة. */
export async function renameTask(taskId, newTitle) {
  const title = (newTitle || '').trim();
  if (!title) throw new Error('العنوان لا يمكن أن يكون فارغاً');
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');
  if (task.title === title) return;
  await db.tasks.update(taskId, { title, updated_at: nowISO() });
}

/**
 * تغيير نوع المهمة: "single" <-> "composite".
 * التحويل إلى مهمة عادية مسموح فقط إذا لم يكن لها أي مهام فرعية.
 */
export async function setTaskType(taskId, type) {
  if (type !== 'single' && type !== 'composite') throw new Error('نوع غير معروف');
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');
  if (task.type === type) return;
  if (type === 'single') {
    const children = await getChildren(taskId);
    if (children.length > 0) throw new Error('لا يمكن تحويل مشروع يحتوي مهاماً فرعية إلى مهمة عادية');
  }
  await db.tasks.update(taskId, { type, updated_at: nowISO() });
}

/**
 * نقل مهمة (مع كل فروعها) إلى مكان آخر في الشجرة:
 * - { parentId }: تصبح مهمة فرعية تحت مهمة أخرى (تتحوّل الأم إلى مشروع إن لزم).
 * - { listId }:   تصبح مهمة جذرية في قائمة.
 * يمنع النقل داخل نفسها أو داخل أحد أحفادها، ويعيد حساب التقدم في المكانين.
 */
export async function moveTask(taskId, { parentId = null, listId = null } = {}) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');

  let parent = null;
  if (parentId) {
    if (parentId === taskId) throw new Error('لا يمكن نقل المهمة داخل نفسها');
    const descendants = await collectAllDescendantIds(taskId);
    if (descendants.includes(parentId)) {
      throw new Error('لا يمكن نقل المهمة داخل إحدى مهامها الفرعية');
    }
    parent = await getLiveTask(parentId);
    if (!parent) throw new Error('المهمة الهدف غير موجودة');
    if (await isInAbandonedBranch(parent)) {
      throw new Error('لا يمكن النقل داخل مهمة متروكة؛ استعدها أولاً');
    }
  } else if (!listId) {
    throw new Error('اختر قائمة أو مهمة لنقلها إليها');
  }

  const newParentId = parent ? parent.id : null;
  const newListId = parent ? null : listId;
  if ((task.parent_id || null) === newParentId && (newParentId || task.list_id === newListId)) {
    return; // لا تغيير
  }

  const oldParentId = task.parent_id || null;
  const now = nowISO();
  // داخل فرع مخطّط لليوم أو لاحقاً تتبع الفروعُ المعلّقة تخطيطَه (نفس قاعدة
  // createTask، ولو كان المشروع منجزاً فسيعود معلّقاً بعد النقل). بدون هذا كانت
  // مهمة اليوم تختفي داخل مشروع مخطّط للغد ثم تظهر "ضائعة" بعده.
  const alignTo = parent ? await inheritedPlan(parent) : null;
  const subtreeIds = alignTo ? [taskId, ...(await collectAllDescendantIds(taskId))] : [];

  await db.transaction('rw', db.tasks, async () => {
    await db.tasks.update(taskId, { parent_id: newParentId, list_id: newListId, updated_at: now });
    if (parent && parent.type !== 'composite') {
      await db.tasks.update(parent.id, { type: 'composite', updated_at: now });
    }
    for (const id of subtreeIds) {
      const t = await db.tasks.get(id);
      if (!t || t.deleted || t.status !== 'pending') continue;
      const patch = { is_in_daily_list: true, due_date: alignTo, updated_at: now };
      if (!t.is_in_daily_list || !t.original_due_date || !isMissed(t)) patch.original_due_date = alignTo;
      await db.tasks.update(id, patch);
    }
  });

  if (oldParentId) await recalcAndBubbleUp(oldParentId);
  if (newParentId) await recalcAndBubbleUp(newParentId);
}

/**
 * "حذف" مهمة وكل أبنائها المتعشّشين - لكن بشكل Soft Delete (تعليم deleted=true)
 * بدل الحذف الفعلي من الجدول. هذا ضروري لتتمكن المزامنة السحابية لاحقاً من
 * معرفة أن هذه المهمة حُذفت على جهاز آخر (الحذف الفعلي لا يترك أي أثر لمزامنته).
 */
export async function deleteTask(taskId) {
  const task = await db.tasks.get(taskId);
  if (!task || task.deleted) return [];

  const idsToDelete = [taskId, ...(await collectAllDescendantIds(taskId))];
  const now = nowISO();

  await db.transaction('rw', db.tasks, async () => {
    for (const id of idsToDelete) {
      await db.tasks.update(id, { deleted: true, updated_at: now });
    }
  });

  if (task.parent_id) {
    await recalcAndBubbleUp(task.parent_id);
  }

  return idsToDelete;
}

/** تراجع عن الحذف (الحذف ناعم، فلا شيء ضاع فعلاً): يعيد المهام بنفس حالتها. */
export async function undeleteTasks(ids) {
  if (!ids || ids.length === 0) return;
  const now = nowISO();
  await db.transaction('rw', db.tasks, async () => {
    for (const id of ids) {
      await db.tasks.update(id, { deleted: false, updated_at: now });
    }
  });
  const first = await db.tasks.get(ids[0]);
  if (first && first.parent_id) {
    await recalcAndBubbleUp(first.parent_id);
  }
}

// ============================================================
// الربط/فك الربط بقائمة اليوميات (قاعدة 5)
// ============================================================

/**
 * يخطّط مهمة (وكل فروعها المعلّقة) ليوم معيّن - نفس الكيان (نفس id)، فقط
 * تُعلَّم كمربوطة بتاريخ.
 *
 * - المهمة غير الضائعة تأخذ original_due_date = اليوم المختار: سابقاً كان يبقى
 *   تاريخ إنشائها، فتظهر "ضائعة" فوراً إن أُنشئت قبل أيام؛ وتأجيلها للغد قبل
 *   انتهاء يومها تخطيط جديد وليس تقصيراً.
 * - المهمة الضائعة فعلاً (نعيدها لليوم) تحتفظ بتاريخها الأصلي، فتبقى "ضائعة"
 *   إلى الأبد في الإحصائيات - لكنها تعود لقائمة اليوم.
 * - الفروع المنجزة أو المتروكة لا تُمس (تظهر داخل أمها على أي حال).
 */
export async function linkToDailyList(taskId, dueDate = todayStr()) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');

  const descendantIds = await collectAllDescendantIds(taskId);
  const now = nowISO();

  await db.transaction('rw', db.tasks, async () => {
    for (const id of [taskId, ...descendantIds]) {
      const t = await db.tasks.get(id);
      if (!t || t.deleted) continue;
      if (id !== taskId && t.status !== 'pending') continue;
      const patch = { is_in_daily_list: true, due_date: dueDate, updated_at: now };
      if (!t.is_in_daily_list || !t.original_due_date || !isMissed(t)) patch.original_due_date = dueDate;
      await db.tasks.update(id, patch);
    }
  });
}

/**
 * فك ربط مهمة من اليوميات - بنفس المنطق التصاعدي: فك ربط مركبة يفك
 * ربط كل فروعها معها أيضاً (حتى لا تبقى فروع "يتيمة" في شاشة اليوم
 * بعد رجوع والدها منها).
 *
 * المهام "الضائعة" لا يُفك ربطها أبداً: فك الربط كان يمحو حالة الضياع
 * ويغيّر الإحصائيات بأثر رجعي (الضياع أبدي بالتصميم).
 */
export async function unlinkFromDailyList(taskId) {
  const task = await getLiveTask(taskId);
  if (!task) throw new Error('المهمة غير موجودة');
  if (isMissed(task)) {
    throw new Error('المهمة الضائعة تبقى في سجل اليوميات؛ يمكنك إنجازها أو التخلّي عنها');
  }

  const idsToUpdate = [taskId, ...(await collectAllDescendantIds(taskId))];
  const now = nowISO();

  await db.transaction('rw', db.tasks, async () => {
    for (const id of idsToUpdate) {
      const t = await db.tasks.get(id);
      if (!t || t.deleted || !t.is_in_daily_list || isMissed(t)) continue;
      await db.tasks.update(id, { is_in_daily_list: false, updated_at: now });
    }
  });
}

// ============================================================
// منطق "الضياع" (Missed)
// ============================================================

/**
 * يحدد هل مهمة معيّنة "ضائعة" حسب القاعدة: تجاوزت original_due_date
 * ولو بيوم واحد، بغض النظر متى أُنجزت لاحقاً (أو حتى لو لم تُنجز بعد).
 * المقارنة بالتاريخ المحلي للجهاز (وليس UTC).
 */
export function isMissed(task, today = todayStr()) {
  if (!task.is_in_daily_list || !task.original_due_date) return false;

  const referenceDate = task.completed_at ? localDateStr(task.completed_at) : today;

  return referenceDate > task.original_due_date;
}

/**
 * يصنّف مهمة منتهية إلى واحدة من ثلاث فئات لشاشة الإحصائيات:
 * "completed" (أُنجزت في وقتها) | "missed_then_completed" | "abandoned"
 * يرجع null إذا كانت المهمة لا تزال pending (لا تدخل في الإحصائيات بعد).
 *
 * ancestors: أجداد الخطوة. خطوة أُنجزت بعد الموعد الأصلي لمشروع مربوط فوقها
 * تُحسب متأخرة أيضاً - وإلا كان تقسيم مهمة ضائعة إلى خطوات (أو إضافة خطوات لها)
 * يمحو ضياعها من الإحصائيات، والضياع أبدي.
 */
export function classifyForStats(task, ancestors = []) {
  if (task.status === 'abandoned') return 'abandoned';
  if (task.status !== 'completed') return null;
  const doneDay = task.completed_at ? localDateStr(task.completed_at) : todayStr();
  const late = [task, ...ancestors].some(
    (a) => a.is_in_daily_list && a.original_due_date && doneDay > a.original_due_date
  );
  return late ? 'missed_then_completed' : 'completed';
}

/**
 * إصلاح الشجرة بعد المزامنة (ما يصل من أجهزة أخرى قد يترك الشجرة غير متسقة).
 * كل ما يُكتب هنا يُختم بختم مشتق من البيانات نفسها (لا وقت الآن): كل جهاز
 * يصل لنفس الصف حرفياً فتتفق الأجهزة والخادم، وأي تعديل حقيقي أحدث من جهاز
 * آخر يبقى هو الفائز.
 * 1) حلقة من نقلين متعاكسين على جهازين: تُقطع عند نفس المهمة على كل جهاز
 *    (أصغر id) فتصير جذرية في "عام". (المهام التي والدها محذوف لا تُكتب:
 *    buildTaskIndex يخفيها عند القراءة، فتعود وحدها إن أُلغي حذف والدها.)
 * 2) حالة المشاريع تُضبط من أوراقها. وقت الإنجاز = آخر حدث أكملها فعلاً
 *    (آخر خطوة أُنجزت أو آخر خطوة غير منجزة حُذفت تحتها)، لا وقت المزامنة.
 * 3) حلقة بين قائمتين تُقطع بنفس الطريقة. (القائمة التي والدها محذوف تظهر في
 *    الجذر عند القراءة دون كتابة.)
 */
export async function repairTree() {
  // معاملة واحدة: لا يتداخل معها تعديل من المستخدم بين القراءة والكتابة
  return db.transaction('rw', db.tasks, db.lists, async () => {
    // 1) حلقات المهام
    let all = await db.tasks.toArray();
    let index = buildTaskIndex(all);
    const cycleCuts = index.cycleCuts;
    if (cycleCuts.length) {
      const byId = new Map(all.map((t) => [t.id, t]));
      await db.tasks.bulkUpdate(
        cycleCuts.map((id) => ({
          key: id,
          changes: { parent_id: null, list_id: DEFAULT_LIST_ID, updated_at: after(byId.get(id)?.updated_at) },
        }))
      );
      all = await db.tasks.toArray();
      index = buildTaskIndex(all);
    }

    // 2) حالة المشاريع: تُشتق من الأوراق فقط، فلا يهم ترتيب المعالجة. الختم
    // = ختم المشروع + 1ms: أي تعديل حقيقي أحدث عليه من جهاز آخر يبقى الفائز
    // (ثم يُصلح فوقه)، بدل ختم مشتق من أحدث تعديل في أبنائه كان يغلب تعديلاً
    // أحدث على المشروع نفسه. حذف خطوة "معلّقة/متروكة" فقط هو ما قد يُكمل مشروعاً.
    const lastDeletionUnder = new Map();
    for (const t of all) {
      if (!t.deleted || !t.parent_id || t.status === 'completed') continue;
      const prev = lastDeletionUnder.get(t.parent_id);
      if (!prev || t.updated_at > prev) lastDeletionUnder.set(t.parent_id, t.updated_at);
    }
    const statusFixes = [];
    for (const t of index.tasks) {
      if (t.status === 'abandoned' || index.children(t.id).length === 0) continue;
      const { done, total, lastDoneAt } = index.leafCounts(t.id);
      if (total === 0) continue; // نفس قاعدة settleStatus
      const full = done === total;
      if (full === (t.status === 'completed')) continue;

      const stamp = after(t.updated_at);
      let lastDeletion = null;
      for (const id of [t.id, ...index.descendantIds(t.id)]) {
        lastDeletion = maxIso(lastDeletion, lastDeletionUnder.get(id));
      }
      statusFixes.push({
        key: t.id,
        changes: full
          ? { status: 'completed', completed_at: maxIso(lastDoneAt, lastDeletion) || stamp, updated_at: stamp }
          : { status: 'pending', completed_at: null, updated_at: stamp },
      });
    }
    if (statusFixes.length) {
      await db.tasks.bulkUpdate(statusFixes);
    }

    // 3) حلقات القوائم
    const lists = await db.lists.toArray();
    const listCuts = buildListIndex(lists).cycleCuts;
    if (listCuts.length) {
      const byId = new Map(lists.map((l) => [l.id, l]));
      await db.lists.bulkUpdate(
        listCuts.map((id) => ({ key: id, changes: { parent_list_id: null, updated_at: after(byId.get(id)?.updated_at) } }))
      );
    }

    return {
      cycleCuts: cycleCuts.length,
      statusFixes: statusFixes.length,
      listCycleCuts: listCuts.length,
    };
  });
}

/**
 * يحذف (Soft Delete) كل المهام حتى ينتشر الحذف للأجهزة الأخرى عند المزامنة.
 * القوائم لا تُمس. يرجع عدد المهام المحذوفة.
 */
export async function resetAllTasks() {
  const now = nowISO();
  return db.tasks.filter((t) => !t.deleted).modify({ deleted: true, updated_at: now });
}
