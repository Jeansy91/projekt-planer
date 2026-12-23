import { loadProjectFromLS, loadProjectList, saveProjectToLS } from './localStorage';
import { validateProject } from '../utils/validateProject';
import { toItem } from '../utils/myTasksItems';

/** Tasks of all projects stored in this browser. `failed` is set if one could not be read. */
export const loadLocalProjects = () => {
  const projects = [];
  const items = [];
  let failed = false;
  for (const { id, title } of loadProjectList()) {
    try {
      const raw = loadProjectFromLS(id);
      if (!raw) continue;
      const project = validateProject({ ...raw, id }, { fallbackTitle: title });
      projects.push({ id, name: project.title, source: 'local', canEdit: true });
      items.push(...project.tasks.map(task => toItem(task, { source: 'local', projectId: id, projectName: project.title })));
    } catch (error) {
      console.error('Reading local project failed:', error);
      failed = true;
    }
  }
  return { projects, items, failed };
};

// Read-modify-write of the stored project, keeping its view settings
const writeTasks = (projectId, change) => {
  const raw = loadProjectFromLS(projectId);
  if (!raw) throw new Error('Project not found');
  saveProjectToLS(projectId, raw.title, change(raw.tasks || []), raw.teams || [], raw);
};

export const updateLocalTask = (projectId, taskId, changes) =>
  writeTasks(projectId, tasks => {
    if (!tasks.some(t => t.id === taskId)) throw new Error('Task not found');
    return tasks.map(t => (t.id === taskId ? { ...t, ...changes } : t));
  });

/** `createTask` receives the current tasks of the project. Returns the new Task. */
export const addLocalTask = (projectId, createTask) => {
  let task;
  writeTasks(projectId, tasks => {
    task = createTask(tasks);
    return [...tasks, task];
  });
  return task;
};
