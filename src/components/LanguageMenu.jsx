import { useCallback, useRef, useState } from 'react';
import { Globe, ChevronDown, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOutsideClick } from '../hooks/useOutsideClick';

const LANGUAGES = [
  { code: 'de', label: 'Deutsch' },
  { code: 'en', label: 'English' },
];

// The project header shows a titled, roomier list than the other pages
const LanguageMenu = ({ inHeader = false }) => {
  const { t, i18n } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setIsOpen(false), []);
  useOutsideClick(ref, close);
  const currentLang = LANGUAGES.find(l => i18n.language.startsWith(l.code)) || LANGUAGES[0];

  return (
    <div className="relative" ref={ref}>
      <button
        data-testid={inHeader ? 'language-toggle' : undefined}
        onClick={() => setIsOpen(prev => !prev)}
        className="h-8 flex items-center gap-1.5 px-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-all text-xs font-medium text-slate-600 dark:text-slate-300 shadow-sm"
        aria-label={t('a11y.languageMenu')}
        aria-expanded={isOpen}
        aria-haspopup={inHeader ? 'true' : 'listbox'}
      >
        <Globe size={14} className="text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <span>{currentLang.code.toUpperCase()}</span>
        <ChevronDown size={inHeader ? 12 : 11} className={`hidden sm:block ${inHeader ? 'opacity-50' : 'opacity-40'} transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {isOpen && (inHeader ? (
        <div data-testid="language-menu" role="listbox" aria-label={t('a11y.languageMenu')} className="absolute right-0 top-full mt-2 bg-white dark:bg-slate-800 border dark:border-slate-700 rounded-xl shadow-xl p-3 z-[100] min-w-[180px] animate-in fade-in zoom-in-95 duration-150 origin-top-right">
          <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-3 px-1">{t('language.title')}</div>
          <div className="space-y-1">
            {LANGUAGES.map(lang => (
              <button
                key={lang.code}
                role="option"
                aria-selected={i18n.language.startsWith(lang.code)}
                data-testid={`lang-option-${lang.code}`}
                onClick={() => { i18n.changeLanguage(lang.code); setIsOpen(false); }}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-semibold flex justify-between items-center transition-colors ${
                  i18n.language.startsWith(lang.code)
                    ? 'bg-blue-100 dark:bg-blue-800/30 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className={`w-6 h-4 flex items-center justify-center rounded text-[10px] font-bold ${i18n.language.startsWith(lang.code) ? 'bg-blue-200 dark:bg-blue-700/40 text-blue-700 dark:text-blue-300' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'}`}>{lang.code.toUpperCase()}</span>
                  {lang.label}
                </span>
                {i18n.language.startsWith(lang.code) && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div role="listbox" aria-label={t('a11y.languageMenu')} className="absolute right-0 top-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-1.5 z-50 min-w-[140px]">
          {LANGUAGES.map(lang => (
            <button
              key={lang.code}
              role="option"
              aria-selected={i18n.language.startsWith(lang.code)}
              onClick={() => { i18n.changeLanguage(lang.code); setIsOpen(false); }}
              className={`w-full text-left px-3 py-1.5 rounded-lg text-xs font-medium flex justify-between items-center transition-colors ${i18n.language.startsWith(lang.code) ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
            >
              {lang.label}
              {i18n.language.startsWith(lang.code) && <Check size={12} aria-hidden="true" />}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
};

export default LanguageMenu;
