/**
 * منطق الإجراءات الجماعية (وضع التحديد) - دوال صافية على فهرس المهام
 * (buildTaskIndex)، بلا قاعدة بيانات: ماذا يشمل الإجراء، وما الذي ينطبق عليه.
 */

/**
 * المهام التي سيُطبَّق عليها الإجراء: الموجودة فعلاً، بدون ما هو داخل مهمة
 * محددة أصلاً (الإجراء على المشروع يشمل ما بداخله).
 */
export function effectiveTasks(ids, index) {
  const out = [];
  for (const id of ids) {
    const t = index.byId.get(id);
    if (!t) continue;
    if (index.path(id).some((a) => ids.has(a.id))) continue;
    out.push(t);
  }
  return out;
}

const inAbandonedBranch = (t, index) => t.status === 'abandoned' || index.path(t.id).some((a) => a.status === 'abandoned');

/**
 * "إنجاز" مشروع = إنجاز كل خطواته المعلّقة (المشروع يكتمل تلقائياً بعدها،
 * كما في بقية التطبيق). ما داخل فرع متروك يبقى كما هو.
 */
export function leavesToComplete(tasks, index) {
  const out = new Set();
  const visit = (t) => {
    if (t.status === 'abandoned') return;
    const kids = index.children(t.id);
    if (kids.length === 0) {
      if (t.status === 'pending') out.add(t.id);
      return;
    }
    for (const k of kids) visit(k);
  };
  for (const t of tasks) if (!index.path(t.id).some((a) => a.status === 'abandoned')) visit(t);
  return [...out];
}

/**
 * يمكن تخطيطها ليوم date: معلّقة، خارج فرع متروك، ليست داخل مشروع مخطّط (التخطيط
 * يُدار من المشروع نفسه - نفس شرط أيقونة الشمس)، وليست مخطّطة له أصلاً.
 */
export function canPlan(t, date, index) {
  if (t.status !== 'pending' || inAbandonedBranch(t, index)) return false;
  if (index.path(t.id).some((a) => a.is_in_daily_list && a.status !== 'abandoned')) return false;
  return !(t.is_in_daily_list && t.due_date === date);
}
