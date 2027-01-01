import { useEffect, useRef, useState } from 'react';
import {
  getAuthStatus,
  getSessionEmail,
  signInWithGoogle,
  signOut,
  migrateDeviceData,
  renderGoogleButton,
} from '../auth/authClient';
import { getDeviceId, setDeviceId } from '../db/deviceId';
import { exportData, importData } from '../utils/exportImport';
import { syncNow } from '../sync/syncEngine';
import { resetAllData } from '../logic/listLogic';
import PageHeader from '../components/PageHeader';
import Icon from '../components/Icon';
import { confirmDialog, toast } from '../ui/feedback';
import { arCount, TASK_FORMS, LIST_FORMS } from '../utils/text';
import { useTheme, setThemePref } from '../ui/theme';

const THEME_OPTIONS = [
  { value: 'system', label: 'حسب الجهاز', icon: 'monitor' },
  { value: 'light', label: 'نهاري', icon: 'sun' },
  { value: 'dark', label: 'ليلي', icon: 'moon' },
];

/** اختيار المظهر: نهاري، ليلي، أو حسب إعداد الجهاز (الافتراضي). */
function ThemeCard() {
  const { pref } = useTheme();

  function choose(value, e) {
    const r = e.currentTarget.getBoundingClientRect();
    setThemePref(value, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }

  return (
    <SettingsCard icon={pref === 'dark' ? 'moon' : 'sun'} title="المظهر" subtitle="يمكنك أيضاً التبديل بسرعة من زر الشمس/القمر أعلى كل صفحة">
      <div className="segmented is-full" role="group" aria-label="المظهر">
        {THEME_OPTIONS.map((o) => (
          <button key={o.value} type="button" aria-pressed={pref === o.value} onClick={(e) => choose(o.value, e)}>
            <Icon name={o.icon} size={16} />
            {o.label}
          </button>
        ))}
      </div>
    </SettingsCard>
  );
}

const LAST_SYNC_KEY = 'todo_app_last_sync';

function SettingsCard({ icon, title, subtitle, danger = false, children }) {
  return (
    <section className="card settings-card">
      <div className="settings-head">
        <span className={`settings-icon ${danger ? 'is-danger' : ''}`}>
          <Icon name={icon} size={20} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 className="settings-title">{title}</h2>
          {subtitle && <p className="settings-sub">{subtitle}</p>}
        </div>
      </div>
      <div className="settings-body">{children}</div>
    </section>
  );
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('ar-DZ', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export default function SettingsPage() {
  const [deviceIdValue, setDeviceIdValue] = useState(getDeviceId());
  const [editingId, setEditingId] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState(localStorage.getItem(LAST_SYNC_KEY));
  const fileInputRef = useRef(null);

  const [authStatus, setAuthStatus] = useState(getAuthStatus());
  const [authEmail, setAuthEmail] = useState(getSessionEmail());
  const gBtnRef = useRef(null);

  function markSynced() {
    const now = new Date().toISOString();
    localStorage.setItem(LAST_SYNC_KEY, now);
    setLastSync(now);
  }

  async function handleGoogleCredential(resp) {
    try {
      const session = await signInWithGoogle(resp.credential);
      setAuthStatus('active');
      setAuthEmail(session.email);

      // الترتيب مهم: الربط أولاً ثم المزامنة، حتى لا تبقى بيانات الجهاز القديمة
      // على الخادم تحت UUID منفصل عن الحساب
      const migrated = await migrateDeviceData();
      await syncNow();
      markSynced();
      toast(
        `تم تسجيل الدخول — رُبطت ${migrated.migrated_tasks} مهمة و${migrated.migrated_lists} قائمة بحسابك.`,
        { duration: 5000 }
      );
    } catch (err) {
      toast('فشل تسجيل الدخول أو الربط: ' + err.message, { tone: 'error', duration: 5000 });
    }
  }

  async function handleSignOut() {
    if (authStatus === 'active') {
      const ok = await confirmDialog({
        title: 'تسجيل الخروج؟',
        message: 'ستبقى مهامك على هذا الجهاز، وستعود المزامنة لاستخدام معرّف الجهاز.',
        confirmText: 'تسجيل الخروج',
      });
      if (!ok) return;
    }
    signOut();
    setAuthStatus('none');
    setAuthEmail(null);
    toast('تم تسجيل الخروج', { tone: 'info' });
  }

  useEffect(() => {
    if (authStatus === 'active') return;
    renderGoogleButton(gBtnRef.current, handleGoogleCredential).catch((err) =>
      toast(err.message, { tone: 'error' })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authStatus]);

  async function handleSyncNow() {
    if (syncing) return;
    setSyncing(true);
    try {
      const result = await syncNow();
      markSynced();
      toast(`تمت المزامنة — أُرسلت ${result.pushed} مهمة، وتحدّثت ${result.updatedLocally} محلياً.`);
    } catch (err) {
      toast('فشلت المزامنة: ' + err.message + ' (تأكد من الاتصال بالإنترنت)', { tone: 'error', duration: 5000 });
    } finally {
      setSyncing(false);
    }
  }

  function handleSaveDeviceId() {
    const trimmed = deviceIdValue.trim();
    if (!trimmed) {
      toast('المعرّف لا يمكن أن يكون فارغاً', { tone: 'error' });
      return;
    }
    setDeviceId(trimmed);
    setDeviceIdValue(trimmed);
    setEditingId(false);
    toast('تم تحديث معرّف الجهاز');
  }

  async function handleCopyDeviceId() {
    try {
      await navigator.clipboard.writeText(deviceIdValue);
      toast('نُسخ المعرّف');
    } catch {
      toast('تعذّر النسخ، انسخه يدوياً', { tone: 'error' });
    }
  }

  async function handleResetAll() {
    const first = await confirmDialog({
      title: 'حذف كل المهام والقوائم؟',
      message: 'ستُحذف كل المهام والمشاريع والقوائم من كل أجهزتك المتزامنة. تبقى القائمة الافتراضية «عام» فارغة.',
      confirmText: 'متابعة',
      tone: 'danger',
    });
    if (!first) return;
    const second = await confirmDialog({
      title: 'هل أنت متأكد تماماً؟',
      message: 'لا يمكن التراجع عن هذه العملية من داخل التطبيق.',
      confirmText: 'نعم، احذف الكل',
      tone: 'danger',
    });
    if (!second) return;

    try {
      const { tasks, lists } = await resetAllData();
      const what = `${arCount(tasks, TASK_FORMS)} و${arCount(lists, LIST_FORMS)}`;
      try {
        await syncNow();
        markSynced();
        toast(`حُذفت ${what} وتمت مزامنة التغيير.`);
      } catch {
        toast(`حُذفت ${what} محلياً. اضغط «مزامنة الآن» عند الاتصال لتطبيقها على أجهزتك الأخرى.`, {
          tone: 'info',
          duration: 6000,
        });
      }
    } catch (err) {
      toast('فشل الحذف: ' + err.message, { tone: 'error' });
    }
  }

  async function handleImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ok = await confirmDialog({
        title: 'استيراد النسخة الاحتياطية؟',
        message: 'سيستبدل الاستيراد كل المهام الحالية (والقوائم إن كانت في الملف) بمحتوى النسخة، وينتقل ذلك لأجهزتك الأخرى عند المزامنة.',
        confirmText: 'استيراد',
        tone: 'danger',
      });
      if (!ok) return;
      const { count, synced } = await importData(file);
      if (synced) {
        toast(`تم استيراد ${arCount(count, TASK_FORMS)} بنجاح.`);
      } else {
        toast(
          `تم استيراد ${arCount(count, TASK_FORMS)} على هذا الجهاز، لكن تعذّر الاتصال بالخادم قبلها؛ مهام أُضيفت من أجهزة أخرى قد تعود عند المزامنة القادمة.`,
          { tone: 'info', duration: 9000 }
        );
      }
    } catch (err) {
      toast('خطأ أثناء الاستيراد: ' + err.message, { tone: 'error' });
    } finally {
      e.target.value = '';
    }
  }

  return (
    <main className="page">
      <PageHeader eyebrow="المهام الهرمي" title="الإعدادات" subtitle="الحساب، المزامنة، المظهر، والنسخ الاحتياطي" />

      <SettingsCard
        icon="user"
        title="حساب Google"
        subtitle="اختياري — يوحّد بياناتك بين أجهزتك دون نسخ المعرّف يدوياً"
      >
        {authStatus === 'active' ? (
          <div className="account-row">
            <span className="avatar">{(authEmail || '?').charAt(0)}</span>
            <span className="account-email">{authEmail}</span>
            <button type="button" className="btn btn-sm" onClick={handleSignOut}>
              <Icon name="log-out" size={16} />
              خروج
            </button>
          </div>
        ) : (
          <>
            {authStatus === 'expired' && (
              <p className="warn-note" style={{ marginTop: 0, marginBottom: 12 }}>
                <Icon name="alert" size={16} />
                انتهت جلسة تسجيل الدخول. سجّل الدخول من جديد، أو اختر العمل بدون حساب.
              </p>
            )}
            <div ref={gBtnRef} style={{ minHeight: 44 }} />
            {authStatus === 'expired' && (
              <button type="button" className="btn btn-sm" style={{ marginTop: 10 }} onClick={handleSignOut}>
                العمل بدون حساب
              </button>
            )}
          </>
        )}
      </SettingsCard>

      <SettingsCard
        icon="cloud"
        title="المزامنة"
        subtitle="يرسل مهامك المحلية ويجلب أي تحديثات من أجهزتك الأخرى"
      >
        <div className="row-wrap">
          <button type="button" className="btn btn-primary" onClick={handleSyncNow} disabled={syncing}>
            <Icon name="refresh" size={17} className={syncing ? 'spin' : undefined} />
            {syncing ? 'جارِ المزامنة…' : 'مزامنة الآن'}
          </button>
          {lastSync && <span className="muted">آخر مزامنة: {formatDate(lastSync)}</span>}
        </div>
      </SettingsCard>

      <ThemeCard />

      <SettingsCard icon="download" title="النسخ الاحتياطي" subtitle="احفظ نسخة من مهامك في ملف، أو استرجعها لاحقاً">
        <div className="row-wrap">
          <button type="button" className="btn btn-primary" onClick={exportData}>
            <Icon name="download" size={17} />
            تصدير نسخة
          </button>
          <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
            <Icon name="upload" size={17} />
            استيراد نسخة
          </button>
          <input
            type="file"
            accept="application/json"
            ref={fileInputRef}
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
        </div>
        <p className="warn-note">
          <Icon name="alert" size={16} />
          الاستيراد يستبدل كل المهام الحالية في هذا الجهاز بمحتوى الملف، ولا يمكن التراجع عنه.
        </p>
      </SettingsCard>

      <SettingsCard
        icon="phone"
        title="هوية الجهاز"
        subtitle="يُستخدم هذا المعرّف لربط مهام هذا الجهاز بجهاز آخر عند عدم استخدام حساب"
      >
        {editingId ? (
          <>
            <input
              className="input"
              value={deviceIdValue}
              onChange={(e) => setDeviceIdValue(e.target.value)}
              dir="ltr"
              style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }}
              autoFocus
            />
            <div className="row-wrap" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveDeviceId}>
                حفظ
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDeviceIdValue(getDeviceId());
                  setEditingId(false);
                }}
              >
                إلغاء
              </button>
            </div>
          </>
        ) : (
          <>
            <code className="code-chip">{deviceIdValue}</code>
            <div className="row-wrap" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-sm" onClick={handleCopyDeviceId}>
                <Icon name="copy" size={16} />
                نسخ
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setEditingId(true)}>
                <Icon name="pencil" size={16} />
                تعديل
              </button>
            </div>
          </>
        )}
      </SettingsCard>

      <SettingsCard
        icon="trash"
        danger
        title="حذف كل المهام والقوائم"
        subtitle="يحذف كل المهام والمشاريع والقوائم من كل أجهزتك المتزامنة. تبقى القائمة الافتراضية «عام» فارغة."
      >
        <button type="button" className="btn btn-danger" onClick={handleResetAll}>
          <Icon name="trash" size={17} />
          حذف كل المهام والقوائم
        </button>
      </SettingsCard>

      <div className="settings-footer">
        <a href="/privacy-policy.html" target="_blank" rel="noopener noreferrer">
          <Icon name="shield" size={15} />
          سياسة الخصوصية
        </a>
      </div>
    </main>
  );
}
