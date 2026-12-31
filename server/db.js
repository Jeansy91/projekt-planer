import pg from 'pg';
import { logError } from './log.js';

export const createDatabase = (connectionString) => {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 10_000, query_timeout: 30_000 });
  // Without a listener, losing an idle connection (database restart) ends the process
  pool.on('error', (error) => logError('[server] database connection lost:', error));
  return {
    query: async (sql, values) => (await pool.query(sql, values)).rows,
    end: () => pool.end(),
  };
};
