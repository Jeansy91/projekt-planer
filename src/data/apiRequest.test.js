import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiRequest } from './apiRequest';
import * as api from './api';

const client = vi.hoisted(() => ({ refreshSession: vi.fn() }));

vi.mock('./authClient', () => client);

const reply = (body, status = 200) => new Response(body === null ? null : body, { status });
let fetchMock;

beforeEach(() => {
  client.refreshSession.mockReset();
  fetchMock = vi.fn(async () => reply('[{"id":1}]'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('apiRequest', () => {
  it('sends the body to the app server, with nothing but the cookie of the browser', async () => {
    await apiRequest('PUT', '/tasks/t', { id: 't', title: undefined });

    expect(fetchMock.mock.calls).toStrictEqual([['/api/v1/tasks/t', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"id":"t"}',
    }]]);
  });

  it('sends no header without a body', async () => {
    await apiRequest('GET', '/status');

    expect(fetchMock.mock.calls[0][1]).toStrictEqual({ method: 'GET', headers: {} });
  });

  it.each([[401, 1], [403, 0], [200, 0]])('asks who is signed in after a %i: %i', async (status, times) => {
    fetchMock.mockResolvedValue(reply('{"message":"x"}', status));
    await apiRequest('GET', '/x');

    expect(client.refreshSession).toHaveBeenCalledTimes(times);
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

  it('returns a network error as an error', async () => {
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

    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/tasks/a%3Fb%23c');
  });
});

describe('a request the server refused at one of its limits', () => {
  const busy = (status, code) => reply(JSON.stringify({ code, message: 'busy' }), status);

  it.each([[429, 'busy'], [503, 'server_busy']])('is sent again, also a write (%i)', async (status, code) => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(async () => busy(status, code)).mockImplementationOnce(async () => busy(status, code));
    const answer = apiRequest('POST', '/uploads', { a: 1 });
    await vi.advanceTimersByTimeAsync(3000);

    expect(await answer).toStrictEqual({ data: [{ id: 1 }], error: null });
    expect(fetchMock.mock.calls.map(([, init]) => init.body)).toEqual(Array(3).fill('{"a":1}'));
  });

  it('is given up after a minute', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => busy(429, 'busy'));
    const answer = apiRequest('PUT', '/x', {});
    await vi.advanceTimersByTimeAsync(63_000);

    expect((await answer).error).toStrictEqual({ code: 'busy', message: 'busy', status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it('is not sent again if someone else answered that way', async () => {
    fetchMock.mockImplementation(async () => reply('<html></html>', 503));

    expect((await apiRequest('POST', '/x', {})).error.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('saveHistory', () => {
  const entries = (count, size) => Array.from({ length: count }, (_, i) => ({ id: i, entity_name: 'x'.repeat(size) }));
  const sent = () => fetchMock.mock.calls.map(([, init]) => init.body);

  it('sends the usual entries in one request', async () => {
    await api.saveHistory('p', entries(200, 100));

    expect(sent()).toHaveLength(1);
  });

  it('sends very many in parts the server takes, in their order', async () => {
    await api.saveHistory('p', entries(25, 512 * 1024));

    expect(sent().every((body) => body.length < 5 * 1024 * 1024)).toBe(true);
    expect(sent().flatMap((body) => JSON.parse(body).map((e) => e.id))).toEqual([...Array(25).keys()]);
  });

  it('stops at the first part that fails', async () => {
    fetchMock.mockImplementation(async () => reply('{"message":"no"}', 400));

    expect((await api.saveHistory('p', entries(25, 512 * 1024))).error.message).toBe('no');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
