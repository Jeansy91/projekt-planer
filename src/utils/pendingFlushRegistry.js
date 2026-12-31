import { fromDbTask, toDbTask, toDbTeam } from '../data/supabaseMappers';
import { fingerprint } from './cloudSyncCore';

// Pending flush registry — owns the Echo filter's memory across all kinds
// (Task, Team, Lane, Title). Per (kind, id) it lists the writes whose Echo is
// still to come, in the order they were sent, which is the order the DB commits
// them and Realtime delivers them. A `null` payload stands for a delete.
//
// See docs/glossary.md → "Pending flush", "Fingerprint", "Echo".

// An Echo that is lost must not swallow an equal remote change for good.
const ECHO_TTL = 30_000;
const MAX_ENTRIES = 20;

// What a payload looks like after the round trip through the DB, so that the
// defaults the mappers fill in do not make an Echo look foreign.
const shapers = {
  task: (t) => fromDbTask(toDbTask(t)),
  team: (t) => {
    const { name, color, icon, view_mode } = toDbTeam(t);
    return { id: t.id, name, color, icon, view_mode, position: t.position };
  },
  lane: ({ id, name, teamId, position }) => ({ id, name, teamId, position }),
  title: (s) => s,
};

const shape = (kind, payload) => (
  payload === null ? null : JSON.parse(JSON.stringify(shapers[kind](payload)))
);

// Postgres leaves large unchanged values out of a change event.
const OPTIONAL = ['notes', 'todos', 'dependsOn'];

const matches = (kind, sent, payload) => {
  if (sent === null || payload === null) return sent === payload;
  const incoming = shape(kind, payload);
  if (kind !== 'task') return fingerprint(sent) === fingerprint(incoming);
  return Object.keys({ ...sent, ...incoming }).every(key =>
    (OPTIONAL.includes(key) && !(key in payload)) || fingerprint(sent[key]) === fingerprint(incoming[key]));
};

export const createPendingFlushRegistry = () => {
  const maps = {
    task: new Map(),
    team: new Map(),
    lane: new Map(),
    title: new Map(),
  };

  const pending = (kind, id) => {
    const list = (maps[kind].get(id) || []).filter(e => e.expires > Date.now());
    if (list.length) maps[kind].set(id, list);
    else maps[kind].delete(id);
    return list;
  };

  const find = (kind, id, payload) => {
    const list = pending(kind, id);
    const index = list.findIndex(e => matches(kind, e.sent, payload));
    if (index === -1) return null;
    return { list, index, overtaken: list[index].overtaken, last: index === list.length - 1 };
  };

  return {
    add(kind, id, payload) {
      const entry = { sent: shape(kind, payload), overtaken: false, expires: Date.now() + ECHO_TTL };
      maps[kind].set(id, [...pending(kind, id), entry].slice(-MAX_ENTRIES));
    },
    isEcho(kind, id, payload) {
      return find(kind, id, payload) !== null;
    },
    /** `isEcho` without consuming: `{overtaken, last}` or null. */
    peek(kind, id, payload) {
      const hit = find(kind, id, payload);
      return hit && { overtaken: hit.overtaken, last: hit.last };
    },
    /** Consume the Echo. Writes sent before it are committed, their Echoes are lost. */
    take(kind, id, payload) {
      const hit = find(kind, id, payload);
      if (!hit) return null;
      maps[kind].set(id, hit.list.slice(hit.index + 1));
      return { overtaken: hit.overtaken, last: hit.last };
    },
    // A remote event arrived before the Echoes still expected: what it changed
    // here has to be written over again by them.
    overtake(kind, id) {
      pending(kind, id).forEach(e => { e.overtaken = true; });
    },
    clear(kind, ids) {
      ids.forEach(id => maps[kind].delete(id));
    },
    // Forget one write of `payload`, e.g. because it failed.
    clearIfMatches(kind, id, payload) {
      const hit = find(kind, id, payload);
      if (hit) maps[kind].set(id, hit.list.filter((_, i) => i !== hit.index));
    },
    expireWithin(ms) {
      const limit = Date.now() + ms;
      Object.values(maps).forEach(map => map.forEach(list => list.forEach(e => {
        e.expires = Math.min(e.expires, limit);
      })));
    },
    clearAll() {
      Object.values(maps).forEach(m => m.clear());
    },
  };
};
