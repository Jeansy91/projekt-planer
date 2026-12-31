import { Link } from 'react-router-dom';
import { Home, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getWeekNumber } from '../../utils/dateUtils';
import NotificationBell from '../NotificationBell';

const MODES = ['due', 'project'];

const MyTasksHeader = ({ query, onQueryChange, grouping, onGroupingChange, today, locale }) => {
  const { t } = useTranslation();
  const date = today.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex items-center gap-3">
        <Link to="/" aria-label={t('a11y.home')} title={t('a11y.home')} className="h-9 w-9 flex items-center justify-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg shadow-sm hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30">
          <Home size={15} className="text-slate-500 dark:text-slate-400" aria-hidden="true" />
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{t('myTasks.title')}</h1>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">{date}, {t('calendar.calendarWeek')} {getWeekNumber(today)}</p>
      <div className="flex flex-wrap items-center gap-2 md:ml-auto w-full md:w-auto">
        <div className="relative flex-1 min-w-40 md:flex-none">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            data-testid="my-tasks-search"
            aria-label={t('myTasks.search')}
            placeholder={t('myTasks.searchPlaceholder')}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            className="h-10 w-full md:w-48 pl-9 pr-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm outline-none focus:ring-2 focus:ring-blue-400"
          />
        </div>
        <div role="group" aria-label={t('myTasks.grouping.label')} className="flex gap-1 p-1 rounded-xl bg-slate-200 dark:bg-slate-700">
          {MODES.map(mode => (
            <button
              key={mode}
              type="button"
              data-testid={`grouping-${mode}`}
              aria-pressed={grouping === mode}
              onClick={() => onGroupingChange(mode)}
              className="h-8 px-3 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 aria-pressed:bg-white dark:aria-pressed:bg-slate-900 aria-pressed:shadow-sm"
            >
              {t(`myTasks.grouping.${mode}`)}
            </button>
          ))}
        </div>
        <NotificationBell />
      </div>
    </header>
  );
};

export default MyTasksHeader;
