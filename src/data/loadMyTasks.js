import { loadLocalProjects } from './localProjectTasks';
import { loadPersonalTasks } from './personalTasksStorage';
import { fetchCloudTasks } from './myTasksCloud';
import { toItem } from '../utils/myTasksItems';

/**
 * Tasks of all local projects, all cloud projects of `cloudUserId` (null: none) and personal tasks.
 * A source that cannot be read is left out and reported by `failed`.
 */
export const loadMyTasks = async (cloudUserId) => {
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
  let cloudFailed = false;
  if (cloudUserId) {
    try {
      cloud = await fetchCloudTasks(cloudUserId);
    } catch (error) {
      console.error('Loading cloud tasks failed:', error);
      cloudFailed = true;
    }
  }
  return {
    projects: [...cloud.projects, ...local.projects],
    items: [...cloud.items, ...local.items, ...personal],
    failed: failed || cloudFailed,
    cloudFailed,
  };
};
