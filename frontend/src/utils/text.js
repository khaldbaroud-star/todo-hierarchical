/**
 * تطبيع نص عربي للبحث: يتجاهل التشكيل والفروق الشائعة في الكتابة
 * (أ/إ/آ -> ا، ى -> ي، ة -> ه) وحالة الأحرف اللاتينية.
 */
export function normalizeForSearch(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // التشكيل والتطويل
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

/**
 * صيغة المعدود العربي حسب العدد: 1 مفرد، 2 مثنى، 3-10 جمع، 11+ مفرد منصوب
 * (بما فيها 0). forms: { one, two, few, many }.
 */
export function arNoun(n, { one, two, few, many }) {
  if (n === 1) return one;
  if (n === 2) return two;
  const mod100 = n % 100;
  return mod100 >= 3 && mod100 <= 10 ? few : many;
}

/** "مهمة واحدة" / "مهمتان" / "3 مهام" / "11 مهمة" */
export function arCount(n, forms) {
  if (n === 1) return forms.oneFull || forms.one;
  if (n === 2) return forms.two;
  return `${n} ${arNoun(n, forms)}`;
}

export const TASK_FORMS = { one: 'مهمة', oneFull: 'مهمة واحدة', two: 'مهمتان', few: 'مهام', many: 'مهمة' };
export const STEP_FORMS = { one: 'خطوة', oneFull: 'خطوة واحدة', two: 'خطوتين', few: 'خطوات', many: 'خطوة' };
export const LIST_FORMS = { one: 'قائمة', oneFull: 'قائمة واحدة', two: 'قائمتان', few: 'قوائم', many: 'قائمة' };
