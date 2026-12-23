import { useState } from 'react';
import { useTranslation } from 'react-i18next';

const FIELD = 'h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-700 dark:text-slate-200 dark:[color-scheme:dark] outline-none focus:ring-2 focus:ring-blue-400';

const QuickAddForm = ({ projects, onAdd }) => {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || isSaving) return;
    setIsSaving(true);
    const added = await onAdd({ title: title.trim(), projectKey: projectKey || null, dueDate: dueDate || null });
    setIsSaving(false);
    if (added) setTitle('');
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap gap-2 p-2.5 rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800">
      <input
        data-testid="quick-add-title"
        aria-label={t('myTasks.quickAdd.title')}
        placeholder={t('myTasks.quickAdd.placeholder')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className="h-10 flex-[1_1_12rem] min-w-0 px-2 rounded-lg bg-transparent text-sm outline-none focus:ring-2 focus:ring-blue-400"
      />
      <select data-testid="quick-add-project" aria-label={t('myTasks.quickAdd.target')} value={projectKey} onChange={(e) => setProjectKey(e.target.value)} className={`${FIELD} max-w-full`}>
        <option value="">{t('myTasks.personal')}</option>
        {projects.filter(p => p.canEdit).map(p => (
          <option key={`${p.source}:${p.id}`} value={`${p.source}:${p.id}`}>{p.name}</option>
        ))}
      </select>
      <input type="date" data-testid="quick-add-due" aria-label={t('todos.dueDate')} value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={FIELD} />
      <button type="submit" data-testid="quick-add-submit" disabled={isSaving} className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60">
        {t('myTasks.quickAdd.submit')}
      </button>
    </form>
  );
};

export default QuickAddForm;
