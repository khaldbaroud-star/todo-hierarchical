import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import TodayPage from './pages/TodayPage';
import ProjectsPage from './pages/ProjectsPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import Icon from './components/Icon';
import FeedbackHost from './components/FeedbackHost';
import { syncNow } from './sync/syncEngine';

const TABS = [
  { key: 'today', label: 'اليوم', icon: 'sun', Page: TodayPage },
  { key: 'projects', label: 'المشاريع', icon: 'folder', Page: ProjectsPage },
  { key: 'stats', label: 'الإحصائيات', icon: 'chart', Page: StatsPage },
  { key: 'settings', label: 'الإعدادات', icon: 'settings', Page: SettingsPage },
];

export default function App() {
  const [screen, setScreen] = useState('today');
  // الصفحات التي زارها المستخدم تبقى محمّلة (مخفية فقط) فيكون التنقل فورياً
  // وتحتفظ كل صفحة بحالتها (القائمة المفتوحة، الفروع المطوية...).
  const [visited, setVisited] = useState(() => new Set(['today']));
  const scrollPositions = useRef({});
  const activeIndex = TABS.findIndex((t) => t.key === screen);

  // مزامنة صامتة عند فتح التطبيق - إذا كنت أوفلاين تفشل بهدوء ولا تعطّل التطبيق
  useEffect(() => {
    syncNow().catch(() => {
      // لا شيء - التطبيق يعمل محلياً بشكل طبيعي حتى لو فشلت المزامنة
    });
  }, []);

  // كل تبويب يتذكّر موضع التمرير الخاص به
  useLayoutEffect(() => {
    window.scrollTo(0, scrollPositions.current[screen] || 0);
  }, [screen]);

  function go(key) {
    if (key === screen) {
      // الضغط على التبويب الحالي يعيد للأعلى (سلوك مألوف في تطبيقات الهاتف)
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    scrollPositions.current[screen] = window.scrollY;
    setVisited((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    setScreen(key);
  }

  return (
    <>
      <div className="statusbar-scrim" aria-hidden="true" />

      {TABS.filter((t) => visited.has(t.key)).map(({ key, Page }) => (
        <div key={key} className="page-slot" hidden={screen !== key}>
          <Page />
        </div>
      ))}

      <nav className="tabbar" aria-label="التنقل الرئيسي">
        <div className="tabbar-inner" style={{ '--i': activeIndex }}>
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
    </>
  );
}
