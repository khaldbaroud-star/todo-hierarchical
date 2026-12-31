import { db, DEFAULT_LIST_ID } from '../db/db';
import { ensureDefaultList } from '../logic/listLogic';
import { buildTaskIndex } from '../logic/treeModel';
import { syncNow } from '../sync/syncEngine';
import { todayStr } from './date';

const PRESYNC_TIMEOUT_MS = 20_000;

/**
 * يجمع كل المهام والقوائم ويحوّلها لملف JSON قابل للتنزيل مباشرة من المتصفح.
 * (الإصدار 2 يتضمّن القوائم؛ سابقاً كانت النسخة تحوي المهام فقط فتضيع
 * شجرة القوائم عند الاستعادة على جهاز جديد.)
 */
export async function exportData() {
  // ما يراه المستخدم فقط: مهمة والدها محذوف (أُضيفت على جهاز آخر قبل وصول
  // الحذف) مخفية في التطبيق، فلا تدخل النسخة لتظهر فجأة عند استعادتها.
  const tasks = buildTaskIndex(await db.tasks.toArray()).tasks;
  const lists = (await db.lists.toArray()).filter((l) => !l.deleted);

  const payload = {
    exported_at: new Date().toISOString(),
    version: 2,
    tasks,
    lists,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `todo-backup-${todayStr()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * يقرأ ملف JSON سابق ويستبدل به كل المهام الحالية (والقوائم إن وُجدت في الملف).
 *
 * الاستبدال يتم بـ Soft Delete للسجلات غير الموجودة في الملف، وبختم كل السجلات
 * المستوردة بوقت الآن: هكذا تنتشر الاستعادة لباقي الأجهزة عند المزامنة بدل أن
 * تعيد المزامنة المهام القديمة من الخادم (كما كان يحدث مع الحذف الفعلي).
 * قبلها نسحب من الخادم (إن أمكن) حتى تُحذف أيضاً المهام الموجودة هناك فقط،
 * وإلا عادت عند أول مزامنة بعد الاستعادة.
 *
 * يرجع { count, synced }: synced=false إن تعذّرت تلك المزامنة المسبقة (أوفلاين،
 * انتهت الجلسة، أو تأخر الخادم) - الاستيراد يتم محلياً لكن مهاماً أُضيفت من
 * أجهزة أخرى قد تعود، فتنبّه الواجهة المستخدم. ويرمي خطأ واضح عند فشل التحقق.
 */
export async function importData(file) {
  const text = await file.text();

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('الملف ليس بصيغة JSON صالحة');
  }

  if (!payload || !Array.isArray(payload.tasks)) {
    throw new Error('بنية الملف غير صحيحة: لا يوجد مصفوفة "tasks"');
  }

  // تحقق أساسي من كل مهمة قبل الاستيراد لتفادي إفساد القاعدة بسجلات ناقصة
  for (const t of payload.tasks) {
    if (!t || !t.id || !t.title || !t.type) {
      throw new Error('إحدى المهام في الملف تفتقد حقولاً أساسية (id / title / type)');
    }
  }
  const hasLists = Array.isArray(payload.lists);
  if (hasLists) {
    for (const l of payload.lists) {
      if (!l || !l.id || !l.name) {
        throw new Error('إحدى القوائم في الملف تفتقد حقولاً أساسية (id / name)');
      }
    }
  }

  // ما يُنشأ بعد هذه اللحظة (على هذا الجهاز أو غيره أثناء الانتظار) ليس مما
  // قصد المستخدم استبداله، فلا يُحذف.
  const startedAt = new Date().toISOString();
  let synced = true;
  try {
    await Promise.race([
      syncNow(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), PRESYNC_TIMEOUT_MS)),
    ]);
  } catch {
    synced = false; // أوفلاين أو انتهت الجلسة أو تأخر الخادم: نستورد محلياً وننبّه
  }

  const now = new Date().toISOString();
  // أُنشئ أثناء الانتظار فقط (لا "أي تاريخ لاحق": ساعة جهاز متقدمة كانت تحمي
  // مهمة من كل استبدال لاحق)
  const createdWhileWaiting = (row) => {
    const c = row.created_at || '';
    return c > startedAt && c <= now;
  };
  // حقول يرفض الخادم غيابها (NOT NULL): ملف معدّل يدوياً بدونها كان يكسر كل
  // مزامنة لاحقة على هذا الجهاز
  const fallbackDate = typeof payload.exported_at === 'string' ? payload.exported_at : now;
  // deleted:false افتراضياً للنسخ القديمة التي أُنشئت قبل إضافة هذا الحقل.
  // المتروكة بلا completed_at (من الإصدار السابق) تأخذ تاريخها في الملف
  // (updated_at) كتاريخ ترك ثابت: الإحصائيات تعتمد completed_at || updated_at،
  // والختم بوقت الآن كان يجعل كل متروك قديم "متروكاً اليوم". والختم فريد لكل
  // مهمة: الاستعادة تُرجع معها ما يحمل نفس ختمها، والإصدار السابق كان يكتب نفس
  // updated_at على فرع كامل عند الربط باليوم، فتُستعاد خطوات تُركت بقرار منفصل.
  const usedStamps = new Set(
    payload.tasks.filter((t) => t.status === 'abandoned' && t.completed_at).map((t) => t.completed_at)
  );
  const normalizedTasks = payload.tasks.map((t) => {
    const row = { deleted: false, is_in_daily_list: false, parent_id: null, completed_at: null, ...t };
    row.status = ['pending', 'completed', 'abandoned'].includes(row.status) ? row.status : 'pending';
    row.created_at = row.created_at || t.updated_at || fallbackDate;
    row.due_date = row.due_date || row.original_due_date || todayStr();
    row.original_due_date = row.original_due_date || row.due_date;
    if (row.status === 'abandoned' && !row.completed_at && t.updated_at) {
      let stamp = t.updated_at;
      while (usedStamps.has(stamp)) stamp = new Date(Date.parse(stamp) + 1).toISOString();
      usedStamps.add(stamp);
      row.completed_at = stamp;
    }
    row.updated_at = now;
    return row;
  });
  const normalizedLists = hasLists
    ? payload.lists.map((l) => ({
        deleted: false,
        parent_list_id: null,
        order: 0,
        ...l,
        created_at: l.created_at || l.updated_at || fallbackDate,
        updated_at: now,
      }))
    : [];

  const importedTaskIds = new Set(normalizedTasks.map((t) => t.id));
  const importedListIds = new Set(normalizedLists.map((l) => l.id));

  await db.transaction('rw', db.tasks, db.lists, async () => {
    await db.tasks
      .filter((t) => !t.deleted && !importedTaskIds.has(t.id) && !createdWhileWaiting(t))
      .modify({ deleted: true, updated_at: now });
    await db.tasks.bulkPut(normalizedTasks);

    if (hasLists) {
      await db.lists
        .filter(
          (l) =>
            !l.deleted && l.id !== DEFAULT_LIST_ID && !importedListIds.has(l.id) && !createdWhileWaiting(l)
        )
        .modify({ deleted: true, updated_at: now });
      await db.lists.bulkPut(normalizedLists);
    }
  });

  await ensureDefaultList();

  return { count: normalizedTasks.length, synced };
}
