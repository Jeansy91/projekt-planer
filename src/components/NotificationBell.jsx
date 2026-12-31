import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOutsideClick } from '../hooks/useOutsideClick';
import { useReminders } from '../hooks/useReminders';
import NotificationPanel from './NotificationPanel';

const NotificationBell = ({ inHeader = false }) => {
  const { t } = useTranslation();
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
      {isOpen && <NotificationPanel groups={groups} count={count} loadFailed={loadFailed} onClose={close} />}
    </div>
  );
};

export default NotificationBell;
