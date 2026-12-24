import { useRef, useCallback, useState, useEffect } from 'react';
import { commitStartIndex, detectChanges, reconstructStateAt, stampEntries, MAX_HISTORY } from '../utils/historyCore';
import { applyChange, keepCollapsed } from '../utils/undoMerge';

const MAX_UNDO = 50;
const DEBOUNCE_MS = 800;

export const useUndoRedo = ({
  tasks, teams, setTasks, setTeams,
  projectId, projectTitle, setProjectTitle,
  setHistory, user, onHistoryCommit, onHistoryDelete, historyRef, live,
}) => {
  // A step: {beforeSnapshot, afterSnapshot, entries}, snapshots = {tasks, teams, title}.
  // The two differ by the own change of the step only. Reordering has no entries.
  const undoMetaRef = useRef([]);
  // Steps taken back, most recent last
  const redoStackRef = useRef([]);

  // Automatic updates are running: inside suppressDetection(update), or since
  // suppressDetection() until the next render
  const automaticRef = useRef(false);
  const suppressedRef = useRef(false);
  const [suppressions, setSuppressions] = useState(0);
  const historySnapshotRef = useRef({ tasks: null, teams: null, title: null });
  const debounceRef = useRef(null);
  const prevProjectIdRef = useRef(null);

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

  const cancelDebounce = () => {
    clearTimeout(debounceRef.current);
    debounceRef.current = null;
  };

  // Record what differs from the last recorded state up to `state`.
  const recordUpTo = useCallback((state) => {
    cancelDebounce();
    const snap = historySnapshotRef.current;
    if (!snap.tasks || ['tasks', 'teams', 'title'].every(key => snap[key] === state[key])) return;
    const entries = commitChanges(snap, state.tasks, state.teams, state.title);
    historySnapshotRef.current = state;
    return entries;
  }, [commitChanges]);

  // Every own action starts with this, so it also ends a suppression.
  const flushPending = useCallback(() => {
    suppressedRef.current = false;
    if (!debounceRef.current) return;
    return recordUpTo(live.current);
  }, [recordUpTo, live]);

  // An automatic change is not recorded. The own ones before it become a step of
  // their own, and the recorded state moves along by exactly the automatic one.
  live.onChange = (before, after) => {
    if (!automaticRef.current && !suppressedRef.current) return;
    if (!historySnapshotRef.current.tasks) return;
    recordUpTo(before);
    historySnapshotRef.current = after;
  };

  // Commit a discrete action synchronously, bypassing the debounce detection.
  // Called by task/team actions to ensure each action gets its own history entry,
  // even when multiple actions happen before React re-renders.
  const commitDirect = useCallback((newTasks, currentTeams) => {
    const snap = historySnapshotRef.current;
    if (!snap.tasks) return;
    const currentTitle = live.current.title;
    commitChanges(snap, newTasks, currentTeams, currentTitle);
    historySnapshotRef.current = { tasks: newTasks, teams: currentTeams, title: currentTitle };
  }, [commitChanges, live]);

  const commitTeamsDirect = useCallback((newTeams, options) => {
    const snap = historySnapshotRef.current;
    if (!snap.tasks) return;
    const { tasks: currentTasks, title: currentTitle } = live.current;
    commitChanges(snap, currentTasks, newTeams, currentTitle, options);
    historySnapshotRef.current = { tasks: currentTasks, teams: newTeams, title: currentTitle };
  }, [commitChanges, live]);

  // Returns current tasks/teams synchronously for use in discrete actions. They
  // read right before they write, so it ends a suppression too.
  const getSnapshot = () => {
    suppressedRef.current = false;
    return { tasks: live.current.tasks, teams: live.current.teams };
  };

  // Clear stacks on project switch
  useEffect(() => {
    if (prevProjectIdRef.current !== null && prevProjectIdRef.current !== projectId) {
      undoMetaRef.current = [];
      redoStackRef.current = [];
      historySnapshotRef.current = { tasks: null, teams: null, title: null };
      cancelDebounce();
      setVersion(v => v + 1);
    }
    prevProjectIdRef.current = projectId;
  }, [projectId]);

  useEffect(() => {
    suppressedRef.current = false;
    const current = live.current;
    const snap = historySnapshotRef.current;

    if (snap.tasks === null) {
      historySnapshotRef.current = current;
      return;
    }

    cancelDebounce();
    if (['tasks', 'teams', 'title'].every(key => snap[key] === current[key])) return;

    debounceRef.current = setTimeout(() => recordUpTo(live.current), DEBOUNCE_MS);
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

  // With `update`: run it as an automatic change, e.g. one of others.
  // Without: call right before the automatic updates.
  // The counter runs the detection even if they change nothing, so the flag
  // never swallows a later change.
  const suppressDetection = useCallback((update) => {
    if (update) {
      automaticRef.current = true;
      try { update(); } finally { automaticRef.current = false; }
      return;
    }
    suppressedRef.current = true;
    setSuppressions(n => n + 1);
  }, []);

  // Take the change `from` → `to` over into the current state.
  const applyStep = useCallback((from, to) => {
    const changed = applyChange(live.current, from, to);
    const next = { ...changed, teams: keepCollapsed(changed.teams, live.current.teams) };
    historySnapshotRef.current = next;
    setTasks(next.tasks);
    setTeams(next.teams);
    if (next.title != null) setProjectTitle(next.title);
    setVersion(v => v + 1);
  }, [setTasks, setTeams, setProjectTitle, live]);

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
        : live.current;
      removedIds = meta.slice(groupIndex + 1).flatMap(m => m.entries.map(e => e.id));
      undoMetaRef.current = meta.slice(0, groupIndex + 1);
    } else {
      // Entry not in session (cross-session / cross-device) — reconstruct state
      // by reverse-applying all more-recent history entries from current state.
      const currentHistory = historyRef?.current ?? [];
      targetState = reconstructStateAt(entryId, currentHistory, live.current);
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

    targetState = { ...targetState, teams: keepCollapsed(targetState.teams, live.current.teams) };
    // A target without a title leaves the current one
    historySnapshotRef.current = { ...targetState, title: targetState.title ?? live.current.title };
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
