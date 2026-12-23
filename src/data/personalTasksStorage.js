import { isDateKey } from '../utils/dateUtils';
import { validateTodos } from '../utils/validateProject';

const LS_KEY = 'planner_personal_tasks';

export const loadPersonalTasks = () => {
  const raw = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
  return (Array.isArray(raw) ? raw : [])
    .filter(task => typeof task?.id === 'string' && typeof task.title === 'string')
    .map(task => ({
      id: task.id,
      title: task.title,
      dueDate: isDateKey(task.dueDate) ? task.dueDate : null,
      done: task.done === true,
      todos: validateTodos(task.todos),
    }));
};

const save = (tasks) => localStorage.setItem(LS_KEY, JSON.stringify(tasks));

export const addPersonalTask = (task) => save([...loadPersonalTasks(), task]);

export const updatePersonalTask = (id, changes) => {
  const tasks = loadPersonalTasks();
  if (!tasks.some(t => t.id === id)) throw new Error('Personal task not found');
  save(tasks.map(t => (t.id === id ? { ...t, ...changes } : t)));
};

export const deletePersonalTask = (id) => save(loadPersonalTasks().filter(t => t.id !== id));
