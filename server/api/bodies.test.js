import { createHmac } from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { LIMITS } from './bodies.js';
import { createDataApi } from './index.js';

const SECRET = 'a-secret-of-the-tests-that-is-long-enough';
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const uuid = (user) => `00000000-0000-4000-8000-00000000000${user}`;
const token = (user) => {
  const sub = uuid(user);
  const signed = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 })}`;
  return `${signed}.${createHmac('sha256', SECRET).update(signed).digest('base64url')}`;
};

const limits = {
  ...LIMITS, largeBytes: 1000, largeReadMs: 100, writeBytes: 300, writeReadMs: 100,
  heldBytes: 500, heldBytesPerUser: 400, smallBytes: 50, smallReserveBytes: 100, values: 40,
};

// A database that holds every transaction until it is let go
const held = () => {
  const waiting = [];
  const run = vi.fn(() => new Promise((resolve) => { waiting.push(resolve); }));
  return { run, letGo: () => waiting.splice(0).forEach((resolve) => resolve(null)) };
};

const apiOn = (database) => {
  const api = createDataApi({ database, jwtSecret: SECRET, limits });
  const send = (method, path, user, body, headers) => api.request(`/api/v1${path}`, {
    method, body, duplex: 'half', headers: { authorization: `Bearer ${token(user)}`, ...headers },
  });
  return {
    send,
    upload: (user, body = JSON.stringify({ project: {}, teams: [], lanes: [], tasks: [], history: [] })) =>
      send('POST', '/uploads', user, body),
    save: (user, size) => send('PATCH', '/projects/p', user, JSON.stringify({ title: 'x'.repeat(size - 12) })),
  };
};

// A body that arrives in the parts the test hands over
const slow = () => {
  let controller;
  const body = new ReadableStream({ start: (c) => { controller = c; } });
  return {
    body,
    send: (text) => controller.enqueue(new TextEncoder().encode(text)),
    end: () => controller.close(),
    abort: () => controller.error(new Error('aborted')),
  };
};

const codeOf = async (answer) => {
  const response = await answer;
  return `${response.status} ${response.status < 400 ? '' : (await response.json()).code}`.trim();
};
const running = (database, count) => vi.waitFor(() => expect(database.run).toHaveBeenCalledTimes(count));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('large requests', () => {
  it('are taken one per user and two at once, and give their place back', async () => {
    const database = held();
    const api = apiOn(database);
    const first = [api.upload('a'), api.upload('b')];
    await running(database, 2);
    expect(await codeOf(api.upload('a'))).toBe('429 busy');
    expect(await codeOf(api.upload('c'))).toBe('503 server_busy');
    database.letGo();
    await Promise.all(first);
    const next = api.upload('c');
    await running(database, 3);
    database.letGo();
    expect((await next).status).toBeLessThan(300);
  });

  it('give their place back after a body that is too slow', async () => {
    const database = held();
    const api = apiOn(database);
    const stalled = slow();
    const answer = api.upload('a', stalled.body);
    stalled.send('{');
    const response = await answer;
    expect([response.status, response.headers.get('connection'), (await response.json()).code]).toEqual([408, 'close', 'too_slow']);
    api.upload('a');
    await running(database, 1);
    database.letGo();
  });

  it('give their place back after a client that goes away, or sends too much', async () => {
    const database = held();
    const api = apiOn(database);
    const gone = slow();
    const answer = api.upload('a', gone.body);
    gone.send('{');
    gone.abort();
    expect(await codeOf(answer)).toBe('400 invalid_body');
    expect(await codeOf(api.upload('a', 'x'.repeat(1001)))).toBe('413 too_large');
    expect(await codeOf(api.upload('a', 'nonsense'))).toBe('400 invalid_body');
    api.upload('a');
    await running(database, 1);
    database.letGo();
  });

  it('are refused before parsing if they have too many values', async () => {
    const database = held();
    const api = apiOn(database);
    const parse = vi.spyOn(JSON, 'parse');
    expect(await codeOf(api.upload('a', `[${'{},'.repeat(30)}{}]`))).toBe('413 too_large');
    expect(parse.mock.calls.filter(([text]) => text.startsWith('[{}'))).toEqual([]);
    // Brackets and commas inside strings are text, also after escaped quotes and backslashes
    const title = `a"[{,\\"${'{[,'.repeat(30)}\\`;
    api.upload('a', JSON.stringify({ project: { title }, teams: [], lanes: [], tasks: [], history: [] }));
    await running(database, 1);
    database.letGo();
  });

  it('are refused only after the body has been sent', async () => {
    const database = held();
    const api = apiOn(database);
    api.upload('a');
    await running(database, 1);
    const rest = slow();
    let answered = false;
    const answer = api.upload('a', rest.body).then((response) => { answered = true; return response; });
    rest.send('x'.repeat(100));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(answered).toBe(false);
    rest.end();
    expect(await codeOf(answer)).toBe('429 busy');
    database.letGo();
  });
});

describe('the budget of other writes', () => {
  it('limits what one user and all users hold, with room left for small bodies', async () => {
    const database = held();
    const api = apiOn(database);
    const holding = [api.save('a', 300)];
    await running(database, 1);
    expect(await codeOf(api.save('a', 200))).toBe('429 busy');
    holding.push(api.save('b', 200));
    await running(database, 2);
    expect(await codeOf(api.save('c', 100))).toBe('503 server_busy');
    holding.push(api.save('c', 50), api.save('d', 50));
    await running(database, 4);
    expect(await codeOf(api.save('e', 50))).toBe('503 server_busy');
    database.letGo();
    await Promise.all(holding);
    const after = api.save('a', 300);
    await running(database, 5);
    database.letGo();
    expect((await after).status).toBeLessThan(300);
  });

  it('is given back after slow and aborted bodies', async () => {
    const database = held();
    const api = apiOn(database);
    const stalled = slow();
    const gone = slow();
    const answers = [api.send('PATCH', '/projects/p', 'a', stalled.body), api.send('PATCH', '/projects/p', 'b', gone.body)];
    stalled.send('x'.repeat(200));
    gone.send('x'.repeat(200));
    gone.abort();
    expect(await Promise.all(answers.map(codeOf))).toEqual(['408 too_slow', '400 invalid_body']);
    const all = [api.save('a', 300), api.save('b', 200)];
    await running(database, 2);
    database.letGo();
    await Promise.all(all);
  });
});

describe('the status check', () => {
  it('asks the database once for everyone, again after two seconds, and says when it is gone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const database = { run: vi.fn(async () => []) };
    const api = createDataApi({ database, jwtSecret: SECRET });
    const ask = () => api.request('/api/v1/status');
    const statuses = async () => [...new Set((await Promise.all(Array.from({ length: 50 }, ask))).map((r) => r.status))];

    expect(await statuses()).toEqual([200]);
    expect(database.run).toHaveBeenCalledTimes(1);

    database.run.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    vi.advanceTimersByTime(1999);
    expect(await statuses()).toEqual([200]);
    vi.advanceTimersByTime(2);
    expect(await statuses()).toEqual([503]);
    expect(database.run).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});
