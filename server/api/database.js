import pg from 'pg';
import { logError } from '../log.js';

// The only roles a request can take. anon keeps its shorter time limit.
const ROLES = {
  authenticated: 'set local role authenticated',
  anon: "set local role anon; set local statement_timeout = '3s'",
};

/**
 * The database as a user request sees it. The connection logs in as
 * `authenticator`, which has no rights of its own: every query runs in a
 * transaction that takes a role and the claims of the token first, so the row
 * level security policies decide what it sees. `run` is the only way to a
 * connection. The time limits of `authenticator` apply from the login on.
 */
export const createApiDatabase = (connectionString, { max = 10, queryTimeoutMs = 30_000 } = {}) => {
  const pool = new pg.Pool({ connectionString, max, connectionTimeoutMillis: 10_000, query_timeout: queryTimeoutMs });
  // Without a listener, losing a connection ends the process
  pool.on('error', (error) => logError('[api] database connection lost:', error));
  pool.on('connect', (client) => client.on('error', () => {}));

  const run = async ({ claims, readOnly = false }, work) => {
    if (!Object.hasOwn(ROLES, claims?.role)) throw new Error('No role for this request');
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

  return { run, end: () => pool.end() };
};
