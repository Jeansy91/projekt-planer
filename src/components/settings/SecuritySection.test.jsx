// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SecuritySection from './SecuritySection';
import de from '../../locales/de.json';
import en from '../../locales/en.json';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

afterEach(cleanup);

const setup = async (overrides = {}) => {
  const props = {
    user: { email: 'old@example.com' },
    onUpdateEmail: vi.fn(async () => ({ error: null })),
    onUpdatePassword: vi.fn(async () => ({ error: null })),
    onDeleteAccount: vi.fn(async () => ({ error: null })),
    onGetMfaFactors: vi.fn(async () => []),
    onEnrollMfa: vi.fn(async () => ({ factorId: 'f1', qr: 'data:qr', error: null })),
    onVerifyMfa: vi.fn(async () => ({ error: null })),
    onUnenrollMfa: vi.fn(async () => ({ error: null })),
    onVerifyPassword: vi.fn(async () => ({ error: null })),
    onSignOut: vi.fn(),
    ...overrides,
  };
  let view;
  await act(async () => { view = render(<MemoryRouter><SecuritySection {...props} /></MemoryRouter>); });
  return { ...view, props };
};

const click = async (element) => { await act(async () => { fireEvent.click(element); }); };
const button = (name) => screen.queryByRole('button', { name });
const verified = [{ id: 'f1', status: 'verified' }];

describe('SecuritySection 2FA status', () => {
  it.each([
    ['fails', async () => null],
    ['rejects', async () => { throw new Error('offline'); }],
  ])('should show an error instead of "disabled" when loading the factors %s', async (_label, load) => {
    await setup({ onGetMfaFactors: vi.fn(load) });
    expect(screen.getByRole('alert').textContent).toContain('settings.security.mfaStatusFailed');
    expect(screen.queryByText('settings.security.twoFactorDisabled')).toBeNull();
    expect(button('settings.security.enable2FA')).toBeNull();
  });

  it('should offer no setup while the factors are loading', async () => {
    await setup({ onGetMfaFactors: vi.fn(() => new Promise(() => {})) });
    expect(screen.queryByText('settings.security.twoFactorDisabled')).toBeNull();
    expect(button('settings.security.enable2FA')).toBeNull();
  });

  it('should show the real status after a retry', async () => {
    const onGetMfaFactors = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(verified);
    await setup({ onGetMfaFactors });
    await click(button('settings.security.retry'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('settings.security.twoFactorEnabled')).not.toBeNull();
  });

  it('should show an error when reloading after enabling 2FA fails', async () => {
    const onGetMfaFactors = vi.fn().mockResolvedValueOnce([]).mockResolvedValue(null);
    await setup({ onGetMfaFactors });
    await click(button('settings.security.enable2FA'));
    fireEvent.change(screen.getByPlaceholderText('settings.security.currentPassword'), { target: { value: 'pw' } });
    await click(button('settings.security.confirm'));
    fireEvent.change(screen.getByPlaceholderText('settings.security.codePlaceholder'), { target: { value: '123456' } });
    await click(button('settings.security.verify'));
    expect(screen.queryByRole('alert')).not.toBeNull();
    expect(button('settings.security.enable2FA')).toBeNull();
  });
});

describe('SecuritySection password confirmation', () => {
  const type = (placeholder, value) => {
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
  };

  const actions = [
    {
      label: 'change the email',
      handler: 'onUpdateEmail',
      start: async () => {
        type('settings.security.newEmailPlaceholder', 'new@example.com');
        await click(button('settings.security.updateEmail'));
      },
    },
    {
      label: 'change the password',
      handler: 'onUpdatePassword',
      start: async () => {
        type('settings.security.newPassword', 'secret1');
        type('settings.security.confirmNewPassword', 'secret1');
        await click(button('settings.security.updatePassword'));
      },
    },
    {
      label: 'enable 2FA',
      handler: 'onEnrollMfa',
      factors: [],
      start: async () => click(button('settings.security.enable2FA')),
    },
    {
      label: 'disable 2FA',
      handler: 'onUnenrollMfa',
      start: async () => click(button('settings.security.disable2FA')),
    },
    {
      label: 'delete the account',
      handler: 'onDeleteAccount',
      start: async () => {
        if (!button('settings.security.deleteAccountBtn')) {
          await click(button('settings.security.deleteAccount'));
          fireEvent.change(document.querySelector('input[autocomplete="off"]'), { target: { value: 'settings.security.confirmWord' } });
        }
        await click(button('settings.security.deleteAccountBtn'));
      },
    },
  ];

  const confirmPassword = async () => {
    type('settings.security.currentPassword', 'pw');
    await click(button('settings.security.confirm'));
  };

  // The dialog's cancel button comes after the one of the delete confirmation
  const cancel = () => click(screen.getAllByRole('button', { name: 'dialogs.delete.cancel' }).at(-1));

  const settingsFor = (factors = verified, overrides = {}) => setup({ onGetMfaFactors: vi.fn(async () => factors), ...overrides });

  it.each(actions)('should not $label after cancelling, and work on the next attempt', async ({ handler, start, factors }) => {
    const { props } = await settingsFor(factors);
    await start();
    await cancel();
    expect(screen.queryByPlaceholderText('settings.security.currentPassword')).toBeNull();
    expect(props[handler]).not.toHaveBeenCalled();
    expect(screen.queryByText(/wrongPassword|actionFailed|deleteAccountFailed/)).toBeNull();

    await start();
    await confirmPassword();
    expect(props[handler]).toHaveBeenCalledTimes(1);
  });

  it.each(actions)('should not $label when cancelled while the password is being checked', async ({ handler, start, factors }) => {
    const checks = [];
    const onVerifyPassword = vi.fn(() => new Promise(resolve => checks.push(resolve)));
    const { props } = await settingsFor(factors, { onVerifyPassword });
    await start();
    await confirmPassword();
    await cancel();
    await start();
    await act(async () => { checks[0]({ error: null }); });
    expect(props[handler]).not.toHaveBeenCalled();

    await confirmPassword();
    await act(async () => { checks[1]({ error: null }); });
    expect(props[handler]).toHaveBeenCalledTimes(1);
  });

  it.each(actions)('should not $label when leaving the page with the dialog open', async ({ handler, start, factors }) => {
    const checks = [];
    const onVerifyPassword = vi.fn(() => new Promise(resolve => checks.push(resolve)));
    const { props, unmount } = await settingsFor(factors, { onVerifyPassword });
    await start();
    await confirmPassword();
    unmount();
    await act(async () => { checks[0]({ error: null }); });
    expect(props[handler]).not.toHaveBeenCalled();
  });
});

describe('SecuritySection 2FA setup', () => {
  it('should send the confirmed password along', async () => {
    const { props } = await setup();
    await click(button('settings.security.enable2FA'));
    expect(props.onEnrollMfa).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('settings.security.currentPassword'), { target: { value: 'pw' } });
    await click(button('settings.security.confirm'));
    expect(props.onEnrollMfa.mock.calls).toEqual([['pw']]);
  });
});

describe('SecuritySection email change', () => {
  const change = async (overrides) => {
    await setup(overrides);
    fireEvent.change(screen.getByPlaceholderText('settings.security.newEmailPlaceholder'), { target: { value: 'new@example.com' } });
    await click(button('settings.security.updateEmail'));
    fireEvent.change(screen.getByPlaceholderText('settings.security.currentPassword'), { target: { value: 'pw' } });
    await click(button('settings.security.confirm'));
  };

  it('should say that a mail is on its way, and keep showing the old address', async () => {
    await change({ onUpdateEmail: vi.fn(async () => ({ error: null, confirmationSent: true })) });
    expect(screen.getByRole('status').textContent).toBe('settings.security.emailChangeSent');
    expect(screen.queryByText('settings.security.emailUpdated')).toBeNull();
    expect(screen.queryByText('old@example.com')).not.toBeNull();
    expect(screen.getByPlaceholderText('settings.security.newEmailPlaceholder').value).toBe('');
  });

  it('should say when the address is changed at once', async () => {
    await change();
    expect(screen.queryByText('settings.security.emailUpdated')).not.toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('should say when the server can send no mails', async () => {
    await change({ onUpdateEmail: vi.fn(async () => ({ error: { message: 'mail_unavailable' } })) });
    expect(screen.queryByText('settings.security.emailChangeUnavailable')).not.toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe.each([['de', de], ['en', en]])('email change message (%s)', (_lang, locale) => {
  // Shown where the address is set directly, without a mail
  it('should not promise a confirmation link', () => {
    expect(locale.settings.security.emailUpdated).not.toMatch(/link/i);
  });

  it('should say which mailbox to look into', () => {
    expect(locale.settings.security.emailChangeSent).toContain('{{email}}');
  });
});
