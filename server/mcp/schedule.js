// Where a Task may stand in a swimlane Team: no overlap within a Lane, and
// Staged Tasks one after another.
import { endKey, keyOfWeek, startKey, weekOf } from './format.js';
import { refuse } from './tool.js';

const span = (start, duration) => {
  const first = weekOf(startKey(start));
  return { first, last: first + duration - 1 };
};

const withStart = (tasks) => tasks.filter((task) => startKey(task.start_date) !== null);

export const checkLaneFree = async (query, { taskId, laneId, startDate, duration }) => {
  const others = withStart(await query(
    'select id, title, start_date, duration from public.tasks where lane_id = $1 and id is distinct from $2',
    [laneId, taskId],
  )).map((task) => ({ ...task, ...span(task.start_date, task.duration) })).sort((a, b) => a.first - b.first);

  const wanted = span(startDate, duration);
  let { first } = wanted;
  let conflict = null;
  for (const other of others) {
    if (other.first < first + duration && other.last >= first) {
      conflict ??= other;
      first = other.last + 1;
    }
  }
  if (!conflict) return;
  refuse(`This overlaps the task "${conflict.title}" (${conflict.id}) in the same lane, which runs from `
    + `${startKey(conflict.start_date)} to ${endKey(startKey(conflict.start_date), conflict.duration)}. `
    + `The next week with room for ${duration} week(s) starts on ${keyOfWeek(first)}.`);
};

/** The stored start date right after the last Staged Task of the Team, or null if none is. */
export const afterStaging = async (query, { taskId, teamId }) => {
  const staged = withStart(await query(
    `select start_date, duration from public.tasks where team_id = $1 and lane_id is null and id is distinct from $2`,
    [teamId, taskId],
  ));
  if (!staged.length) return null;
  const week = Math.max(...staged.map((task) => span(task.start_date, task.duration).last)) + 1;
  return `${keyOfWeek(week)}T00:00:00.000Z`;
};
