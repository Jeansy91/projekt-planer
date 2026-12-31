import { ChevronRight, Diamond } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import TodoList from '../TodoList';
import { effectiveDueDate, isTaskDone, nextOpenTodo, progress } from '../../utils/todoUtils';
import { toDateKey } from '../../utils/dateUtils';
import { dueLabel } from '../../utils/dueLabel';

const TaskRow = ({ item, color, isOpen, isSelected, onToggle, onSelect, onUpdate, today, locale }) => {
  const { t } = useTranslation();
  const { done, total, percent } = progress(item.todos);
  const finished = isTaskDone(item);
  const due = effectiveDueDate(item);
  const isOverdue = !finished && due && due < toDateKey(today);
  const next = nextOpenTodo(item.todos);

  return (
    <li data-testid="my-task-row" className={isSelected ? 'bg-blue-50 dark:bg-blue-900/20' : ''}>
      <div className="flex items-center gap-1 sm:gap-2 py-1.5 pl-1 pr-3">
        <button
          type="button"
          data-testid="row-toggle"
          aria-label={t('myTasks.toggleTodos', { title: item.title })}
          aria-expanded={isOpen}
          onClick={onToggle}
          className="w-9 h-10 shrink-0 flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400"
        >
          <ChevronRight size={16} strokeWidth={2.5} className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
        </button>
        <button type="button" data-testid="row-select" aria-current={isSelected || undefined} onClick={onSelect} className="flex-1 min-w-0 py-1 text-left rounded-lg">
          <span className={`block text-sm font-semibold break-words ${finished ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-800 dark:text-slate-100'}`}>
            {item.milestone && <Diamond size={12} className="inline mr-1 -mt-0.5 fill-current" role="img" aria-label={t('milestones.label')} />}
            {item.title}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-sm bg-${color}-500`} aria-hidden="true" />
              {item.projectName ?? t('myTasks.personal')}
            </span>
            {next && <span>{t('myTasks.next', { title: next.title })}</span>}
            {item.isConverting && <span className="text-amber-700 dark:text-amber-300">{t('myTasks.converting')}</span>}
          </span>
        </button>
        <div className="w-14 sm:w-24 shrink-0 text-xs text-slate-600 dark:text-slate-400 space-y-1">
          {total > 0 && (
            <>
              <span data-testid="row-progress" className="block">{t('todos.progress', { done, total })}</span>
              <span className="block h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden" aria-hidden="true">
                <span className={`block h-full bg-${color}-500`} style={{ width: `${percent}%` }} />
              </span>
            </>
          )}
        </div>
        <span data-testid="row-due" className={`w-16 sm:w-24 shrink-0 text-right text-xs font-semibold ${isOverdue ? 'text-red-700 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>
          {dueLabel(due, { t, locale, today })}
          {isOverdue && <span className="sr-only"> ({t('myTasks.groups.overdue')})</span>}
        </span>
      </div>
      {isOpen && (
        <div className="pl-10 pr-3 pb-3">
          <TodoList todos={item.todos} newTodoDueDate={item.dueDate} onChange={(todos) => onUpdate(item, { todos })} canEdit={item.canEdit} />
        </div>
      )}
    </li>
  );
};

export default TaskRow;
