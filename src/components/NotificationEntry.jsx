import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { dueLabel } from '../utils/dueLabel';
import { dateLocale } from '../utils/dateUtils';

const NotificationEntry = ({ entry, isOverdue, onClose }) => {
  const { t, i18n } = useTranslation();
  const origin = entry.projectName ?? t('myTasks.personal');

  return (
    <li>
      <Link
        to={entry.projectId ? `/project/${entry.projectId}` : '/tasks'}
        onClick={onClose}
        data-testid="notification-entry"
        className="flex items-center gap-2 min-h-11 pl-3 pr-2 py-2.5 outline-none hover:bg-slate-50 dark:hover:bg-slate-700/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 [li:first-child>&]:rounded-t-[11px] [li:last-child>&]:rounded-b-[11px] transition-colors"
      >
        <span className="flex-1 min-w-0">
          <span className="line-clamp-2 break-words text-sm font-semibold text-slate-800 dark:text-slate-100">{entry.title}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{entry.taskTitle ? `${entry.taskTitle} · ${origin}` : origin}</span>
        </span>
        {isOverdue && (
          <span className="shrink-0 px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-500/15 text-xs font-medium text-rose-700 dark:text-rose-300">
            {dueLabel(entry.date, { t, locale: dateLocale(i18n.language) })}
          </span>
        )}
        <ChevronRight size={16} className="shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
      </Link>
    </li>
  );
};

export default NotificationEntry;
