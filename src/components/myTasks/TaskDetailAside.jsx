import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { CalendarRange, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import DateInput from '../DateInput';
import DoneToggle from '../DoneToggle';
import TaskProgress from '../TaskProgress';
import TodoList from '../TodoList';
import { effectiveDueDate, progress } from '../../utils/todoUtils';
import { addDays, toDateKey } from '../../utils/dateUtils';
import { weekEnds } from '../../utils/myTasksGrouping';
import { dueLabel } from '../../utils/dueLabel';

const TaskDetailAside = ({ item, onUpdate, onDelete, onClose, today, locale }) => {
  const { t } = useTranslation();
  const headingRef = useRef(null);
  // Move focus to the panel so keyboard and screen reader users follow the selection
  useEffect(() => { headingRef.current?.focus(); }, [item.key]);

  const isProjectTask = Boolean(item.projectId);
  const barEnd = isProjectTask ? effectiveDueDate({ ...item, dueDate: null }) : null;
  const quickDates = [
    { id: 'today', value: toDateKey(today) },
    { id: 'tomorrow', value: toDateKey(addDays(today, 1)) },
    { id: 'nextWeek', value: weekEnds(today).nextWeek },
    { id: isProjectTask ? 'barEnd' : 'noDate', value: null },
  ];
  const setDueDate = (dueDate) => onUpdate(item, { dueDate });

  return (
    <aside
      data-testid="my-task-details"
      aria-label={t('details.title')}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      className="fixed inset-0 z-50 overflow-y-auto p-5 bg-white dark:bg-slate-800 flex flex-col gap-5 lg:static lg:z-auto lg:w-96 lg:shrink-0 lg:self-start lg:rounded-2xl lg:border lg:border-slate-200 dark:lg:border-slate-700"
    >
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-lg font-bold break-words text-slate-900 dark:text-slate-100 outline-none">{item.title}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">{item.projectName ?? t('myTasks.personal')}</p>
          {!item.canEdit && <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">{t(item.isConverting ? 'myTasks.converting' : 'myTasks.readOnly')}</p>}
        </div>
        <button type="button" data-testid="close-my-task-btn" onClick={onClose} aria-label={t('a11y.close')} className="p-2 -m-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      {item.todos.length > 0 && <TaskProgress {...progress(item.todos)} />}

      <div className="space-y-2">
        <label htmlFor="my-task-due" className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{t('todos.dueDate')}</label>
        <DateInput
          key={item.key}
          id="my-task-due"
          data-testid="my-task-due-input"
          value={item.dueDate}
          onChange={setDueDate}
          disabled={!item.canEdit}
          className="w-full h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm dark:[color-scheme:dark] disabled:opacity-60 outline-none focus:ring-2 focus:ring-blue-400"
        />
        {isProjectTask && !item.dueDate && (
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('todos.barEndHint', { date: dueLabel(barEnd, { t, locale, today }) })}</p>
        )}
        {item.canEdit && (
          <div className="flex flex-wrap gap-1.5">
            {quickDates.map(({ id, value }) => (
              <button key={id} type="button" data-testid={`quick-date-${id}`} onClick={() => setDueDate(value)} className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 hover:bg-blue-50 dark:hover:bg-blue-900/30 text-xs font-medium">
                {t(`myTasks.quickDates.${id}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      <TodoList key={item.key} todos={item.todos} newTodoDueDate={item.dueDate} onChange={(todos) => onUpdate(item, { todos })} canEdit={item.canEdit} />

      {item.todos.length === 0 && (
        <DoneToggle done={item.done} onToggle={() => onUpdate(item, { done: !item.done })} canEdit={item.canEdit} />
      )}

      {isProjectTask ? (
        <Link to={`/project/${item.projectId}`} data-testid="open-in-schedule" className="flex items-center justify-center gap-2 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700">
          <CalendarRange size={14} aria-hidden="true" /> {t('myTasks.openInSchedule')}
        </Link>
      ) : (
        <button type="button" data-testid="delete-personal-btn" onClick={() => onDelete(item)} className="flex items-center justify-center gap-2 py-2.5 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-50 dark:hover:bg-red-900/30">
          <Trash2 size={14} aria-hidden="true" /> {t('details.actions.deleteTask')}
        </button>
      )}
    </aside>
  );
};

export default TaskDetailAside;
