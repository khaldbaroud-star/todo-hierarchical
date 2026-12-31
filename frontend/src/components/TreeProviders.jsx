import { useMemo } from 'react';
import { buildTaskIndex } from '../logic/treeModel';
import { TaskIndexContext, TreeOptionsContext } from '../ui/treeContext';

/**
 * يوفّر فهرس المهام لكل عقد الشجرة. تمرير index جاهز (مبني في الصفحة عبر
 * useMemo) يتجنّب بناءه مرتين؛ وإلا يُبنى هنا من tasks.
 */
export function TaskIndexProvider({ index, tasks, children }) {
  const built = useMemo(() => (index ? null : buildTaskIndex(tasks)), [index, tasks]);
  return <TaskIndexContext.Provider value={index || built}>{children}</TaskIndexContext.Provider>;
}

/**
 * خيارات عرض الشجرة: إخفاء المنجز، وإشارة "فتح الكل / طي الكل"،
 * وopenRoots لفتح المشاريع الجذرية افتراضياً (شاشة اليوم: خطوات اليوم ظاهرة).
 */
export function TreeOptionsProvider({ hideDone = false, expandSignal = 0, expandAll = false, openRoots = false, children }) {
  const value = useMemo(
    () => ({ hideDone, expandSignal, expandAll, openRoots }),
    [hideDone, expandSignal, expandAll, openRoots]
  );
  return <TreeOptionsContext.Provider value={value}>{children}</TreeOptionsContext.Provider>;
}
