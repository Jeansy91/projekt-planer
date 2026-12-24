import { useRef, useCallback, useState, useEffect } from 'react';
import { commitStartIndex, detectChanges, reconstructStateAt, stampEntries, MAX_HISTORY } from '../utils/historyCore';
import { applyChange, keepCollapsed } from '../utils/undoMerge';

const MAX_UNDO = 50;
const DEBOUNCE_MS = 800;

export const useUndoRedo = (tasks, teams, setTasks, setTeams, projectId, projectTitle, setProjectTitle, setHistory, user, onHistoryCommit, onHistoryDelete, historyRef) => {
  // A step: {beforeSnapshot, afterSnapshot, entries}, snapshots = {tasks, teams, title}.
  // The two differ by the own change of the step only. Reordering has no entries.
  const undoMetaRef = useRef([]);
  // Steps taken back, most recent last
  const redoStackRef = useRef([]);

  const skipDetectionRef = useRef(false);
  // The state right before an automatic update, see suppressDetection
  const beforeAutomaticRef = useRef(null);
  const [suppressions, setSuppressions] = useState(0);
  const seenStateRef = useRef({ tasks: null, teams: null, title: null });
  const historySnapshotRef = useRef({ tasks: null, teams: null, title: null });
  const debounceRef = useRef(null);
  const pendingStateRef = useRef(null);
  const prevProjectIdRef = useRef(null);

  const tasksRef = useRef(tasks);
  const teamsRef = useRef(teams);
  const projectTitleRef = useRef(projectTitle);
  useEffect(() => { tasksRef.current = tasks; }, [tasks]);
  useEffect(() => { teamsRef.current = teams; }, [teams]);
  useEffect(() => { projectTitleRef.current = projectTitle; }, [projectTitle]);

  const [version, setVersion] = useState(0);

  const onHistoryCommitRef = useRef(onHistoryCommit);
  const onHistoryDeleteRef = useRef(onHistoryDelete);
  useEffect(() => { onHistoryCommitRef.current = onHistoryCommit; }, [onHistoryCommit]);
  useEffect(() => { onHistoryDeleteRef.current = onHistoryDelete; }, [onHistoryDelete]);

  // An own change that is no step belongs to
  // the state the neighboring steps lead to, so Undo and Redo still take it along.
  const foldIntoSteps = useCallback((from, to) => {
    if (from.tasks === to.tasks && from.teams === to.teams && from.title === to.title) return;
    const fold = (stack, key) => {
      const step = stack[stack.length - 1];
      if (!step) return stack;
      return [...stack.slice(0, -1), { ...step, [key]: applyChange(step[key], from, to, { force: true }) }];
    };
    undoMetaRef.current = fold(undoMetaRef.current, 'afterSnapshot');
    redoStackRef.current = fold(redoStackRef.current, 'beforeSnapshot');
  }, []);

  const commitChanges = useCallback((snap, currentTasks, currentTeams, currentTitle, { isReorder = false } = {}) => {
    const next = { tasks: currentTasks, teams: currentTeams, title: currentTitle };
    const rawEntries = detectChanges(snap, next, { projectId });
    if (rawEntries.length === 0 && !isReorder) {
      foldIntoSteps(snap, next);
      return;
    }

    const newEntries = stampEntries(rawEntries, { userId: user?.id || null });

    if (newEntries.length) setHistory(prev => [...newEntries, ...prev].slice(0, MAX_HISTORY));
    undoMetaRef.current = [...undoMetaRef.current, { beforeSnapshot: snap, afterSnapshot: next, entries: newEntries }].slice(-MAX_UNDO);
    redoStackRef.current = [];
    setVersion(v => v + 1);

    if (newEntries.length) onHistoryCommitRef.current?.(projectId, newEntries);
    return newEntries;
  }, [setHistory, user, projectId, foldIntoSteps]);

  const flushPending = useCallback(() => {
    if (!debounceRef.current) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = null;

    const snap = historySnapshotRef.current;
    const pending = pendingStateRef.current;
    if (!snap.tasks || !pending) return;
    const entries = commitChanges(snap, pending.tasks, pending.teams, pending.title);
    historySnapshotRef.current = pending;
    pendingStateRef.current = null;
    return entries;
  }, [commitChanges]);

  // Commit a discrete action synchronously, bypassing the debounce detection.
  // Called by task/team actions to ensure each action gets its own history entry,
  // even when multiple actions happen before React re-renders.
  // Also updates refs immediately so rapid consecutive calls see the correct "before" state.
  const commitDirect = useCallback((newTasks, currentTeams) => {
    const snap = historySnapshotRef.current;
    if (!snap.tasks) return;
    const currentTitle = projectTitleRef.current;
    commitChanges(snap, newTasks, currentTeams, currentTitle);
    tasksRef.current = newTasks;
    historySnapshotRef.current = { tasks: newTasks, teams: currentTeams, title: currentTitle };
  }, [commitChanges]);

  const commitTeamsDirect = useCallback((newTeams, options) => {
    const snap = historySnapshotRef.current;
    if (!snap.tasks) return;
    const currentTitle = projectTitleRef.current;
    commitChanges(snap, tasksRef.current, newTeams, currentTitle, options);
    teamsRef.current = newTeams;
    historySnapshotRef.current = { tasks: tasksRef.current, teams: newTeams, title: currentTitle };
  }, [commitChanges]);

  // Returns current tasks/teams synchronously (via refs) for use in discrete actions
  const getSnapshot = () => ({ tasks: tasksRef.current, teams: teamsRef.current });

  // Clear stacks on project switch
  useEffect(() => {
    if (prevProjectIdRef.current !== null && prevProjectIdRef.current !== projectId) {
      undoMetaRef.current = [];
      redoStackRef.current = [];
      historySnapshotRef.current = { tasks: null, teams: null, title: null };
      if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }
      setVersion(v => v + 1);
    }
    prevProjectIdRef.current = projectId;
  }, [projectId]);

  useEffect(() => {
    const seen = seenStateRef.current;
    seenStateRef.current = { tasks, teams, title: projectTitle };

    if (skipDetectionRef.current) {
      skipDetectionRef.current = false;
      const before = beforeAutomaticRef.current;
      beforeAutomaticRef.current = null;
      // An own change rendered together with the automatic one. Not after a
      // direct commit, undo or project switch since: the state would be stale.
      const hasUnseenChange = !!before?.state.tasks && before.snapshot === historySnapshotRef.current
        && !!before.snapshot.tasks
        && ['tasks', 'teams', 'title'].some(key => before.state[key] !== seen[key]);
      // The suppressed update changed nothing: a pending change stays pending
      if (!hasUnseenChange && seen.tasks === tasks && seen.teams === teams && seen.title === projectTitle) return;
      // A pending change is from before the automatic one: record it on its own
      if (hasUnseenChange) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        commitChanges(before.snapshot, before.state.tasks, before.state.teams, before.state.title);
      } else {
        flushPending();
      }
      historySnapshotRef.current = { tasks, teams, title: projectTitle };
      return;
    }

    if (historySnapshotRef.current.tasks === null) {
      historySnapshotRef.current = { tasks, teams, title: projectTitle };
      return;
    }

    if (debounceRef.current) { clearTimeout(debounceRef.current); debounceRef.current = null; }

    pendingStateRef.current = { tasks, teams, title: projectTitle };
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const snap = historySnapshotRef.current;
      const pending = pendingStateRef.current;
      if (!snap.tasks || !pending) return;
      commitChanges(snap, pending.tasks, pending.teams, pending.title);
      historySnapshotRef.current = pending;
      pendingStateRef.current = null;
    }, DEBOUNCE_MS);
  }, [tasks, teams, projectTitle, suppressions]);

  // Commit the pending entry when the project or the page is left. setHistory no
  // longer renders then, so historyRef gets the entry for usePersistence to save.
  const flushOnLeave = useCallback(() => {
    const entries = flushPending();
    if (entries && historyRef) historyRef.current = [...entries, ...historyRef.current].slice(0, MAX_HISTORY);
  }, [flushPending]);

  // Flush pending history on focus/unload so entries aren't lost. Capture runs
  // the unload flush before usePersistence saves, whoever registered first.
  useEffect(() => {
    window.addEventListener('beforeunload', flushOnLeave, true);
    window.addEventListener('pagehide', flushOnLeave, true);
    window.addEventListener('focus', flushPending);
    return () => {
      window.removeEventListener('beforeunload', flushOnLeave, true);
      window.removeEventListener('pagehide', flushOnLeave, true);
      window.removeEventListener('focus', flushPending);
    };
  }, [flushPending, flushOnLeave]);

  const flushOnLeaveRef = useRef(flushOnLeave);
  useEffect(() => { flushOnLeaveRef.current = flushOnLeave; }, [flushOnLeave]);
  useEffect(() => () => flushOnLeaveRef.current(), []);

  // The counter runs the detection even if the update changes nothing, so the
  // flag never swallows a later change.
  const skipNextDetection = useCallback(() => {
    skipDetectionRef.current = true;
    setSuppressions(n => n + 1);
  }, []);

  // Call right before the automatic update: the updaters queued here then see
  // the own changes not rendered yet, but not the automatic one.
  const suppressDetection = useCallback(() => {
    if (!skipDetectionRef.current) {
      const before = { snapshot: historySnapshotRef.current, state: {} };
      beforeAutomaticRef.current = before;
      const keep = (key) => (prev) => {
        before.state[key] = prev;
        return prev;
      };
      setTasks(keep('tasks'));
      setTeams(keep('teams'));
      setProjectTitle(keep('title'));
    }
    skipNextDetection();
  }, [setTasks, setTeams, setProjectTitle, skipNextDetection]);

  // Take the change `from` → `to` over into the current state.
  const applyStep = useCallback((from, to) => {
    const next = applyChange(
      { tasks: tasksRef.current, teams: teamsRef.current, title: projectTitleRef.current }, from, to);
    tasksRef.current = next.tasks;
    teamsRef.current = next.teams;
    projectTitleRef.current = next.title;
    historySnapshotRef.current = next;
    // Nothing may be left to change, hence the counter.
    skipNextDetection();
    setTasks(next.tasks);
    setTeams(next.teams);
    if (next.title != null) setProjectTitle(next.title);
    setVersion(v => v + 1);
  }, [setTasks, setTeams, setProjectTitle, skipNextDetection]);

  const undo = useCallback(() => {
    flushPending();

    const meta = undoMetaRef.current;
    if (meta.length === 0) return;

    const step = meta[meta.length - 1];
    undoMetaRef.current = meta.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, step];

    const entryIds = new Set(step.entries.map(e => e.id));
    if (entryIds.size) {
      setHistory(prev => prev.filter(e => !entryIds.has(e.id)));
      onHistoryDeleteRef.current?.([...entryIds]);
    }

    applyStep(step.afterSnapshot, step.beforeSnapshot);
  }, [setHistory, flushPending, applyStep]);

  const redo = useCallback(() => {
    // A pending change is a new edit and ends Redo
    flushPending();

    const stack = redoStackRef.current;
    if (stack.length === 0) return;

    const step = stack[stack.length - 1];
    redoStackRef.current = stack.slice(0, -1);
    undoMetaRef.current = [...undoMetaRef.current, step];

    if (step.entries.length) {
      setHistory(prev => [...step.entries, ...prev]);
      onHistoryCommitRef.current?.(projectId, step.entries);
    }

    applyStep(step.beforeSnapshot, step.afterSnapshot);
  }, [setHistory, projectId, flushPending, applyStep]);

  const restoreToEntry = useCallback((entryId) => {
    flushPending();

    const meta = undoMetaRef.current;
    const groupIndex = meta.findIndex(m => m.entries.some(e => e.id === entryId));

    let targetState;
    let removedIds;

    if (groupIndex !== -1) {
      // Entry is in current session's undo stack — use fast snapshot-based restore
      targetState = groupIndex + 1 < meta.length
        ? meta[groupIndex + 1].beforeSnapshot
        : { tasks: tasksRef.current, teams: teamsRef.current, title: projectTitleRef.current };
      removedIds = meta.slice(groupIndex + 1).flatMap(m => m.entries.map(e => e.id));
      undoMetaRef.current = meta.slice(0, groupIndex + 1);
    } else {
      // Entry not in session (cross-session / cross-device) — reconstruct state
      // by reverse-applying all more-recent history entries from current state.
      const currentHistory = historyRef?.current ?? [];
      targetState = reconstructStateAt(entryId, currentHistory, { tasks: tasksRef.current, teams: teamsRef.current, title: projectTitleRef.current });
      if (!targetState) return;
      const targetIdx = currentHistory.findIndex(e => e.id === entryId);
      removedIds = currentHistory.slice(0, commitStartIndex(currentHistory, targetIdx)).map(e => e.id);
      // Also include any current-session entries in undo meta
      const sessionIds = meta.flatMap(m => m.entries.map(e => e.id));
      removedIds = [...new Set([...removedIds, ...sessionIds])];
      undoMetaRef.current = [];
    }

    redoStackRef.current = [];

    if (removedIds.length > 0) {
      const removedSet = new Set(removedIds);
      setHistory(prev => prev.filter(e => !removedSet.has(e.id)));
      onHistoryDeleteRef.current?.(removedIds);
    }

    targetState = { ...targetState, teams: keepCollapsed(targetState.teams, teamsRef.current) };
    historySnapshotRef.current = targetState;
    skipDetectionRef.current = true;
    setTasks(targetState.tasks);
    setTeams(targetState.teams);
    if (targetState.title != null) setProjectTitle(targetState.title);
    setVersion(v => v + 1);
  }, [setTasks, setTeams, setProjectTitle, setHistory, flushPending]);

  // Returns true if restoring to this entry is guaranteed to produce a correct result.
  // In-session entries always work (snapshot-based). Cross-session entries work only
  // if every more-recent history entry can be fully reversed (deleted entries need _snapshot).
  const canRestoreEntry = useCallback((entryId) => {
    const currentHistory = historyRef?.current ?? [];
    const targetIdx = currentHistory.findIndex(e => e.id === entryId);
    if (targetIdx === -1) return false;
    // Entries of the most recent action are already the current state — no-op
    const newerCount = commitStartIndex(currentHistory, targetIdx);
    if (newerCount === 0) return false;
    // In-session entries: check if in the last (most recent) group — also a no-op
    const meta = undoMetaRef.current;
    const groupIndex = meta.findIndex(m => m.entries.some(e => e.id === entryId));
    if (groupIndex !== -1) {
      if (groupIndex === meta.length - 1) return false; // last group = current state
      return true; // snapshot-based restore is always reliable
    }
    // Cross-session: all more-recent entries must be fully reversible
    for (let i = 0; i < newerCount; i++) {
      const e = currentHistory[i];
      if (e.action === 'deleted' && !e.changes?._snapshot) return false;
    }
    return true;
  }, []);

  const canUndo = version >= 0 && undoMetaRef.current.length > 0;
  const canRedo = version >= 0 && redoStackRef.current.length > 0;
  const undoDepth = version >= 0 ? undoMetaRef.current.length : 0;

  return { undo, redo, canUndo, canRedo, undoDepth, suppressDetection, commitDirect, commitTeamsDirect, getSnapshot, flushPending, restoreToEntry, canRestoreEntry };
};
