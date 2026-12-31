import { useTranslation } from 'react-i18next';
import { useReminders } from '../../hooks/useReminders';
import ReminderSwitch from './ReminderSwitch';

const HINTS = ['unsupported', 'needsInstall', 'denied'];

const NotificationsSection = () => {
  const { t } = useTranslation();
  const reminders = useReminders();
  if (!reminders) return null;
  const { showBell, setShowBell, push } = reminders;

  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6">
      <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-6">{t('reminders.settings.title')}</h2>
      <div className="space-y-5 max-w-md">
        <ReminderSwitch
          label={t('reminders.settings.bell')}
          description={t('reminders.settings.bellDescription')}
          checked={showBell}
          onChange={setShowBell}
        />
        <ReminderSwitch
          label={t('reminders.settings.push')}
          description={t('reminders.settings.pushDescription')}
          checked={push.status === 'on'}
          disabled={push.status !== 'on' && push.status !== 'off'}
          onChange={(on) => (on ? push.enable() : push.disable())}
        >
          {HINTS.includes(push.status) && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{t(`reminders.settings.${push.status}`)}</p>
          )}
          {push.failed && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{t('reminders.settings.error')}</p>
          )}
        </ReminderSwitch>
      </div>
    </section>
  );
};

export default NotificationsSection;
