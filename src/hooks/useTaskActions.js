import { useCallback } from 'react';
import { colors, STAGING_TASK_DURATION } from '../utils/constants';
import { createTask } from '../utils/createTask';
import { compactStagingRow, compactTeamStaging, getStagingTasks, writeStartDates } from '../utils/staging';
import { getTeamTasks } from '../utils/taskFilters';

export const useTaskActions = (setTasks, flushPending, commitDirect, getSnapshot) => {
  const addTask = useCallback((title, viewStartDate, teamId = null, laneId = null) => {
    flushPending();
    const { tasks: currentTasks, teams } = getSnapshot();
    const maxPos = getTeamTasks(currentTasks, teamId).reduce((max, t) => Math.max(max, t.position ?? 0), -1);
    const newTask = createTask({
      title,
      startDate: viewStartDate.toISOString(),
      duration: 2,
      color: colors[currentTasks.length % colors.length],
      teamId,
      laneId,
      position: maxPos + 1,
    });
    const newTasks = [...currentTasks, newTask];
    setTasks(newTasks);
    commitDirect(newTasks, teams);
    return newTask.id;
  }, [setTasks, flushPending, commitDirect, getSnapshot]);

  const addStagingTask = useCallback((title, teamId, viewStartDate) => {
    flushPending();
    const { tasks: currentTasks, teams } = getSnapshot();
    const staging = getStagingTasks(currentTasks, teamId);
    const maxPos = getTeamTasks(currentTasks, teamId).reduce((max, t) => Math.max(max, t.position ?? 0), -1);
    const newTask = createTask({
      title,
      startDate: new Date(viewStartDate).toISOString(),
      duration: STAGING_TASK_DURATION,
      color: colors[currentTasks.length % colors.length],
      teamId,
      position: maxPos + 1,
    });
    const anchor = staging[0]?.startDate ?? new Date(viewStartDate).toISOString();
    const compacted = compactStagingRow([...staging, newTask], anchor);
    const newTasks = writeStartDates([...currentTasks, newTask], compacted);
    setTasks(newTasks);
    commitDirect(newTasks, teams);
  }, [setTasks, flushPending, commitDirect, getSnapshot]);

  const updateTask = useCallback((id, updates) => {
    setTasks(prev => {
      const next = prev.map(t => (t.id === id ? { ...t, ...updates } : t));
      // A new milestone is shorter, which leaves a gap in a Staging row
      const task = updates.milestone && next.find(t => t.id === id);
      const staged = task && !task.laneId && getSnapshot().teams.some(t => t.id === task.teamId && t.viewMode === 'swimlane');
      return staged ? compactTeamStaging(next, task.teamId) : next;
    });
  }, [setTasks, getSnapshot]);

  const deleteTask = useCallback((id) => {
    flushPending();
    const { tasks: currentTasks, teams } = getSnapshot();
    const newTasks = currentTasks.filter(t => t.id !== id);
    setTasks(newTasks);
    commitDirect(newTasks, teams);
  }, [setTasks, flushPending, commitDirect, getSnapshot]);

  const duplicateTasks = useCallback((taskIds) => {
    flushPending();
    const { tasks: currentTasks, teams } = getSnapshot();
    const toDuplicate = currentTasks.filter(t => taskIds.includes(t.id));
    if (toDuplicate.length === 0) return [];
    const maxPosByTeam = new Map(
      [...new Set(toDuplicate.map(t => t.teamId))].map(teamId => [
        teamId,
        getTeamTasks(currentTasks, teamId).reduce((max, t) => Math.max(max, t.position ?? 0), -1),
      ])
    );
    const copyIds = new Map(toDuplicate.map(t => [t.id, crypto.randomUUID()]));
    const duplicates = toDuplicate.map((t) => {
      const newId = copyIds.get(t.id);
      const pos = (maxPosByTeam.get(t.teamId) ?? -1) + 1;
      maxPosByTeam.set(t.teamId, pos);
      const todos = (t.todos || []).map(todo => ({ ...todo, id: crypto.randomUUID() }));
      // Predecessors that are duplicated along point to the copies
      const dependsOn = (t.dependsOn ?? []).map(id => copyIds.get(id) ?? id);
      return { ...t, id: newId, laneId: null, position: pos, todos, dependsOn };
    });
    const newTasks = [...currentTasks, ...duplicates];
    setTasks(newTasks);
    commitDirect(newTasks, teams);
    return duplicates.map(t => t.id);
  }, [setTasks, flushPending, commitDirect, getSnapshot]);

  return { addTask, addStagingTask, updateTask, deleteTask, duplicateTasks };
};
