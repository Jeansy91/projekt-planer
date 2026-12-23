// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import AuthModal from './AuthModal';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

afterEach(cleanup);

const setup = async (onGetMfaFactors) => {
  const props = {
    show: false,
    user: { id: 'u1' },
    mfaRequired: true,
    onClose: vi.fn(),
    onSignOut: vi.fn(async () => {}),
    onVerifyMfa: vi.fn(async () => ({ error: null })),
    onGetMfaFactors,
  };
  await act(async () => { render(<AuthModal {...props} />); });
  return props;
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

  it('should allow signing out when the factors cannot be loaded', async () => {
    const props = await setup(vi.fn(async () => null));
    await click(button('auth.signOut'));
    expect(props.onSignOut).toHaveBeenCalled();
  });
});
