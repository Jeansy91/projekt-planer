import { useCallback, useRef, useState } from 'react';
import { ChevronDown, LogOut, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getInitials, safeAvatarUrl } from '../utils/avatarUtils';
import { useOutsideClick } from '../hooks/useOutsideClick';

const ITEM_CLASSES = 'w-full text-left px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-3 transition-colors';

// `name` is the visible label, `avatarName` feeds the initials and the picture's alt text.
// Without `onSettings` there is no settings entry.
const AccountMenu = ({ name, avatarName = name, avatarUrl, onSettings, onSignOut, inHeader = false }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setIsOpen(false), []);
  useOutsideClick(ref, close);
  const picture = safeAvatarUrl(avatarUrl);

  return (
    <div className="relative" ref={ref}>
      <button
        data-testid={inHeader ? 'auth-btn' : undefined}
        onClick={() => setIsOpen(prev => !prev)}
        className="h-8 flex items-center gap-1.5 pl-1.5 pr-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-all shadow-sm"
        aria-label={t('a11y.accountMenu')}
        aria-expanded={isOpen}
        aria-haspopup="true"
      >
        {picture ? (
          <img src={picture} alt={avatarName} className="w-6 h-6 rounded-full object-cover" />
        ) : (
          <span className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-800/30 flex items-center justify-center text-xs font-bold text-blue-700 dark:text-blue-300" aria-hidden="true">
            {getInitials(avatarName)}
          </span>
        )}
        <span className={`text-xs font-medium text-slate-600 dark:text-slate-300 hidden sm:inline${inHeader ? ' max-w-[80px] truncate' : ''}`}>{name}</span>
        <ChevronDown size={11} className={`hidden sm:block text-slate-400 dark:text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {isOpen && (
        <div role="menu" className={`absolute right-0 top-full bg-white dark:bg-slate-800 border rounded-xl shadow-xl py-2 min-w-[180px] ${inHeader ? 'mt-2 dark:border-slate-700 z-[100] animate-in fade-in zoom-in-95 duration-150 origin-top-right' : 'mt-1 border-slate-200 dark:border-slate-700 z-50'}`}>
          {onSettings && (
            <button
              role="menuitem"
              onClick={() => { setIsOpen(false); onSettings(); }}
              className={`${ITEM_CLASSES} hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-700 dark:hover:text-blue-300`}
            >
              <Settings size={14} className="text-slate-400 dark:text-slate-500" aria-hidden="true" />
              {t('settings.title')}
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => { setIsOpen(false); onSignOut(); }}
            className={`${ITEM_CLASSES} hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-600${inHeader ? ' dark:hover:text-red-400' : ''}`}
          >
            <LogOut size={14} className="text-slate-400 dark:text-slate-500" aria-hidden="true" />
            {t('auth.signOut')}
          </button>
        </div>
      )}
    </div>
  );
};

export default AccountMenu;
