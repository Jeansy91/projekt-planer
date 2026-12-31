// The tables of one Cloud project in memory, with what the sync tests need of
// the database: upsert, cascades, row level security and a lost connection.
export const createFakeCloudDb = () => {
  const tables = { projects: [], teams: [], lanes: [], tasks: [], project_members: [] };

  const matches = (filters) => (row) => filters.every(([column, value]) =>
    (Array.isArray(value) ? value.includes(row[column]) : row[column] === value));

  const db = {
    tables,
    offline: false,
    // Members without write access: rows are rejected, deletes match nothing.
    readOnly: new Set(),
    member: null,

    seed(rows) {
      for (const table of Object.keys(tables)) tables[table] = structuredClone(rows[table] || []);
      db.offline = false;
      db.readOnly.clear();
    },

    select(table, filters = []) {
      if (db.offline) return { error: { message: 'Failed to fetch' } };
      return { rows: structuredClone(tables[table].filter(matches(filters))) };
    },

    upsert(table, row) {
      if (db.offline) return { error: { message: 'Failed to fetch' } };
      if (db.readOnly.has(db.member)) return { error: { message: 'new row violates row-level security policy' } };
      const stored = tables[table].find(r => r.id === row.id);
      if (stored) Object.assign(stored, structuredClone(row));
      else tables[table].push(structuredClone(row));
      return {};
    },

    update(table, id, changes) {
      if (db.offline) return { error: { message: 'Failed to fetch' } };
      const stored = tables[table].find(r => r.id === id);
      if (stored && !db.readOnly.has(db.member)) Object.assign(stored, structuredClone(changes));
      return {};
    },

    delete(table, id) {
      if (db.offline) return { error: { message: 'Failed to fetch' } };
      if (db.readOnly.has(db.member)) return {};
      tables[table] = tables[table].filter(r => r.id !== id);
      if (table === 'teams') {
        tables.lanes.filter(l => l.team_id === id).forEach(l => db.delete('lanes', l.id));
        tables.tasks.forEach(t => { if (t.team_id === id) t.team_id = null; });
      }
      if (table === 'lanes') tables.tasks.forEach(t => { if (t.lane_id === id) t.lane_id = null; });
      return {};
    },
  };
  return db;
};
