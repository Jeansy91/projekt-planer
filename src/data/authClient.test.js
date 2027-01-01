// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { confirmEmail, subscribeSession } from './authClient';

const answer = (status, body) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('confirmEmail', () => {
  it('should sign in with the answer of the confirmation', async () => {
    const listener = vi.fn();
    const user = { id: 'u1', email: 'a@b.de' };
    vi.stubGlobal('fetch', answer(200, { user, sessionId: 's1' }));
    const unsubscribe = subscribeSession(listener);
    expect(await confirmEmail('tok', 'secret')).toEqual({ error: null, signedIn: true });
    expect(fetch).toHaveBeenCalledWith('/api/auth/confirm',
      expect.objectContaining({ body: JSON.stringify({ token: 'tok', password: 'secret' }) }));
    expect(listener).toHaveBeenLastCalledWith({ user, sessionId: 's1' });
    unsubscribe();
  });

  it('should not sign in without a session or after a refusal', async () => {
    vi.stubGlobal('fetch', answer(200, { confirmed: true }));
    expect(await confirmEmail('tok', 'secret')).toEqual({ error: null, signedIn: false });
    vi.stubGlobal('fetch', answer(401, { error: 'invalid_password' }));
    expect((await confirmEmail('tok', 'wrong')).error.code).toBe('invalid_password');
  });
});
