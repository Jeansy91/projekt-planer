import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import pg from 'pg';
import { createDataApi } from './index.js';
import {
  ACTORS, ENDPOINT, IDS, PERSONAL, USERS, connectionString, cookieFor, cookieOf, createAdmin, seed, sessionTokenOf, snapshot,
  startApp,
} from './testDatabase.js';

const { P1, P2, T1, T2, T3, L1, K1, K2, H1, I1, NEW } = IDS;

let admin;
let app;

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  admin = await createAdmin();
  app = await startApp();
});

afterAll(async () => {
  await app.stop();
  await admin.end();
});

const task = (extra) => ({
  id: K1, title: 'changed', start_date: '2026-02-02', duration: 5, color: 'blue', team_id: T2, lane_id: null, notes: 'n',
  position: 3, todos: [{ id: 'x' }], due_date: null, done: false, milestone: false, depends_on: [K2], project_id: P1, ...extra,
});
const team = (extra) => ({ id: T1, name: 'renamed', color: 'green', icon: 'star', view_mode: 'gantt', project_id: P1, position: 4, ...extra });
const lane = (extra) => ({ id: L1, name: 'renamed', team_id: T1, position: 2, ...extra });
const entry = (extra) => ({
  id: NEW, project_id: P1, action: 'created', entity_type: 'task', entity_id: K1, entity_name: 'n', changes: null,
  user_id: null, user_name: null, ...extra,
});
const subscription = (name) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22),
  time_zone: 'Europe/Berlin', language: 'de',
});
const me = (name) => USERS[name].id;
const upload = () => ({ project: { id: NEW, title: 'Up' }, teams: [], lanes: [], tasks: [], history: [] });

const same = (outcome) => `${outcome} ${outcome} ${outcome} ${outcome} ${outcome}`;

// [route, path, body, outcomes of owner admin editor viewer stranger]. A number
// is the count of rows or the status, "+" says that the database changed. The
// same matrix was compared with PostgREST when it was replaced.
const MATRIX = [
  ['GET /projects', '/projects', null, same(1)],
  ['GET /projects/:id', `/projects/${P1}`, null, '1 1 1 1 404'],
  ['GET /projects/:id', '/projects/nope', null, same(400)],
  ['GET /projects/:id/teams', `/projects/${P1}/teams`, null, '2 2 2 2 0'],
  ['GET /projects/:id/lanes', `/projects/${P1}/lanes`, null, '1 1 1 1 0'],
  ['GET /projects/:id/tasks', `/projects/${P1}/tasks`, null, '2 2 2 2 0'],
  ['GET /projects/:id/history', `/projects/${P1}/history`, null, '1 1 1 1 0'],
  ['GET /projects/:id/membership', `/projects/${P1}/membership`, null, 'none 1 1 1 none'],
  ['GET /memberships', '/memberships', null, '0 1 1 1 0'],
  ['GET /projects/:id/members', `/projects/${P1}/members`, null, '3 1 1 1 0'],
  ['GET /projects/:id/pending-invites', `/projects/${P1}/pending-invites`, null, '2 2 0 0 1'],
  ['GET /profiles/:id', `/profiles/${me('owner')}`, null, '1 1 1 1 none'],
  ['GET /profiles/:id', `/profiles/${me('editor')}`, null, '1 1 1 1 none'],
  ['GET /profiles', `/profiles?ids=${me('owner')},${me('editor')},${me('stranger')}`, null, '2 2 2 2 1'],
  ['GET /projects/:id/settings', `/projects/${P1}/settings`, null, '1 none none 1 none'],
  ['GET /settings', '/settings', null, same(1)],
  ['GET /tasks', '/tasks', null, '2 2 2 2 0'],
  ['GET /personal-tasks', '/personal-tasks', null, same(1)],

  ['POST /projects', '/projects', { title: 'New' }, same('1+')],
  ['PATCH /projects/:id', `/projects/${P1}`, { title: 'R', weeks_shown: 6 }, 'ok+ ok+ ok+ ok ok'],
  ['DELETE /projects/:id', `/projects/${P1}`, null, 'rows:1+ rows:0 rows:0 rows:0 rows:0'],
  ['POST /uploads', '/uploads', upload(), same('1+')],
  ['PUT /tasks/:id', `/tasks/${K1}`, task(), 'ok+ ok+ ok+ 403 403'],
  ['PUT /tasks/:id', `/tasks/${NEW}`, task({ id: NEW }), 'ok+ ok+ ok+ 403 403'],
  ['PUT /tasks/:id', `/tasks/${K1}`, task({ project_id: P2 }), same(403)],
  ['PUT /tasks/:id', `/tasks/${NEW}`, task({ id: NEW, team_id: T3 }), 'ok+ ok+ ok+ 403 403'],
  ['DELETE /tasks/:id', `/tasks/${K1}`, null, 'ok+ ok+ ok+ ok ok'],
  ['DELETE /tasks/:id', `/tasks/${NEW}`, null, same('ok')],
  ['PUT /teams/:id', `/teams/${T1}`, team(), 'ok+ ok+ ok+ 403 403'],
  ['PUT /teams/:id', `/teams/${NEW}`, team({ id: NEW }), 'ok+ ok+ ok+ 403 403'],
  ['PUT /teams/:id', `/teams/${T3}`, team({ id: T3 }), same(403)],
  ['DELETE /teams/:id', `/teams/${T1}`, null, 'ok+ ok+ ok+ ok ok'],
  ['PUT /lanes/:id', `/lanes/${L1}`, lane(), 'ok+ ok+ ok+ 403 403'],
  ['PUT /lanes/:id', `/lanes/${NEW}`, lane({ id: NEW, team_id: T3 }), '403 403 403 403 ok+'],
  ['DELETE /lanes/:id', `/lanes/${L1}`, null, 'ok+ ok+ ok+ ok ok'],
  ['PATCH /tasks/:id', `/tasks/${K1}`, { done: true }, 'rows:1+ rows:1+ rows:1+ rows:0 rows:0'],
  ['PUT /projects/:id/history', `/projects/${P1}/history`, [entry()], 'ok+ ok+ ok+ 403 403'],
  ['PUT /projects/:id/history', `/projects/${P1}/history`, [entry({ id: H1 })], same(403)],
  ['POST /history/delete', '/history/delete', { ids: [H1] }, 'ok+ ok+ ok+ ok ok'],
  ['PUT /projects/:id/settings', `/projects/${P1}/settings`, { weeks_shown: 9, collapsed_team_ids: [T2] }, same('ok+')],
  ['PUT /settings', '/settings', { density: 1 }, same('ok+')],
  ['POST /projects/:id/invitations', `/projects/${P1}/invitations`, { email: 'z@example.test', role: 'editor' }, 'ok+ ok+ 400 400 400'],
  ['DELETE /projects/:id/members/:userId', `/projects/${P1}/members/${me('editor')}`, null, 'ok+ ok ok+ ok ok'],
  ['DELETE /projects/:id/members/:userId', `/projects/${P1}/members/${me('admin')}`, null, 'ok+ ok+ ok ok ok'],
  ['PATCH /projects/:id/members/:userId', `/projects/${P1}/members/${me('editor')}`, { role: 'viewer' }, 'ok+ ok+ 400 400 400'],
  ['PATCH /projects/:id/members/:userId', `/projects/${P1}/members/${me('editor')}`, { role: 'owner' }, same(400)],
  ['POST /projects/:id/owner', `/projects/${P1}/owner`, { user_id: me('editor') }, 'ok+ 400 400 400 400'],
  ['PATCH /pending-invites/:id', `/pending-invites/${I1}`, { role: 'viewer' }, 'ok+ ok+ ok ok ok'],
  ['DELETE /pending-invites/:id', `/pending-invites/${I1}`, null, 'ok+ ok+ ok ok ok'],
  ['POST /invitations/resolve', '/invitations/resolve', (a) => ({ user_id: me(a), email: USERS[a].email }), 'ok ok ok ok ok+'],
  ['POST /invitations/resolve', '/invitations/resolve', { user_id: me('owner'), email: USERS.stranger.email }, 'ok 400 400 400 400'],
  ['PATCH /profiles/:id', (a) => `/profiles/${me(a)}`, { display_name: 'me' }, same('1+')],
  ['PATCH /profiles/:id', `/profiles/${me('owner')}`, { display_name: 'x' }, '1+ 404 404 404 404'],
  ['POST /profiles', '/profiles', { id: NEW, email: 'f@x.test', display_name: 'f' }, same(409)],
  ['POST /personal-tasks', '/personal-tasks', { id: NEW, title: 'p', due_date: null, done: false, todos: [] }, same('rows:1+')],
  ['PATCH /personal-tasks/:id', `/personal-tasks/${PERSONAL.owner}`, { done: true }, 'rows:1+ rows:0 rows:0 rows:0 rows:0'],
  ['DELETE /personal-tasks/:id', `/personal-tasks/${PERSONAL.owner}`, null, 'rows:1+ rows:0 rows:0 rows:0 rows:0'],
  ['POST /push-subscriptions', '/push-subscriptions', (a) => subscription(a), same('ok+')],
  ['POST /push-subscriptions/delete', '/push-subscriptions/delete', { endpoint: ENDPOINT }, 'ok+ ok ok ok ok'],
];

const outcome = (method, answer, changed) => {
  if (answer.status >= 300) return String(answer.status);
  const { body } = answer;
  if (method === 'GET') return body === null ? 'none' : String(Array.isArray(body) ? body.length : 1);
  let text = 'ok';
  if (Array.isArray(body)) text = `rows:${body.length}`;
  // The stored row, not the answer of invite_member
  else if (body && !('success' in body)) text = '1';
  return changed ? `${text}+` : text;
};

const call = (route, path, body, actor) => {
  const [method] = route.split(' ');
  const name = actor ?? 'owner';
  return app.request(method, typeof path === 'function' ? path(name) : path, {
    token: actor && cookieOf(actor),
    body: typeof body === 'function' ? body(name) : body ?? undefined,
  });
};

describe('rights matrix', () => {
  it('covers every route', () => {
    const routes = createDataApi({ database: {}, login: {}, origins: {} }).routes
      .filter(({ method }) => method !== 'ALL')
      .map(({ method, path }) => `${method} ${path.replace('/api/v1', '')}`);
    const covered = [...MATRIX.map(([route]) => route), 'GET /status'];

    expect([...new Set(routes)].sort()).toEqual([...new Set(covered)].sort());
  });

  it.each(MATRIX)('%s %s %j', async (route, path, body, expected) => {
    const outcomes = [];
    for (const actor of ACTORS) {
      await seed(admin);
      const before = await snapshot(admin);
      const answer = await call(route, path, body, actor);
      outcomes.push(outcome(route.split(' ')[0], answer, (await snapshot(admin)) !== before));
    }
    expect(outcomes.join(' ')).toBe(expected);

    await seed(admin);
    const before = await snapshot(admin);
    expect((await call(route, path, body, null)).status).toBe(401);
    expect(await snapshot(admin)).toBe(before);
  });

  it('answers the one route without a session', async () => {
    await seed(admin);
    expect(await app.request('GET', '/status')).toMatchObject({ status: 200, body: { ok: true } });
    // Told anyone whether an address has an account
    expect((await app.request('POST', '/email-exists', { body: { email: USERS.owner.email } })).status).toBe(404);
  });
});

describe('forged sessions', () => {
  const forged = () => {
    const token = sessionTokenOf('owner');
    const [name, value] = cookieOf('stranger').split('=');
    return {
      'no signature': `${name}=${token}`,
      'a wrong secret': cookieFor(token, 'x'.repeat(40)),
      'the signature of another session': `${name}=${token}.${value.split('.').slice(1).join('.')}`,
      'a session that does not exist': cookieFor('session-of-nobody'),
      'an old token': cookieFor('a.b.c'),
    };
  };

  const refused = async (cookie, name) => {
    expect((await app.request('GET', `/projects/${P1}/tasks`, { token: cookie })).status, name).toBe(401);
    expect((await app.request('DELETE', `/projects/${P1}`, { token: cookie })).status, name).toBe(401);
  };

  it('are refused and change nothing', async () => {
    await seed(admin);
    const before = await snapshot(admin);
    for (const [name, cookie] of Object.entries(forged())) await refused(cookie, name);
    expect((await app.request('GET', '/projects', { headers: { authorization: 'Basic abc' } })).status).toBe(401);
    expect(await snapshot(admin)).toBe(before);
  });

  it('end with the session', async () => {
    await seed(admin);
    await admin.query("update login.sessions set expires_at = now() - interval '1 second' where id = $1", [USERS.owner.session]);
    await refused(cookieOf('owner'), 'expired');
    await admin.query('delete from login.sessions where id = $1', [USERS.editor.session]);
    await refused(cookieOf('editor'), 'removed');
  });

  // Tokens were what GoTrue signed: a tab of an older version has to see an error
  it('tells a request with a token to reload, also with a session', async () => {
    await seed(admin);
    for (const headers of [{ authorization: 'Bearer a.b.c' }, { apikey: 'key' }]) {
      const answer = await app.request('GET', '/projects', { token: cookieOf('owner'), headers });
      expect([answer.status, answer.body.code]).toEqual([410, 'outdated']);
    }
  });

  it('change nothing from another site', async () => {
    await seed(admin);
    const before = await snapshot(admin);
    for (const headers of [
      { origin: 'https://evil.example' }, { origin: 'null' }, { origin: '' },
      { origin: '', 'sec-fetch-site': 'same-site' },
    ]) {
      const answer = await app.request('DELETE', `/projects/${P1}`, { token: cookieOf('owner'), headers });
      expect([answer.status, answer.body.code], JSON.stringify(headers)).toEqual([403, 'invalid_origin']);
      expect(answer.body.message).toContain('http://planner.test');
    }
    expect(await snapshot(admin)).toBe(before);
    // The configured address, and a browser that sends no Origin for the app itself
    for (const headers of [{ origin: 'http://planner.test' }, { origin: '', 'sec-fetch-site': 'same-origin' }]) {
      expect((await app.request('GET', '/projects', { token: cookieOf('owner'), headers })).status).toBe(200);
      expect((await app.request('PATCH', `/projects/${P1}`, { token: cookieOf('owner'), headers, body: { title: 'x' } })).status)
        .toBe(204);
    }
  });

  it('hand strange claims to the policies as plain data', async () => {
    await seed(admin);
    await admin.query('update login.users set email = $1, name = $2 where id = $3',
      ["x' or '1'='1", '"}; reset role; --', me('stranger')]);
    const token = cookieOf('stranger');
    expect((await app.request('GET', '/projects', { token })).body.map((p) => p.id)).toEqual([P2]);
    expect((await app.request('GET', `/projects/${P1}/pending-invites`, { token })).body).toEqual([]);
  });
});

describe('input', () => {
  beforeEach(() => seed(admin));
  const owner = () => cookieOf('owner');
  const attack = "x'); drop table public.tasks; --";

  it('stores attacks as the text they are', async () => {
    const todos = [{ text: attack, '"; --': '\\\' $1 {{}}' }];
    const answer = await app.request('PUT', `/tasks/${K1}`, { token: owner(), body: task({ title: attack, notes: attack, todos }) });
    expect(answer.status).toBe(204);
    const [row] = (await app.request('GET', `/projects/${P1}/tasks`, { token: owner() })).body.filter((t) => t.id === K1);
    expect(row).toMatchObject({ title: attack, notes: attack, todos });

    const invite = await app.request('POST', `/projects/${P1}/invitations`, { token: owner(), body: { email: attack, role: 'editor' } });
    expect(invite.status).toBe(200);
    expect((await admin.query('select count(*)::int as n from public.tasks')).rows[0].n).toBe(2);
  });

  it.each([
    ['GET', `/projects/${encodeURIComponent("' or 1=1 --")}/tasks`],
    ['DELETE', `/tasks/${encodeURIComponent(`${K1}' or '1'='1`)}`],
    ['GET', `/profiles?ids=${encodeURIComponent("'),('")}`],
    ['DELETE', `/projects/${encodeURIComponent('*')}`],
  ])('refuses %s %s', async (method, path) => {
    const before = await snapshot(admin);
    expect((await app.request(method, path, { token: owner() })).status).toBe(400);
    expect(await snapshot(admin)).toBe(before);
  });

  it.each([
    ['PUT', `/tasks/${K1}`, { ...task(), created_at: '2000-01-01' }],
    ['PUT', `/tasks/${K1}`, { ...task(), 'title = title, project_id': P2 }],
    ['PATCH', `/projects/${P1}`, { owner_id: me('stranger') }],
    ['PATCH', `/projects/${P1}`, { id: P2 }],
    ['POST', '/projects', { title: 'x', owner_id: me('stranger') }],
    ['PATCH', `/tasks/${K1}`, { project_id: P2 }],
    ['PATCH', `/profiles/${me('owner')}`, { avatar_url: 'https://evil.example/x.png' }],
    ['PUT', '/settings', { density: 1, user_id: me('stranger') }],
    ['PUT', `/projects/${P1}/settings`, { user_id: me('stranger') }],
    ['PATCH', `/pending-invites/${I1}`, { email: 'evil@example.test' }],
    ['POST', '/personal-tasks', { id: NEW, title: 'x', user_id: me('stranger') }],
    ['POST', '/uploads', { ...upload(), project: { title: 'x', owner_id: me('stranger') } }],
    ['PATCH', `/projects/${P1}`, '{"__proto__": {"x": 1}}'],
    ['PATCH', `/projects/${P1}`, '[]'],
    ['PATCH', `/projects/${P1}`, 'null'],
    ['PATCH', `/projects/${P1}`, '{'],
  ])('refuses a field that may not be written: %s %s %j', async (method, path, body) => {
    const before = await snapshot(admin);
    const answer = await app.request(method, path, { token: owner(), raw: typeof body === 'string' ? body : JSON.stringify(body) });
    expect(answer.status).toBe(400);
    expect(answer.body.code).toBe('invalid_body');
    expect(await snapshot(admin)).toBe(before);
  });

  it('keeps columns that were not sent', async () => {
    await app.request('PUT', `/tasks/${K1}`, { token: owner(), body: { id: K2, project_id: P1, title: 'only', start_date: '2026-01-05' } });
    const { rows } = await admin.query('select id, title, duration, team_id from public.tasks where id = $1', [K1]);
    // The id of the address wins over the one in the body
    expect(rows).toEqual([{ id: K1, title: 'only', duration: 2, team_id: T1 }]);
  });
});

describe('answers', () => {
  beforeEach(() => seed(admin));
  const owner = () => cookieOf('owner');

  it('keep all columns and formats of the database', async () => {
    const [row] = (await app.request('GET', `/projects/${P1}/tasks`, { token: owner() })).body.filter((t) => t.id === K1);
    expect(row).toMatchObject({ start_date: '2026-01-05', team_id: T1, lane_id: L1, due_date: null, todos: [], depends_on: [], done: false });
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$/);
    const columns = (await admin.query("select column_name from information_schema.columns where table_name = 'tasks' and table_schema = 'public'")).rows;
    expect(Object.keys(row).sort()).toEqual(columns.map((c) => c.column_name).sort());
  });

  it('are never cached and sandboxed', async () => {
    for (const path of ['/projects', '/status', '/nothing']) {
      const { headers } = await app.request('GET', path, { token: owner() });
      expect(headers.get('cache-control')).toBe('no-store');
      expect(headers.get('content-security-policy')).toContain('sandbox');
      expect(headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('pass the messages of our functions', async () => {
    const answer = await app.request('PATCH', `/projects/${P1}/members/${me('admin')}`, { token: cookieOf('admin'), body: { role: 'viewer' } });
    expect(answer).toMatchObject({ status: 400, body: { code: 'P0001', message: 'Cannot change own role' } });
    const push = await app.request('POST', '/push-subscriptions', { token: owner(), body: { ...subscription('x'), language: 'fr' } });
    expect(push).toMatchObject({ status: 400, body: { message: 'Invalid language' } });
  });

  it('hide every other message and do not log what a client got wrong', async () => {
    console.error.mockClear();
    const answer = await app.request('PUT', `/tasks/${NEW}`, { token: cookieOf('viewer'), body: task({ id: NEW }) });
    expect(answer).toMatchObject({ status: 403, body: { code: '42501', message: 'Not allowed' } });
    await app.request('PUT', `/tasks/${NEW}`, { token: owner(), body: task({ id: NEW, due_date: 'secret@example.test' }) });
    await app.request('GET', `/projects/${encodeURIComponent('x\n[api] forged')}`, { token: owner() });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('log a failure of the server without secrets and on one line', async () => {
    console.error.mockClear();
    const failing = createDataApi({
      database: { run: async () => { throw new Error(`boom secret@example.test ${owner()}\n[api] forged`); } },
      login: { sessionOf: async () => ({ claims: { role: 'authenticated', sub: me('owner') } }) },
      origins: {},
    });
    const answer = await failing.request('/api/v1/projects', { headers: { cookie: owner() } });
    expect(answer.status).toBe(500);
    const log = console.error.mock.calls.join('\n');
    expect(log).toContain('[api] GET /api/v1/projects');
    expect(log).toContain('<address> <token> [api] forged');
    expect(log.split('\n')).toHaveLength(1);
  });

  it('are not cut at 1000 rows', async () => {
    await admin.query(`insert into public.tasks (project_id, title, start_date, duration)
      select $1, 'n' || i, '2026-01-05', 1 from generate_series(1, 2500) i`, [P1]);
    expect((await app.request('GET', `/projects/${P1}/tasks`, { token: owner() })).body).toHaveLength(2502);
    expect((await app.request('GET', '/tasks', { token: owner() })).body).toHaveLength(2502);
  });
});

describe('upload of a local project', () => {
  beforeEach(() => seed(admin));
  const owner = () => cookieOf('owner');
  const uuid = (kind, n) => `${kind}0000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
  const large = (count = 3000) => ({
    project: { id: NEW, title: 'Large', view_start_date: '2026-01-05', weeks_shown: 8, density: 1, unassigned_group_collapsed: true },
    teams: [{ id: uuid('a', 1), name: 'T', color: 'blue', icon: 'users', view_mode: 'gantt', position: 0 }],
    lanes: [{ id: uuid('b', 1), team_id: uuid('a', 1), name: 'L', position: 0 }],
    tasks: Array.from({ length: count }, (_, i) => ({
      id: uuid('c', i + 1), title: `t${i}`, start_date: '2026-01-05', duration: 1, team_id: uuid('a', 1), lane_id: uuid('b', 1),
      notes: 'x'.repeat(1000), position: i, todos: [], depends_on: [],
    })),
    history: [{
      id: uuid('d', 1), action: 'created', entity_type: 'task', entity_id: uuid('c', 1), entity_name: 't', changes: null,
      user_id: me('owner'), user_name: 'o', created_at: '2026-01-05T10:00:00.000Z',
    }],
  });
  const count = async (table) => (await admin.query(`select count(*)::int as n from public.${table} where project_id = $1`, [NEW])).rows[0].n;

  it('stores it all in one request', async () => {
    const answer = await app.request('POST', '/uploads', { token: owner(), body: large() });
    expect(answer).toMatchObject({ status: 200, body: { history: true, project: { id: NEW, owner_id: me('owner'), weeks_shown: 8 } } });
    expect([await count('tasks'), await count('teams'), await count('project_history')]).toEqual([3000, 1, 1]);
  });

  it.each(['teams', 'lanes', 'tasks'])('leaves nothing behind when the %s fail', async (part) => {
    const body = large(3);
    body[part].push({ ...body[part][0] });
    const before = await snapshot(admin);

    expect((await app.request('POST', '/uploads', { token: owner(), body })).status).toBe(409);
    expect(await snapshot(admin)).toBe(before);
  });

  it('keeps the project when only the history fails', async () => {
    const body = large(3);
    body.history[0].action = 'exploded';

    expect((await app.request('POST', '/uploads', { token: owner(), body })).body).toMatchObject({ history: false });
    expect([await count('tasks'), await count('project_history')]).toEqual([3, 0]);
  });

  it('cannot add to a project of someone else', async () => {
    const body = large(1);
    body.lanes[0].team_id = T3;
    const before = await snapshot(admin);

    expect((await app.request('POST', '/uploads', { token: owner(), body })).status).toBe(403);
    body.project.id = P2;
    expect((await app.request('POST', '/uploads', { token: owner(), body })).status).toBe(409);
    expect(await snapshot(admin)).toBe(before);
  });

  it('refuses too large bodies, however they are framed', async () => {
    const big = JSON.stringify({ title: 'x'.repeat(11 * 1024 * 1024) });
    expect((await app.request('PATCH', `/projects/${P1}`, { token: owner(), raw: big })).status).toBe(413);
    const many = JSON.stringify({ ids: Array.from({ length: 100_001 }, () => H1) });
    expect((await app.request('POST', '/history/delete', { token: owner(), raw: many })).status).toBe(413);
  });
});

describe('users on shared connections', () => {
  beforeEach(() => seed(admin));

  const OWN = { owner: { project: P1, other: P2 }, stranger: { project: P2, other: P1 } };

  // Reads, writes, errors of all kinds and requests the client gives up on
  const hammer = async (target, count) => {
    const results = await Promise.all(Array.from({ length: count }, async (_, i) => {
      // Both users take every kind of request
      const name = (i + Math.floor(i / 14)) % 2 ? 'stranger' : 'owner';
      const token = cookieOf(name);
      const { project, other } = OWN[name];
      const own = (answer, check) => {
        expect(answer.status).toBe(200);
        expect(check(answer.body)).toBe(true);
      };
      switch (i % 14) {
        case 0: case 1:
          return own(await target.request('GET', '/projects', { token }), (rows) => rows.length === 1 && rows[0].id === project);
        case 2: case 3:
          return own(await target.request('GET', '/personal-tasks', { token }),
            (rows) => rows.length === 1 && rows[0].id === PERSONAL[name]);
        case 4: case 5:
          return expect((await target.request('GET', `/projects/${other}`, { token })).status).toBe(404);
        case 6:
          return expect((await target.request('GET', '/projects/nope', { token })).status).toBe(400);
        case 7:
          return expect((await target.request('POST', `/projects/${other}/owner`, { token, body: { user_id: me(name) } })).status).toBe(400);
        case 8:
          return expect((await target.request('PATCH', `/projects/${other}`, { token, body: { title: `by ${name}` } })).status).toBe(204);
        case 9:
          return expect((await target.request('PATCH', `/projects/${project}`, { token, body: { title: `by ${name}` } })).status).toBe(204);
        case 10:
          return expect((await target.request('GET', '/status')).status).toBe(200);
        case 11: case 12:
          // Given up by the client at any point of the request
          return target.request('GET', '/tasks', { token, signal: AbortSignal.timeout(i % 7) })
            .then((answer) => own(answer, (rows) => rows.every((t) => t.project_id === project)))
            .catch((error) => expect(error.name).toBe('TimeoutError'));
        default:
          return own(await target.request('GET', '/settings', { token }), (row) => row.user_id === me(name));
      }
    }));
    expect(results).toHaveLength(count);
    const { rows } = await admin.query('select id, title from public.projects order by id');
    expect(rows).toEqual([{ id: P1, title: 'by owner' }, { id: P2, title: 'by stranger' }]);
  };

  const settled = () => vi.waitFor(async () => {
    const { rows } = await admin.query("select state from pg_stat_activity where usename = 'authenticator'");
    expect(rows.filter((r) => r.state !== 'idle')).toEqual([]);
  });

  it.each([1, 5])('never see each other on a pool of %i', async (max) => {
    const target = await startApp({ max });
    try {
      await hammer(target, 600);
      await settled();
    } finally {
      await target.stop();
    }
  });

  const lockedTasks = async (work) => {
    await admin.query('begin');
    await admin.query('lock table public.tasks in access exclusive mode');
    try {
      await work();
    } finally {
      await admin.query('rollback');
    }
  };
  const timingOut = async (target) => {
    await lockedTasks(async () => {
      const answers = await Promise.all(Array.from({ length: 6 }, (_, i) =>
        target.request('GET', '/tasks', { token: cookieOf(i % 2 ? 'stranger' : 'owner') })));
      expect(answers.map((a) => a.status)).toEqual(Array(6).fill(504));
    });
    await hammer(target, 140);
    await settled();
  };

  it('stay apart after statements the database gave up on', async () => {
    const target = await startApp({ max: 2, statementTimeoutMs: 300 });
    try {
      await timingOut(target);
    } finally {
      await target.stop();
    }
  });

  it('stay apart after statements this server gave up on', async () => {
    const target = await startApp({ max: 2, queryTimeoutMs: 300 });
    try {
      await timingOut(target);
    } finally {
      await target.stop();
    }
  });

  it('stay apart after lost connections', async () => {
    const target = await startApp({ max: 2 });
    const terminate = () => admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'authenticator'");
    try {
      await lockedTasks(async () => {
        const waiting = target.request('GET', '/tasks', { token: cookieOf('owner') });
        // Not on the admin connection: a transaction keeps its first view of the statistics
        const watcher = await createAdmin();
        await vi.waitFor(async () => {
          const { rows } = await watcher.query("select 1 from pg_stat_activity where usename = 'authenticator' and wait_event_type = 'Lock'");
          expect(rows).toHaveLength(1);
        });
        await watcher.end();
        await terminate();
        expect((await waiting).status).toBe(503);
      });
      await hammer(target, 140);
      await terminate();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await hammer(target, 140);
    } finally {
      await target.stop();
    }
  });
});

describe('the connection of the data API', () => {
  beforeEach(() => seed(admin));

  it('has no rights of its own', async () => {
    const client = new pg.Client(connectionString('authenticator'));
    await client.connect();
    try {
      for (const table of ['projects', 'tasks', 'profiles', 'push_subscriptions']) {
        await expect(client.query(`select * from public.${table}`)).rejects.toThrow('permission denied');
      }
    } finally {
      await client.end();
    }
  });

  it('gives no query without a role and none after the transaction', async () => {
    const work = vi.fn();
    for (const claims of [undefined, {}, { role: 'service_role' }, { role: 'postgres' }, { role: '__proto__' }]) {
      await expect(app.database.run({ claims }, work)).rejects.toThrow('No role');
    }
    expect(work).not.toHaveBeenCalled();

    const claims = { role: 'authenticated', sub: me('owner') };
    let leaked;
    await app.database.run({ claims }, async (query) => { leaked = query; });
    await expect(leaked('select 1')).rejects.toThrow('ended');
  });

  it('rolls a failed transaction back and reads without writing', async () => {
    const claims = { role: 'authenticated', sub: me('owner') };
    const before = await snapshot(admin);
    await expect(app.database.run({ claims }, async (query) => {
      await query('update public.projects set title = $1 where id = $2', ['x', P1]);
      throw new Error('later step failed');
    })).rejects.toThrow('later step failed');
    // Swallowing the error of a statement must not look like success
    await expect(app.database.run({ claims }, (query) => query('select nothing').catch(() => {}))).rejects.toThrow('rolled back');
    await expect(app.database.run({ claims, readOnly: true },
      (query) => query('delete from public.projects where id = $1', [P1]))).rejects.toThrow('read-only');
    expect(await snapshot(admin)).toBe(before);
  });

  it('reports a database that is gone', async () => {
    const target = await startApp({ url: 'postgresql://authenticator@127.0.0.1:1/app_test_api' });
    try {
      expect((await target.request('GET', '/status')).status).toBe(503);
      expect((await target.request('GET', '/projects', { token: cookieOf('owner') })).status).toBe(503);
    } finally {
      await target.stop();
    }
  });
});

describe('what one client can take', () => {
  beforeEach(() => seed(admin));

  const uploadOf = (n, size = 0) => ({
    ...upload(),
    project: { id: `${n}0000000-0000-4000-9000-000000000000`, title: 'Up' },
    teams: [],
    history: size ? [{
      id: `${n}1000000-0000-4000-9000-000000000000`, action: 'created', entity_type: 'task', entity_id: K1,
      entity_name: 'x'.repeat(size), changes: null, user_id: null, user_name: null, created_at: '2026-01-05T10:00:00.000Z',
    }] : [],
  });
  const lockedProjects = async (work) => {
    await admin.query('begin');
    await admin.query('lock table public.projects in access exclusive mode');
    try {
      await work();
    } finally {
      await admin.query('rollback');
    }
  };
  const projectLocks = async (count) => {
    const watcher = await createAdmin();
    await vi.waitFor(async () => {
      const { rows } = await watcher.query("select 1 from pg_stat_activity where usename = 'authenticator' and wait_event_type = 'Lock'");
      expect(rows).toHaveLength(count);
    });
    await watcher.end();
  };

  it('allows one upload per user and two at once', async () => {
    const send = (name, n) => app.request('POST', '/uploads', { token: cookieOf(name), body: uploadOf(n, 1_000_000) });
    const first = [];
    await lockedProjects(async () => {
      first.push(send('owner', 1), send('stranger', 2));
      await projectLocks(2);
      expect(await send('owner', 3)).toMatchObject({ status: 429, body: { code: 'busy' } });
      expect(await send('editor', 4)).toMatchObject({ status: 503, body: { code: 'server_busy' } });
    });
    expect((await Promise.all(first)).map((a) => a.status)).toEqual([200, 200]);
    expect((await send('editor', 4)).status).toBe(200);
  });

  it('frees the upload of a client that gives up in the middle of its body', async () => {
    const at = await new Promise((resolve) => {
      let sent = false;
      const abort = new AbortController();
      const body = new ReadableStream({
        pull: (controller) => {
          if (sent) return new Promise(() => {});
          sent = true;
          controller.enqueue(new TextEncoder().encode('{"project":'));
          return undefined;
        },
      });
      const request = fetch(`${app.url}/uploads`, {
        method: 'POST', headers: { cookie: cookieOf('owner'), origin: app.origin }, body, duplex: 'half', signal: abort.signal,
      });
      request.catch(() => {});
      setTimeout(() => resolve(abort), 200);
    });
    expect((await app.request('POST', '/uploads', { token: cookieOf('owner'), body: uploadOf(1) })).status).toBe(429);
    at.abort();
    await vi.waitFor(async () => {
      expect((await app.request('POST', '/uploads', { token: cookieOf('owner'), body: uploadOf(1) })).status).toBe(200);
    });
  });

  it('takes many saves of one user at once', async () => {
    const answers = await Promise.all(Array.from({ length: 500 }, (_, i) => app.request('PUT', `/tasks/${K1}`, {
      token: cookieOf('owner'), body: task({ title: `t${i}`, notes: 'x'.repeat(2000) }),
    })));
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set([204]));
  });

  it('keeps serving users while requests without a session flood it', async () => {
    const anonymous = () => app.database.run({ claims: { role: 'anon' }, readOnly: true }, (query) => query('select 1'))
      .then(() => 200, (error) => error.code);
    const flood = Array.from({ length: 600 }, (_, i) => (i % 2 ? anonymous() : app.request('GET', '/status').then((a) => a.status)));
    const own = Array.from({ length: 30 }, () => app.request('GET', '/projects', { token: cookieOf('owner') }));
    expect(new Set((await Promise.all(own)).map((a) => a.status))).toEqual(new Set([200]));
    const answers = await Promise.all(flood);
    expect(new Set(answers.filter((_, i) => i % 2 === 0))).toEqual(new Set([200]));
    expect(new Set(answers.filter((_, i) => i % 2))).toEqual(new Set([200, 'server_busy']));
    expect(await anonymous()).toBe(200);
  });

  it('notices within seconds that the database stopped answering', async () => {
    const target = await startApp();
    try {
      expect((await target.request('GET', '/status')).status).toBe(200);
      await admin.query('alter role authenticator nologin');
      await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'authenticator'");
      await vi.waitFor(async () => expect((await target.request('GET', '/status')).status).not.toBe(200), { timeout: 4000 });
    } finally {
      await admin.query('alter role authenticator login');
      await target.stop();
    }
  });

  it('limits each statement itself, whatever the database sets for the role', async () => {
    const claims = { role: 'authenticated', sub: me('owner') };
    const rows = await app.database.run({ claims }, (query) => query('show statement_timeout'));
    expect(rows).toEqual([{ statement_timeout: '8s' }]);
  });

  it('creates a profile only for the user and address of the token', async () => {
    await admin.query('delete from public.profiles where id = $1', [me('stranger')]);
    const body = { id: me('owner'), email: USERS.owner.email, display_name: 'mine' };
    const answered = await app.request('POST', '/profiles', { token: cookieOf('stranger'), body });
    expect(answered).toMatchObject({ status: 200, body: { id: me('stranger'), email: USERS.stranger.email, display_name: 'mine' } });
  });
});
