import { describe, it, expect, vi, beforeEach } from 'vitest';
import { invokeFunction } from './invokeFunction';

const sb = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    functions: { invoke: sb.invoke },
  },
}));

const answer = (data, error = null) => sb.invoke.mockResolvedValue({ data, error });
const non2xx = (body, init = { status: 403 }) => (
  answer(null, { message: 'non-2xx', context: new Response(body, init) })
);
const errorCode = async () => (await invokeFunction('fn', {})).errorCode;

beforeEach(() => sb.invoke.mockReset());

describe('invokeFunction errorCode', () => {
  it('is null on success', async () => {
    answer({ success: true });
    expect(await errorCode()).toBeNull();
  });

  it('is taken from data.error', async () => {
    answer({ error: 'code_from_data' });
    expect(await errorCode()).toBe('code_from_data');
  });

  it('is taken from the body of a non-2xx response', async () => {
    non2xx(JSON.stringify({ error: 'invalid_password' }));
    expect(await errorCode()).toBe('invalid_password');
  });

  it.each([
    ['is not JSON', '<html>Bad Gateway</html>'],
    ['has no error field', JSON.stringify({ message: 'boot error' })],
    ['is JSON null', 'null'],
  ])('falls back to the error message when the body %s', async (_label, body) => {
    non2xx(body, { status: 502 });
    expect(await errorCode()).toBe('non-2xx');
  });

  it('falls back to the error message for a network error without context', async () => {
    answer(null, { message: 'Failed to send a request' });
    expect(await errorCode()).toBe('Failed to send a request');
  });
});
