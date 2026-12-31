import { Link } from 'react-router-dom';
import { ArrowRight, CalendarCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import NotificationGroup from './NotificationGroup';

const MAX_ENTRIES = 20;

const NotificationPanel = ({ groups, count, loadFailed, onClose }) => {
  const { t } = useTranslation();
  let remaining = MAX_ENTRIES;
  const shownGroups = groups
    .map(group => {
      const entries = group.entries.slice(0, remaining);
      remaining -= entries.length;
      return { id: group.id, entries, total: group.entries.length };
    })
    .filter(group => group.entries.length > 0);

  return (
    // Fixed on phones: the panel spans the screen wherever the bell is
    <div data-testid="notification-panel" role="dialog" aria-label={t('reminders.title')} className="fixed inset-x-2 mt-2 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-[22rem] max-h-[min(34rem,calc(100dvh-13rem))] flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl shadow-slate-900/15 dark:shadow-black/50 z-[100] text-left font-normal">
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">{t('reminders.title')}</h2>
        {count > 0 && (
          <span aria-hidden="true" className="min-w-6 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-center text-xs font-semibold text-slate-700 dark:text-slate-200">{count}</span>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-3 space-y-4">
        {loadFailed && (
          <p role="status" className="px-3 py-2 rounded-xl text-xs bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200">{t('reminders.loadError')}</p>
        )}
        {count === 0 && (
          <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
            <span className="flex items-center justify-center w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <CalendarCheck size={22} aria-hidden="true" />
            </span>
            <p data-testid="notification-empty" className="text-sm text-slate-600 dark:text-slate-400">{t('reminders.empty')}</p>
          </div>
        )}
        {shownGroups.map(group => <NotificationGroup key={group.id} {...group} onClose={onClose} />)}
      </div>
      <div className="shrink-0 p-2 bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700">
        <Link to="/tasks" onClick={onClose} data-testid="notification-show-all" className="flex items-center justify-center gap-1.5 w-full h-11 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors">
          {t('reminders.showAll')}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
};

export default NotificationPanel;
