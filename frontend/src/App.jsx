import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import TodayPage from './pages/TodayPage';
import ProjectsPage from './pages/ProjectsPage';
import TreePage from './pages/TreePage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import Icon from './components/Icon';
import FeedbackHost from './components/FeedbackHost';
import { syncNow } from './sync/syncEngine';
import { ensureDefaultList } from './logic/listLogic';
import { useToday } from './utils/date';
import { TodayContext } from './ui/treeContext';
import { useSwipeTabs } from './ui/useSwipeTabs';

const TABS = [
  { key: 'today', label: 'اليوم', icon: 'sun', Page: TodayPage },
  { key: 'projects', label: 'المشاريع', icon: 'folder', Page: ProjectsPage },
  { key: 'tree', label: 'الشجرة', icon: 'tree', Page: TreePage },
  { key: 'stats', label: 'الإحصائيات', icon: 'chart', Page: StatsPage },
  { key: 'settings', label: 'الإعدادات', icon: 'settings', Page: SettingsPage },
];

// السحب الأفقي يتنقّل بين أول أربعة تبويبات فقط (الإعدادات بالضغط على تبويبها)
const SWIPE_TABS = 4;

export default function App() {
  const [screen, setScreen] = useState('today');
  // الصفحات التي زارها المستخدم تبقى محمّلة (مخفية فقط) فيكون التنقل فورياً
  // وتحتفظ كل صفحة بحالتها (القائمة المفتوحة، الفروع المطوية...).
  const [visited, setVisited] = useState(() => new Set(['today']));
  const scrollPositions = useRef({});
  const activeIndex = TABS.findIndex((t) => t.key === screen);
  // من أي جهة تدخل الصفحة الجديدة (حسب موقع تبويبها)، ومسافة الدخول
  const [enter, setEnter] = useState(null); // { key, x }
  const pagesRef = useRef(null);
  const slotRefs = useRef({});
  // تاريخ اليوم لكل الصفحات: يتغيّر عند منتصف الليل وعند العودة للتطبيق
  const today = useToday();

  // مزامنة صامتة عند فتح التطبيق، وعند العودة إليه أو مغادرته (حتى لا تبقى
  // التغييرات على هذا الجهاز فقط). إذا كنت أوفلاين تفشل بهدوء ولا تعطّل التطبيق.
  useEffect(() => {
    let inFlight = 0;
    let lastRun = 0;

    // المزامنة "الإجبارية" (عند المغادرة) لا تُتخطّى حتى لو كانت أخرى جارية:
    // syncNow تجعلها مزامنة لاحقة ترفع ما عُدّل أثناء الجارية.
    function autoSync(force = false) {
      if (!force && (inFlight > 0 || Date.now() - lastRun < 60_000)) return;
      inFlight++;
      lastRun = Date.now();
      syncNow()
        .catch(() => {
          // لا شيء - التطبيق يعمل محلياً بشكل طبيعي حتى لو فشلت المزامنة
        })
        .finally(() => {
          inFlight--;
        });
    }

    function onVisibility() {
      // عند المغادرة: ندفع التغييرات فوراً؛ عند العودة: نسحب الجديد (بحد أدنى دقيقة)
      autoSync(document.visibilityState === 'hidden');
    }

    // القائمة الافتراضية "عام" قبل أول مزامنة (الأجهزة الجديدة لا تملكها)
    ensureDefaultList()
      .catch(() => {})
      .finally(() => autoSync(true));

    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // كل تبويب يتذكّر موضع التمرير الخاص به
  useLayoutEffect(() => {
    window.scrollTo(0, scrollPositions.current[screen] || 0);
  }, [screen]);

  function go(key, { swipe = false } = {}) {
    if (key === screen) {
      // الضغط على التبويب الحالي يعيد للأعلى (سلوك مألوف في تطبيقات الهاتف)
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const delta = TABS.findIndex((t) => t.key === key) - activeIndex;
    // التبويب التالي على اليسار في RTL: الصفحة تدخل من جهته
    const rtl = document.documentElement.dir !== 'ltr';
    const fromStart = (delta > 0) !== rtl; // تدخل من اليمين
    const distance = swipe ? Math.round(window.innerWidth * 0.3) : 36;
    setEnter({ key, x: fromStart ? distance : -distance });
    scrollPositions.current[screen] = window.scrollY;
    setVisited((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    setScreen(key);
  }

  useSwipeTabs(pagesRef, {
    enabled: () => activeIndex >= 0 && activeIndex < SWIPE_TABS,
    canGo: (delta) => {
      const next = activeIndex + delta;
      return next >= 0 && next < SWIPE_TABS;
    },
    go: (delta, how) => {
      const next = TABS[activeIndex + delta];
      if (next) go(next.key, how);
    },
    activeEl: () => slotRefs.current[screen] || null,
  });

  return (
    <TodayContext.Provider value={today}>
      <div className="statusbar-scrim" aria-hidden="true" />

      <div className="pages" ref={pagesRef}>
        {TABS.filter((t) => visited.has(t.key)).map(({ key, Page }) => {
          const entering = enter && enter.key === key && screen === key;
          return (
            <div
              key={key}
              ref={(el) => {
                slotRefs.current[key] = el;
              }}
              className={`page-slot${entering ? ' is-entering-side' : ''}`}
              style={entering ? { '--enter-x': `${enter.x}px` } : undefined}
              hidden={screen !== key}
            >
              <Page active={screen === key} />
            </div>
          );
        })}
      </div>

      <nav className="tabbar" aria-label="التنقل الرئيسي">
        <div className="tabbar-inner" style={{ '--i': activeIndex, '--n': TABS.length }}>
          <span className="tabbar-indicator" aria-hidden="true" />
          {TABS.map((tab) => {
            const active = tab.key === screen;
            return (
              <button
                key={tab.key}
                type="button"
                className={`tab ${active ? 'is-active' : ''}`}
                onClick={() => go(tab.key)}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tab-icon">
                  <Icon name={active && tab.icon === 'sun' ? 'sun-filled' : tab.icon} size={22} />
                </span>
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      <FeedbackHost />
    </TodayContext.Provider>
  );
}
