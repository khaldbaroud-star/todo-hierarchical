import { createContext, useContext } from 'react';
import { todayStr } from '../utils/date';

/**
 * سياقات مشتركة لشجرة المهام:
 * - TaskIndexContext: فهرس المهام المبني مرة واحدة لكل تغيير (أبناء، تقدّم، مسارات).
 * - TreeOptionsContext: خيارات العرض (إخفاء المنجز، إشارة "فتح/طي الكل").
 * المزوّدات (Providers) في components/TreeProviders.jsx.
 */

export const TaskIndexContext = createContext(null);
export const TreeOptionsContext = createContext({
  hideDone: false,
  expandSignal: 0,
  expandAll: false,
  openRoots: false,
});

export function useTaskIndex() {
  const index = useContext(TaskIndexContext);
  if (!index) throw new Error('useTaskIndex must be used inside TaskIndexProvider');
  return index;
}

export function useTreeOptions() {
  return useContext(TreeOptionsContext);
}

/**
 * تاريخ اليوم المحلي المشترك لكل الصفحات (App يحدّثه عند منتصف الليل وعند
 * العودة للتطبيق). بدونه كانت شارات "غداً" و"ضائعة منذ…" في صفحتي الشجرة
 * والمشاريع تبقى على تاريخ الأمس حتى يتغيّر شيء في البيانات.
 */
export const TodayContext = createContext(null);

export function useTodayStr() {
  return useContext(TodayContext) || todayStr();
}
