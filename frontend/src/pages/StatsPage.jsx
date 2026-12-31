import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { classifyForStats } from '../logic/taskLogic';
import PageHeader from '../components/PageHeader';
import Icon from '../components/Icon';
import { confirmDialog, toast } from '../ui/feedback';
import { buildTaskIndex } from '../logic/treeModel';
import { arNoun } from '../utils/text';

const STATS_RESET_KEY = 'todo_app_stats_reset_at';

// فترات بأيام كاملة (من منتصف الليل المحلي) بدل "الآن ناقص 7 أيام" التي كانت
// تجعل الأرقام تتغيّر خلال اليوم نفسه.
function getRangeStartDate(range) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (range === 'today') return start;
  if (range === 'week') {
    start.setDate(start.getDate() - 6); // اليوم + 6 أيام قبله
    return start;
  }
  if (range === 'month') {
    start.setDate(start.getDate() - 29);
    return start;
  }
  return null;
}

const RANGES = [
  { key: 'today', label: 'اليوم' },
  { key: 'week', label: 'أسبوع' },
  { key: 'month', label: 'شهر' },
  { key: 'all', label: 'الكل' },
];

export default function StatsPage() {
  const [range, setRange] = useState('week');
  const [resetAt, setResetAt] = useState(() => localStorage.getItem(STATS_RESET_KEY));
  const rawTasks = useLiveQuery(() => db.tasks.toArray(), []);
  // نعدّ الخطوات الفعلية فقط (الأوراق) - نفس وحدة حساب التقدّم. سابقاً كان
  // إنجاز مشروع من 3 خطوات يُحسب 4 مرات (الخطوات + المشروع المكتمل تلقائياً).
  const { leaves, index } = useMemo(() => {
    const idx = buildTaskIndex(rawTasks);
    return { leaves: idx.tasks.filter((t) => idx.children(t.id).length === 0), index: idx };
  }, [rawTasks]);
  const rangeStart = getRangeStartDate(range);
  const resetDate = resetAt ? new Date(resetAt) : null;
  // نعتمد الأحدث بين بداية الفترة المختارة ولحظة تصفير الإحصائيات
  const effectiveStart =
    rangeStart && resetDate ? (rangeStart > resetDate ? rangeStart : resetDate) : rangeStart || resetDate;

  async function handleReset() {
    const ok = await confirmDialog({
      title: 'تصفير الإحصائيات؟',
      message: 'لن تُحذف أي مهمة؛ فقط يبدأ العدّ من جديد ابتداءً من الآن.',
      confirmText: 'تصفير',
      tone: 'danger',
    });
    if (!ok) return;
    const now = new Date().toISOString();
    localStorage.setItem(STATS_RESET_KEY, now);
    setResetAt(now);
    toast('بدأ العدّ من جديد');
  }

  function referenceDate(task) {
    const raw = task.completed_at || task.updated_at;
    return raw ? new Date(raw) : null;
  }

  const relevantTasks = leaves.filter((t) => {
    if (t.status === 'pending') return false;
    if (!effectiveStart) return true;
    const ref = referenceDate(t);
    return ref && ref > effectiveStart;
  });

  const counts = { completed: 0, missed_then_completed: 0, abandoned: 0 };
  for (const t of relevantTasks) {
    // الأجداد: خطوة أُنجزت بعد موعد مشروعها المربوط تُحسب متأخرة
    const category = classifyForStats(t, index.path(t.id));
    if (category) counts[category] += 1;
  }
  const total = counts.completed + counts.missed_then_completed + counts.abandoned;

  // ألوان الحالة ثابتة ومخصّصة لمعناها، وتُرفق دائماً بأيقونة واسم (لا لون وحده)
  const cards = [
    { key: 'completed', label: 'منجزة في وقتها', icon: 'check-circle', tone: 'good', value: counts.completed },
    {
      key: 'missed_then_completed',
      label: 'ضائعة ثم منجزة',
      icon: 'clock',
      tone: 'warn',
      value: counts.missed_then_completed,
    },
    { key: 'abandoned', label: 'متروكة', icon: 'ban', tone: 'bad', value: counts.abandoned },
  ];

  const pct = (v) => (total ? Math.round((v / total) * 100) : 0);
  const onTimeRate = pct(counts.completed);

  return (
    <main className="page">
      <PageHeader eyebrow="المهام الهرمي" title="الإحصائيات" subtitle="نظرة على ما اكتمل، وما تأخّر، وما تُرك" />

      <div className="segmented is-full" role="group" aria-label="الفترة الزمنية">
        {RANGES.map((opt) => (
          <button key={opt.key} type="button" aria-pressed={range === opt.key} onClick={() => setRange(opt.key)}>
            {opt.label}
          </button>
        ))}
      </div>

      <section className="card stats-hero" aria-label="الإجمالي">
        <div className="stats-total">
          <span className="stats-total-num">{total}</span>
          <span className="stats-total-label">
            {arNoun(total, { one: 'خطوة منتهية', two: 'خطوتان منتهيتان', few: 'خطوات منتهية', many: 'خطوة منتهية' })}
          </span>
        </div>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          {total
            ? `${onTimeRate}% منها أُنجزت في وقتها`
            : 'لا توجد مهام منتهية في هذه الفترة (المهام المعلّقة لا تُحتسب)'}
          {total > 0 && (
            <>
              <br />
              تُحتسب الخطوات الفعلية: المهمة العادية خطوة، والمشروع يُحتسب بخطواته.
            </>
          )}
        </p>

        {total > 0 && (
          <div className="stack-bar" role="img" aria-label="توزيع المهام المنتهية">
            {cards
              .filter((c) => c.value > 0)
              .map((c) => (
                <div
                  key={c.key}
                  className={`stack-seg fill-${c.tone}`}
                  style={{ flexGrow: c.value }}
                  title={`${c.label}: ${c.value} (${pct(c.value)}%)`}
                />
              ))}
          </div>
        )}
      </section>

      <div className="stat-grid">
        {cards.map((c) => (
          <div key={c.key} className="card stat-tile">
            <span className={`stat-icon tone-${c.tone}`}>
              <Icon name={c.icon} size={19} />
            </span>
            <div className="stat-body">
              <div className="stat-value">{c.value}</div>
              <div className="stat-label">{c.label}</div>
            </div>
            {total > 0 && <span className="stat-pct">{pct(c.value)}%</span>}
          </div>
        ))}
      </div>

      <div className="stats-footer">
        <button type="button" className="btn btn-danger btn-sm" onClick={handleReset}>
          <Icon name="reset" size={16} />
          تصفير الإحصائيات
        </button>
        {resetAt && <span>العدّ منذ: {new Date(resetAt).toLocaleString('ar-DZ')}</span>}
      </div>
    </main>
  );
}
