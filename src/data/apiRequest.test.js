import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiRequest } from './apiRequest';
import * as api from './api';

const sb = vi.hoisted(() => ({ session: { access_token: 'tok' } }));

vi.mock('./supabase', () => ({
  supabaseUrl: 'https://app.example/',
  supabase: { auth: { getSession: async () => ({ data: { session: sb.session } }) } },
}));

const reply = (body, status = 200) => new Response(body === null ? null : body, { status });
let fetchMock;

beforeEach(() => {
  sb.session = { access_token: 'tok' };
  fetchMock = vi.fn(async () => reply('[{"id":1}]'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('sends the session token and the body to the app server', async () => {
    await apiRequest('PUT', '/tasks/t', { id: 't', title: undefined });

    expect(fetchMock.mock.calls).toStrictEqual([['https://app.example/api/v1/tasks/t', {
      method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: '{"id":"t"}',
    }]]);
  });

  it('sends no token without a session', async () => {
    sb.session = null;
    await apiRequest('GET', '/status');

    expect(fetchMock.mock.calls[0][1]).toStrictEqual({ method: 'GET', headers: {} });
  });

  it.each([
    ['rows', reply('[{"id":1}]'), [{ id: 1 }]],
    ['null', reply('null'), null],
    ['no content', reply(null, 204), null],
  ])('returns %s as data', async (_name, response, data) => {
    fetchMock.mockResolvedValue(response);

    expect(await apiRequest('GET', '/x')).toStrictEqual({ data, error: null });
  });

  it.each([
    [reply('{"code":"P0001","message":"Cannot change own role"}', 400), { code: 'P0001', message: 'Cannot change own role', status: 400 }],
    [reply('<html>Bad Gateway</html>', 502), { code: '', message: 'HTTP 502', status: 502 }],
    [reply('', 404), { code: '', message: 'HTTP 404', status: 404 }],
  ])('returns the error of an answer', async (response, error) => {
    fetchMock.mockResolvedValue(response);

    expect(await apiRequest('PATCH', '/x', {})).toStrictEqual({ data: null, error });
  });

  it('returns a network error as supabase-js did', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    expect(await apiRequest('POST', '/x', {}))
      .toStrictEqual({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a 503', async () => reply('{"message":"down"}', 503)],
  ])('reads again after %s, three times at most', async (_name, failure) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(failure);

    const result = apiRequest('GET', '/x');
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6001);

    expect((await result).error).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each(['PUT', 'PATCH', 'POST', 'DELETE'])('leaves a failed %s to the caller', async (method) => {
    fetchMock.mockImplementation(async () => reply('{"message":"down"}', 503));

    await apiRequest(method, '/x');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('api addresses', () => {
  it.each(['..', '.', '', 'a/b', 'a\\b', '%2e%2e'])('sends nothing for the id %s', async (id) => {
    expect((await api.getProject(id)).error.code).toBe('22P02');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('encodes an id', async () => {
    await api.deleteTask('a?b#c');

    expect(fetchMock.mock.calls[0][0]).toBe('https://app.example/api/v1/tasks/a%3Fb%23c');
  });
});
