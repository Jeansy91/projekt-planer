// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import AuthModal from './AuthModal';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

afterEach(cleanup);

const ok = (extra) => vi.fn(async () => ({ error: null, ...extra }));
const refused = (code, message) => vi.fn(async () => ({ error: { code, message } }));

const setup = async (overrides = {}) => {
  const props = {
    show: true,
    user: null,
    onClose: vi.fn(),
    onSignIn: ok(),
    onVerifyCode: ok(),
    onSignUp: ok({ confirmationSent: true }),
    onResetPassword: ok(),
    onSignOut: vi.fn(),
    ...overrides,
  };
  let view;
  await act(async () => { view = render(<AuthModal {...props} />); });
  return { ...props, rerender: view.rerender };
};

const click = async (element) => { await act(async () => { fireEvent.click(element); }); };
const button = (name) => screen.queryByRole('button', { name });
const type = (testId, value) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const codeInput = () => screen.queryByTestId('auth-code-input');

const logIn = async () => {
  type('auth-email-input', ' a@b.de ');
  type('auth-password-input', 'secret1');
  await click(screen.getByTestId('auth-login-btn'));
};

describe('AuthModal sign-in', () => {
  it('should ask for address and password at once, without looking up the address', async () => {
    const props = await setup();
    await logIn();
    expect(props.onSignIn).toHaveBeenCalledWith('a@b.de', 'secret1');
    expect(props.onClose).toHaveBeenCalled();
  });

  it.each([
    ['invalid_credentials', 'auth.invalidCredentials'],
    ['email_not_confirmed', 'auth.emailNotConfirmed'],
    ['rate_limited', 'auth.rateLimited'],
    ['network', 'auth.network'],
    ['internal', 'auth.actionFailed'],
  ])('should say why %s was refused', async (code, text) => {
    const props = await setup({ onSignIn: refused(code) });
    await logIn();
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('should show the address the server is set up for', async () => {
    await setup({ onSignIn: refused('invalid_origin', 'Open the app at https://a.de') });
    await logIn();
    expect(screen.getByRole('alert').textContent).toBe('Open the app at https://a.de');
  });
});

describe('AuthModal 2FA step', () => {
  const toCode = async (overrides) => {
    const props = await setup({ onSignIn: ok({ mfaRequired: true }), ...overrides });
    await logIn();
    return props;
  };

  it('should ask for the code and close once it is right', async () => {
    const props = await toCode();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.change(codeInput(), { target: { value: '12x34567' } });
    expect(codeInput().value).toBe('123456');
    await click(button('settings.security.verify'));
    expect(props.onVerifyCode).toHaveBeenCalledWith('123456');
    expect(props.onClose).toHaveBeenCalled();
  });

  it.each([
    ['invalid_code', 'auth.invalidCode'],
    ['code_used', 'auth.codeUsed'],
    ['locked', 'auth.accountLocked'],
  ])('should keep asking after %s', async (code, text) => {
    const props = await toCode({ onVerifyCode: refused(code) });
    fireEvent.change(codeInput(), { target: { value: '123456' } });
    await click(button('settings.security.verify'));
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(codeInput().value).toBe('123456');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('should start over when the step has expired', async () => {
    await toCode({ onVerifyCode: refused('challenge_expired') });
    fireEvent.change(codeInput(), { target: { value: '123456' } });
    await click(button('settings.security.verify'));
    expect(codeInput()).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('auth.challengeExpired');
    expect(screen.getByTestId('auth-password-input').value).toBe('');
  });

  it('should allow going back without the code', async () => {
    const props = await toCode();
    await click(button('auth.back'));
    expect(codeInput()).toBeNull();
    expect(screen.getByTestId('auth-password-input').value).toBe('');
    expect(props.onVerifyCode).not.toHaveBeenCalled();
  });

  it('should keep the typed code when the dialog is handed new props', async () => {
    const { rerender, ...props } = await toCode();
    fireEvent.change(codeInput(), { target: { value: '123' } });
    await act(async () => { rerender(<AuthModal {...props} />); });
    expect(codeInput().value).toBe('123');
  });
});

describe('AuthModal registration and reset', () => {
  const register = async (overrides, confirm = 'secret1') => {
    const props = await setup(overrides);
    await click(screen.getByTestId('auth-create-account-btn'));
    type('auth-email-input', 'a@b.de');
    type('auth-display-name-input', 'Anna');
    type('auth-password-input', 'secret1');
    type('auth-password-confirm-input', confirm);
    await click(screen.getByTestId('auth-register-btn'));
    return props;
  };

  it('should tell to check the mails', async () => {
    const props = await register();
    expect(props.onSignUp).toHaveBeenCalledWith('a@b.de', 'secret1', 'Anna');
    expect(screen.queryByText('auth.confirmationSent')).not.toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('should close when no confirmation is needed', async () => {
    const props = await register({ onSignUp: ok() });
    expect(props.onClose).toHaveBeenCalled();
  });

  it('should not register with two different passwords', async () => {
    const props = await register({}, 'secret2');
    expect(props.onSignUp).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('auth.passwordMismatch');
  });

  it.each([
    ['signup_disabled', 'auth.signupDisabled'],
    ['user_exists', 'auth.userExists'],
  ])('should say why %s was refused', async (code, text) => {
    await register({ onSignUp: refused(code) });
    expect(screen.getByRole('alert').textContent).toBe(text);
  });

  it('should open the registration for the invited address', async () => {
    const props = await setup({ initialEmail: 'new@b.de' });
    expect(screen.getByTestId('auth-display-name-input')).toBeTruthy();
    expect(screen.getByTestId('auth-email-input').value).toBe('new@b.de');
    await click(button('auth.haveAccount'));
    expect(screen.getByTestId('auth-email-input').value).toBe('new@b.de');
    expect(props.onSignUp).not.toHaveBeenCalled();
  });

  it('should send a reset link and not say whether the account exists', async () => {
    const props = await setup();
    await click(button('auth.forgotPassword'));
    type('auth-email-input', 'a@b.de');
    await click(button('auth.sendResetLink'));
    expect(props.onResetPassword).toHaveBeenCalledWith('a@b.de');
    expect(screen.queryByText('auth.resetSentIfKnown')).not.toBeNull();
  });
});

describe('AuthModal visibility', () => {
  it('should show nothing unless asked to', async () => {
    await setup({ show: false });
    expect(screen.queryByTestId('auth-modal')).toBeNull();
  });

  it('should show the account of a signed-in user', async () => {
    await setup({ user: { id: 'u1', email: 'a@b.de' }, profile: {} });
    expect(screen.queryByTestId('auth-password-input')).toBeNull();
    expect(button('a11y.close')).not.toBeNull();
  });
});
