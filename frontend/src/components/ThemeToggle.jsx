import Icon from './Icon';
import { useTheme, toggleTheme } from '../ui/theme';

/**
 * زر التبديل بين الوضع النهاري والليلي (يظهر في ترويسة كل صفحة). اللون الجديد
 * ينتشر من الزر نفسه كدائرة تتّسع.
 */
export default function ThemeToggle() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const label = isDark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي';

  function onClick(e) {
    const r = e.currentTarget.getBoundingClientRect();
    toggleTheme({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }

  return (
    <button
      type="button"
      className={`icon-btn theme-toggle ${isDark ? 'is-dark' : ''}`}
      onClick={onClick}
      title={label}
      aria-label={label}
    >
      <span className="theme-toggle-icon is-sun">
        <Icon name="sun" size={20} />
      </span>
      <span className="theme-toggle-icon is-moon">
        <Icon name="moon" size={20} />
      </span>
    </button>
  );
}
