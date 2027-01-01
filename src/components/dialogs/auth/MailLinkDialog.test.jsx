// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import MailLinkDialog from './MailLinkDialog';

const client = vi.hoisted(() => ({ resetPassword: vi.fn(), confirmEmail: vi.fn(), confirmEmailChange: vi.fn(), requestReset: vi.fn() }));

vi.mock('../../../data/authClient', () => client);
vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

beforeEach(() => {
  client.resetPassword.mockReset().mockResolvedValue(null);
  client.confirmEmail.mockReset().mockResolvedValue({ error: null, signedIn: true });
  client.requestReset.mockReset().mockResolvedValue(null);
  client.confirmEmailChange.mockReset().mockResolvedValue({ error: null, signedIn: true });
});
afterEach(cleanup);

let hash;
const Where = () => {
  hash = useLocation().hash;
  return null;
};

const open = async (link) => {
  const onSignIn = vi.fn();
  await act(async () => {
    render(<MemoryRouter initialEntries={[`/${link}`]}><MailLinkDialog onSignIn={onSignIn} /><Where /></MemoryRouter>);
  });
  return onSignIn;
};
const click = async (element) => { await act(async () => { fireEvent.click(element); }); };
const button = (name) => screen.queryByRole('button', { name });
const type = (testId, value) => fireEvent.change(screen.getByTestId(testId), { target: { value } });

const choose = async (password, repeat = password) => {
  type('auth-password-input', password);
  type('auth-password-confirm-input', repeat);
  await click(button('auth.savePassword'));
};

describe('MailLinkDialog', () => {
  it.each(['', '#other', '#reset=', '#confirm=a b', '#reset=x&y'])('should show nothing for "%s"', async (link) => {
    await open(link);
    expect(screen.queryByTestId('mail-link-dialog')).toBeNull();
  });

  const confirm = async (password) => {
    type('auth-password-input', password);
    await click(button('auth.confirmEmailButton'));
  };

  it('should confirm an address with its password, only after a click, and be done', async () => {
    const onSignIn = await open('#confirm=tok_1-a');
    expect(client.confirmEmail).not.toHaveBeenCalled();
    await confirm('secret-1');
    expect(client.confirmEmail).toHaveBeenCalledWith('tok_1-a', 'secret-1');
    expect(screen.queryByTestId('mail-link-dialog')).toBeNull();
    expect(onSignIn).not.toHaveBeenCalled();
    expect(hash).toBe('');
  });

  it('should lead to the sign-in where the confirmation gives no session', async () => {
    client.confirmEmail.mockResolvedValue({ error: null, signedIn: false });
    const onSignIn = await open('#confirm=tok');
    await confirm('secret-1');
    expect(screen.queryByText('auth.emailConfirmed')).not.toBeNull();
    await click(button('auth.login'));
    expect(onSignIn).toHaveBeenCalled();
    expect(hash).toBe('');
  });

  it('should offer a reset link after a wrong password', async () => {
    client.confirmEmail.mockResolvedValue({ error: { code: 'invalid_password' }, signedIn: false });
    await open('#confirm=tok');
    await confirm('a-guess');
    expect(screen.getByRole('alert').textContent).toBe('auth.confirmWrongPassword');
    await click(button('auth.forgotPassword'));
    expect(screen.queryByRole('alert')).toBeNull();
    type('auth-email-input', 'a@b.de');
    await click(button('auth.sendResetLink'));
    expect(client.requestReset).toHaveBeenCalledWith('a@b.de');
    expect(screen.queryByText('auth.resetLinkSent')).not.toBeNull();
  });

  it('should change the address with the password, only after a click', async () => {
    const onSignIn = await open('#change=tok_1-a');
    expect(screen.getByText('auth.changeEmailTitle')).not.toBeNull();
    expect(screen.getByText('auth.changeEmailDesc')).not.toBeNull();
    expect(button('auth.forgotPassword')).toBeNull();
    expect(client.confirmEmailChange).not.toHaveBeenCalled();
    await confirm('secret-1');
    expect(client.confirmEmailChange).toHaveBeenCalledWith('tok_1-a', 'secret-1');
    expect(client.confirmEmail).not.toHaveBeenCalled();
    expect(screen.queryByText('auth.emailChanged')).not.toBeNull();
    expect(button('auth.login')).toBeNull();
    await click(button('auth.close'));
    expect(screen.queryByTestId('mail-link-dialog')).toBeNull();
    expect(onSignIn).not.toHaveBeenCalled();
    expect(hash).toBe('');
  });

  it('should lead to the sign-in after a change in a browser that is signed out', async () => {
    client.confirmEmailChange.mockResolvedValue({ error: null, signedIn: false });
    const onSignIn = await open('#change=tok');
    await confirm('secret-1');
    await click(button('auth.login'));
    expect(onSignIn).toHaveBeenCalled();
    expect(hash).toBe('');
  });

  it.each([
    ['invalid_password', 'settings.security.wrongPassword'],
    ['invalid_token', 'auth.linkInvalid'],
    ['address_taken', 'auth.addressTaken'],
    ['rate_limited', 'auth.rateLimited'],
  ])('should say why an address is not changed (%s)', async (code, text) => {
    client.confirmEmailChange.mockResolvedValue({ error: { code }, signedIn: false });
    await open('#change=tok');
    await confirm('secret-1');
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(screen.queryByText('auth.emailChanged')).toBeNull();
  });

  it('should set a new password with the token of the link', async () => {
    await open('#reset=tok');
    expect(client.resetPassword).not.toHaveBeenCalled();
    await choose('secret-2', 'secret-3');
    expect(screen.getByRole('alert').textContent).toBe('auth.passwordMismatch');
    await choose('123');
    expect(screen.getByRole('alert').textContent).toBe('auth.passwordTooShort');
    expect(client.resetPassword).not.toHaveBeenCalled();
    await choose('secret-2');
    expect(client.resetPassword).toHaveBeenCalledWith('tok', 'secret-2', null);
    expect(screen.queryByText('auth.passwordChanged')).not.toBeNull();
  });

  it('should ask for the code of an account with 2FA', async () => {
    client.resetPassword.mockResolvedValueOnce({ code: 'code_required' }).mockResolvedValueOnce({ code: 'invalid_code' });
    await open('#reset=tok');
    expect(screen.queryByTestId('auth-code-input')).toBeNull();
    await choose('secret-2');
    expect(screen.queryByRole('alert')).toBeNull();
    type('auth-code-input', '111111');
    await click(button('auth.savePassword'));
    expect(screen.getByRole('alert').textContent).toBe('auth.invalidCode');
    type('auth-code-input', '222222');
    await click(button('auth.savePassword'));
    expect(client.resetPassword).toHaveBeenLastCalledWith('tok', 'secret-2', '222222');
    expect(screen.queryByText('auth.passwordChanged')).not.toBeNull();
  });

  it('should say when a link is used up', async () => {
    client.confirmEmail.mockResolvedValue({ error: { code: 'invalid_token' }, signedIn: false });
    await open('#confirm=tok');
    await confirm('secret-1');
    expect(screen.getByRole('alert').textContent).toBe('auth.linkInvalid');
  });

  it('should explain the link of an earlier version', async () => {
    await open('#link-expired');
    expect(screen.queryByText('auth.linkExpired')).not.toBeNull();
    await click(button('a11y.close'));
    expect(screen.queryByTestId('mail-link-dialog')).toBeNull();
    expect(hash).toBe('');
  });
});
