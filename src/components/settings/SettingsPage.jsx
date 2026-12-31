import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import ThemeToggle from '../ThemeToggle';
import LanguageMenu from '../LanguageMenu';
import AccountMenu from '../AccountMenu';
import NotificationBell from '../NotificationBell';
import AccountSection from './AccountSection';

import NotificationsSection from './NotificationsSection';
import SecuritySection from './SecuritySection';

const SettingsPage = ({
  user,
  profile,
  theme,
  onThemeChange,

  onUpdateProfile,
  onUploadAvatar,
  onRemoveAvatar,
  onUpdatePassword,
  onUpdateEmail,
  onDeleteAccount,
  onGetMfaFactors,
  onEnrollMfa,
  onVerifyMfa,
  onUnenrollMfa,
  onVerifyPassword,
  onSignOut,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const displayName = profile?.display_name || user?.email?.split('@')[0] || '';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 font-sans text-slate-900 dark:text-slate-100">
      <nav className="sticky top-0 z-50 bg-white/80 dark:bg-slate-800/80 backdrop-blur-lg border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex justify-between items-center">
          {/* Left: Back + Title */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => navigate(-1)}
              className="h-8 flex items-center gap-1.5 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-all text-xs font-medium text-slate-600 dark:text-slate-300 shadow-sm"
              aria-label={t('settings.back')}
            >
              <ArrowLeft size={14} className="text-slate-400 dark:text-slate-500" />
            </button>
            <h1 className="text-base font-bold text-slate-800 dark:text-slate-200">{t('settings.title')}</h1>
          </div>

          {/* Right: Theme toggle, Language, Account */}
          <div className="flex items-center gap-1 sm:gap-2">
            <NotificationBell />
            <ThemeToggle theme={theme} onThemeChange={onThemeChange} />
            <LanguageMenu />
            <AccountMenu
              name={displayName}
              avatarUrl={profile?.avatar_url}
              onSignOut={() => { onSignOut(); navigate('/'); }}
            />
          </div>
        </div>
      </nav>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
        <AccountSection
          user={user}
          profile={profile}
          onUpdateProfile={onUpdateProfile}
          onUploadAvatar={onUploadAvatar}
          onRemoveAvatar={onRemoveAvatar}
        />
        <NotificationsSection />
        <SecuritySection
          user={user}
          onUpdateEmail={onUpdateEmail}
          onUpdatePassword={onUpdatePassword}
          onDeleteAccount={onDeleteAccount}
          onGetMfaFactors={onGetMfaFactors}
          onEnrollMfa={onEnrollMfa}
          onVerifyMfa={onVerifyMfa}
          onUnenrollMfa={onUnenrollMfa}
          onVerifyPassword={onVerifyPassword}
          onSignOut={onSignOut}
        />
      </div>
    </div>
  );
};

export default SettingsPage;
