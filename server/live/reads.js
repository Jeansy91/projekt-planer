// The rows of announced changes, read with the rights of one subscriber, so that
// the row level security policies decide what a connection gets.

const SELECT = 'select x.xmin::text as version, row_to_json(x)::text as row';
const ROWS = {
  teams: `${SELECT}, x.id from public.teams x where x.id = any($1::uuid[]) and x.project_id = $2`,
  lanes: `${SELECT}, x.id from public.lanes x join public.teams t on t.id = x.team_id
    where x.id = any($1::uuid[]) and t.project_id = $2`,
  tasks: `${SELECT}, x.id from public.tasks x where x.id = any($1::uuid[]) and x.project_id = $2`,
};

/**
 * Null if the user has no access to the project. Otherwise the rows of `changes`
 * that are visible, as `Map<"table:id", {version, row}>`.
 */
export const readChanges = (database, claims, projectId, changes = []) =>
  database.run({ claims, readOnly: true }, async (query) => {
    const [project] = await query(`${SELECT}, x.id from public.projects x where x.id = $1`, [projectId]);
    if (!project) return null;

    const found = new Map([[`projects:${projectId}`, project]]);
    for (const [table, sql] of Object.entries(ROWS)) {
      const ids = changes.filter((c) => c.table === table && c.event !== 'DELETE').map((c) => c.id);
      if (!ids.length) continue;
      for (const row of await query(sql, [ids, projectId])) found.set(`${table}:${row.id}`, row);
    }
    return found;
  });

/** Name and picture of the signed-in user, from the database. */
export const readSelf = (database, claims) => database.run({ claims, readOnly: true }, async (query) => {
  const [profile] = await query('select display_name, avatar_url from public.profiles where id = $1', [claims.sub]);
  return profile ?? {};
});
