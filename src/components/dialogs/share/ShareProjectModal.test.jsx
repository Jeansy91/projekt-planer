// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import ShareProjectModal from './ShareProjectModal';

vi.mock('react-i18next', () => {
  const t = (k) => k;
  return { useTranslation: () => ({ t }) };
});

afterEach(cleanup);

const setup = async (props) => {
  await act(async () => {
    render(<ShareProjectModal show projectId="p1" ownerId="u1" currentUserId="u1" onGetMembers={async () => []} {...props} />);
  });
};

const refused = (error) => vi.fn(async () => ({ success: false, error }));

describe('ShareProjectModal invitation errors', () => {
  it.each([
    ['rate_limited', 'share.rateLimited'],
    ['email_failed', 'share.emailFailed'],
  ])('should explain an invitation refused with %s', async (error, message) => {
    await setup({ onInvite: refused(error) });
    fireEvent.change(screen.getByTestId('share-email-input'), { target: { value: 'a@b.de' } });
    await act(async () => { fireEvent.click(screen.getByTestId('share-invite-btn')); });
    expect(screen.queryByText(message)).not.toBeNull();
  });

  it.each([
    ['rate_limited', 'share.rateLimited'],
    ['Internal error', 'share.resendError'],
  ])('should explain a resend refused with %s', async (error, message) => {
    await setup({
      onGetPendingInvites: async () => [{ id: 'i1', email: 'a@b.de', role: 'editor' }],
      onResendInvite: refused(error),
    });
    await act(async () => { fireEvent.click(screen.getByTitle('share.resend')); });
    expect(screen.queryByText(message)).not.toBeNull();
  });
});
