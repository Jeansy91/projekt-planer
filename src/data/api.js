// Every read and write of Cloud data. Rows have the shape of the database, see
// supabaseMappers.js. Answers are `{ data, error }`, see apiRequest.js.
import { apiRequest } from './apiRequest';

// One segment of a path. A dot segment or a slash would address something else;
// no id looks like that, so it names nothing.
const at = (strings, ...ids) => {
  if (ids.some((id) => /[/\\%]|^\.{0,2}$/.test(String(id)))) return null;
  return String.raw({ raw: strings }, ...ids.map((id) => encodeURIComponent(id)));
};
const call = (method, path, body) => (path === null
  ? Promise.resolve({ data: null, error: { code: '22P02', message: 'Invalid id' } })
  : apiRequest(method, path, body));

export const checkStatus = () => call('GET', '/status');
export const emailExists = (email) => call('POST', '/email-exists', { email });

export const getProjects = () => call('GET', '/projects');
export const createProject = (title) => call('POST', '/projects', { title });
export const getProject = (id) => call('GET', at`/projects/${id}`);
export const updateProject = (id, changes) => call('PATCH', at`/projects/${id}`, changes);
// Answers with the deleted rows: none if the policies refused it
export const deleteProject = (id) => call('DELETE', at`/projects/${id}`);
export const uploadProject = (upload) => call('POST', '/uploads', upload);

export const getTeams = (projectId) => call('GET', at`/projects/${projectId}/teams`);
export const getLanes = (projectId) => call('GET', at`/projects/${projectId}/lanes`);
export const getTasks = (projectId) => call('GET', at`/projects/${projectId}/tasks`);
export const saveTeam = (team) => call('PUT', at`/teams/${team.id}`, team);
export const saveLane = (lane) => call('PUT', at`/lanes/${lane.id}`, lane);
export const saveTask = (task) => call('PUT', at`/tasks/${task.id}`, task);
export const deleteTeam = (id) => call('DELETE', at`/teams/${id}`);
export const deleteLane = (id) => call('DELETE', at`/lanes/${id}`);
export const deleteTask = (id) => call('DELETE', at`/tasks/${id}`);

export const getHistory = (projectId) => call('GET', at`/projects/${projectId}/history`);
// An action on thousands of Tasks has one entry each: more than one request takes
// is sent in parts, one after the other
const HISTORY_PART_BYTES = 4 * 1024 * 1024;

export const saveHistory = async (projectId, rows) => {
  const encoder = new TextEncoder();
  const parts = [[]];
  let bytes = 0;
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).length;
    if (bytes + size > HISTORY_PART_BYTES && parts.at(-1).length) {
      parts.push([]);
      bytes = 0;
    }
    parts.at(-1).push(row);
    bytes += size;
  }
  let result;
  for (const part of parts) {
    result = await call('PUT', at`/projects/${projectId}/history`, part);
    if (result.error) break;
  }
  return result;
};
export const deleteHistory = (ids) => call('POST', '/history/delete', { ids });

export const getProjectSettings = (projectId) => call('GET', at`/projects/${projectId}/settings`);
export const saveProjectSettings = (projectId, settings) => call('PUT', at`/projects/${projectId}/settings`, settings);
export const getUserSettings = () => call('GET', '/settings');
export const saveUserSettings = (settings) => call('PUT', '/settings', settings);

export const getMemberships = () => call('GET', '/memberships');
export const getMembership = (projectId) => call('GET', at`/projects/${projectId}/membership`);
export const getMembers = (projectId) => call('GET', at`/projects/${projectId}/members`);
export const inviteMember = (projectId, email, role) => call('POST', at`/projects/${projectId}/invitations`, { email, role });
export const updateMemberRole = (projectId, userId, role) => call('PATCH', at`/projects/${projectId}/members/${userId}`, { role });
export const removeMember = (projectId, userId) => call('DELETE', at`/projects/${projectId}/members/${userId}`);
export const transferOwnership = (projectId, userId) => call('POST', at`/projects/${projectId}/owner`, { user_id: userId });
export const getPendingInvites = (projectId) => call('GET', at`/projects/${projectId}/pending-invites`);
export const updatePendingInvite = (id, changes) => call('PATCH', at`/pending-invites/${id}`, changes);
export const deletePendingInvite = (id) => call('DELETE', at`/pending-invites/${id}`);
export const resolveInvites = (userId, email) => call('POST', '/invitations/resolve', { user_id: userId, email });

export const getProfile = (id) => call('GET', at`/profiles/${id}`);
export const getProfiles = (ids) => call('GET', `/profiles?ids=${ids.map(encodeURIComponent).join(',')}`);
export const createProfile = (profile) => call('POST', '/profiles', profile);
export const updateProfile = (id, changes) => call('PATCH', at`/profiles/${id}`, changes);

export const getAllTasks = () => call('GET', '/tasks');
export const updateTask = (id, changes) => call('PATCH', at`/tasks/${id}`, changes);
export const getPersonalTasks = () => call('GET', '/personal-tasks');
export const createPersonalTask = (task) => call('POST', '/personal-tasks', task);
export const updatePersonalTask = (id, changes) => call('PATCH', at`/personal-tasks/${id}`, changes);
export const deletePersonalTask = (id) => call('DELETE', at`/personal-tasks/${id}`);

export const savePushSubscription = (subscription) => call('POST', '/push-subscriptions', subscription);
export const deletePushSubscription = (endpoint) => call('POST', '/push-subscriptions/delete', { endpoint });
