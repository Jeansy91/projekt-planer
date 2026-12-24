import { Sun, Moon, Monitor } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const NEXT_THEME = { light: 'dark', dark: 'system', system: 'light' };

const ThemeToggle = ({ theme, onThemeChange, inHeader = false }) => {
  const { t } = useTranslation();

  return (
    <button
      onClick={() => onThemeChange(NEXT_THEME[theme] ?? 'light')}
      className={`h-8 flex items-center gap-1.5 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-all text-xs font-medium text-slate-600 dark:text-slate-300 shadow-sm${inHeader ? ' shrink-0' : ''}`}
      aria-label={t('settings.display.theme')}
      title={inHeader ? t('settings.display.theme') : undefined}
    >
      {theme === 'light' ? <Sun size={14} className="text-amber-500" /> : theme === 'dark' ? <Moon size={14} className="text-blue-400" /> : <Monitor size={14} className="text-slate-400 dark:text-slate-500" />}
    </button>
  );
};

export default ThemeToggle;
