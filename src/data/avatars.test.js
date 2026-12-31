import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./supabase', () => ({
  supabaseUrl: 'https://planner.example/',
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } },
}));

const { MAX_AVATAR_BYTES, removeAvatarFile, uploadAvatarFile } = await import('./avatars');

const answer = (status, body) => vi.fn(async () => new Response(body, { status }));
const file = { size: 10 };

beforeEach(() => vi.stubGlobal('fetch', answer(200, '{"url":"/avatars/v1/a/b.png"}')));
afterEach(() => vi.unstubAllGlobals());

describe('profile picture requests', () => {
  it('uploads the file with the token of the session', async () => {
    expect(await uploadAvatarFile(file)).toEqual({ error: null, url: '/avatars/v1/a/b.png' });
    expect(fetch).toHaveBeenCalledWith('https://planner.example/avatars/v1/', {
      method: 'POST', headers: { Authorization: 'Bearer tok' }, body: file,
    });
  });

  it('removes the picture', async () => {
    await removeAvatarFile();
    expect(fetch.mock.calls[0][1].method).toBe('DELETE');
  });

  it('does not send a file over the limit', async () => {
    expect(await uploadAvatarFile({ size: MAX_AVATAR_BYTES + 1 })).toEqual({ error: 'file_too_large' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [415, '{"error":"unsupported_type"}', 'unsupported_type'],
    [413, '<html>Request Entity Too Large</html>', 'file_too_large'],
    [502, '', 'request_failed'],
  ])('reports the answer %s', async (status, body, error) => {
    vi.stubGlobal('fetch', answer(status, body));
    expect(await uploadAvatarFile(file)).toEqual({ error });
  });

  it('reports a server that cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    expect(await removeAvatarFile()).toEqual({ error: 'request_failed' });
  });
});
