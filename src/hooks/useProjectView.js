import { useState, useEffect, useRef } from 'react';
import { fingerprint } from '../utils/cloudSyncCore';
import { getCurrentWeekMonday } from '../utils/dateUtils';

// Per-user, per-project **View** (docs/glossary.md → View, ADR-0002). Owns the local
// state and the debounced cloud write to `user_project_settings`. The cloud
// LOAD is orchestrated by useCloudBoot because the loaded `collapsedTeamIds`
// must be merged into Team objects before setTeams runs (Teams concern, not
// View concern).
//
// Split into two hooks only to break a React composition cycle: state must
// exist before useProjectStore (lifecycle needs the setters), and the save
// effect needs projectId + collapsedTeamIds which only exist after the store
// has rendered. One module, two bindings.

const DEBOUNCE = 500;

export const useProjectViewState = () => {
  const [viewStartDate, setViewStartDate] = useState(getCurrentWeekMonday);
  const [weeksShown, setWeeksShown] = useState(12);
  const [unassignedCollapsed, setUnassignedCollapsed] = useState(false);

  return {
    viewStartDate, setViewStartDate,
    weeksShown, setWeeksShown,
    unassignedCollapsed, setUnassignedCollapsed,
  };
};

export const useProjectViewSave = ({
  enabled,
  projectId,
  sbProject,
  viewStartDate,
  weeksShown,
  collapsedTeamIds,
  unassignedCollapsed,
}) => {
  const lastFingerprintRef = useRef(null);
  const timerRef = useRef(null);
  const pendingSaveRef = useRef(null);

  useEffect(() => {
    if (!enabled || !projectId) return;

    const settings = { viewStartDate, weeksShown, collapsedTeamIds, unassignedCollapsed };
    const fp = fingerprint(settings);

    if (lastFingerprintRef.current === null) {
      lastFingerprintRef.current = fp;
      return;
    }
    if (lastFingerprintRef.current === fp) return;
    lastFingerprintRef.current = fp;

    if (timerRef.current) clearTimeout(timerRef.current);
    // Bound to the project and values it was scheduled for
    pendingSaveRef.current = () => {
      timerRef.current = null;
      sbProject.saveUserProjectSettings(projectId, settings).catch(err =>
        console.warn('[ProjectView] Save failed:', err.message));
    };
    timerRef.current = setTimeout(pendingSaveRef.current, DEBOUNCE);
  }, [enabled, projectId, viewStartDate, weeksShown, collapsedTeamIds, unassignedCollapsed, sbProject]);

  // A pending save is written when the project is left, before the next one
  // schedules its own.
  useEffect(() => () => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    pendingSaveRef.current();
  }, [projectId]);

  useEffect(() => {
    // Reset fingerprint on project switch so the first save after load is treated as init.
    lastFingerprintRef.current = null;
  }, [projectId]);
};
