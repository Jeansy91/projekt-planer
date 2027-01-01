import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { invokeFunction } from './invokeFunction';

const client = vi.hoisted(() => ({ refreshSession: vi.fn() }));

vi.mock('./authClient', () => client);

const answer = (body, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
const errorCode = async () => (await invokeFunction('fn', {})).errorCode;

beforeEach(() => client.refreshSession.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe('invokeFunction', () => {
  it('posts the body to the function, an empty object without one', async () => {
    answer('{}');
    await invokeFunction('fn', { a: 1 });
    await invokeFunction('fn');
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method, init.body]))
      .toStrictEqual([['/functions/v1/fn', 'POST', '{"a":1}'], ['/functions/v1/fn', 'POST', '{}']]);
  });

  it('returns the data with errorCode null on success', async () => {
    answer('{"success":true}');
    expect(await invokeFunction('fn', {})).toStrictEqual({ data: { success: true }, errorCode: null });
  });

  it.each([200, 403])('takes errorCode from the error of an answer with status %i', async (status) => {
    answer('{"error":"invalid_password"}', status);
    expect(await errorCode()).toBe('invalid_password');
  });

  it.each([
    ['is not JSON', '<html>Bad Gateway</html>'],
    ['has no error field', JSON.stringify({ message: 'boot error' })],
    ['is JSON null', 'null'],
  ])('names the status when the body %s', async (_label, body) => {
    answer(body, 502);
    expect(await invokeFunction('fn', {})).toStrictEqual({ data: null, errorCode: 'HTTP 502' });
  });

  it('returns the message of a network error', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    expect(await errorCode()).toBe('Failed to fetch');
  });

  it('asks who is signed in when the session is gone', async () => {
    answer('{"error":"Unauthorized"}', 401);
    await errorCode();
    expect(client.refreshSession).toHaveBeenCalledTimes(1);
  });
});
