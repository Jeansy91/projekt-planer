import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTaskDone, progress } from '../utils/todoUtils';

/** Title, todo progress and done state inside a Task bar. */
const TaskBarContent = ({ task, title, lineHeight }) => {
  const { t } = useTranslation();
  const { done, total, percent } = progress(task.todos);
  const finished = isTaskDone(task);

  return (
    <>
      {total > 0 && (
        // Fades the part that is still open; the filled part keeps the task color
        <div aria-hidden="true" className="absolute inset-y-0 right-0 bg-white/60 dark:bg-slate-950/50 pointer-events-none" style={{ width: `${100 - percent}%` }} />
      )}
      {finished && <Check size={12} strokeWidth={3} className="relative mr-1 shrink-0 pointer-events-none" aria-label={t('todos.status.done')} />}
      <div className="relative flex-1 min-w-0 overflow-hidden pointer-events-none">
        <span className={`whitespace-nowrap truncate select-none block ${lineHeight ? '' : 'leading-none'} ${finished ? 'line-through' : ''}`} style={lineHeight ? { lineHeight } : undefined}>
          {title}
        </span>
      </div>
      {total > 0 && <span data-testid="task-bar-progress" className="relative ml-1 shrink-0 select-none pointer-events-none">{done}/{total}</span>}
    </>
  );
};

export default TaskBarContent;
