// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '../../i18n';
import i18n from 'i18next';
import AccountSection from './AccountSection';

afterEach(cleanup);

const choose = (result) => {
  const onUpload = vi.fn(async () => result);
  const { container } = render(<AccountSection user={{ email: 'a@b.c' }} profile={{}} onUploadAvatar={onUpload} />);
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'x.png')] } });
  return onUpload;
};

describe('profile picture upload', () => {
  it.each([
    ['unsupported_type', 'settings.account.avatarUnsupportedType'],
    ['file_too_large', 'settings.account.avatarTooLarge'],
  ])('tells why %s was refused', async (error, key) => {
    choose({ error });
    expect((await screen.findByRole('alert')).textContent).toBe(i18n.t(key));
  });

  it('shows no message after a successful upload', async () => {
    const onUpload = choose({ error: null });
    await waitFor(() => expect(screen.getByRole('button', { name: i18n.t('settings.account.uploadAvatar') }).disabled).toBe(false));
    expect(onUpload).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
