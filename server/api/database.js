import pg from 'pg';
import { logError } from '../log.js';
import { ApiError } from './errors.js';

// The only roles a request can take, each with its time limit per statement.
// The one set for a role in the database applies at login, not on `set role`.
const roles = (statementTimeoutMs) => ({
  authenticated: `set local role authenticated; set local statement_timeout = ${Number(statementTimeoutMs)}`,
  anon: "set local role anon; set local statement_timeout = '3s'",
});

const createPool = (options) => {
  const pool = new pg.Pool(options);
  // Without a listener, losing a connection ends the process
  pool.on('error', (error) => logError('[api] database connection lost:', error));
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
};

/**
 * The database as a user request sees it. The connection logs in as
 * `authenticator`, which has no rights of its own: every query runs in a
 * transaction that takes a role and the claims of the token first, so the row
 * level security policies decide what it sees. `run` is the only way to a
 * connection. The time limits of `authenticator` apply from the login on.
 *
 * Requests without a session have a few connections of their own and a short
 * queue, so that they cannot take those of the users.
 */
export const createApiDatabase = (connectionString, {
  max = 10, queryTimeoutMs = 30_000, statementTimeoutMs = 8000, anonMax = 3, anonWaiting = 20, anonTimeoutMs = 5000,
} = {}) => {
  const users = createPool({ connectionString, max, connectionTimeoutMillis: 10_000, query_timeout: queryTimeoutMs });
  const anonymous = createPool({
    connectionString, max: anonMax, connectionTimeoutMillis: anonTimeoutMs, query_timeout: anonTimeoutMs,
  });
  let anonymousRequests = 0;
  const ROLES = roles(statementTimeoutMs);

  const transaction = async (pool, claims, readOnly, work) => {
    const client = await pool.connect();
    let open = true;
    let broken = false;
    const query = async (sql, values) => {
      if (!open) throw new Error('The transaction has ended');
      return (await client.query(sql, values)).rows;
    };
    try {
      await client.query(`begin${readOnly ? ' read only' : ''}; ${ROLES[claims.role]}`);
      await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      const result = await work(query);
      open = false;
      // A transaction with a failed statement answers commit with a rollback
      if ((await client.query('commit')).command !== 'COMMIT') throw new Error('The transaction was rolled back');
      return result;
    } catch (error) {
      open = false;
      // After a timeout of this client the statement may still be running
      broken = error.message === 'Query read timeout' || ['FATAL', 'PANIC'].includes(error.severity);
      if (!broken) await client.query('rollback').catch(() => { broken = true; });
      throw error;
    } finally {
      client.release(broken);
    }
  };

  // `mayRefuse: false` waits even if the queue is full: for the one shared status check
  const run = async ({ claims, readOnly = false, mayRefuse = true }, work) => {
    if (!Object.hasOwn(ROLES, claims?.role)) throw new Error('No role for this request');
    if (claims.role !== 'anon') return transaction(users, claims, readOnly, work);
    if (mayRefuse && anonymousRequests >= anonMax + anonWaiting) {
      throw new ApiError(503, 'server_busy', 'The server is busy');
    }
    anonymousRequests += 1;
    try {
      return await transaction(anonymous, claims, readOnly, work);
    } finally {
      anonymousRequests -= 1;
    }
  };

  return { run, end: () => Promise.all([users.end(), anonymous.end()]) };
};
