// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SecuritySection from './SecuritySection';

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
    fireEvent.change(screen.getByPlaceholderText('settings.security.codePlaceholder'), { target: { value: '123456' } });
    await click(button('settings.security.verify'));
    expect(screen.queryByRole('alert')).not.toBeNull();
    expect(button('settings.security.enable2FA')).toBeNull();
  });
});
