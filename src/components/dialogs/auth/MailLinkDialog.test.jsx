// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import MailLinkDialog from './MailLinkDialog';

const client = vi.hoisted(() => ({ resetPassword: vi.fn(), confirmEmail: vi.fn() }));

vi.mock('../../../data/authClient', () => client);
vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

beforeEach(() => {
  client.resetPassword.mockReset().mockResolvedValue(null);
  client.confirmEmail.mockReset().mockResolvedValue(null);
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

  it('should confirm an address only after a click', async () => {
    const onSignIn = await open('#confirm=tok_1-a');
    expect(client.confirmEmail).not.toHaveBeenCalled();
    await click(button('auth.confirmEmailButton'));
    expect(client.confirmEmail).toHaveBeenCalledWith('tok_1-a');
    expect(screen.queryByText('auth.emailConfirmed')).not.toBeNull();
    await click(button('auth.login'));
    expect(onSignIn).toHaveBeenCalled();
    expect(hash).toBe('');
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
    client.confirmEmail.mockResolvedValue({ code: 'invalid_token' });
    await open('#confirm=tok');
    await click(button('auth.confirmEmailButton'));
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
