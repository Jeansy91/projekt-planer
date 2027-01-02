// Fixtures of the data API tests: the real app server in front of a throw-away
// Postgres with all migrations (see scripts/test-db.sh).
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createLogin } from '../auth/index.js';
import { createDatabase } from '../db.js';
import { createServer } from '../server.js';
import { close, listen } from '../testServers.js';
import { createLive } from '../live/index.js';
import { createApiDatabase } from './database.js';

const { API_TEST_HOST: host, API_TEST_PORT: port } = process.env;
if (!host || !port) throw new Error('Run these tests with `yarn test:db`.');

export const connectionString = (user) => `postgresql://${user}@/app_test_api?host=${encodeURIComponent(host)}&port=${port}`;
export const SECRET = 'test-secret-of-32-characters-or-more';

const id = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ACTORS = ['owner', 'admin', 'editor', 'viewer', 'stranger'];
export const USERS = Object.fromEntries(ACTORS.map((name, i) => [name, {
  id: id(8, i + 1), email: `${name}@example.test`, session: id('e', i + 1),
}]));
export const IDS = {
  P1: id(1, 1), P2: id(1, 2), T1: id(2, 1), T2: id(2, 2), T3: id(2, 3), L1: id(3, 1), K1: id(4, 1), K2: id(4, 2),
  H1: id(5, 1), I1: id(6, 1), I2: id(6, 2), NEW: id(9, 1),
};
export const PERSONAL = Object.fromEntries(ACTORS.map((name, i) => [name, id(7, i + 1)]));
export const ENDPOINT = 'https://push.example.test/send/owner';

/** The cookie of a session with this token, signed as the server does. */
export const cookieFor = (token, secret = SECRET) => `better-auth.session_token=${encodeURIComponent(
  `${token}.${createHmac('sha256', secret).update(token).digest('base64')}`)}`;

export const sessionTokenOf = (name) => `session-of-${name}`;
/** The cookie of the seeded session of an actor. */
export const cookieOf = (name) => cookieFor(sessionTokenOf(name));

// The superuser of the test cluster, as db_admin in the self-hosted stack
export const createAdmin = async () => {
  const admin = new pg.Client(connectionString('db_admin'));
  await admin.connect();
  return admin;
};

/** Project P1 of the owner, shared with admin, editor and viewer; P2 of the stranger. */
export const seed = async (admin) => {
  const { P1, P2, T1, T2, T3, L1, K1, K2, H1, I1, I2 } = IDS;
  const u = Object.fromEntries(ACTORS.map((name) => [name, USERS[name].id]));
  await admin.query('begin');
  await admin.query('delete from login.users');
  for (const name of ACTORS) {
    const { id: userId, email, session } = USERS[name];
    await admin.query('insert into login.users (id, email, name, email_verified) values ($1, $2, $3, true)',
      [userId, email, name]);
    await admin.query(`insert into login.sessions (id, user_id, token, expires_at) values ($1, $2, $3, now() + interval '1 hour')`,
      [session, userId, sessionTokenOf(name)]);
    await admin.query(`insert into public.personal_tasks (id, user_id, title, due_date) values ($1, $2, $3, '2026-03-01')`,
      [PERSONAL[name], userId, `personal ${name}`]);
    await admin.query('insert into public.user_settings (user_id, density) values ($1, 2)', [userId]);
  }
  await admin.query(`insert into public.projects (id, title, owner_id) values ($1, 'Plan', $2), ($3, 'Other', $4)`,
    [P1, u.owner, P2, u.stranger]);
  await admin.query(`insert into public.project_members (project_id, user_id, role)
    values ($1, $2, 'admin'), ($1, $3, 'editor'), ($1, $4, 'viewer')`, [P1, u.admin, u.editor, u.viewer]);
  await admin.query(`insert into public.teams (id, project_id, name, position)
    values ($1, $3, 'A', 0), ($2, $3, 'B', 1), ($4, $5, 'Foreign', 0)`, [T1, T2, P1, T3, P2]);
  await admin.query(`insert into public.lanes (id, team_id, name) values ($1, $2, 'L')`, [L1, T1]);
  await admin.query(`insert into public.tasks (id, project_id, title, start_date, duration, team_id, lane_id, position)
    values ($1, $3, 'one', '2026-01-05', 2, $4, $5, 0), ($2, $3, 'two', '2026-01-12', 1, null, null, 1)`,
  [K1, K2, P1, T1, L1]);
  await admin.query(`insert into public.project_history (id, project_id, action, entity_type, entity_id, user_id)
    values ($1, $2, 'updated', 'task', $3, $4)`, [H1, P1, K1, u.owner]);
  await admin.query(`insert into public.pending_invites (id, project_id, email, role, invited_by)
    values ($1, $3, 'new@example.test', 'editor', $4), ($2, $3, $5, 'viewer', $4)`,
  [I1, I2, P1, u.owner, USERS.stranger.email]);
  await admin.query(`insert into public.user_project_settings (user_id, project_id, weeks_shown) values ($1, $3, 4), ($2, $3, 5)`,
    [u.owner, u.viewer, P1]);
  await admin.query(`insert into public.push_subscriptions (user_id, session_id, endpoint, p256dh, auth, time_zone, language)
    values ($1, $2, $3, $4, $5, 'Europe/Berlin', 'de')`,
  [u.owner, USERS.owner.session, ENDPOINT, 'B'.repeat(87), 'A'.repeat(22)]);
  await admin.query('commit');
};

const TABLES = ['profiles', 'projects', 'project_members', 'teams', 'lanes', 'tasks', 'project_history', 'pending_invites',
  'user_settings', 'user_project_settings', 'personal_tasks', 'push_subscriptions'];
/** Everything the requests can change, as one text. */
export const snapshot = async (admin) => (await admin.query(TABLES.map((table) =>
  `select '${table}' as t, coalesce(jsonb_agg(to_jsonb(x) - 'updated_at' - 'created_at' order by to_jsonb(x)::text), '[]')::text as rows
   from public.${table} x`).join(' union all '))).rows.map(({ t, rows }) => `${t} ${rows}`).join('\n');

/** The app server as in the container, with the data API on the test database. */
export const startApp = async (options) => {
  const root = mkdtempSync(join(tmpdir(), 'web-root-'));
  writeFileSync(join(root, 'index.html'), '<html>app</html>');
  const database = createApiDatabase(options?.url ?? connectionString('authenticator'), options);
  const db = createDatabase(connectionString('postgres'));
  const appUrl = options?.appUrl ?? 'http://planner.test';
  const smtp = { host: 'mail.test', from: 'planner@planner.test' };
  const mails = [];
  const login = createLogin({
    db, connectionString: connectionString('postgres'), secret: SECRET, appUrl, smtp,
    send: async (_smtp, message) => { mails.push(message); }, ...options?.login,
  });
  const live = options?.live && createLive({
    database, login, connectionString: connectionString('authenticator'), ...options.live,
  });
  const server = createServer({
    webRoot: root, publicEnv: {}, backend: { appUrl, smtp: options?.smtp ?? {}, trustedProxies: options?.trustedProxies ?? null },
  }, { login, db, avatars: options?.avatars, apiDatabase: database, live: live || null });
  const at = await listen(server);
  const origin = `http://127.0.0.1:${at}`;

  // `token` is the cookie of the session
  const request = async (method, path, { token, body, raw, headers, signal } = {}) => {
    const response = await fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { origin, ...(token && { cookie: token }), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: text ? JSON.parse(text) : null };
  };
  const stop = async () => {
    live?.stop();
    close(server);
    await Promise.all([database.end(), db.end(), login.end()]);
    rmSync(root, { recursive: true });
  };
  return { database, db, login, live, mails, request, stop, origin, url: `${origin}/api/v1`, port: at };
};
