// Pure loaders for Cloud sync. Decoupled from React so the Resync data path
// can be tested against a stubbed API.
//
// createResyncLoader({ api, mappers }) returns fetchAll(projectId) which
// fetches Tasks, Teams, Lanes, and the Project title in the shape the Cloud
// sync coordinator expects from coordinator.resync({ fetchAll }).

export const createResyncLoader = ({ api, mappers }) => {
  const { fromDbTask, fromDbTeams } = mappers;

  return async (projectId) => {
    if (!api || !projectId) return null;

    const [tasksRes, teamsRes, projectRes] = await Promise.all([
      api.getTasks(projectId),
      api.getTeams(projectId),
      api.getProject(projectId),
    ]);

    if (tasksRes.error || teamsRes.error || projectRes.error) {
      console.warn('[CloudSync] Resync aborted — query error:',
        tasksRes.error?.message || teamsRes.error?.message || projectRes.error?.message);
      return null;
    }

    const dbTasks = tasksRes.data;
    const dbTeams = teamsRes.data;
    const project = projectRes.data;

    let dbLanes = [];
    if (dbTeams?.length > 0) {
      const lanesRes = await api.getLanes(projectId);
      if (lanesRes.error) {
        console.warn('[CloudSync] Resync aborted — lanes query error:', lanesRes.error.message);
        return null;
      }
      dbLanes = lanesRes.data || [];
    }

    const nextTasks = dbTasks
      ? dbTasks.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(fromDbTask)
      : null;
    const nextTeams = dbTeams
      ? fromDbTeams(dbTeams, dbLanes, { keepLanePosition: true })
      : null;

    return { tasks: nextTasks, teams: nextTeams, title: project?.title ?? null };
  };
};
