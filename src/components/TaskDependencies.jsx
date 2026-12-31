import { X, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { allowedPredecessors, getPredecessors, getSuccessors, isConflict } from '../utils/dependencies';
import { barEndDate } from '../utils/todoUtils';
import { parseDateKey, dateLocale } from '../utils/dateUtils';

const HEADING = 'text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase mb-2 tracking-wider';

const TaskLink = ({ task, onSelect }) => (
  <button type="button" onClick={() => onSelect(task.id)} className="min-w-0 text-left text-xs font-bold break-words text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-300 hover:underline">
    {task.title}
  </button>
);

/** Predecessors (editable) and successors of a Task in the details panel. */
const TaskDependencies = ({ task, tasks, teams, onUpdate, onSelect, canEdit }) => {
  const { t, i18n } = useTranslation();
  const predecessors = getPredecessors(task, tasks);
  const successors = getSuccessors(task, tasks);
  const options = canEdit ? allowedPredecessors(task, tasks) : [];
  const titles = options.map(option => option.title);
  const optionLabel = ({ title, teamId }) => {
    if (titles.indexOf(title) === titles.lastIndexOf(title)) return title;
    return `${title} (${teams.find(team => team.id === teamId)?.name ?? t('teams.unassigned')})`;
  };
  const endDate = (predecessor) =>
    parseDateKey(barEndDate(predecessor)).toLocaleDateString(dateLocale(i18n.language), { day: '2-digit', month: '2-digit', year: 'numeric' });

  return (
    <div className="shrink-0 space-y-4">
      <div data-testid="predecessors">
        <h3 className={HEADING}>{t('dependencies.predecessors')}</h3>
        {predecessors.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">{t('dependencies.none')}</p>}
        <ul className="space-y-2 mb-2">
          {predecessors.map(predecessor => (
            <li key={predecessor.id}>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 flex flex-col items-start">
                  <TaskLink task={predecessor} onSelect={onSelect} />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">{t('dependencies.ends', { date: endDate(predecessor) })}</span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onUpdate(task.id, { dependsOn: task.dependsOn.filter(id => id !== predecessor.id) })}
                    aria-label={t('dependencies.remove', { title: predecessor.title })}
                    className="p-1 shrink-0 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              {isConflict(predecessor, task) && (
                <p data-testid="dependency-conflict" className="mt-1 flex items-start gap-1.5 text-[11px] font-medium text-red-700 dark:text-red-400">
                  <TriangleAlert size={13} className="shrink-0 mt-px" aria-hidden="true" />
                  {t('dependencies.conflict', { title: predecessor.title })}
                </p>
              )}
            </li>
          ))}
        </ul>
        {canEdit && options.length > 0 && (
          <select
            data-testid="add-predecessor"
            aria-label={t('dependencies.add')}
            value=""
            onChange={(e) => onUpdate(task.id, { dependsOn: [...(task.dependsOn ?? []), e.target.value] })}
            className="w-full h-9 px-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 dark:[color-scheme:dark] outline-none focus:ring-2 focus:ring-blue-400"
          >
            <option value="" disabled>{t('dependencies.add')}</option>
            {options.map(option => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
          </select>
        )}
      </div>

      {successors.length > 0 && (
        <div data-testid="successors">
          <h3 className={HEADING}>{t('dependencies.successors')}</h3>
          <ul className="space-y-1">
            {successors.map(successor => (
              <li key={successor.id} className="flex"><TaskLink task={successor} onSelect={onSelect} /></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default TaskDependencies;
