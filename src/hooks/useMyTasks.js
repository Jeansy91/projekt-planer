import { useCallback, useEffect, useRef, useState } from 'react';
import { loadLocalProjects, addLocalTask } from '../data/localProjectTasks';
import { loadPersonalTasks, addPersonalTask } from '../data/personalTasksStorage';
import { fetchCloudTasks, insertCloudPersonalTask } from '../data/myTasksCloud';
import { toItem, createProjectTask, createPersonalTask } from '../utils/myTasksItems';
import { removePersonalItem } from '../data/myTasksPersist';
import { taskHistoryEntries, appendLocalHistory } from '../utils/taskHistory';
import { useTaskSaveQueue } from './useTaskSaveQueue';

// All tasks of the overview: local projects, cloud projects and personal tasks.
export const useMyTasks = ({ user, sbProject, isCloudAvailable, isReady, isConverting }) => {
  const [items, setItems] = useState([]);
  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const loadRun = useRef(0);
  const useCloud = Boolean(user && isCloudAvailable);

  const recordHistory = useCallback((item, before, after) => {
    if (!item.projectId) return;
    const entries = taskHistoryEntries(before, after, item.source === 'cloud' ? user.id : null);
    if (item.source === 'cloud') sbProject.insertHistory(item.projectId, entries).catch(() => {});
    else appendLocalHistory(item.projectId, entries).catch((error) => console.warn('Saving history failed:', error));
  }, [user, sbProject]);

  const { queueChange, flushAll, trackChanges, withChanges } = useTaskSaveQueue({
    setItems,
    onSaved: recordHistory,
    onFailed: () => setSaveFailed(true),
  });

  const reload = useCallback(async () => {
    if (!isReady) return;
    const run = ++loadRun.current;
    await flushAll();
    trackChanges();

    const local = loadLocalProjects();
    let failed = local.failed;
    let personal = [];
    try {
      personal = loadPersonalTasks().map(task => toItem(task, { source: 'personal-local' }));
    } catch (error) {
      console.error('Reading personal tasks failed:', error);
      failed = true;
    }
    let cloud = { projects: [], items: [] };
    if (useCloud) {
      try {
        cloud = await fetchCloudTasks(user.id);
      } catch (error) {
        console.error('Loading cloud tasks failed:', error);
        failed = true;
      }
    }
    // A newer load has started in the meantime
    if (run !== loadRun.current) return;
    setProjects([...cloud.projects, ...local.projects]);
    setItems(withChanges([...cloud.items, ...local.items, ...personal]));
    setLoadFailed(failed);
    setIsLoading(false);
  }, [isReady, useCloud, user?.id, flushAll, trackChanges, withChanges]);

  useEffect(() => { reload(); }, [reload]);

  // Pick up changes made in another tab or by other users
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  /** Returns the new item, or null if saving failed. `projectKey` is null for a personal task. */
  const addItem = useCallback(async ({ title, projectKey, dueDate }) => {
    try {
      const project = projects.find(p => `${p.source}:${p.id}` === projectKey);
      let item;
      if (!project) {
        const task = createPersonalTask({ title, dueDate });
        if (useCloud) await insertCloudPersonalTask(task);
        else addPersonalTask(task);
        item = toItem(task, { source: useCloud ? 'personal-cloud' : 'personal-local' });
      } else {
        const context = { source: project.source, projectId: project.id, projectName: project.name };
        const create = (siblings) => createProjectTask({ title, dueDate, siblings });
        let task;
        if (project.source === 'local') {
          task = addLocalTask(project.id, create);
        } else {
          task = create(items.filter(i => i.source === 'cloud' && i.projectId === project.id));
          await sbProject.upsertTask(task, project.id);
        }
        item = toItem(task, context);
        recordHistory(item, null, task);
      }
      setItems(prev => [...prev, item]);
      return item;
    } catch (error) {
      console.error('Adding task failed:', error);
      setSaveFailed(true);
      return null;
    }
  }, [projects, items, useCloud, sbProject, recordHistory]);

  const deleteItem = useCallback(async (item) => {
    try {
      await flushAll();
      await removePersonalItem(item);
      setItems(prev => prev.filter(i => i.key !== item.key));
    } catch (error) {
      console.error('Deleting task failed:', error);
      setSaveFailed(true);
    }
  }, [flushAll]);

  // A local project that is being uploaded is read-only: the upload would miss the change
  const isLocked = (source, projectId) => source === 'local' && Boolean(isConverting?.(projectId));

  return {
    items: items.map(i => (isLocked(i.source, i.projectId) ? { ...i, canEdit: false, isConverting: true } : i)),
    projects: projects.map(p => (isLocked(p.source, p.id) ? { ...p, canEdit: false } : p)),
    isLoading, loadFailed, saveFailed,
    dismissSaveError: () => setSaveFailed(false),
    reload, addItem, deleteItem, updateItem: queueChange,
  };
};
