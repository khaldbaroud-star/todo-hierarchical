import { authFetch } from '../auth/authClient';

const API_BASE = 'https://todo-worker.khaldbaroud.workers.dev';
const REQUEST_TIMEOUT_MS = 30_000;
// الخادم يعالج الدفع صفاً صفاً، فمهلته تكبر مع عدد الصفوف (حساب كبير لا يُقطع
// دفعه في منتصفه كل مرة)؛ المهلة تبقى للشبكة المعلّقة فقط.
const PUSH_MS_PER_ROW = 100;

/**
 * طلب للخادم بمهلة: شبكة معلّقة كانت تُبقي المزامنة "جارية" للأبد، فينتظرها كل
 * من يطلب مزامنة بعدها (زر المزامنة، الإعدادات، المزامنة التلقائية).
 * يرجع JSON الرد، أو يرمي failMessage مع رمز الحالة.
 */
async function requestJson(url, options, failMessage, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await authFetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`${failMessage} (${res.status})`);
    return await res.json();
  } catch (err) {
    if (controller.signal.aborted) throw new Error('انتهت مهلة الاتصال بالخادم، حاول لاحقاً');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * سحب (pull): يرجع كل مهام هذا الجهاز المخزّنة على الخادم.
 */
export async function pullTasks(deviceId) {
  const data = await requestJson(
    `${API_BASE}/api/tasks?device_id=${encodeURIComponent(deviceId)}`,
    {},
    'فشل السحب من الخادم'
  );
  return data.tasks;
}

/**
 * دفع (push): يرسل كل المهام المحلية للخادم. الخادم يطبّق last-write-wins
 * بنفسه بالاعتماد على updated_at، فلا خطورة من إرسال كل شيء دفعة واحدة.
 */
export async function pushTasks(deviceId, tasks) {
  const data = await requestJson(
    `${API_BASE}/api/tasks/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, tasks }),
    },
    'فشل الدفع للخادم',
    REQUEST_TIMEOUT_MS + tasks.length * PUSH_MS_PER_ROW
  );
  return data.synced;
}

/**
 * سحب (pull): يرجع كل قوائم هذا الجهاز المخزّنة على الخادم.
 */
export async function pullLists(deviceId) {
  const data = await requestJson(
    `${API_BASE}/api/lists?device_id=${encodeURIComponent(deviceId)}`,
    {},
    'فشل سحب القوائم من الخادم'
  );
  return data.lists;
}

/**
 * دفع (push): يرسل كل القوائم المحلية للخادم، بنفس منطق last-write-wins.
 */
export async function pushLists(deviceId, lists) {
  const data = await requestJson(
    `${API_BASE}/api/lists/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId, lists }),
    },
    'فشل دفع القوائم للخادم',
    REQUEST_TIMEOUT_MS + lists.length * PUSH_MS_PER_ROW
  );
  return data.synced;
}