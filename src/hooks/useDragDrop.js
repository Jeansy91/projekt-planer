import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { projectDrag, reindexGanttPositions, dropOrder } from '../utils/dragProjection';
import { getTeamTasks } from '../utils/taskFilters';
import { detectHoverTarget } from '../utils/hoverDetection';

// Drag intake — the state machine that owns drag lifecycle (mousedown /
// mousemove / mouseup), hover detection, and source/target container
// inference. Stateful; reacts to DOM events. Does NOT compute new Task
// positions itself — delegates to Drag projection (`projectDrag`) so the
// preview and the commit produce identical state.
//
// Container identity is a tagged union:
//   { kind: 'gantt',   teamId: string | null }   — a Gantt-mode team row
//   { kind: 'lane',    laneId: string }          — a Lane within a Swimlane team
//   { kind: 'staging', teamId: string }          — the Staging row for a Swimlane team

const containerMatchesTask = (container, task) => {
  if (!container) return false;
  if (container.kind === 'gantt') {
    if (container.teamId === null) return !task.teamId;
    return task.teamId === container.teamId;
  }
  if (container.kind === 'lane') return task.laneId === container.laneId;
  if (container.kind === 'staging') return task.teamId === container.teamId && !task.laneId;
  return false;
};

const computeTargetContainer = (hoverTarget, teams) => {
  if (!hoverTarget || hoverTarget.teamId === undefined) return null;
  if (hoverTarget.teamId === null) return { kind: 'gantt', teamId: null };
  const team = (teams || []).find(t => t.id === hoverTarget.teamId);
  if (!team || team.viewMode !== 'swimlane') return { kind: 'gantt', teamId: hoverTarget.teamId };
  if (hoverTarget.laneId) return { kind: 'lane', laneId: hoverTarget.laneId };
  return { kind: 'staging', teamId: hoverTarget.teamId };
};

const computeSourceContainer = (task, teams) => {
  if (!task.teamId) return { kind: 'gantt', teamId: null };
  const team = (teams || []).find(t => t.id === task.teamId);
  if (!team || team.viewMode !== 'swimlane') return { kind: 'gantt', teamId: task.teamId };
  if (task.laneId) return { kind: 'lane', laneId: task.laneId };
  return { kind: 'staging', teamId: task.teamId };
};

// The index among `now` that keeps the neighbors the index had among `seen`
const indexBesideNeighbors = (seen, index, now) => {
  for (const id of seen.slice(index)) {
    if (now.includes(id)) return now.indexOf(id);
  }
  for (const id of seen.slice(0, index).reverse()) {
    if (now.includes(id)) return now.indexOf(id) + 1;
  }
  return index;
};

// Fits the operation of the last mouse move to the current state, which changes
// of others may have altered since. Null: there is nothing left to drop.
const resolveDrop = (op, tasks, teams) => {
  const initialStates = op.initialStates.filter(s => tasks.some(t => t.id === s.id));
  if (initialStates.length === 0) return null;
  const taskIds = op.taskIds.filter(id => initialStates.some(s => s.id === id));

  let { sourceContainer, targetContainer } = op;
  if (op.type === 'move') {
    const targetExists = targetContainer.kind === 'lane'
      ? teams.some(t => (t.lanes || []).some(l => l.id === targetContainer.laneId))
      : targetContainer.teamId === null || teams.some(t => t.id === targetContainer.teamId);
    if (!targetExists) return null;
  } else {
    // A resize collides where the task is now
    const clicked = tasks.find(t => t.id === op.clickedTaskId);
    if (clicked) sourceContainer = targetContainer = computeSourceContainer(clicked, teams);
  }

  const drop = { ...op, taskIds, initialStates, sourceContainer, targetContainer, teams };
  const indexKey = targetContainer.kind === 'staging' ? 'stagingInsertIndex' : 'insertIndex';
  if (op.neighbors && op[indexKey] != null) {
    const now = dropOrder(tasks, targetContainer, taskIds).map(t => t.id);
    drop[indexKey] = indexBesideNeighbors(op.neighbors, op[indexKey], now);
  }
  return drop;
};

export const useDragDrop = ({
  tasks,
  setTasks,
  weeksShown,
  containerRef,
  ROW_HEIGHT,
  ROW_GAP,
  containerWidth,
  teams,
  flushPending,
  commitDirect,
  getSnapshot,
  onResizeCommit,
}) => {
  const [dragState, setDragState] = useState(null);
  // The drag operation of the last mouse move
  const [dragOp, setDragOp] = useState(null);
  const [hoverTarget, setHoverTarget] = useState(null);

  const suppressClearRef = useRef(false);
  const dragStartedRef = useRef(false);

  // Derived from the current tasks, so the preview follows changes of others
  const dragPreview = useMemo(() => {
    if (!dragOp) return null;
    const drop = resolveDrop(dragOp, tasks, teams);
    return {
      previewTasks: drop ? projectDrag(tasks, drop) : tasks,
      draggedTaskIds: dragOp.taskIds,
      sourceContainer: dragOp.sourceContainer,
      targetContainer: dragOp.targetContainer,
      insertIndex: drop?.neighbors && drop.targetContainer.kind === 'gantt' ? drop.insertIndex : null,
    };
  }, [dragOp, tasks, teams]);

  // The grid orders the dragged rows by this index, so it follows the drop
  const insertIndex = dragPreview?.insertIndex;
  const shownHoverTarget = useMemo(
    () => (hoverTarget && insertIndex != null && insertIndex !== hoverTarget.insertIndex
      ? { ...hoverTarget, insertIndex }
      : hoverTarget),
    [hoverTarget, insertIndex],
  );

  const handleMouseDown = (e, task, type, selectedTaskIds) => {
    if (type !== 'move') {
      e.preventDefault();
    }
    e.stopPropagation();
    flushPending();

    if (type === 'move' && (e.ctrlKey || e.metaKey)) {
      suppressClearRef.current = true;
      window.addEventListener('mouseup', () => {
        setTimeout(() => { suppressClearRef.current = false; }, 50);
      }, { once: true });
      return;
    }

    suppressClearRef.current = true;
    dragStartedRef.current = false;

    // Multi-select only within same drag group (gantt vs swimlane)
    // Staging and lane both belong to the "swimlane" group
    const toDragGroup = (c) => c.kind === 'gantt' ? 'gantt' : 'swimlane';
    const clickedGroup = toDragGroup(computeSourceContainer(task, teams));
    const allSameGroup = selectedTaskIds.every(id => {
      const t = tasks.find(tk => tk.id === id);
      return t && toDragGroup(computeSourceContainer(t, teams)) === clickedGroup;
    });
    const activeTaskIds = (selectedTaskIds.includes(task.id) && allSameGroup)
      ? selectedTaskIds : [task.id];
    const sourceContainer = computeSourceContainer(task, teams);

    setDragState({
      taskIds: activeTaskIds,
      clickedTaskId: task.id,
      type,
      initialStates: tasks.filter(t => activeTaskIds.includes(t.id)).map(t => ({
        id: t.id, startDate: new Date(t.startDate), duration: t.duration
      })),
      startX: e.clientX,
      startY: e.clientY,
      sourceContainer,
      originalLaneId: task.laneId || null,
      originalTeamId: task.teamId || null,
      touchTarget: e.touchTarget
    });
  };

  useEffect(() => {
    if (!dragState || !containerRef.current) return;

    const preventSelect = (e) => e.preventDefault();
    document.addEventListener('selectstart', preventSelect);

    const handleMouseMove = (e) => {
      const weekWidth = (containerWidth || containerRef.current?.getBoundingClientRect().width || 1000) / weeksShown;
      const deltaWeeks = Math.round((e.clientX - dragState.startX) / weekWidth);
      const taskHeight = ROW_HEIGHT + ROW_GAP;
      const deltaY = e.clientY - dragState.startY;

      if (!dragStartedRef.current && (Math.abs(e.clientX - dragState.startX) > 5 || Math.abs(deltaWeeks) >= 1 || Math.abs(Math.round(deltaY / taskHeight)) >= 1)) {
        dragStartedRef.current = true;
      }

      const { teamId: targetTeamId, insertIndex, laneId: targetLaneId, stagingInsertIndex } =
        detectHoverTarget(containerRef.current, e.clientX, e.clientY, dragState.taskIds);

      const newHoverTarget = { teamId: targetTeamId, insertIndex, laneId: targetLaneId, stagingInsertIndex };
      setHoverTarget(newHoverTarget);

      const sourceContainer = dragState.sourceContainer;
      const targetContainer = dragState.type === 'move'
        ? computeTargetContainer(newHoverTarget, teams)
        : sourceContainer;

      if (dragState.type === 'move' && !targetContainer) return;

      setDragOp({
        type: dragState.type,
        taskIds: dragState.taskIds,
        clickedTaskId: dragState.clickedTaskId,
        initialStates: dragState.initialStates,
        deltaWeeks,
        sourceContainer,
        targetContainer,
        insertIndex,
        stagingInsertIndex,
        // Lanes place by date, so only Gantt teams and Staging rows have neighbors
        neighbors: dragState.type === 'move' && targetContainer.kind !== 'lane'
          ? dropOrder(tasks, targetContainer, dragState.taskIds).map(t => t.id)
          : null,
      });
    };

    const endDrag = () => {
      setHoverTarget(null);
      setDragOp(null);
      setDragState(null);
      dragStartedRef.current = false;
      setTimeout(() => { suppressClearRef.current = false; }, 50);
    };

    const handleMouseUp = () => {
      const wasResize = dragState.type.startsWith('resize-');
      const resizeTaskId = wasResize ? dragState.taskIds[0] : null;

      try {
        if (dragStartedRef.current && dragOp) {
          // The own movement applied to the current state, not the one of the last mouse move
          const { tasks: currentTasks, teams: currentTeams } = getSnapshot();
          const drop = resolveDrop(dragOp, currentTasks, currentTeams);

          if (drop) {
            // Drag projection produces the full next state, as in the preview.
            // Commit-only normalization: re-index Gantt positions when moving into a
            // Gantt container. Positions only matter on save, not preview.
            let newTasks = projectDrag(currentTasks, drop);
            if (drop.type === 'move' && drop.targetContainer.kind === 'gantt') {
              newTasks = reindexGanttPositions(newTasks, drop.targetContainer.teamId);
            }

            setTasks(newTasks);
            commitDirect?.(newTasks, currentTeams);
          }
        }
      } catch (err) { console.error('Drop error:', err); }

      if (wasResize && tasks.some(t => t.id === resizeTaskId)) {
        onResizeCommit?.({ taskId: resizeTaskId });
      }

      endDrag();
    };

    const handleTouchMove = (e) => {
      if (!e.touches[0]) return;
      e.preventDefault();
      handleMouseMove({ clientX: e.touches[0].clientX, clientY: e.touches[0].clientY });
    };

    const handleTouchEnd = (e) => {
      const touch = e.changedTouches[0];
      handleMouseUp({ clientX: touch?.clientX ?? 0, clientY: touch?.clientY ?? 0 });
    };

    // Touch events stay with the element the finger started on. The preview can
    // remove it from the DOM (staging -> lane), so they no longer reach window.
    const touchSource = dragState.touchTarget || window;

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    touchSource.addEventListener('touchmove', handleTouchMove, { passive: false });
    touchSource.addEventListener('touchend', handleTouchEnd);
    // The browser took the touch over: drop the preview without committing
    touchSource.addEventListener('touchcancel', endDrag);

    return () => {
      document.removeEventListener('selectstart', preventSelect);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      touchSource.removeEventListener('touchmove', handleTouchMove);
      touchSource.removeEventListener('touchend', handleTouchEnd);
      touchSource.removeEventListener('touchcancel', endDrag);
    };
  }, [dragState, weeksShown, setTasks, tasks, teams, containerWidth, dragOp, hoverTarget]);

  const handleTouchStart = (e, task, type, selectedTaskIds) => {
    if (e.touches.length !== 1) return;
    e.stopPropagation();
    e.preventDefault();
    const touch = e.touches[0];
    handleMouseDown(
      { clientX: touch.clientX, clientY: touch.clientY, touchTarget: e.target, ctrlKey: false, metaKey: false, stopPropagation: () => {}, preventDefault: () => {} },
      task, type, selectedTaskIds
    );
  };

  // Drag preview projection — renderers pass a container tagged union and get
  // back the task list to render. When a drag is active, the preview tasks
  // array IS the next state; we filter by container at read time.
  const getEffectiveTasks = useCallback((container) => {
    const source = dragPreview?.previewTasks ?? tasks;
    if (container.kind === 'gantt') {
      return getTeamTasks(source, container.teamId);
    }
    if (container.kind === 'staging') {
      // Staging renders in startDate order — same as utils/staging.getStagingTasks.
      return source
        .filter(t => t.teamId === container.teamId && !t.laneId)
        .sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
    }
    return source.filter(t => containerMatchesTask(container, t));
  }, [tasks, dragPreview]);

  return {
    dragState,
    dragPreview,
    hoverTarget: shownHoverTarget,
    suppressClearRef,
    dragStartedRef,
    handleMouseDown,
    handleTouchStart,
    getEffectiveTasks,
  };
};
