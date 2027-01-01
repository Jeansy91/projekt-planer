import { Mail, ArrowLeft, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const INPUT_CLASS = "w-full pl-10 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-300 dark:focus:ring-blue-700";

const ResetPasswordStep = ({ email, setEmail, error, loading, sent, onSubmit, onBack, onClose }) => {
  const { t } = useTranslation();

  if (sent) {
    return (
      <div className="text-center space-y-3 py-4">
        <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-800/30 flex items-center justify-center mx-auto">
          <Mail size={24} className="text-emerald-600 dark:text-emerald-400" />
        </div>
        <div className="font-semibold text-slate-700 dark:text-slate-200">{t('auth.resetLinkSent')}</div>
        <div className="text-sm text-slate-500 dark:text-slate-400">{t('auth.resetSentIfKnown', { email })}</div>
        <button onClick={onClose} className="text-sm text-blue-500 hover:text-blue-700 font-medium">
          {t('auth.close')}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
        <ArrowLeft size={12} /> {t('auth.back')}
      </button>
      <div className="text-sm text-slate-500 dark:text-slate-400">{t('auth.resetPasswordDesc')}</div>
      <div className="relative">
        <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <input
          data-testid="auth-email-input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('auth.emailPlaceholder')}
          aria-label={t('auth.emailPlaceholder')}
          className={INPUT_CLASS}
          autoComplete="email"
          required
          autoFocus={!email}
        />
      </div>
      {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
      <button
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {loading && <Loader2 size={16} className="animate-spin" />}
        {t('auth.sendResetLink')}
      </button>
    </form>
  );
};

export default ResetPasswordStep;
