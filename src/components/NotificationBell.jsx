import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOutsideClick } from '../hooks/useOutsideClick';
import { useReminders } from '../hooks/useReminders';
import { dueLabel } from '../utils/dueLabel';
import { dateLocale } from '../utils/dateUtils';

const MAX_ENTRIES = 20;

const NotificationBell = ({ inHeader = false }) => {
  const { t, i18n } = useTranslation();
  const reminders = useReminders();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef(null);
  const buttonRef = useRef(null);
  const close = useCallback(() => setIsOpen(false), []);
  useOutsideClick(ref, close);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      setIsOpen(false);
      buttonRef.current.focus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  if (!reminders?.showBell) return null;

  const { groups, loadFailed, reload } = reminders;
  const count = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const locale = dateLocale(i18n.language);
  let remaining = MAX_ENTRIES;
  const shownGroups = groups
    .map(group => {
      const entries = group.entries.slice(0, remaining);
      remaining -= entries.length;
      return { ...group, entries };
    })
    .filter(group => group.entries.length > 0);

  const toggle = () => {
    if (!isOpen) reload();
    setIsOpen(!isOpen);
  };

  return (
    <div className={`relative${inHeader ? ' shrink-0' : ''}`} ref={ref}>
      <button
        type="button"
        ref={buttonRef}
        data-testid="notification-bell"
        onClick={toggle}
        className="relative h-8 flex items-center px-2 sm:px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-all shadow-sm"
        aria-label={t('reminders.label', { count })}
        title={t('reminders.title')}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
      >
        <Bell size={14} className="text-slate-400 dark:text-slate-500" aria-hidden="true" />
        {count > 0 && (
          <span data-testid="notification-badge" aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] leading-none font-bold">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {isOpen && (
        // Fixed on phones: the panel spans the screen wherever the bell is
        <div data-testid="notification-panel" role="dialog" aria-label={t('reminders.title')} className="fixed inset-x-2 mt-2 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-80 max-h-[min(28rem,70vh)] flex flex-col bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl z-[100] text-left font-normal">
          <div className="overflow-y-auto overscroll-contain p-2">
            {loadFailed && (
              <p role="status" className="mx-1 mb-2 px-2 py-1 rounded-lg text-xs bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200">{t('reminders.loadError')}</p>
            )}
            {count === 0 && (
              <p data-testid="notification-empty" className="px-2 py-3 text-xs text-slate-600 dark:text-slate-400">{t('reminders.empty')}</p>
            )}
            {shownGroups.map(group => (
              <section key={group.id} aria-label={t(`reminders.groups.${group.id}`)} className="mb-2 last:mb-0">
                <h2 className={`px-2 py-1 text-[10px] font-bold uppercase tracking-widest ${group.id === 'overdue' ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>{t(`reminders.groups.${group.id}`)}</h2>
                <ul>
                  {group.entries.map(entry => (
                    <li key={entry.key}>
                      <Link
                        to={entry.projectId ? `/project/${entry.projectId}` : '/tasks'}
                        onClick={close}
                        data-testid="notification-entry"
                        className="block px-2 py-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30"
                      >
                        <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 break-words">{entry.title}</span>
                        <span className="flex justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">{entry.projectName ?? t('myTasks.personal')}</span>
                          {group.id === 'overdue' && <span className="shrink-0">{dueLabel(entry.date, { t, locale })}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <Link to="/tasks" onClick={close} data-testid="notification-show-all" className="shrink-0 border-t border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-b-xl">
            {t('reminders.showAll')}
          </Link>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
