import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const client = vi.hoisted(() => ({ refreshSession: vi.fn() }));

vi.mock('./authClient', () => client);

const { MAX_AVATAR_BYTES, removeAvatarFile, uploadAvatarFile } = await import('./avatars');

const answer = (status, body) => vi.fn(async () => new Response(body, { status }));
const file = { size: 10 };

beforeEach(() => vi.stubGlobal('fetch', answer(200, '{"url":"/avatars/v1/a/b.png"}')));
afterEach(() => vi.unstubAllGlobals());

describe('profile picture requests', () => {
  it('uploads the file with nothing but the cookie of the browser', async () => {
    expect(await uploadAvatarFile(file)).toEqual({ error: null, url: '/avatars/v1/a/b.png' });
    expect(fetch).toHaveBeenCalledWith('/avatars/v1/', { method: 'POST', body: file });
  });

  it('asks who is signed in when it is refused without a session', async () => {
    vi.stubGlobal('fetch', answer(401, '{"error":"Unauthorized"}'));
    expect(await removeAvatarFile()).toEqual({ error: 'Unauthorized' });
    expect(client.refreshSession).toHaveBeenCalled();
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
