// Finish-to-start dependencies: `task.dependsOn` holds the ids of the
// predecessors. Ids of deleted Tasks may remain and are ignored here.

import { mondayOf, MS_PER_WEEK } from './dateUtils';

const byId = (tasks) => new Map(tasks.map(task => [task.id, task]));

const existing = (task, map) => (task.dependsOn ?? []).map(id => map.get(id)).filter(Boolean);

export const getPredecessors = (task, tasks) => existing(task, byId(tasks));

export const getSuccessors = (task, tasks) => tasks.filter(other => other.dependsOn?.includes(task.id));

// Rounded, because a week with a DST change is an hour short or long
const weeksBetween = (from, to) =>
  Math.round((mondayOf(new Date(to)) - mondayOf(new Date(from))) / MS_PER_WEEK);

/** The successor starts before the last week of the predecessor has ended. */
export const isConflict = (predecessor, successor) =>
  weeksBetween(predecessor.startDate, successor.startDate) < predecessor.duration;

/** Every dependency between existing Tasks, as `{ from, to, conflict }`. */
export const getLinks = (tasks) => {
  const map = byId(tasks);
  return tasks.flatMap(to => existing(to, map).map(from => ({ from, to, conflict: isConflict(from, to) })));
};

/** Tasks that may become a predecessor: not the Task, none it has, none that depends on it (cycle). */
export const allowedPredecessors = (task, tasks) => {
  const excluded = new Set([task.id]);
  const queue = [task];
  while (queue.length > 0) {
    for (const successor of getSuccessors(queue.pop(), tasks)) {
      if (excluded.has(successor.id)) continue;
      excluded.add(successor.id);
      queue.push(successor);
    }
  }
  return tasks.filter(other => !excluded.has(other.id) && !task.dependsOn?.includes(other.id));
};
