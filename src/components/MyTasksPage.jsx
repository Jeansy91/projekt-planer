import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMyTasks } from '../hooks/useMyTasks';
import { useStoredGrouping } from '../hooks/useStoredGrouping';
import MyTasksHeader from './myTasks/MyTasksHeader';
import QuickAddForm from './myTasks/QuickAddForm';
import TaskGroupSection from './myTasks/TaskGroupSection';
import TaskRow from './myTasks/TaskRow';
import TaskDetailAside from './myTasks/TaskDetailAside';
import DeleteConfirmDialog from './dialogs/DeleteConfirmDialog';
import { groupByDue, groupByProject, searchItems, weekEnds } from '../utils/myTasksGrouping';
import { parseDateKey, dateLocale } from '../utils/dateUtils';
import { colors } from '../utils/constants';

const PERSONAL_COLOR = 'emerald';
const PROJECT_COLORS = colors.filter(c => c !== PERSONAL_COLOR && c !== 'rose');

const MyTasksPage = ({ user, sbProject, isSupabaseConfigured, isCloudAvailable, isReady, isConverting }) => {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const { items, projects, isLoading, loadFailed, saveFailed, dismissSaveError, reload, addItem, updateItem, deleteItem } =
    useMyTasks({ user, sbProject, isCloudAvailable, isReady, isConverting });
  const [grouping, setGrouping] = useStoredGrouping();
  const [query, setQuery] = useState('');
  const [openKeys, setOpenKeys] = useState(() => new Set());
  const [selectedKey, setSelectedKey] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const today = new Date();

  const selected = items.find(item => item.key === selectedKey);
  const visible = searchItems(items, query, t('myTasks.personal'));
  const groups = grouping === 'project' ? groupByProject(visible) : groupByDue(visible, today);

  const colorOf = (item) => {
    if (!item.projectId) return PERSONAL_COLOR;
    const index = projects.findIndex(p => p.source === item.source && p.id === item.projectId);
    return PROJECT_COLORS[index % PROJECT_COLORS.length];
  };

  const toggle = (key) => setOpenKeys(prev => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const close = () => {
    setSelectedKey(null);
    // Return focus to the row the panel was opened from
    document.querySelector('[data-testid="row-select"][aria-current]')?.focus();
  };

  const handleAdd = async (input) => {
    const added = await addItem(input);
    if (added) {
      setSelectedKey(added.key);
      setOpenKeys(prev => new Set(prev).add(added.key));
    }
    return added;
  };

  const subtitle = (group) => {
    if (grouping === 'project') return t('myTasks.todoSummary', group.todos);
    if (group.id !== 'thisWeek' && group.id !== 'nextWeek') return null;
    const date = parseDateKey(weekEnds(today)[group.id]).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
    return t('myTasks.until', { date });
  };

  const notice = 'flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-lg text-sm';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-4 sm:p-6">
      <div className="max-w-7xl mx-auto space-y-5">
        <MyTasksHeader query={query} onQueryChange={setQuery} grouping={grouping} onGroupingChange={setGrouping} today={today} locale={locale} />

        {saveFailed && (
          <div role="alert" className={`${notice} bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300`}>
            <span>{t('myTasks.saveError')}</span>
            <button type="button" onClick={dismissSaveError} className="font-semibold underline">{t('a11y.close')}</button>
          </div>
        )}
        {loadFailed && (
          <div role="alert" className={`${notice} bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300`}>
            <span>{t('myTasks.loadError')}</span>
            <button type="button" onClick={reload} className="font-semibold underline">{t('myTasks.retry')}</button>
          </div>
        )}
        {isSupabaseConfigured && user && isReady && !isCloudAvailable && (
          <p role="status" className={`${notice} bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200`}>{t('offline.cloudUnavailable')}</p>
        )}

        <div className="flex items-start gap-5">
          <main className="flex-1 min-w-0 space-y-5">
            {isLoading ? (
              <div role="status" className="flex items-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" /> {t('myTasks.loading')}
              </div>
            ) : (
              <>
                <QuickAddForm projects={projects} onAdd={handleAdd} />
                {groups.length === 0 && (
                  <p data-testid="my-tasks-empty" className="px-1 py-6 text-sm text-slate-600 dark:text-slate-400">
                    {t(items.length === 0 ? 'myTasks.empty' : 'myTasks.noMatch')}
                  </p>
                )}
                {groups.map(group => (
                  <TaskGroupSection
                    key={group.id}
                    title={grouping === 'project' ? group.name ?? t('myTasks.personal') : t(`myTasks.groups.${group.id}`)}
                    subtitle={subtitle(group)}
                    isWarning={group.id === 'overdue'}
                  >
                    {group.items.map(item => (
                      <TaskRow
                        key={item.key}
                        item={item}
                        color={colorOf(item)}
                        isOpen={openKeys.has(item.key)}
                        isSelected={item.key === selectedKey}
                        onToggle={() => toggle(item.key)}
                        onSelect={() => setSelectedKey(item.key)}
                        onUpdate={updateItem}
                        today={today}
                        locale={locale}
                      />
                    ))}
                  </TaskGroupSection>
                ))}
              </>
            )}
          </main>
          {selected && (
            <TaskDetailAside item={selected} onUpdate={updateItem} onDelete={setDeleting} onClose={close} today={today} locale={locale} />
          )}
        </div>
      </div>

      <DeleteConfirmDialog
        show={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => { deleteItem(deleting); setDeleting(null); setSelectedKey(null); }}
        message={t('dialogs.delete.taskMessage')}
      />
    </div>
  );
};

export default MyTasksPage;
