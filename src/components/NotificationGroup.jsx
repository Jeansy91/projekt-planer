import { CalendarClock, CalendarDays, CircleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import NotificationEntry from './NotificationEntry';

const STYLES = {
  overdue: { icon: CircleAlert, text: 'text-rose-700 dark:text-rose-300', tint: 'bg-rose-100 dark:bg-rose-500/15' },
  today: { icon: CalendarClock, text: 'text-blue-700 dark:text-blue-300', tint: 'bg-blue-100 dark:bg-blue-500/15' },
  tomorrow: { icon: CalendarDays, text: 'text-amber-800 dark:text-amber-300', tint: 'bg-amber-100 dark:bg-amber-500/15' },
};

/** `total` counts all entries of the group, also those cut off by the limit of the panel. */
const NotificationGroup = ({ id, entries, total, onClose }) => {
  const { t } = useTranslation();
  const { icon: Icon, text, tint } = STYLES[id];

  return (
    <section aria-label={t(`reminders.groups.${id}`)}>
      <div className={`flex items-center gap-2 mb-2 px-1 ${text}`}>
        <span className={`flex items-center justify-center w-6 h-6 rounded-lg ${tint}`}>
          <Icon size={14} aria-hidden="true" />
        </span>
        <h3 className="text-sm font-semibold">{t(`reminders.groups.${id}`)}</h3>
        <span data-testid="notification-group-count" className="ml-auto text-xs font-semibold text-slate-600 dark:text-slate-400">{total}</span>
      </div>
      <ul className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 divide-y divide-slate-100 dark:divide-slate-700">
        {entries.map(entry => <NotificationEntry key={entry.key} entry={entry} isOverdue={id === 'overdue'} onClose={onClose} />)}
      </ul>
    </section>
  );
};

export default NotificationGroup;
