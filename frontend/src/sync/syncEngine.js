import { db } from '../db/db';
import { getDeviceId } from '../db/deviceId';
import { pullTasks, pushTasks, pullLists, pushLists } from './syncClient';
import { repairTree } from '../logic/taskLogic';
import { ensureDefaultList } from '../logic/listLogic';

/**
 * مزامنة كاملة عند الطلب (وليست طابور تغييرات لكل حركة صغيرة):
 * 1) يدفع كل المهام والقوائم المحلية للخادم (الخادم يتجاهل أي نسخة أقدم تلقائياً)
 * 2) يسحب كل مهام وقوائم هذا الجهاز من الخادم
 * 3) يدمجها محلياً: يكتب فوق أي سجل محلي فقط إذا كانت نسخة الخادم أحدث
 *
 * ملاحظة مهمة (قيد معروف حالياً): لا يوجد تتبّع كامل للحذف عبر الأجهزة بعد
 * (راجع البند 4 في fixes-plan-v2.md) - deleted موجود في D1 لكن الواجهة
 * لا تزال تحذف محلياً بشكل صريح دون فلترة/نشر الحذف بشكل كامل.
 */
let running = null;
let followUp = null;

const TASK_FIELDS = ['title', 'type', 'parent_id', 'list_id', 'due_date', 'original_due_date', 'status', 'completed_at', 'created_at'];
const LIST_FIELDS = ['name', 'parent_list_id', 'order', 'created_at'];

/** هل يختلف محتوى نسختين (بنفس updated_at)؟ مع توحيد null/undefined والقيم المنطقية. */
function differs(a, b, fields, flags) {
  return (
    fields.some((f) => (a[f] ?? null) !== (b[f] ?? null)) || flags.some((f) => !!a[f] !== !!b[f])
  );
}

/**
 * هل نأخذ نسخة الخادم؟ الأحدث يفوز. وعند تساوي الختم مع اختلاف المحتوى (نسختان
 * مختلفتان بنفس الختم - مثلاً إصلاح نفس المشروع على جهازين) يفوز ما قبله الخادم
 * أولاً، وإلا بقي كل جهاز على نسخته للأبد (الخادم يتجاهل المساوي والسحب ينتظر الأحدث).
 */
function serverWins(server, local, fields, flags) {
  if (!local) return true;
  if (server.updated_at > local.updated_at) return true;
  return server.updated_at === local.updated_at && differs(server, local, fields, flags);
}

/**
 * مزامنة واحدة فقط في كل لحظة حتى لا تكتب إحداهما نسخة أقدم فوق ما كتبته
 * الأخرى. ومن يطلبها أثناء مزامنة جارية لا ينضم إليها (فهي قرأت ما ستدفعه
 * قبل تعديلاته، فكان "تمت المزامنة" يظهر وتعديله لم يُرفع): ينتظر مزامنة
 * لاحقة واحدة تبدأ فور انتهاء الجارية، ويتشاركها كل من طلبها في الأثناء.
 */
export function syncNow() {
  if (!running) {
    running = doSync().finally(() => {
      running = null;
    });
    return running;
  }
  if (!followUp) {
    followUp = running
      .catch(() => {})
      .then(() => {
        followUp = null;
        return syncNow();
      });
  }
  return followUp;
}

async function doSync() {
  const deviceId = getDeviceId();

  const localTasks = await db.tasks.toArray();
  const localLists = await db.lists.toArray();

  await pushTasks(deviceId, localTasks);
  await pushLists(deviceId, localLists);

  const serverTasks = await pullTasks(deviceId);
  const serverLists = await pullLists(deviceId);

  let updatedCount = 0;
  for (const serverTask of serverTasks) {
    const localTask = await db.tasks.get(serverTask.id);
    if (serverWins(serverTask, localTask, TASK_FIELDS, ['is_in_daily_list', 'deleted'])) {
      await db.tasks.put(serverTask);
      updatedCount++;
    }
  }

  let updatedListsCount = 0;
  for (const serverList of serverLists) {
    const localList = await db.lists.get(serverList.id);
    if (serverWins(serverList, localList, LIST_FIELDS, ['deleted'])) {
      await db.lists.put(serverList);
      updatedListsCount++;
    }
  }

  // "عام" أولاً (قد تصل محذوفة من إصدار قديم) حتى لا تُعامل قوائمها كيتيمة،
  // ثم إصلاح ما قد تتركه أجهزة أخرى (حلقات، مشاريع بحالة قديمة)
  await ensureDefaultList();
  await repairTree();

  return {
    pushed: localTasks.length,
    pulledTotal: serverTasks.length,
    updatedLocally: updatedCount,
    pushedLists: localLists.length,
    pulledListsTotal: serverLists.length,
    updatedListsLocally: updatedListsCount,
  };
}
