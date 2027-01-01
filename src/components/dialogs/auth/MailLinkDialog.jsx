// What the links of the mails open: a new password, the confirmation of an
// address, or the notice for a link of an earlier version. Opening a link
// changes nothing, so mail scanners do not use it up: only a click does.
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Cloud, KeyRound, X, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ModalShell from '../ModalShell';
import NewPasswordStep from './NewPasswordStep';
import Notice from './Notice';
import { confirmEmail, resetPassword } from '../../../data/authClient';
import { authErrorMessage } from '../../../utils/authErrorMessage';

const LINK = /^#(?:(reset|confirm)=([\w-]+)|(link-expired))$/;

const linkOf = (hash) => {
  const match = LINK.exec(hash);
  return match && { kind: match[1] ?? match[3], token: match[2] };
};

const LinkContent = ({ kind, token, onSignIn, onClose }) => {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  // null until the server asks for it
  const [code, setCode] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const send = async (action) => {
    setLoading(true);
    setError(null);
    const refusal = await action();
    setLoading(false);
    if (!refusal) setDone(true);
    else if (refusal.code === 'code_required') setCode('');
    else setError(authErrorMessage(refusal, t));
  };

  const handleReset = (e) => {
    e.preventDefault();
    if (!password) return;
    if (password !== passwordConfirm) { setError(t('auth.passwordMismatch')); return; }
    if (password.length < 6) { setError(t('auth.passwordTooShort')); return; }
    send(() => resetPassword(token, password, code));
  };

  if (kind === 'link-expired') return <Notice text={t('auth.linkExpired')} onClose={onClose} />;
  if (done) {
    return <Notice text={t(kind === 'reset' ? 'auth.passwordChanged' : 'auth.emailConfirmed')}
      onClose={onSignIn} closeLabel={t('auth.login')} />;
  }
  if (kind === 'reset') {
    return <NewPasswordStep password={password} setPassword={setPassword} passwordConfirm={passwordConfirm}
      setPasswordConfirm={setPasswordConfirm} code={code} setCode={setCode} error={error} loading={loading} onSubmit={handleReset} />;
  }
  return (
    <div className="space-y-4">
      <div className="text-sm text-slate-500 dark:text-slate-400">{t('auth.confirmEmailDesc')}</div>
      {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
      <button
        data-testid="auth-confirm-btn"
        type="button"
        onClick={() => send(() => confirmEmail(token))}
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {loading && <Loader2 size={16} className="animate-spin" />}
        {t('auth.confirmEmailButton')}
      </button>
    </div>
  );
};

const TITLES = { reset: 'auth.setNewPassword', confirm: 'auth.confirmEmailTitle', 'link-expired': 'auth.login' };

const MailLinkDialog = ({ onSignIn }) => {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const link = linkOf(location.hash);
  if (!link) return null;

  const close = () => navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  const signIn = () => {
    close();
    onSignIn();
  };

  return (
    <ModalShell layer="account" data-testid="mail-link-dialog">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-800/30 flex items-center justify-center shrink-0">
              {link.kind === 'reset' ? <KeyRound size={18} className="text-blue-600 dark:text-blue-400" />
                : <Cloud size={18} className="text-blue-600 dark:text-blue-400" />}
            </div>
            <h3 className="font-bold text-base text-slate-800 dark:text-slate-100">{t(TITLES[link.kind])}</h3>
          </div>
          <button onClick={close} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-slate-400 hover:text-slate-600 dark:hover:text-slate-300" aria-label={t('a11y.close')}><X size={16} aria-hidden="true" /></button>
        </div>
        <div className="p-6">
          {/* Keyed: another link starts over */}
          <LinkContent key={location.hash} {...link} onSignIn={signIn} onClose={close} />
        </div>
      </div>
    </ModalShell>
  );
};

export default MailLinkDialog;
