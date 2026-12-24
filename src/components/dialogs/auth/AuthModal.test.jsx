// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import AuthModal from './AuthModal';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

afterEach(cleanup);

const setup = async (onGetMfaFactors, overrides = {}) => {
  const props = {
    show: false,
    user: { id: 'u1' },
    mfaRequired: true,
    onClose: vi.fn(),
    onSignOut: vi.fn(async () => {}),
    onVerifyMfa: vi.fn(async () => ({ error: null })),
    onGetMfaFactors,
    ...overrides,
  };
  let view;
  await act(async () => { view = render(<AuthModal {...props} />); });
  return { ...props, rerender: view.rerender };
};

const click = async (element) => { await act(async () => { fireEvent.click(element); }); };
const button = (name) => screen.queryByRole('button', { name });
const codeInput = () => screen.queryByPlaceholderText('settings.security.codePlaceholder');
const verified = [{ id: 'f1', status: 'verified' }];

describe('AuthModal 2FA challenge', () => {
  it.each([
    ['fails', async () => null],
    ['rejects', async () => { throw new Error('offline'); }],
    ['returns no verified factor', async () => []],
  ])('should keep blocking with an error when loading the factors %s', async (_label, load) => {
    const props = await setup(vi.fn(load));
    expect(screen.queryByText('auth.mfaLoadFailed')).not.toBeNull();
    expect(screen.queryByTestId('auth-modal')).not.toBeNull();
    expect(button('a11y.close')).toBeNull();
    expect(codeInput()).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('should ask for the code after a successful retry', async () => {
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(verified);
    const props = await setup(load);
    await click(button('auth.retry'));
    fireEvent.change(codeInput(), { target: { value: '123456' } });
    await click(button('settings.security.verify'));
    expect(props.onVerifyMfa).toHaveBeenCalledWith('f1', '123456');
  });

  it('should retry the 2FA check itself when that failed', async () => {
    const load = vi.fn(async () => []);
    const onRetryMfaCheck = vi.fn(async () => {});
    await setup(load, { onRetryMfaCheck });
    expect(screen.queryByText('auth.mfaLoadFailed')).not.toBeNull();
    expect(button('a11y.close')).toBeNull();
    await click(button('auth.retry'));
    expect(onRetryMfaCheck).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
  });

  it('should ask for the code once the repeated check asks for 2FA', async () => {
    const { rerender, ...props } = await setup(vi.fn(async () => verified), { onRetryMfaCheck: vi.fn() });
    await act(async () => { rerender(<AuthModal {...props} onRetryMfaCheck={undefined} />); });
    expect(codeInput()).not.toBeNull();
  });

  it('should close once the repeated check needs no 2FA', async () => {
    const { rerender, ...props } = await setup(vi.fn(), { onRetryMfaCheck: vi.fn() });
    await act(async () => { rerender(<AuthModal {...props} mfaRequired={false} onRetryMfaCheck={undefined} />); });
    expect(screen.queryByTestId('auth-modal')).toBeNull();
  });

  it('should keep the typed code when the same user arrives as a new object', async () => {
    const load = vi.fn(async () => verified);
    const { rerender, ...props } = await setup(load);
    fireEvent.change(codeInput(), { target: { value: '123' } });
    await act(async () => { rerender(<AuthModal {...props} user={{ id: 'u1' }} />); });
    expect(codeInput().value).toBe('123');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another user', [{ id: 'u2' }]],
    ['the same user again after signing out', [null, { id: 'u1' }]],
  ])('should start the challenge over for %s', async (_label, users) => {
    const load = vi.fn(async () => verified);
    const { rerender, ...props } = await setup(load);
    fireEvent.change(codeInput(), { target: { value: '123' } });
    for (const user of users) {
      await act(async () => { rerender(<AuthModal {...props} user={user} mfaRequired={!!user} />); });
    }
    expect(codeInput().value).toBe('');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('should allow signing out when the factors cannot be loaded', async () => {
    const props = await setup(vi.fn(async () => null));
    await click(button('auth.signOut'));
    expect(props.onSignOut).toHaveBeenCalled();
  });
});
