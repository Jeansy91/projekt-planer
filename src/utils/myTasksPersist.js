import { updateLocalTask } from './localProjectTasks';
import { updatePersonalTask, deletePersonalTask } from './personalTasksStorage';
import { updateCloudTask, updateCloudPersonalTask, deleteCloudPersonalTask } from './myTasksCloud';

/** Writes only the changed fields to where the item is stored. Throws if that fails. */
export const persistChanges = async (item, changes) => {
  if (item.source === 'local') updateLocalTask(item.projectId, item.id, changes);
  else if (item.source === 'cloud') await updateCloudTask(item.id, changes);
  else if (item.source === 'personal-local') updatePersonalTask(item.id, changes);
  else await updateCloudPersonalTask(item.id, changes);
};

export const removePersonalItem = async (item) => {
  if (item.source === 'personal-local') deletePersonalTask(item.id);
  else await deleteCloudPersonalTask(item.id);
};
