import { useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { getLinks } from '../utils/dependencies';
import { arrowHead, dependencyPath } from '../utils/dependencyPath';
import { milestoneSize, taskBoxPx } from '../utils/taskRowGeometry';
import { TASK_INSET } from '../utils/constants';

// Padding above the Task in a Lane
const LANE_PADDING = 4;

const strokeClass = (conflict, strong) => {
  if (conflict) return strong ? 'text-red-700 dark:text-red-300' : 'text-red-500 dark:text-red-400';
  return strong ? 'text-slate-700 dark:text-slate-200' : 'text-slate-400 dark:text-slate-500';
};

/**
 * The dependency arrows over the grid. X comes from the grid geometry, Y from
 * the row of a Task, which unlike its bar has no CSS transition. A Task without
 * a rendered row (collapsed Team, Staging) gets no arrow.
 * The lines run behind the bars, so that they cross no title; the heads lie on top.
 */
const DependencyLines = ({ tasks, viewStartDate, weeksShown, innerWidth, rowHeight, rowGap, selectedTaskIds }) => {
  const links = useMemo(() => getLinks(tasks), [tasks]);
  const ref = useRef(null);
  // A string, so that an unchanged measurement does not render again
  const [measured, setMeasured] = useState('{}');
  const [, remeasure] = useReducer(count => count + 1, 0);
  const hasLinks = links.length > 0;

  useLayoutEffect(() => {
    const grid = ref.current?.parentElement;
    if (!grid) return;
    const gridTop = grid.getBoundingClientRect().top;
    const elements = (attribute) =>
      new Map([...grid.querySelectorAll(`[${attribute}]`)].map(element => [element.getAttribute(attribute), element]));
    const rows = elements('data-task-row');
    const lanes = elements('data-lane-id');
    const centres = {};
    for (const task of links.flatMap(link => [link.from, link.to])) {
      const row = rows.get(task.id);
      const element = row ?? lanes.get(task.laneId);
      if (element) centres[task.id] = element.getBoundingClientRect().top - gridTop + (row ? 0 : LANE_PADDING) + rowHeight / 2;
    }
    setMeasured(JSON.stringify(centres));
  });

  // Rows also move without a render of the grid, e.g. by an input in a Team
  useLayoutEffect(() => {
    const grid = ref.current?.parentElement;
    if (!hasLinks || !grid) return undefined;
    const observer = new ResizeObserver(remeasure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [hasLinks]);

  if (!hasLinks) return null;

  const centres = JSON.parse(measured);
  const box = (task) => taskBoxPx({ task, viewStartDate, weeksShown, innerWidth });
  // Half the size of the diamond of a milestone
  const half = (widthPx) => milestoneSize(rowHeight, widthPx) / 2;

  const start = (task) => {
    const { leftPx, widthPx } = box(task);
    const x = task.milestone ? leftPx + widthPx / 2 - half(widthPx) : leftPx + TASK_INSET;
    return { x, y: centres[task.id] };
  };
  const end = (task) => {
    const { leftPx, widthPx } = box(task);
    const y = centres[task.id];
    return task.milestone
      ? { x: leftPx + widthPx / 2, y, diamond: half(widthPx) }
      : { x: leftPx + widthPx - TASK_INSET, y };
  };

  const arrows = links
    .filter(({ from, to }) => from.id in centres && to.id in centres)
    .map(({ from, to, conflict }) => {
      const strong = selectedTaskIds.includes(from.id) || selectedTaskIds.includes(to.id);
      const target = start(to);
      return {
        key: `${from.id}>${to.id}`,
        conflict,
        strong,
        line: dependencyPath({ from: end(from), to: target, rowStep: (rowHeight + rowGap) / 2 }),
        head: arrowHead(target),
      };
    })
    // Conflicts and selected ones on top
    .sort((a, b) => (a.conflict + 2 * a.strong) - (b.conflict + 2 * b.strong));

  const layer = 'absolute top-0 left-0 h-full pointer-events-none';

  return (
    <>
      <svg ref={ref} aria-hidden="true" data-testid="dependency-lines" className={layer} width={innerWidth}>
        {arrows.map(({ key, conflict, strong, line }) => (
          <path key={key} data-testid="dependency-line" data-conflict={conflict} d={line} fill="none" stroke="currentColor" strokeWidth={strong ? 2.5 : 1.5} strokeLinejoin="round" className={strokeClass(conflict, strong)} />
        ))}
      </svg>
      <svg aria-hidden="true" className={`${layer} z-10`} width={innerWidth}>
        {arrows.map(({ key, conflict, strong, head }) => (
          <path key={key} d={head} fill="currentColor" className={strokeClass(conflict, strong)} />
        ))}
      </svg>
    </>
  );
};

export default DependencyLines;
