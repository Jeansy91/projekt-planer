import { useState, useEffect } from 'react';
import { X, Cloud, KeyRound, Shield } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import LoginStep from './LoginStep';
import RegisterStep from './RegisterStep';
import ResetPasswordStep from './ResetPasswordStep';
import MfaStep from './MfaStep';
import Notice from './Notice';
import ProfileView from './ProfileView';
import ModalShell from '../ModalShell';
import { authErrorMessage } from '../../../utils/authErrorMessage';

const AuthModal = ({ show, onClose, user, profile, initialEmail, onSignIn, onVerifyCode, onSignUp, onSignOut, onResetPassword, onUpdateProfile }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [mfaCode, setMfaCode] = useState('');

  // An invitation to someone without an account
  useEffect(() => {
    if (!show || !initialEmail || user) return;
    setEmail(initialEmail);
    setError(null);
    setStep('register');
  }, [show, initialEmail]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!show) return null;

  const resetForm = () => {
    setStep('login');
    setEmail('');
    setPassword('');
    setPasswordConfirm('');
    setDisplayName('');
    setError(null);
    setLoading(false);
    setMfaCode('');
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const goTo = (next) => {
    setPassword('');
    setPasswordConfirm('');
    setMfaCode('');
    setError(null);
    setStep(next);
  };

  // Returns the answer, or null after showing why it was refused
  const submit = async (action) => {
    setLoading(true);
    setError(null);
    const result = await action();
    setLoading(false);
    if (!result.error) return result;
    if (result.error.code === 'challenge_expired') goTo('login');
    setError(authErrorMessage(result.error, t));
    return null;
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    const result = await submit(() => onSignIn(email.trim(), password));
    if (!result) return;
    if (result.mfaRequired) goTo('mfa');
    else handleClose();
  };

  const handleMfaSubmit = async (e) => {
    e.preventDefault();
    if (mfaCode.length !== 6) return;
    if (await submit(() => onVerifyCode(mfaCode))) handleClose();
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim() || !displayName.trim() || !password) return;
    if (password !== passwordConfirm) { setError(t('auth.passwordMismatch')); return; }
    if (password.length < 6) { setError(t('auth.passwordTooShort')); return; }
    const result = await submit(() => onSignUp(email.trim(), password, displayName.trim()));
    if (!result) return;
    if (result.confirmationSent) goTo('confirmSent');
    // Without confirmation mails the new account is signed in, unless it has 2FA
    else handleClose();
  };

  const handleResetRequest = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (await submit(() => onResetPassword(email.trim()))) setStep('resetSent');
  };

  const isResetStep = step === 'resetRequest' || step === 'resetSent';

  const getTitle = () => {
    if (user) return t('auth.account');
    if (step === 'mfa') return t('auth.mfaChallenge');
    if (step === 'register' || step === 'confirmSent') return t('auth.register');
    if (isResetStep) return t('auth.resetPassword');
    return t('auth.login');
  };

  const renderStep = () => {
    if (user) {
      return <ProfileView user={user} profile={profile} onSignOut={onSignOut} onUpdateProfile={onUpdateProfile} />;
    }
    if (step === 'mfa') {
      return <MfaStep mfaCode={mfaCode} setMfaCode={setMfaCode} error={error} loading={loading} onSubmit={handleMfaSubmit} onBack={() => goTo('login')} />;
    }
    if (step === 'login') {
      return <LoginStep email={email} setEmail={setEmail} password={password} setPassword={setPassword} error={error} loading={loading} onSubmit={handleLoginSubmit} onForgotPassword={() => goTo('resetRequest')} onRegister={() => goTo('register')} />;
    }
    if (isResetStep) {
      return <ResetPasswordStep email={email} setEmail={setEmail} error={error} loading={loading} sent={step === 'resetSent'} onSubmit={handleResetRequest} onBack={() => goTo('login')} onClose={handleClose} />;
    }
    if (step === 'confirmSent') {
      return <Notice title={t('auth.checkMail')} text={t('auth.confirmationSent', { email })} onClose={handleClose} />;
    }
    return <RegisterStep email={email} setEmail={setEmail} displayName={displayName} setDisplayName={setDisplayName} password={password} setPassword={setPassword} passwordConfirm={passwordConfirm} setPasswordConfirm={setPasswordConfirm} error={error} loading={loading} onSubmit={handleRegisterSubmit} onLogin={() => goTo('login')} />;
  };

  return (
    <ModalShell layer="account" data-testid="auth-modal">
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200">
        <div className={`px-5 py-4 border-b border-slate-100 dark:border-slate-700 ${isResetStep ? 'bg-amber-50/60 dark:bg-amber-900/20' : 'bg-blue-50/60 dark:bg-blue-900/20'}`}>
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3 min-w-0">
              <div className={`w-9 h-9 rounded-xl ${isResetStep ? 'bg-amber-100 dark:bg-amber-800/30' : 'bg-blue-100 dark:bg-blue-800/30'} flex items-center justify-center shrink-0`}>
                {step === 'mfa' && !user ? <Shield size={18} className="text-blue-600 dark:text-blue-400" />
                  : isResetStep ? <KeyRound size={18} className="text-amber-600 dark:text-amber-400" />
                  : <Cloud size={18} className="text-blue-600 dark:text-blue-400" />}
              </div>
              <h3 className="font-bold text-base text-slate-800 dark:text-slate-100">{getTitle()}</h3>
            </div>
            <button onClick={handleClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors text-slate-400 hover:text-slate-600 dark:hover:text-slate-300" aria-label={t('a11y.close')}><X size={16} aria-hidden="true" /></button>
          </div>
        </div>

        <div className="p-6">
          {renderStep()}
        </div>
      </div>
    </ModalShell>
  );
};

export default AuthModal;
