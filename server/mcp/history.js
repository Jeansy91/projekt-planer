// The History entry of one Task change, in the shape detectChanges of
// src/utils/historyCore.js produces (the tests compare the two).
import { randomUUID } from 'node:crypto';

const TRACKED = ['title', 'notes', 'color', 'teamId', 'laneId', 'todos', 'dueDate', 'done', 'milestone', 'dependsOn'];
const EMPTY = { todos: [], dueDate: null, done: false, milestone: false, dependsOn: [] };

/** A row of `tasks` in the shape the app works with. */
export const toAppTask = (row) => ({
  id: row.id,
  title: row.title,
  startDate: row.start_date,
  duration: row.duration,
  color: row.color,
  teamId: row.team_id,
  laneId: row.lane_id,
  notes: row.notes || '',
  todos: row.todos || [],
  dueDate: row.due_date ?? null,
  done: Boolean(row.done),
  milestone: Boolean(row.milestone),
  dependsOn: row.depends_on || [],
});

const plainText = (notes) => {
  if (!notes) return '';
  try {
    const blocks = JSON.parse(notes);
    if (!Array.isArray(blocks)) return notes;
    return blocks
      .map((b) => (b.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join(''))
      .join('\n')
      .trim();
  } catch {
    return notes;
  }
};

// Todos come back from jsonb with their keys in another order
const stable = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
  : v));

/**
 * `before` is null for a new Task. `staged` says that the Task now is in the
 * Staging row of a swimlane Team, whose moves are not recorded. Null if there is
 * nothing to record.
 */
export const taskEntry = (before, after, { staged = false } = {}) => {
  const entry = { entityType: 'task', entityId: after.id, entityName: after.title };
  if (!before) return { action: 'created', ...entry };

  const changes = {};
  for (const key of ['startDate', 'duration']) {
    if (before[key] !== after[key]) changes[key] = { from: before[key], to: after[key] };
  }
  for (const key of TRACKED) {
    const from = before[key] ?? EMPTY[key] ?? null;
    const to = after[key] ?? EMPTY[key] ?? null;
    if (from === to || (Array.isArray(from) && stable(from) === stable(to))) continue;
    changes[key] = key === 'notes' ? { from: plainText(from), to: plainText(to), rawFrom: from ?? '' } : { from, to };
  }

  const keys = Object.keys(changes);
  if (!keys.length) return null;
  let action = 'updated';
  if (keys.every((key) => key === 'startDate' || key === 'duration')) action = changes.duration ? 'resized' : 'moved';
  if (action === 'moved' && staged) return null;
  return { action, ...entry, changes };
};

/** Writes the entry in the transaction of the change. */
export const writeHistory = async (query, claims, projectId, entry) => {
  if (!entry) return;
  await query(`insert into public.project_history
    (id, project_id, action, entity_type, entity_id, entity_name, changes, user_id, user_name)
    values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`, [
    randomUUID(), projectId, entry.action, entry.entityType, entry.entityId, entry.entityName,
    entry.changes ? JSON.stringify(entry.changes) : null, claims.sub, claims.user_metadata?.display_name ?? null,
  ]);
};
