import { getSessionToken } from '../auth/authClient';
import { authauthFetch } from '../auth/authClient';

const API_BASE = 'https://todo-worker.khaldbaroud.workers.dev';

function getAuthHeaders() {
  const token = getSessionToken();

  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * سحب (pull): يرجع كل مهام هذا الجهاز المخزّنة على الخادم.
 */
export async function pullTasks(deviceId) {
  const res = await authFetch(
  `${API_BASE}/api/tasks?device_id=${encodeURIComponent(deviceId)}`,
  { headers: getAuthHeaders() }
);
  if (!res.ok) {
    throw new Error(`فشل السحب من الخادم (${res.status})`);
  }
  const data = await res.json();
  return data.tasks;
}

/**
 * دفع (push): يرسل كل المهام المحلية للخادم. الخادم يطبّق last-write-wins
 * بنفسه بالاعتماد على updated_at، فلا خطورة من إرسال كل شيء دفعة واحدة.
 */
export async function pushTasks(deviceId, tasks) {
  const res = await authFetch(`${API_BASE}/api/tasks/sync`, {
    method: 'POST',
    headers: {
  'Content-Type': 'application/json',
  ...getAuthHeaders(),
},
    body: JSON.stringify({ device_id: deviceId, tasks }),
  });
  if (!res.ok) {
    throw new Error(`فشل الدفع للخادم (${res.status})`);
  }
  const data = await res.json();
  return data.synced;
}

/**
 * سحب (pull): يرجع كل قوائم هذا الجهاز المخزّنة على الخادم.
 */
export async function pullLists(deviceId) {
  const res = await authFetch(
  `${API_BASE}/api/lists?device_id=${encodeURIComponent(deviceId)}`,
  { headers: getAuthHeaders() }
);
  if (!res.ok) {
    throw new Error(`فشل سحب القوائم من الخادم (${res.status})`);
  }
  const data = await res.json();
  return data.lists;
}

/**
 * دفع (push): يرسل كل القوائم المحلية للخادم، بنفس منطق last-write-wins.
 */
export async function pushLists(deviceId, lists) {
  const res = await authFetch(`${API_BASE}/api/lists/sync`, {
    method: 'POST',
    headers: {
  'Content-Type': 'application/json',
  ...getAuthHeaders(),
},
    body: JSON.stringify({ device_id: deviceId, lists }),
  });
  if (!res.ok) {
    throw new Error(`فشل دفع القوائم للخادم (${res.status})`);
  }
  const data = await res.json();
  return data.synced;
}
