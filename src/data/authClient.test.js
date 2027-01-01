// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { confirmEmail, confirmEmailChange, subscribeSession } from './authClient';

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

describe('confirmEmailChange', () => {
  const server = (confirmed, session) => vi.fn(async (url) => (url === '/api/auth/confirm-change'
    ? new Response(JSON.stringify(confirmed[1]), { status: confirmed[0] })
    : new Response(JSON.stringify(session), { status: 200 })));

  it('should read the session again, to show the new address', async () => {
    const fetch = server([200, { changed: true }], { user: { id: 'u1', email: 'new@b.c' }, sessionId: 's1' });
    vi.stubGlobal('fetch', fetch);
    expect(await confirmEmailChange('tok', 'secret')).toEqual({ error: null, signedIn: true });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/confirm-change', '/api/auth/session']);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ token: 'tok', password: 'secret' });
  });

  it('should tell that this browser is signed out', async () => {
    vi.stubGlobal('fetch', server([200, { changed: true }], { user: null }));
    expect(await confirmEmailChange('tok', 'secret')).toEqual({ error: null, signedIn: false });
  });

  it('should hand on a refusal', async () => {
    const fetch = server([401, { error: 'invalid_password' }], { user: null });
    vi.stubGlobal('fetch', fetch);
    expect((await confirmEmailChange('tok', 'wrong')).error.code).toBe('invalid_password');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
