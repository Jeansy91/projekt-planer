import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { taskBarStyle } from '../utils/constants';
import { milestoneSize } from '../utils/taskRowGeometry';
import { isTaskDone, progress } from '../utils/todoUtils';

const TITLE_GAP = 3;
// Less would show hardly more than the ellipsis
const MIN_TITLE_WIDTH = 32;

/**
 * The content of a milestone in the grid: a diamond in the middle of its week,
 * the title to its right. `width` is that of the Task element, `titleLimit` the
 * distance from its left edge to the next Task of the row.
 */
const MilestoneMarker = ({ task, width, rowHeight, titleLimit = Infinity, showTitle = true }) => {
  const { t } = useTranslation();
  const { done, total } = progress(task.todos);
  const finished = isTaskDone(task);
  const size = milestoneSize(rowHeight, width);
  const titleLeft = width / 2 + size / 2 + TITLE_GAP;
  const titleRoom = titleLimit - titleLeft;

  return (
    <div data-testid="milestone" title={task.title} className="relative flex items-center justify-center w-full h-full">
      <svg role="img" aria-label={t('milestones.label')} width={size} height={size} viewBox="0 0 20 20" className="shrink-0" style={taskBarStyle(task.color)}>
        <path d="M10 1L19 10L10 19L1 10Z" strokeWidth="1.5" strokeLinejoin="round" className="fill-[var(--task-bar-bg)] dark:fill-[var(--task-bar-dark-bg)] stroke-slate-600 dark:stroke-slate-200" />
      </svg>
      {finished && (
        <Check size={Math.round(size * 0.55)} strokeWidth={4} className="absolute text-slate-950 dark:text-white pointer-events-none" aria-label={t('todos.status.done')} />
      )}
      {showTitle && titleRoom >= MIN_TITLE_WIDTH && (
        <span
          className="absolute top-1/2 -translate-y-1/2 flex items-center gap-1 px-1 rounded leading-4 whitespace-nowrap select-none bg-white/90 dark:bg-slate-800/90 text-slate-800 dark:text-slate-100"
          style={{ left: titleLeft, ...(titleRoom < Infinity && { maxWidth: titleRoom }) }}
        >
          <span className={`truncate ${finished ? 'line-through' : ''}`}>{task.title}</span>
          {total > 0 && <span data-testid="task-bar-progress" className="shrink-0">{done}/{total}</span>}
        </span>
      )}
    </div>
  );
};

export default MilestoneMarker;
