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
import { resetAllTasks } from '../logic/taskLogic';

const LAST_SYNC_KEY = 'todo_app_last_sync';

function SectionCard({ title, subtitle, children }) {
  return (
    <section
      style={{
        background: 'var(--color-surface)',
        border: '1px solid var(--color-line)',
        borderRadius: 'var(--radius-lg)',
        padding: 20,
        marginBottom: 16,
      }}
    >
      <h2 style={{ fontSize: 16, margin: 0 }}>{title}</h2>
      {subtitle && <p style={{ color: 'var(--color-ink-soft)', fontSize: 13, marginTop: 4 }}>{subtitle}</p>}
      <div style={{ marginTop: 14 }}>{children}</div>
    </section>
  );
}

function Button({ children, onClick, variant = 'default' }) {
  const styles = {
    default: { background: 'var(--color-surface)', color: 'var(--color-ink)', border: '1px solid var(--color-line)' },
    primary: { background: 'var(--color-growth)', color: '#fff', border: '1px solid var(--color-growth)' },
  };
  return (
    <button
      onClick={onClick}
      style={{
        padding: '8px 16px',
        borderRadius: 'var(--radius-md)',
        fontSize: 14,
        ...styles[variant],
      }}
    >
      {children}
    </button>
  );
}

export default function SettingsPage() {
  const [deviceIdValue, setDeviceIdValue] = useState(getDeviceId());
  const [editingId, setEditingId] = useState(false);
  const [message, setMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState(localStorage.getItem(LAST_SYNC_KEY));
  const fileInputRef = useRef(null);


    const [authStatus, setAuthStatus] = useState(getAuthStatus());
  const [authEmail, setAuthEmail] = useState(getSessionEmail());
  const gBtnRef = useRef(null);

  async function handleGoogleCredential(resp) {
    setMessage('');
    try {
      const session = await signInWithGoogle(resp.credential);
      setAuthStatus('active');
      setAuthEmail(session.email);

      // الترتيب مهم: الربط أولاً ثم المزامنة، حتى لا تبقى بيانات الجهاز القديمة
      // على الخادم تحت UUID منفصل عن الحساب
      const migrated = await migrateDeviceData();
      await syncNow();

      const now = new Date().toISOString();
      localStorage.setItem(LAST_SYNC_KEY, now);
      setLastSync(now);
      setMessage(
        `تم تسجيل الدخول وربط بياناتك بحسابك — رُبطت ${migrated.migrated_tasks} مهمة و${migrated.migrated_lists} قائمة، وتمت المزامنة.`
      );
    } catch (err) {
      setMessage('فشل تسجيل الدخول أو الربط: ' + err.message);
    }
  }

  function handleSignOut() {
    signOut();
    setAuthStatus('none');
    setAuthEmail(null);
    setMessage('تم تسجيل الخروج. ستعود المزامنة لاستخدام UUID الجهاز.');
  }

  useEffect(() => {
    if (authStatus === 'active') return;
    renderGoogleButton(gBtnRef.current, handleGoogleCredential).catch((err) => setMessage(err.message));
  }, [authStatus]);

  async function handleSyncNow() {
    setSyncing(true);
    setMessage('');
    try {
      const result = await syncNow();
      const now = new Date().toISOString();
      localStorage.setItem(LAST_SYNC_KEY, now);
      setLastSync(now);
      setMessage(
        `تمت المزامنة بنجاح — أُرسلت ${result.pushed} مهمة، وتحدّثت ${result.updatedLocally} مهمة محلياً من الخادم.`
      );
    } catch (err) {
      setMessage('فشلت المزامنة: ' + err.message + ' (تأكد من الاتصال بالإنترنت)');
    } finally {
      setSyncing(false);
    }
  }

  function handleSaveDeviceId() {
    const trimmed = deviceIdValue.trim();
    if (!trimmed) {
      setMessage('خطأ: UUID لا يمكن أن يكون فارغاً');
      return;
    }
    setDeviceId(trimmed);
    setEditingId(false);
    setMessage('تم تحديث UUID الجهاز بنجاح.');
  }
    async function handleResetAllTasks() {
    if (!window.confirm('Delete ALL tasks? This cannot be undone from the app.')) return;
    if (!window.confirm('Are you absolutely sure? Every task and project will be removed.')) return;

    try {
      const count = await resetAllTasks();
      setMessage(`${count} tasks were deleted.`);
      try {
        await syncNow();
        const now = new Date().toISOString();
        localStorage.setItem(LAST_SYNC_KEY, now);
        setLastSync(now);
        setMessage(`${count} tasks were deleted and the change was synced.`);
      } catch {
        setMessage(`${count} tasks were deleted locally. Press "مزامنة الآن" when you are online to apply it on your other devices.`);
      }
    } catch (err) {
      setMessage('Reset failed: ' + err.message);
    }
  }

  async function handleImportFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const count = await importData(file);
      setMessage(`تم استيراد ${count} مهمة بنجاح. أعد تحميل الصفحة لرؤية النتيجة كاملة.`);
    } catch (err) {
      setMessage('خطأ أثناء الاستيراد: ' + err.message);
    } finally {
      e.target.value = '';
    }
  }

  return (
  <div style={{ maxWidth: 640, margin: '0 auto', padding: '32px 20px 60px' }}>
    <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 36, margin: 0 }}>
      المهام الهرمي
    </h1>

    <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 24, margin: '16px 0 0' }}>
      الإعدادات
    </h2>

    <p style={{ color: 'var(--color-ink-soft)', marginTop: 4, marginBottom: 28 }}>
      النسخ الاحتياطي وهوية هذا الجهاز
    </p>

      <SectionCard
        title="حساب Google"
        subtitle="اختياري — يوحّد بياناتك بين أجهزتك دون نسخ UUID يدوياً"
      >
        {authStatus === 'active' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14 }}>
              مسجَّل الدخول: <strong>{authEmail}</strong>
            </span>
            <Button onClick={handleSignOut}>تسجيل الخروج</Button>
          </div>
        ) : (
          <>
            {authStatus === 'expired' && (
              <p style={{ fontSize: 13, color: 'var(--color-brick)', marginTop: 0 }}>
                انتهت جلسة تسجيل الدخول. سجّل الدخول من جديد، أو اضغط «العمل بدون حساب».
              </p>
            )}
            <div ref={gBtnRef} />
            {authStatus === 'expired' && (
              <div style={{ marginTop: 10 }}>
                <Button onClick={handleSignOut}>العمل بدون حساب</Button>
              </div>
            )}
          </>
        )}
      </SectionCard>


      <SectionCard title="النسخ الاحتياطي">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button variant="primary" onClick={exportData}>تصدير نسخة احتياطية</Button>
          <Button onClick={() => fileInputRef.current?.click()}>استيراد نسخة</Button>
          <input
            type="file"
            accept="application/json"
            ref={fileInputRef}
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
        </div>
        <p style={{ fontSize: 12, color: 'var(--color-brick)', marginTop: 10 }}>
          تنبيه: الاستيراد يستبدل كل المهام الحالية في هذا الجهاز بمحتوى الملف، ولا يمكن التراجع عن هذه العملية.
        </p>
      </SectionCard>

      <SectionCard
        title="المزامنة مع الخادم"
        subtitle="يدفع مهامك المحلية ويسحب أي تحديثات من أجهزة أخرى بنفس UUID"
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Button variant="primary" onClick={handleSyncNow}>
            {syncing ? 'جارِ المزامنة…' : 'مزامنة الآن'}
          </Button>
          {lastSync && (
            <span style={{ fontSize: 12, color: 'var(--color-ink-soft)' }}>
              آخر مزامنة: {new Date(lastSync).toLocaleString('ar')}
            </span>
          )}
        </div>
      </SectionCard>

      <SectionCard
        title="هوية الجهاز"
        subtitle="يُستخدم هذا المعرّف لربط مهام هذا الجهاز بجهاز آخر عبر Cloudflare"
      >
        {editingId ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              value={deviceIdValue}
              onChange={(e) => setDeviceIdValue(e.target.value)}
              style={{
                flex: 1,
                minWidth: 240,
                padding: '8px 10px',
                border: '1px solid var(--color-line)',
                borderRadius: 'var(--radius-sm)',
              }}
            />
            <Button variant="primary" onClick={handleSaveDeviceId}>حفظ</Button>
            <Button onClick={() => setEditingId(false)}>إلغاء</Button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <code
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 13,
                background: 'var(--color-canvas)',
                padding: '5px 10px',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              {deviceIdValue}
            </code>
            <Button onClick={() => setEditingId(true)}>تعديل</Button>
          </div>
        )}
      </SectionCard>
            <SectionCard
        title="Reset all tasks"
        subtitle="Deletes every task and project on all your synced devices. Lists are kept."
      >
        <button
          onClick={handleResetAllTasks}
          style={{
            padding: '8px 16px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--color-brick)',
            background: 'var(--color-brick-soft)',
            color: 'var(--color-brick)',
            fontSize: 14,
          }}
        >
          Reset all tasks
        </button>
      </SectionCard>

      {message && (
        <p
          style={{
            marginTop: 16,
            padding: 12,
            background: 'var(--color-growth-soft)',
            borderRadius: 'var(--radius-md)',
            fontSize: 13,
          }}
        >
          {message}
        </p>
      )}

      {/* Privacy Policy link */}
      <div
        style={{
          marginTop: 32,
          paddingTop: 16,
          borderTop: '1px solid var(--color-line)',
          textAlign: 'center',
          fontSize: 13,
        }}
      >
        <a
          href="/privacy-policy.html"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: 'var(--color-ink-soft)' }}
        >
          سياسة الخصوصية (Privacy Policy)
        </a>
      </div>
    </div>
  );
}
