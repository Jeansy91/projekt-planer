// Counters in the database, so that a restart does not reset them
import { createHash } from 'node:crypto';
import { LIMITS } from './settings.js';

export const createLimits = (db, limits = LIMITS) => ({
  /** Counts one attempt. False if `key` has used up the limit `name`. */
  take: async (name, key) => {
    const [max, seconds] = limits[name];
    // Addresses of mailboxes are not kept as text
    const id = createHash('sha256').update(`${name}:${key}`).digest('hex');
    const [row] = await db.query(
      `insert into login.limits as l (key, count, reset_at) values ($1, 1, now() + make_interval(secs => $2))
       on conflict (key) do update set
         count = case when l.reset_at <= now() then 1 else least(l.count, 1000000) + 1 end,
         reset_at = case when l.reset_at <= now() then now() + make_interval(secs => $2) else l.reset_at end
       returning count`, [id, seconds]);
    return row.count <= max;
  },
  prune: () => db.query('delete from login.limits where reset_at <= now()'),
});
