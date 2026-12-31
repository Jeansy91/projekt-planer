import { getTeamTasks, sortByPosition } from './taskFilters';

const sortByStart = (tasks) => [...tasks].sort((a, b) => new Date(a.startDate) - new Date(b.startDate));

// The rows of a Team as on screen. In a swimlane Team the Lanes come first, Staging (lane null) last.
const laneGroups = (team, tasks) => {
  if (team?.viewMode !== 'swimlane') return [{ lane: null, tasks: sortByPosition(tasks) }];
  const lanes = team.lanes || [];
  const laneIds = new Set(lanes.map(lane => lane.id));
  return [
    ...lanes.map(lane => ({ lane, tasks: sortByStart(tasks.filter(task => task.laneId === lane.id)) })),
    { lane: null, tasks: sortByStart(tasks.filter(task => !laneIds.has(task.laneId))) },
  ];
};

/**
 * The Tasks in display order for the exports: Teams in Project order, then the
 * Unassigned group (team null). Empty Lanes and Teams are left out.
 */
export const exportSections = (tasks, teams) =>
  [...teams, null]
    .map(team => ({
      team,
      groups: laneGroups(team, getTeamTasks(tasks, team?.id ?? null)).filter(group => group.tasks.length > 0),
    }))
    .filter(section => section.groups.length > 0);
