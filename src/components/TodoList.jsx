import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import TodoItem from './TodoItem';
import { createTodo } from '../utils/todoUtils';

const TodoList = ({ todos, newTodoDueDate, onChange, canEdit }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');

  const handleKeyDown = (e) => {
    const title = draft.trim();
    if (e.key !== 'Enter' || !title) return;
    onChange([...todos, createTodo(title, newTodoDueDate ?? null)]);
    setDraft('');
  };

  return (
    <div data-testid="todo-list">
      <h3 className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 tracking-wider">{t('todos.title')}</h3>
      {todos.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-slate-700">
          {todos.map(todo => (
            <TodoItem
              key={todo.id}
              todo={todo}
              canEdit={canEdit}
              onChange={(updates) => onChange(todos.map(item => (item.id === todo.id ? { ...item, ...updates } : item)))}
              onDelete={() => onChange(todos.filter(item => item.id !== todo.id))}
            />
          ))}
        </ul>
      )}
      {canEdit && (
        <input
          data-testid="todo-add-input"
          aria-label={t('todos.add')}
          placeholder={t('todos.addPlaceholder')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          className="mt-1 w-full h-10 px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 bg-transparent text-sm text-slate-700 dark:text-slate-200 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-800/30"
        />
      )}
      {!canEdit && todos.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">{t('todos.none')}</p>}
    </div>
  );
};

export default TodoList;
