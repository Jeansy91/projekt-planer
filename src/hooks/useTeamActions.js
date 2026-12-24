import { useCallback } from 'react';

export const useTeamActions = (setTeams, setTasks, flushPending, commitTeamsDirect, commitDirect, getSnapshot) => {
  const addTeam = useCallback((name, viewMode = 'gantt') => {
    flushPending();
    const { teams: currentTeams } = getSnapshot();
    const t = { id: crypto.randomUUID(), name, collapsed: false, viewMode, lanes: [], color: 'blue', icon: 'users' };
    const newTeams = [...currentTeams, t];
    setTeams(newTeams);
    commitTeamsDirect(newTeams);
    return t;
  }, [setTeams, flushPending, commitTeamsDirect, getSnapshot]);

  const updateTeam = useCallback((teamId, updates) => {
    if (!teamId) return;
    setTeams(prev => prev.map(t => t.id === teamId ? { ...t, ...updates } : t));
  }, [setTeams]);

  const deleteTeam = useCallback((teamId) => {
    if (!teamId) return;
    flushPending();
    const { tasks: currentTasks, teams: currentTeams } = getSnapshot();
    const newTeams = currentTeams.filter(t => t.id !== teamId);
    const newTasks = currentTasks.filter(t => t.teamId !== teamId);
    setTeams(newTeams);
    setTasks(newTasks);
    commitDirect(newTasks, newTeams);
  }, [setTeams, setTasks, flushPending, commitDirect, getSnapshot]);

  const toggleCollapse = useCallback((id) => {
    setTeams(prev => prev.map(t => t.id === id ? { ...t, collapsed: !t.collapsed } : t));
  }, [setTeams]);

  // Reordering records no history entry, but is an undo step of its own
  const moveTeam = useCallback((teamId, offset) => {
    flushPending();
    const move = (teams) => {
      const idx = teams.findIndex(t => t.id === teamId);
      const target = idx + offset;
      if (idx < 0 || target < 0 || target >= teams.length) return teams;
      const next = [...teams];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    };
    const { teams: currentTeams } = getSnapshot();
    const newTeams = move(currentTeams);
    if (newTeams === currentTeams) return;
    setTeams(move);
    commitTeamsDirect(newTeams, { isReorder: true });
  }, [setTeams, flushPending, commitTeamsDirect, getSnapshot]);

  const moveTeamUp = useCallback((teamId) => moveTeam(teamId, -1), [moveTeam]);
  const moveTeamDown = useCallback((teamId) => moveTeam(teamId, 1), [moveTeam]);

  return { addTeam, updateTeam, deleteTeam, toggleCollapse, moveTeamUp, moveTeamDown };
};
