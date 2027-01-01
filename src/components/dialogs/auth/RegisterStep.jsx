import { Mail, Lock, User, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const INPUT_CLASS = "w-full pl-10 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-300 dark:focus:ring-blue-700";

const RegisterStep = ({ email, setEmail, displayName, setDisplayName, password, setPassword, passwordConfirm, setPasswordConfirm, error, loading, onSubmit, onLogin }) => {
  const { t } = useTranslation();

  return (
    <form onSubmit={onSubmit} className="space-y-4">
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
      <div className="relative">
        <User size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <input
          data-testid="auth-display-name-input"
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder={t('auth.displayNamePlaceholder')}
          aria-label={t('auth.displayNamePlaceholder')}
          className={INPUT_CLASS}
          autoComplete="name"
          required
          autoFocus={!!email}
        />
      </div>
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
          autoComplete="new-password"
          required
        />
      </div>
      <div className="relative">
        <Lock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" aria-hidden="true" />
        <input
          data-testid="auth-password-confirm-input"
          type="password"
          value={passwordConfirm}
          onChange={(e) => setPasswordConfirm(e.target.value)}
          placeholder={t('auth.passwordConfirmPlaceholder')}
          aria-label={t('auth.passwordConfirmPlaceholder')}
          className={INPUT_CLASS}
          autoComplete="new-password"
          required
        />
      </div>
      {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
      <button
        data-testid="auth-register-btn"
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {loading && <Loader2 size={16} className="animate-spin" />}
        {t('auth.register')}
      </button>
      <button type="button" onClick={onLogin} className="w-full text-center text-xs font-medium text-blue-500 hover:text-blue-700 transition-colors">
        {t('auth.haveAccount')}
      </button>
    </form>
  );
};

export default RegisterStep;
