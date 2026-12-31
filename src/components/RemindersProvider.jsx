import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { RemindersContext } from '../hooks/useReminders';
import { useReminderItems } from '../hooks/useReminderItems';
import { usePushReminders } from '../hooks/usePushReminders';
import { loadShowBell, saveShowBell } from '../data/reminderSettings';

const RemindersProvider = ({ auth, isCloudAvailable, isCloudAvailabilityChecked, children }) => {
  const { pathname } = useLocation();
  const { i18n } = useTranslation();
  const [showBell, setShowBell] = useState(loadShowBell);
  // Not signed in while a 2FA code is awaited
  const userId = auth.isAuthenticated ? auth.user.id : null;
  const items = useReminderItems({
    userId,
    isCloudAvailable,
    isReady: !auth.loading && (!auth.user || isCloudAvailabilityChecked),
    enabled: showBell,
    pathname,
  });
  const push = usePushReminders({ userId, authReady: !auth.loading && !auth.mfaCheckFailed, language: i18n.language });

  const changeShowBell = (show) => {
    saveShowBell(show);
    setShowBell(show);
  };

  return (
    <RemindersContext.Provider value={{ ...items, showBell, setShowBell: changeShowBell, push }}>
      {children}
    </RemindersContext.Provider>
  );
};

export default RemindersProvider;
