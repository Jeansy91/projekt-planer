import { useEffect, useRef, useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import DateInput from './DateInput';
import { nextStatus } from '../utils/todoUtils';
import { toDateKey } from '../utils/dateUtils';

const STATUS_CLASSES = {
  open: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  in_progress: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  done: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
};

const TodoItem = ({ todo, onChange, onDelete, canEdit }) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState(todo.title);
  useEffect(() => setTitle(todo.title), [todo.title]);
  const isDone = todo.status === 'done';
  const isOverdue = !isDone && todo.dueDate && todo.dueDate < toDateKey(new Date());

  const commitRef = useRef(null);
  commitRef.current = () => {
    const next = title.trim();
    if (next && next !== todo.title) onChange({ title: next });
    else setTitle(todo.title);
  };
  // A click on a task bar can unmount the panel without blurring the input.
  useEffect(() => () => commitRef.current(), []);

  return (
    <li data-testid="todo-item" className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex items-center gap-2 flex-[1_1_14rem] min-w-0">
        <button
          type="button"
          role="checkbox"
          aria-checked={isDone}
          aria-label={t('todos.check', { title: todo.title })}
          onClick={() => onChange({ status: isDone ? 'open' : 'done' })}
          disabled={!canEdit}
          className="w-5 h-5 shrink-0 rounded-md border-2 border-slate-400 dark:border-slate-500 aria-checked:bg-emerald-700 aria-checked:border-emerald-700 flex items-center justify-center text-white disabled:cursor-default"
        >
          {isDone && <Check size={12} strokeWidth={4} aria-hidden="true" />}
        </button>
        <input
          data-testid="todo-title-input"
          aria-label={t('todos.titleLabel')}
          value={title}
          readOnly={!canEdit}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => commitRef.current()}
          onKeyDown={(e) => { if (e.key === 'Enter') commitRef.current(); }}
          className={`flex-1 min-w-0 bg-transparent text-sm rounded px-1 py-0.5 outline-none focus:ring-2 focus:ring-blue-400 ${isDone ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-800 dark:text-slate-100'}`}
        />
      </div>
      <div className="flex items-center gap-2 ml-auto">
        <button
          type="button"
          data-testid="todo-status-btn"
          onClick={() => onChange({ status: nextStatus(todo.status) })}
          disabled={!canEdit}
          title={t('todos.changeStatus')}
          className={`h-7 px-3 rounded-full text-xs font-semibold disabled:cursor-default ${STATUS_CLASSES[todo.status]}`}
        >
          {t(`todos.status.${todo.status}`)}
        </button>
        <DateInput
          aria-label={t('todos.dueFor', { title: todo.title })}
          value={todo.dueDate}
          onChange={(dueDate) => onChange({ dueDate })}
          disabled={!canEdit}
          className={`h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs dark:[color-scheme:dark] disabled:opacity-60 outline-none focus:ring-2 focus:ring-blue-400 ${isOverdue ? 'text-red-700 dark:text-red-400 font-semibold' : 'text-slate-700 dark:text-slate-200'}`}
        />
        {canEdit && (
          <button type="button" data-testid="todo-delete-btn" onClick={onDelete} aria-label={t('todos.delete', { title: todo.title })} className="p-1 shrink-0 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30">
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
};

export default TodoItem;
