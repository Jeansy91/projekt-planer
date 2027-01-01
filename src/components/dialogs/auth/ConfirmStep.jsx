import { Lock, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const INPUT_CLASS = "w-full pl-10 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-300 dark:focus:ring-blue-700";

// The password that goes with a link; without `onForgotPassword` no such button
const ConfirmStep = ({ password, setPassword, error, loading, onSubmit, onForgotPassword, description = 'auth.confirmEmailDesc' }) => {
  const { t } = useTranslation();

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="text-sm text-slate-500 dark:text-slate-400">{t(description)}</div>
      <div className="relative">
        <Lock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <input
          data-testid="auth-password-input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('auth.passwordPlaceholder')}
          aria-label={t('auth.passwordPlaceholder')}
          className={INPUT_CLASS}
          autoComplete="current-password"
          required
          autoFocus
        />
      </div>
      {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
      <button
        data-testid="auth-confirm-btn"
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {loading && <Loader2 size={16} className="animate-spin" />}
        {t('auth.confirmEmailButton')}
      </button>
      {onForgotPassword && (
        <button
          type="button"
          onClick={onForgotPassword}
          className="w-full text-center text-xs text-slate-400 hover:text-blue-500 transition-colors"
        >
          {t('auth.forgotPassword')}
        </button>
      )}
    </form>
  );
};

export default ConfirmStep;
