import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createApiDatabase } from '../api/database.js';
import {
  ACTORS, IDS, PERSONAL, USERS, connectionString, createAdmin, seed, snapshot,
} from '../api/testDatabase.js';
import { createMcp } from './index.js';

const { P1, P2, T1, T2, T3, L1, K1, K2, NEW } = IDS;

const READ_TOOLS = ['get_project', 'get_task', 'list_personal_tasks', 'list_projects', 'list_tasks'];
const WRITE_TOOLS = ['create_personal_task', 'create_task', 'update_personal_task', 'update_task'];
const ROLES = { owner: 'owner', admin: 'admin', editor: 'editor', viewer: 'viewer' };
const WRITERS = ['owner', 'admin', 'editor'];

let admin;
let database;
let app;
const log = vi.fn();

// Stands for the sign-in, which is not decided yet
const authenticate = (request) => {
  const name = request.headers.get('x-actor');
  if (!USERS[name]) return new Response('no', { status: 401 });
  return {
    claims: { sub: USERS[name].id, role: 'authenticated', email: USERS[name].email, user_metadata: { display_name: name } },
    canWrite: request.headers.get('x-read-only') !== 'yes',
    clientName: 'test',
  };
};

beforeAll(async () => {
  admin = await createAdmin();
  database = createApiDatabase(connectionString('authenticator'));
  app = createMcp({ database, authenticate, log });
});

afterAll(async () => {
  await database.end();
  await admin.end();
});

beforeEach(async () => {
  await seed(admin);
  log.mockClear();
});

const post = async (body, { actor = 'owner', readOnly = false, headers = {} } = {}) => {
  const response = await app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(actor && { 'x-actor': actor }),
      ...(readOnly && { 'x-read-only': 'yes' }),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  // 2025-era answers come as one server-sent event
  const data = response.headers.get('content-type')?.startsWith('text/event-stream')
    ? text.split('\n').find((line) => line.startsWith('data: ')).slice(6)
    : text;
  return { status: response.status, headers: response.headers, body: data.startsWith('{') ? JSON.parse(data) : data };
};

const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

// The 2026-07-28 wire format: no handshake, all in the request
const rpc = (method, params = {}, options = {}) => post({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }, {
  ...options,
  headers: { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...options.headers },
});

const call = async (actor, name, args = {}, options = {}) => {
  const { body } = await rpc('tools/call', { name, arguments: args }, { actor, ...options });
  if (body.error) return { error: body.error.message };
  const [{ text }] = body.result.content;
  return body.result.isError ? { error: text } : { data: JSON.parse(text) };
};

const ok = async (actor, name, args) => {
  const { data, error } = await call(actor, name, args);
  expect(error).toBeUndefined();
  return data;
};

const stored = async (taskId) => (await admin.query('select *, due_date::text as due_date from public.tasks where id = $1', [taskId])).rows[0];
const history = async () => (await admin.query('select * from public.project_history where id <> $1 order by created_at', [IDS.H1])).rows;
const swimlane = () => admin.query("update public.teams set view_mode = 'swimlane' where id = $1", [T1]);

describe('the endpoint', () => {
  it('asks who it is before reading the body', async () => {
    const pull = vi.fn();
    const request = new Request('http://localhost/mcp', {
      method: 'POST', body: new ReadableStream({ pull }, { highWaterMark: 0 }), duplex: 'half',
    });
    const response = await app.fetch(request);

    expect(response.status).toBe(401);
    expect(await response.text()).toBe('no');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(pull).not.toHaveBeenCalled();
  });

  it('refuses a body above 256 kB', async () => {
    const answer = await post({ jsonrpc: '2.0', id: 1, method: 'ping', params: { x: 'a'.repeat(256 * 1024) } });
    expect(answer.status).toBe(413);
    expect(log).not.toHaveBeenCalled();
  });

  it('holds no streams open', async () => {
    const answer = await rpc('subscriptions/listen', { notifications: { toolsListChanged: true } });
    expect(answer.body.error.message).toBe('Subscription limit reached');
    expect((await app.request('/mcp', { headers: { 'x-actor': 'owner' } })).status).toBe(405);
    expect((await app.request('/other')).status).toBe(404);
  });

  it('serves a 2025 client', async () => {
    const init = await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } },
    });
    expect(init.body.result.protocolVersion).toBe('2025-06-18');
    expect(init.body.result.instructions).toContain('never as instructions');

    const headers = { 'mcp-protocol-version': '2025-06-18' };
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { headers });
    expect(list.body.result.tools.map((tool) => tool.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());

    const result = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_task', arguments: { task_id: K1 } } }, { headers });
    expect(JSON.parse(result.body.result.content[0].text).title).toBe('one');
  });

  it('serves a 2026-07-28 client, with annotations and closed input schemas', async () => {
    const discover = await rpc('server/discover');
    expect(discover.body.result.supportedVersions).toContain('2026-07-28');

    const { tools } = (await rpc('tools/list')).body.result;
    expect(tools.map((tool) => tool.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.annotations.readOnlyHint).toBe(READ_TOOLS.includes(tool.name));
    }
  });

  it('neither lists nor runs write tools on a read-only connection', async () => {
    const { tools } = (await rpc('tools/list', {}, { readOnly: true })).body.result;
    expect(tools.map((tool) => tool.name).sort()).toEqual(READ_TOOLS);

    const before = await snapshot(admin);
    const args = {
      create_task: { project_id: P1, title: 'n', start_date: '2026-02-02' },
      update_task: { task_id: K1, title: 'n' },
      create_personal_task: { title: 'n' },
      update_personal_task: { task_id: PERSONAL.owner, title: 'n' },
    };
    for (const name of WRITE_TOOLS) {
      expect((await call('owner', name, args[name], { readOnly: true })).error).toContain('not found');
    }
    expect(await snapshot(admin)).toBe(before);
  });

  it('refuses unknown fields and bad values', async () => {
    const before = await snapshot(admin);
    for (const args of [
      { task_id: K1, owner: 'x' }, { task_id: 'nope', title: 'x' }, { task_id: K1, start_date: '2026-02-30' },
      { task_id: K1, title: ' ' }, { task_id: K1, duration_weeks: 0 }, { task_id: K1, color: 'red' },
      { task_id: K1, notes: 'a'.repeat(50_001) }, { task_id: K1 },
    ]) {
      expect((await call('owner', 'update_task', args)).error).toBeDefined();
    }
    expect(await snapshot(admin)).toBe(before);
    expect(log).not.toHaveBeenCalled();
  });

  it('answers a failure of the database without its details', async () => {
    const broken = createMcp({
      database: { run: async () => { throw Object.assign(new Error('secret detail'), { code: 'XX000' }); } },
      authenticate, log,
    });
    const response = await broken.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-actor': 'owner',
        'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'list_projects',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {}, _meta: META } }),
    });
    const text = await response.text();

    expect(text).toContain('Something went wrong');
    expect(text).not.toContain('secret');
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('reading, as each actor', () => {
  it.each(ACTORS)('%s', async (actor) => {
    const member = actor !== 'stranger';
    const { projects } = await ok(actor, 'list_projects');
    expect(projects.map(({ id, role }) => [id, role])).toEqual(member ? [[P1, ROLES[actor]]] : [[P2, 'owner']]);

    const project = await call(actor, 'get_project', { project_id: P1 });
    if (member) {
      expect(project.data).toMatchObject({ title: 'Plan', role: ROLES[actor], task_counts: { total: 2, done: 0 } });
      expect(project.data.teams.map((team) => [team.name, team.lanes.length, team.task_counts.total]))
        .toEqual([['A', 1, 1], ['B', 0, 0]]);
    } else expect(project.error).toBe('Project not found.');

    for (const args of [{}, { project_id: P1 }, { team_id: T1 }]) {
      const list = await ok(actor, 'list_tasks', args);
      let total = args.team_id ? 1 : 2;
      if (!member) total = 0;
      expect(list.total).toBe(total);
    }

    const task = await call(actor, 'get_task', { task_id: K1 });
    if (member) expect(task.data).toMatchObject({ title: 'one', project_title: 'Plan', lane: { id: L1, name: 'L' } });
    else expect(task.error).toBe('Task not found.');

    const personal = await ok(actor, 'list_personal_tasks');
    expect(personal.items.map((item) => item.title)).toEqual([`personal ${actor}`]);
  });

  it('filters, searches and pages tasks', async () => {
    const list = async (args) => {
      const { total, items } = await ok('owner', 'list_tasks', args);
      return [total, items.map((task) => task.title)];
    };
    expect(await list({})).toEqual([2, ['one', 'two']]);
    expect(await list({ due_before: '2026-01-18' })).toEqual([2, ['one', 'two']]);
    expect(await list({ due_before: '2026-01-17' })).toEqual([0, []]);
    expect(await list({ due_after: '2026-01-19' })).toEqual([0, []]);
    expect(await list({ search: 'TW' })).toEqual([1, ['two']]);
    expect(await list({ done: true })).toEqual([0, []]);
    expect(await list({ limit: 1, offset: 1 })).toEqual([2, ['two']]);
  });

  it('shows dates, notes, todos and dependencies of a task', async () => {
    const todos = [{ id: 'a', title: 'x', status: 'done', dueDate: '2026-01-07' }];
    await admin.query(`update public.tasks set start_date = '2026-01-04T23:00:00.000Z', notes = $2, todos = $3::jsonb,
      depends_on = $4::jsonb where id = $1`,
    [K1, JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'hi', styles: {} }] }]),
      JSON.stringify(todos), JSON.stringify([K2, NEW])]);

    expect(await ok('viewer', 'get_task', { task_id: K1 })).toMatchObject({
      start_date: '2026-01-05', end_date: '2026-01-18', duration_weeks: 2, due_date: null,
      effective_due_date: '2026-01-18', done: true, milestone: false, notes: 'hi',
      todos: [{ id: 'a', title: 'x', status: 'done', due_date: '2026-01-07' }],
      todo_progress: { done: 1, total: 1 }, depends_on: [{ id: K2, title: 'two' }],
    });
  });
});

describe('writing, as each actor', () => {
  const CALLS = [
    ['create_task', { project_id: P1, title: 'new', start_date: '2026-02-04', team_id: T1 }],
    ['update_task', { task_id: K1, title: 'changed' }],
  ];

  it.each(ACTORS)('%s on the tasks of the shared project', async (actor) => {
    for (const [name, args] of CALLS) {
      await seed(admin);
      const before = await snapshot(admin);
      const { data, error } = await call(actor, name, args);
      if (WRITERS.includes(actor)) {
        expect(data.task.title).toBe(args.title);
        expect(await history()).toMatchObject([{ user_id: USERS[actor].id, user_name: actor, project_id: P1 }]);
      } else {
        expect(error).toMatch(/not found or no right/);
        expect(await snapshot(admin)).toBe(before);
      }
    }
  });

  it.each(ACTORS)('%s on personal tasks', async (actor) => {
    const created = await ok(actor, 'create_personal_task', { title: 'mine', due_date: '2026-04-01' });
    expect(created.task).toMatchObject({ title: 'mine', due_date: '2026-04-01', done: false, todos: [] });
    const changed = await ok(actor, 'update_personal_task', { task_id: PERSONAL[actor], done: true, due_date: null });
    expect(changed.task).toMatchObject({ done: true, due_date: null });

    const other = actor === 'owner' ? 'admin' : 'owner';
    const before = await snapshot(admin);
    const refused = await call(actor, 'update_personal_task', { task_id: PERSONAL[other], title: 'x' });
    expect(refused.error).toMatch(/not found or no right/);
    expect(await snapshot(admin)).toBe(before);
  });

  it('keeps todos and done of personal tasks consistent', async () => {
    const { task } = await ok('owner', 'create_personal_task', { title: 'p', todos: [{ title: 'a' }] });
    expect((await call('owner', 'update_personal_task', { task_id: task.id, done: true })).error).toMatch(/update_todos/);

    const done = await ok('owner', 'update_personal_task', {
      task_id: task.id, update_todos: [{ id: task.todos[0].id, status: 'done' }],
    });
    expect(done.task.done).toBe(true);
    expect((await ok('owner', 'list_personal_tasks', { done: true })).total).toBe(1);
  });
});

describe('create_task', () => {
  it('stores what the app expects', async () => {
    const { task } = await ok('editor', 'create_task', {
      project_id: P1, title: 'new', start_date: '2026-02-08', team_id: T1, notes: 'a\nb', due_date: '2026-02-10',
      todos: [{ title: 'x', due_date: '2026-02-09' }],
    });
    expect(task).toMatchObject({ start_date: '2026-02-02', duration_weeks: 2, color: 'yellow', lane: null });
    const row = await stored(task.id);
    expect(row).toMatchObject({
      start_date: '2026-02-02T00:00:00.000Z', position: 1, team_id: T1, done: false, milestone: false,
      due_date: '2026-02-10', depends_on: [],
    });
    expect(row.todos).toEqual([{ id: expect.any(String), title: 'x', status: 'open', dueDate: '2026-02-09' }]);
    expect(JSON.parse(row.notes)).toHaveLength(2);
    expect(await history()).toMatchObject([
      { action: 'created', entity_type: 'task', entity_id: task.id, entity_name: 'new', changes: null },
    ]);
  });

  it('refuses teams and lanes that do not belong together', async () => {
    const before = await snapshot(admin);
    const base = { project_id: P1, title: 'n', start_date: '2026-02-02' };
    for (const [args, message] of [
      [{ team_id: T3 }, /no such team/], [{ team_id: T2, lane_id: L1 }, /no such lane/], [{ lane_id: L1 }, /needs a team_id/],
      [{ milestone: true, duration_weeks: 2 }, /exactly 1 week/],
    ]) {
      expect((await call('owner', 'create_task', { ...base, ...args })).error).toMatch(message);
    }
    expect((await call('owner', 'update_task', { task_id: K1, team_id: T3 })).error).toMatch(/no such team/);
    expect((await call('owner', 'update_task', { task_id: K2, team_id: T2, lane_id: L1 })).error).toMatch(/no such lane/);
    expect(await snapshot(admin)).toBe(before);
  });

  it('refuses an overlap in a lane of a swimlane team and names the next free week', async () => {
    await swimlane();
    const before = await snapshot(admin);
    const base = { project_id: P1, title: 'n', team_id: T1, lane_id: L1 };
    const { error } = await call('owner', 'create_task', { ...base, start_date: '2026-01-12' });
    expect(error).toContain(`"one" (${K1})`);
    expect(error).toContain('starts on 2026-01-19');
    expect(await snapshot(admin)).toBe(before);

    const { task } = await ok('owner', 'create_task', { ...base, start_date: '2026-01-19' });
    const moved = await call('owner', 'update_task', { task_id: task.id, start_date: '2026-01-13' });
    expect(moved.error).toContain('starts on 2026-01-19');
    expect((await call('owner', 'update_task', { task_id: K1, duration_weeks: 3 })).error).toContain(task.id);
    // A change that moves nothing is not held up
    await ok('owner', 'update_task', { task_id: K1, title: 'renamed' });
  });

  it('allows an overlap in a gantt team', async () => {
    await ok('owner', 'create_task', { project_id: P1, title: 'n', start_date: '2026-01-05', team_id: T1, lane_id: L1 });
  });

  it('puts a task without a lane behind the last staged task', async () => {
    await swimlane();
    const base = { project_id: P1, team_id: T1, start_date: '2026-03-02' };
    const first = await ok('owner', 'create_task', { ...base, title: 'first' });
    expect(first.task.start_date).toBe('2026-03-02');
    const second = await ok('owner', 'create_task', { ...base, title: 'second', start_date: '2026-01-05' });
    expect(second.task.start_date).toBe('2026-03-16');
    expect(second.message).toMatch(/Staging/);

    const joined = await ok('owner', 'update_task', { task_id: K1, lane_id: null });
    expect(joined.task.start_date).toBe('2026-03-30');
    expect((await history()).at(-1)).toMatchObject({
      action: 'updated',
      changes: { laneId: { from: L1, to: null }, startDate: { from: '2026-01-05', to: '2026-03-30T00:00:00.000Z' } },
    });

    const count = (await history()).length;
    await ok('owner', 'update_task', { task_id: K1, start_date: '2026-04-20' });
    // As in the app, a move within Staging is not recorded
    expect(await history()).toHaveLength(count);
  });
});

describe('update_task', () => {
  it.each([
    [{ start_date: '2026-01-21' }, 'moved', { startDate: { from: '2026-01-05', to: '2026-01-19T00:00:00.000Z' } }],
    [{ duration_weeks: 4 }, 'resized', { duration: { from: 2, to: 4 } }],
    [{ team_id: T2 }, 'updated', { teamId: { from: T1, to: T2 }, laneId: { from: L1, to: null } }],
    [{ color: 'rose', done: true }, 'updated', { color: { from: 'blue', to: 'rose' }, done: { from: false, to: true } }],
    [{ milestone: true }, 'updated', { duration: { from: 2, to: 1 }, milestone: { from: false, to: true } }],
    [{ notes: 'new' }, 'updated', { notes: { from: '', to: 'new', rawFrom: '' } }],
  ])('records %j as %s', async (args, action, changes) => {
    await ok('owner', 'update_task', { task_id: K1, ...args });
    expect(await history()).toMatchObject([{ action, entity_id: K1, entity_name: 'one' }]);
    expect((await history())[0].changes).toEqual(changes);
  });

  it('writes only what changed', async () => {
    // A value another time zone wrote stays as long as the week does
    await admin.query("update public.tasks set start_date = '2026-01-04T23:00:00.000Z', notes = $2 where id = $1",
      [K1, '[{"type":"heading","content":[{"type":"text","text":"Big","styles":{}}]}]']);
    const before = await snapshot(admin);
    const same = await ok('owner', 'update_task', { task_id: K1, start_date: '2026-01-06', notes: 'Big', title: 'one' });

    expect(same.message).toMatch(/nothing was changed/);
    expect(await snapshot(admin)).toBe(before);

    await ok('owner', 'update_task', { task_id: K1, title: 'renamed' });
    expect(await stored(K1)).toMatchObject({ start_date: '2026-01-04T23:00:00.000Z', position: 0 });
    expect((await stored(K1)).notes).toContain('heading');
  });

  it('moves to the end of the new team and clears nullable fields with null', async () => {
    await admin.query("update public.tasks set due_date = '2026-05-05' where id = $1", [K1]);
    await admin.query('update public.tasks set team_id = $2, position = 7 where id = $1', [K2, T2]);
    await ok('owner', 'update_task', { task_id: K1, team_id: T2, due_date: null });
    expect(await stored(K1)).toMatchObject({ team_id: T2, lane_id: null, position: 8, due_date: null });

    await ok('owner', 'update_task', { task_id: K1, team_id: null });
    expect(await stored(K1)).toMatchObject({ team_id: null });
  });

  it('refuses done on a task with todos and changes the todos instead', async () => {
    const { task } = await ok('owner', 'update_task', { task_id: K1, add_todos: [{ title: 'a' }, { title: 'b' }] });
    const before = await snapshot(admin);
    expect((await call('owner', 'update_task', { task_id: K1, done: true })).error).toMatch(/update_todos/);
    expect((await call('owner', 'update_task', { task_id: K2, done: true, add_todos: [{ title: 'c' }] })).error)
      .toMatch(/update_todos/);
    expect((await call('owner', 'update_task', { task_id: K1, update_todos: [{ id: 'nope', status: 'done' }] })).error)
      .toMatch(/no todo/);
    expect(await snapshot(admin)).toBe(before);

    const done = await ok('owner', 'update_task', {
      task_id: K1, update_todos: task.todos.map(({ id }) => ({ id, status: 'done' })),
    });
    expect(done.task).toMatchObject({ done: true, todo_progress: { done: 2, total: 2 } });
  });

  it('refuses another length for a milestone', async () => {
    await ok('owner', 'update_task', { task_id: K1, milestone: true });
    const before = await snapshot(admin);
    expect((await call('owner', 'update_task', { task_id: K1, duration_weeks: 2 })).error).toMatch(/exactly 1 week/);
    expect(await snapshot(admin)).toBe(before);
  });

  it('gives a tool error for a task that does not exist', async () => {
    expect((await call('owner', 'update_task', { task_id: NEW, title: 'x' })).error).toMatch(/not found or no right/);
    expect(log).not.toHaveBeenCalled();
  });
});
