// The live updates against a real Postgres: what the triggers announce and what
// reaches the WebSocket of each user.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import {
  IDS, USERS, connectionString, cookieFor, cookieOf, createAdmin, seed, sessionTokenOf, startApp,
} from '../api/testDatabase.js';
import { LIMITS } from './hub.js';
import { APPLICATION_NAME, CHANNEL, createListener } from './listener.js';

const { P1, P2, T1, T2, T3, L1, K1, K2, NEW } = IDS;
const MEMBERS = ['owner', 'admin', 'editor', 'viewer'];
const me = (name) => USERS[name].id;
const pause = (ms = 150) => new Promise((resolve) => { setTimeout(resolve, ms); });

let admin;
let app;
let clients = [];
let apps = [];

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  admin = await createAdmin();
});
afterAll(() => admin.end());

const start = async (live = {}) => {
  const started = await startApp({ live });
  apps.push(started);
  await listening();
  return started;
};
const listeners = () => admin.query('select pid from pg_stat_activity where application_name = $1 and query like $2',
  [APPLICATION_NAME, 'listen%']);
const listening = () => vi.waitFor(async () => expect((await listeners()).rows.length).toBeGreaterThan(0));

beforeEach(async () => {
  await seed(admin);
  app = await start();
});
afterEach(async () => {
  clients.forEach((c) => c.socket.close());
  clients = [];
  await Promise.all(apps.map((a) => a.stop()));
  apps = [];
});

// With the cookie and the Origin a browser sends along
const socketTo = (target, cookie, origin = target.origin) => new WebSocket(`ws://127.0.0.1:${target.port}/api/v1/live`,
  { headers: { ...(cookie && { cookie }), ...(origin && { origin }) } });

const open = async (target = app, cookie = cookieOf('owner'), origin = target.origin) => {
  const socket = socketTo(target, cookie, origin);
  const client = { socket, messages: [], code: null };
  client.closed = new Promise((resolve) => { socket.onclose = (event) => { client.code = event.code; resolve(event.code); }; });
  socket.onmessage = (event) => client.messages.push(JSON.parse(event.data));
  socket.onerror = () => {};
  client.send = (message) => socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  client.of = (type) => client.messages.filter((m) => m.type === type);
  client.changes = () => client.of('change').map((m) => `${m.event} ${m.table} ${m.row?.id ?? m.id}`);
  client.users = () => client.of('presence').at(-1)?.users.map((u) => u.displayName).sort();
  await new Promise((resolve) => { socket.onopen = resolve; });
  clients.push(client);
  return client;
};
const join = async (name, projectId = P1, target = app) => {
  const client = await open(target, cookieOf(name));
  client.send({ type: 'auth', projectId });
  await vi.waitFor(() => expect(client.of('ready')).toHaveLength(1));
  return client;
};
const everyone = () => Promise.all(MEMBERS.map((name) => join(name)));
const until = (check) => vi.waitFor(check, { timeout: 5000, interval: 20 });

describe('the triggers', () => {
  let heard;
  const listen = async () => {
    const listener = await createAdmin();
    heard = [];
    listener.on('notification', ({ payload }) => heard.push(JSON.parse(payload)));
    await listener.query(`listen ${CHANNEL}`);
    return listener;
  };
  const announced = async (sql, values) => {
    const listener = await listen();
    try {
      await admin.query(sql, values);
      await listener.query('select 1');
      return heard.map(({ t, o, p, i, u }) => [t, o, p, i ?? u].join(' ')).sort();
    } finally {
      await listener.end();
    }
  };

  it('announce ids and nothing else', async () => {
    const listener = await listen();
    try {
      await admin.query("update public.tasks set title = 'secret', notes = repeat('x', 20000) where id = $1", [K1]);
      await listener.query('select 1');
      expect(heard).toEqual([{ t: 'tasks', o: 'UPDATE', p: P1, i: K1, u: null }]);
    } finally {
      await listener.end();
    }
  });

  it.each([
    ['a new Lane', 'insert into public.lanes (id, team_id, name) values ($1, $2, $3)', [NEW, T2, 'n'], [`lanes INSERT ${P1} ${NEW}`]],
    ['a Lane moved between Teams', 'update public.lanes set team_id = $1 where id = $2', [T2, L1], [`lanes UPDATE ${P1} ${L1}`]],
    ['a Lane moved to another project', 'update public.lanes set team_id = $1 where id = $2', [T3, L1],
      [`lanes DELETE ${P1} ${L1}`, `lanes INSERT ${P2} ${L1}`]],
    ['a Task moved to another project', 'update public.tasks set project_id = $1, team_id = null, lane_id = null where id = $2',
      [P2, K2], [`tasks DELETE ${P1} ${K2}`, `tasks INSERT ${P2} ${K2}`]],
    ['a removed member', 'delete from public.project_members where project_id = $1 and user_id = $2', [P1, me('editor')],
      [`project_members DELETE ${P1} ${me('editor')}`]],
    ['a membership given to someone else', 'update public.project_members set user_id = $1 where user_id = $2',
      [me('stranger'), me('editor')],
      [`project_members DELETE ${P1} ${me('editor')}`, `project_members UPDATE ${P1} ${me('stranger')}`]],
    ['a membership moved to another project', 'update public.project_members set project_id = $1 where user_id = $2',
      [P2, me('editor')],
      [`project_members DELETE ${P1} ${me('editor')}`, `project_members UPDATE ${P2} ${me('editor')}`]],
  ])('announce %s', async (_name, sql, values, expected) => {
    expect(await announced(sql, values)).toEqual(expected.sort());
  });

  it('let a Team go with its Lanes, which its own event covers', async () => {
    const events = await announced('delete from public.teams where id = $1', [T1]);
    expect(events).toEqual([`tasks UPDATE ${P1} ${K1}`, `teams DELETE ${P1} ${T1}`]);
  });

  it('let a project go with everything in it', async () => {
    const events = await announced('delete from public.projects where id = $1', [P1]);
    expect(events).toContain(`projects DELETE ${P1} ${P1}`);
    expect(events.every((e) => e.split(' ')[2] === P1)).toBe(true);
  });

  it('let an account go with its projects', async () => {
    await admin.query('delete from login.users where id = $1', [me('owner')]);
    expect((await admin.query('select 1 from public.projects where id = $1', [P1])).rows).toEqual([]);
  });

  it('cannot be called by users', async () => {
    const { rows } = await admin.query(`select has_function_privilege(r, 'public.notify_live_change()', 'execute') as may
      from unnest(array['anon', 'authenticated']) r`);
    expect(rows.map((r) => r.may)).toEqual([false, false]);
  });
});

describe('who gets something', () => {
  it.each([
    ['no session', () => null, { projectId: P1 }, 4001],
    ['a forged session', () => cookieFor(sessionTokenOf('owner'), 'x'.repeat(40)), { projectId: P1 }, 4001],
    ['a session that does not exist', () => cookieFor('session-of-nobody'), { projectId: P1 }, 4001],
    ['a token of an older version', () => null, { token: 'a.b.c', projectId: P1 }, 4001],
    ['a stranger', () => cookieOf('stranger'), { projectId: P1 }, 4003],
    ['a project that does not exist', () => cookieOf('owner'), { projectId: NEW }, 4003],
    ['no project', () => cookieOf('owner'), {}, 1008],
    ['a project id that is none', () => cookieOf('owner'), { projectId: "' or true" }, 1008],
  ])('nothing with %s', async (_name, cookie, message, code) => {
    const client = await open(app, cookie());
    client.send({ type: 'auth', ...message });
    expect(await client.closed).toBe(code);
    expect(client.messages).toEqual([]);
  });

  it.each([
    ['another first message', { type: 'profile' }],
    ['a message that is no JSON', 'hello'],
    ['an unknown message', { type: 'subscribe' }],
  ])('nothing after %s', async (_name, message) => {
    const client = await open();
    client.send(message);
    expect(await client.closed).toBe(1008);
    expect(client.messages).toEqual([]);
  });

  // A page of another site can open a WebSocket, and the browser sends the cookie
  it.each([
    ['of another site', 'https://evil.example'],
    ['that is hidden', 'null'],
    ['that is missing', ''],
  ])('refuses the handshake with an Origin %s', async (_name, origin) => {
    const socket = socketTo(app, cookieOf('owner'), origin);
    await new Promise((resolve) => { socket.onerror = resolve; });
    expect(app.live.size()).toBe(0);
  });

  it.each(MEMBERS)('the %s gets the changes', async (name) => {
    const client = await join(name);
    await admin.query("update public.tasks set title = 'new' where id = $1", [K1]);
    await until(() => expect(client.changes()).toEqual([`UPDATE tasks ${K1}`]));
    expect(client.of('change')[0].row).toMatchObject({ id: K1, project_id: P1, title: 'new', team_id: T1, lane_id: L1 });
    expect(client.of('change')[0].row).not.toHaveProperty('xmin');
  });

  it('every kind of change, in the order they happened', async () => {
    const client = await join('viewer');
    await admin.query('begin');
    await admin.query("insert into public.teams (id, project_id, name) values ($1, $2, 'n')", [NEW, P1]);
    await admin.query("insert into public.lanes (id, team_id, name) values ($1, $2, 'n')", [NEW, NEW]);
    await admin.query('update public.tasks set team_id = $1, lane_id = $1 where id = $2', [NEW, K2]);
    await admin.query("update public.projects set title = 'renamed' where id = $1", [P1]);
    await admin.query('commit');
    await until(() => expect(client.changes()).toEqual(
      [`INSERT teams ${NEW}`, `INSERT lanes ${NEW}`, `UPDATE tasks ${K2}`, `UPDATE projects ${P1}`]));

    client.messages.length = 0;
    await admin.query('delete from public.teams where id = $1', [NEW]);
    // The database clears the reference of the Task after it has deleted the Team
    await until(() => expect(client.changes()).toEqual([`DELETE teams ${NEW}`, `UPDATE tasks ${K2}`]));
  });

  it('nothing of another project, neither rows nor ids', async () => {
    const own = await join('owner');
    const other = await join('stranger', P2);
    await admin.query("update public.tasks set title = 'x' where project_id = $1", [P1]);
    await admin.query("update public.lanes set name = 'x' where id = $1", [L1]);
    await admin.query('delete from public.lanes where id = $1', [L1]);
    await admin.query('delete from public.tasks where id = $1', [K1]);
    await admin.query('delete from public.teams where id = $1', [T2]);
    await until(() => expect(own.changes()).toContain(`DELETE teams ${T2}`));
    await pause();
    expect(own.changes()).toContain(`DELETE lanes ${L1}`);
    expect(other.changes()).toEqual([]);
  });

  it('the last state of a row, never an older one after it', async () => {
    const client = await join('editor');
    for (let i = 1; i <= 60; i += 1) await admin.query('update public.tasks set position = $1 where id = $2', [i, K1]);
    await until(() => expect(client.of('change').at(-1)?.row.position).toBe(60));
    const seen = client.of('change').map((m) => m.row.position);
    expect(seen).toEqual([...new Set(seen)].sort((a, b) => a - b));
  });

  it('one request to load again instead of hundreds of changes', async () => {
    const clientsOfProject = await everyone();
    const other = await join('stranger', P2);
    await admin.query(`insert into public.tasks (project_id, title, start_date, duration)
      select $1, 'n', '2026-01-05', 1 from generate_series(1, 500)`, [P1]);
    await until(() => clientsOfProject.forEach((c) => expect(c.of('resync')).toHaveLength(1)));
    await pause();
    clientsOfProject.forEach((c) => expect(c.of('change')).toEqual([]));
    expect(other.of('resync')).toEqual([]);
  });
});

describe('the end of access', () => {
  it('closes at once when the member is removed, before anything else is sent', async () => {
    const removed = await join('editor');
    const staying = await join('owner');
    await admin.query('begin');
    await admin.query('delete from public.project_members where project_id = $1 and user_id = $2', [P1, me('editor')]);
    await admin.query("update public.tasks set title = 'without you' where id = $1", [K1]);
    await admin.query('commit');
    expect(await removed.closed).toBe(4003);
    await admin.query('delete from public.tasks where id = $1', [K1]);
    await until(() => expect(staying.changes()).toContain(`DELETE tasks ${K1}`));
    expect(removed.of('change')).toEqual([]);
    await until(() => expect(staying.users()).toEqual(['owner']));
  });

  it('closes without any change of the content', async () => {
    const removed = await join('viewer');
    await admin.query('delete from public.project_members where project_id = $1 and user_id = $2', [P1, me('viewer')]);
    expect(await removed.closed).toBe(4003);
  });

  it.each([
    ['given to someone else', 'update public.project_members set user_id = $1 where user_id = $2', () => [me('stranger'), me('editor')]],
    ['moved to another project', 'update public.project_members set project_id = $1 where user_id = $2', () => [P2, me('editor')]],
  ])('closes when the membership is %s', async (_name, sql, values) => {
    const client = await join('editor');
    await admin.query(sql, values());
    expect(await client.closed).toBe(4003);
  });

  it('checks the access again with the sessions, in case an event was missed', async () => {
    const target = await start({ limits: { ...LIMITS, sessionMs: 200 } });
    const client = await join('editor', P1, target);
    const staying = await join('viewer', P1, target);
    await admin.query('alter table public.project_members disable trigger project_members_live');
    try {
      await admin.query('delete from public.project_members where user_id = $1', [me('editor')]);
    } finally {
      await admin.query('alter table public.project_members enable trigger project_members_live');
    }
    expect(await client.closed).toBe(4003);
    expect(staying.code).toBeNull();
  });

  it('keeps the connection over a new role and a transfer of the project', async () => {
    const [owner, editor] = [await join('owner'), await join('editor')];
    await admin.query("update public.project_members set role = 'viewer' where user_id = $1", [me('editor')]);
    await admin.query('begin');
    await admin.query('update public.projects set owner_id = $1 where id = $2', [me('admin'), P1]);
    await admin.query("insert into public.project_members (project_id, user_id, role) values ($1, $2, 'admin')", [P1, me('owner')]);
    await admin.query('commit');
    await admin.query("update public.tasks set title = 'still here' where id = $1", [K1]);
    await until(() => [owner, editor].forEach((c) => expect(c.changes()).toContain(`UPDATE tasks ${K1}`)));
    expect([owner.code, editor.code]).toEqual([null, null]);
  });

  it('closes everyone when the project is deleted', async () => {
    const all = await everyone();
    await admin.query('delete from public.projects where id = $1', [P1]);
    expect(await Promise.all(all.map((c) => c.closed))).toEqual([4004, 4004, 4004, 4004]);
  });

  it('closes at once when the server ends the sessions of the user', async () => {
    const [editor, viewer] = [await join('editor'), await join('viewer')];
    await app.login.revoke(me('editor'));
    expect(await editor.closed).toBe(4001);
    await pause();
    expect(viewer.code).toBeNull();
  });

  it('keeps the connection of the session that stays', async () => {
    const client = await join('editor');
    await app.login.revoke(me('editor'), USERS.editor.session);
    await pause();
    expect(client.code).toBeNull();
  });

  it.each([
    ['expires', "update login.sessions set expires_at = now() - interval '1 second' where user_id = $1"],
    ['is removed in the database', 'delete from login.sessions where user_id = $1'],
  ])('closes when the session %s', async (_name, sql) => {
    const target = await start({ limits: { ...LIMITS, sessionMs: 200 } });
    const [editor, viewer] = [await join('editor', P1, target), await join('viewer', P1, target)];
    await admin.query(sql, [me('editor')]);
    expect(await editor.closed).toBe(4001);
    expect(viewer.code).toBeNull();
  });
});

describe('while something is being read', () => {
  // A notification of another connection, as the lock is held by a transaction
  const notify = async (change) => {
    const other = await createAdmin();
    await other.query('select pg_notify($1, $2)', [CHANNEL, JSON.stringify(change)]);
    await other.end();
  };
  const locked = async (table, work) => {
    await admin.query('begin');
    await admin.query(`lock table public.${table} in access exclusive mode`);
    try {
      await work();
    } finally {
      await admin.query('rollback');
    }
  };
  const waitingForLock = async () => {
    const watcher = await createAdmin();
    await until(async () => expect((await watcher.query(
      "select 1 from pg_stat_activity where usename = 'authenticator' and wait_event_type = 'Lock'")).rows).toHaveLength(1));
    await watcher.end();
  };

  it('a deleted project is no news to a connection still being checked', async () => {
    const client = await open(app, cookieOf('stranger'));
    await locked('projects', async () => {
      client.send({ type: 'auth', projectId: P1 });
      await waitingForLock();
      await notify({ t: 'projects', o: 'DELETE', p: P1, i: P1 });
      expect(await client.closed).toBe(4003);
    });
  });

  it('a connection that joins during a batch is told to load again', async () => {
    const first = await join('owner');
    let second;
    await locked('tasks', async () => {
      await notify({ t: 'tasks', o: 'UPDATE', p: P1, i: K1 });
      await waitingForLock();
      second = await join('editor');
    });
    await until(() => expect(first.changes()).toEqual([`UPDATE tasks ${K1}`]));
    await until(() => expect(second.of('resync')).toHaveLength(1));
  });

  it('a change still waiting when a connection joins reaches it', async () => {
    const target = await start({ limits: { ...LIMITS, batchMs: 1000 } });
    await join('owner', P1, target);
    await notify({ t: 'tasks', o: 'UPDATE', p: P1, i: K1 });
    const second = await join('editor', P1, target);
    await until(() => expect(second.changes()).toEqual([`UPDATE tasks ${K1}`]));
  });

  it('too many rows are not collected', async () => {
    const target = await start({ limits: { ...LIMITS, batchRows: 5, batchMs: 500 } });
    const client = await join('owner', P1, target);
    await admin.query(`insert into public.tasks (project_id, title, start_date, duration)
      select $1, 'n', '2026-01-05', 1 from generate_series(1, 50)`, [P1]);
    await pause(100);
    expect(target.live.queued(P1)).toBe(0);
    await until(() => expect(client.of('resync')).toHaveLength(1));
    await pause();
    expect(client.changes()).toEqual([]);
  });
});

describe('presence', () => {
  it('lists every user once, with the name and picture of the database', async () => {
    await admin.query('update public.profiles set avatar_url = $1 where id = $2', ['/avatars/v1/a/b.png', me('owner')]);
    const first = await open();
    first.send({ type: 'auth', projectId: P1, displayName: 'Somebody else', userId: me('admin') });
    const second = await join('owner');
    const editor = await join('editor');
    await until(() => expect(first.users()).toEqual(['editor', 'owner']));
    expect(first.of('presence').at(-1).users.find((u) => u.userId === me('owner'))).toEqual(
      { userId: me('owner'), displayName: 'owner', email: USERS.owner.email, avatarUrl: '/avatars/v1/a/b.png' });

    second.socket.close();
    await pause();
    expect(editor.users()).toEqual(['editor', 'owner']);
    first.socket.close();
    await until(() => expect(editor.users()).toEqual(['editor']));
  });

  it('keeps a user who connects again while the old connection is still there', async () => {
    const watcher = await join('editor');
    const old = await join('owner');
    await join('owner');
    await until(() => expect(watcher.users()).toEqual(['editor', 'owner']));
    old.socket.close();
    await pause();
    expect(watcher.users()).toEqual(['editor', 'owner']);
  });

  it('reads a changed name again when asked', async () => {
    const client = await join('owner');
    await admin.query("update public.profiles set display_name = 'Renamed' where id = $1", [me('owner')]);
    client.send({ type: 'profile' });
    await until(() => expect(client.users()).toEqual(['Renamed']));
  });

  it('shows nobody of another project', async () => {
    const own = await join('owner');
    await join('stranger', P2);
    await pause();
    expect(own.users()).toEqual(['owner']);
  });
});

describe('the database going away', () => {
  it('has everyone load again once it listens again', async () => {
    const client = await join('owner');
    const before = client.of('resync').length;
    await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1', [APPLICATION_NAME]);
    await admin.query("update public.tasks set title = 'missed' where id = $1", [K1]);
    await until(() => expect(client.of('resync').length).toBeGreaterThan(before));
    client.messages.length = 0;
    await listening();
    await admin.query("update public.tasks set title = 'heard' where id = $1", [K1]);
    await until(() => expect(client.of('change').at(-1)?.row.title).toBe('heard'));
  });

  // A cut network or a host that froze closes no connection
  it('is noticed by the listener also when nothing says so', async () => {
    // The folder of the socket of the test database and its port
    const query = new URLSearchParams(connectionString('authenticator').split('?')[1]);
    const [host, port] = [query.get('host'), query.get('port')];
    const folder = mkdtempSync(joinPath(tmpdir(), 'pg-'));
    let silent = false;
    const sockets = [];
    const proxy = createServer((client) => {
      const server = connect(joinPath(host, `.s.PGSQL.${port}`));
      sockets.push(client, server);
      client.on('data', (data) => { if (!silent) server.write(data); });
      server.on('data', (data) => { if (!silent) client.write(data); });
      for (const socket of [client, server]) socket.on('error', () => {});
    });
    proxy.listen(joinPath(folder, `.s.PGSQL.${port}`));
    const onListening = vi.fn();
    const listener = createListener({
      connectionString: `postgresql://authenticator@/app_test_api?host=${encodeURIComponent(folder)}&port=${port}`,
      onListening, onNotification: () => {}, heartbeatMs: 100, timeoutMs: 300,
    });
    try {
      await until(() => expect(onListening).toHaveBeenCalledTimes(1));
      silent = true;
      await pause(800);
      silent = false;
      await until(() => expect(onListening).toHaveBeenCalledTimes(2));
    } finally {
      listener.stop();
      sockets.forEach((socket) => socket.destroy());
      proxy.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('closes a connection whose changes cannot be read', async () => {
    const client = await join('owner');
    await admin.query('begin');
    await admin.query('select pg_notify($1, $2)', [CHANNEL, JSON.stringify({ t: 'tasks', o: 'UPDATE', p: P1, i: K1 })]);
    await admin.query('revoke select on public.tasks from authenticated');
    await admin.query('commit');
    try {
      expect(await client.closed).toBe(1011);
    } finally {
      await admin.query('grant select on public.tasks to authenticated');
    }
  });

  it('ignores notifications it does not know', async () => {
    const client = await join('owner');
    for (const payload of ['nonsense', '{}', `{"t":"profiles","o":"DELETE","p":"${P1}","i":"${K1}"}`,
      `{"t":"tasks","o":"UPDATE","p":"${P1}","i":"x"}`]) {
      await admin.query('select pg_notify($1, $2)', [CHANNEL, payload]);
    }
    await pause();
    expect(client.changes()).toEqual([]);
    expect(client.code).toBeNull();
  });
});

describe('limits', () => {
  const limited = (limits) => start({ limits: { ...LIMITS, ...limits } });

  it('close a connection that names no project in time', async () => {
    const target = await limited({ authMs: 100 });
    const client = await open(target);
    expect(await client.closed).toBe(4008);
  });

  it('close on a message that is too large', async () => {
    const client = await open();
    client.send('x'.repeat(21 * 1024));
    expect(await client.closed).toBe(1009);
  });

  it('close a client that sends too much', async () => {
    const client = await join('owner');
    for (let i = 0; i < 101; i += 1) client.send({ type: 'ping' });
    expect(await client.closed).toBe(1008);
  });

  it('answer the ping of a client', async () => {
    const client = await join('owner');
    client.send({ type: 'ping' });
    await until(() => expect(client.of('pong')).toHaveLength(1));
  });

  it('hold a user to their number of connections', async () => {
    const target = await limited({ connectionsPerUser: 2 });
    await join('owner', P1, target);
    await join('owner', P1, target);
    const third = await open(target);
    third.send({ type: 'auth', projectId: P1 });
    expect(await third.closed).toBe(1013);
    await join('editor', P1, target);
  });

  it('drop the oldest connection without a token for a new one', async () => {
    const target = await limited({ unauthenticated: 2 });
    const oldest = await open(target);
    const newer = await open(target);
    await join('owner', P1, target);
    expect(await oldest.closed).toBe(1006);
    expect(newer.code).toBeNull();
    expect(target.live.size()).toBe(2);
  });

  it('drop one without a token when the server is full', async () => {
    const target = await limited({ connections: 2 });
    await join('owner', P1, target);
    const silent = await open(target);
    await join('editor', P1, target);
    expect(await silent.closed).toBe(1006);
    expect(target.live.size()).toBe(2);
  });

  it('refuse the handshake when signed-in connections fill the server', async () => {
    const target = await limited({ connections: 1 });
    await join('owner', P1, target);
    const socket = socketTo(target, cookieOf('editor'));
    await new Promise((resolve) => { socket.onerror = resolve; });
  });

  // A client that speaks the protocol by hand, so that it can stop taking part
  const byHand = async (target) => {
    const socket = connect(target.port, '127.0.0.1');
    socket.on('error', () => {});
    socket.write('GET /api/v1/live HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'
      + `Origin: http://x\r\nCookie: ${cookieOf('owner')}\r\n`
      + 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
    await once(socket, 'data');
    const text = Buffer.from(JSON.stringify({ type: 'auth', projectId: P1 }));
    // One masked text frame, the mask of zeros
    socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | 126, text.length >> 8, text.length & 255, 0, 0, 0, 0]), text]));
    await once(socket, 'data');
    return socket;
  };

  it('drop a connection that answers no ping', async () => {
    const target = await limited({ pingMs: 100 });
    const answering = await join('editor', P1, target);
    const silent = await byHand(target);
    silent.resume();
    await once(silent, 'close');
    expect(answering.code).toBeNull();
    await until(() => expect(target.live.size()).toBe(1));
  });

  it('drop a client that does not read', async () => {
    const target = await limited({ batchMs: 1 });
    const reading = await join('editor', P1, target);
    const stuck = await byHand(target);
    stuck.pause();
    for (let i = 0; i < 40 && target.live.size() > 1; i += 1) {
      await admin.query("update public.tasks set notes = repeat('x', 500000), position = $1 where id = $2", [i, K1]);
      await until(() => expect(reading.of('change').at(-1)?.row.position).toBe(i));
    }
    await until(() => expect(target.live.size()).toBe(1));
    expect(reading.code).toBeNull();
    stuck.destroy();
  });

  it('say goodbye when the server stops', async () => {
    const all = await everyone();
    app.live.stop();
    expect(await Promise.all(all.map((c) => c.closed))).toEqual([1001, 1001, 1001, 1001]);
    expect(app.live.size()).toBe(0);
  });
});

describe('the rights of the reads', () => {
  it('are those of each user', async () => {
    const run = vi.spyOn(app.database, 'run');
    await everyone();
    run.mockClear();
    await admin.query("update public.tasks set title = 'x' where id = $1", [K1]);
    await until(() => expect(run).toHaveBeenCalledTimes(MEMBERS.length));
    expect(run.mock.calls.map(([{ claims }]) => claims.sub).sort()).toEqual(MEMBERS.map(me).sort());
    expect(run.mock.calls.every(([{ claims, readOnly }]) => claims.role === 'authenticated' && readOnly)).toBe(true);
  });
});
