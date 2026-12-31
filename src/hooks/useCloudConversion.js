import { useState, useRef, useEffect } from 'react';
import { useConversions } from './useConversions';

// "Convert to cloud" of the open local or file project: uploads it and switches
// the page over to the uploaded copy.
export const useCloudConversion = ({
  urlProjectId, user, sbProject, isCloudAvailable, conversions, onConvertedAway,
  store, view, setCloudOwnerId, setStorageType, navigate,
}) => {
  const {
    projectTitle, tasks, teams, density, history,
    setProjectId, setTasks, setTeams, suppressDetection, flushPending,
  } = store;
  const [convertFailed, setConvertFailed] = useState(false);
  const ownConversions = useConversions();
  const { isRunning, start: startConversion, end: endConversion } = conversions ?? ownConversions;

  // The project route that is shown; null once the page is left
  const openRouteRef = useRef(null);
  useEffect(() => {
    openRouteRef.current = urlProjectId;
    return () => { openRouteRef.current = null; };
  }, [urlProjectId]);

  const convertToCloud = async () => {
    if (!isCloudAvailable || !startConversion(urlProjectId)) return;
    setConvertFailed(false);
    // The entry of the last change may still be debounced
    const pending = flushPending();
    let result = null;
    try {
      result = await sbProject.uploadProject(
        projectTitle, teams, tasks,
        { viewStartDate: view.viewStartDate, weeksShown: view.weeksShown, density, unassignedGroupCollapsed: view.unassignedCollapsed },
        pending ? [...pending, ...history] : history
      );
    } catch (err) {
      console.error('Convert to cloud failed:', err);
    }
    endConversion(urlProjectId);
    // Left meanwhile: stay where the user went. The upload is complete and listed
    // in the dashboard, the local project is kept as after any conversion.
    if (openRouteRef.current !== urlProjectId) {
      onConvertedAway?.(!!result, projectTitle);
      return;
    }
    if (!result) { setConvertFailed(true); return; }
    const { project, idMap } = result;

    // Remap local state to new UUIDs (suppress undo detection for ID remapping)
    suppressDetection();
    setTeams(prev => prev.map(t => ({
      ...t,
      id: idMap.get(t.id) || t.id,
      lanes: (t.lanes || []).map(l => ({ ...l, id: idMap.get(l.id) || l.id })),
    })));
    setTasks(prev => prev.map(t => ({
      ...t,
      id: idMap.get(t.id) || t.id,
      teamId: idMap.get(t.teamId) || t.teamId,
      laneId: idMap.get(t.laneId) || t.laneId,
      ...(t.dependsOn && { dependsOn: t.dependsOn.map(id => idMap.get(id) || id) }),
    })));

    setProjectId(project.id);
    setCloudOwnerId(user.id);
    setStorageType('cloud');
    // AppRouter keeps this page for the new address: it already shows the project
    navigate(`/project/${project.id}`, { replace: true, state: { convertedFrom: urlProjectId } });
  };

  return { isConverting: isRunning(urlProjectId), convertFailed, convertToCloud };
};
