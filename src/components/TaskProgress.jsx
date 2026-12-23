import { useTranslation } from 'react-i18next';

const TaskProgress = ({ done, total, percent }) => {
  const { t } = useTranslation();
  return (
    <div data-testid="task-progress">
      <div className="flex justify-between text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
        <span>{t('todos.progressLabel')}</span>
        <span>{t('todos.progress', { done, total })}</span>
      </div>
      <div role="progressbar" aria-label={t('todos.progressLabel')} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
        <div className="h-full bg-blue-600 dark:bg-blue-500 transition-all" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
};

export default TaskProgress;
