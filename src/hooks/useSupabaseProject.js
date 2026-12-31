import { useCallback } from 'react';
import * as api from '../data/api';
import { isSupabaseConfigured } from '../data/supabase';
import { fromDbTeams, fromDbTasks, toDbTask, toDbTeam, toDbLane } from '../data/supabaseMappers';
import * as members from '../data/supabaseMembers';
import { MAX_HISTORY, normalizeHistoryDates, remapHistoryIds } from '../utils/historyCore';
import { toLocalMonday } from '../utils/dateUtils';

// Throw on errors so callers (withRetry) can catch and retry
const throwOnError = ({ data, error }, operation) => {
  if (error) throw new Error(`[Supabase] ${operation}: ${error.message}`);
  return data;
};

const toDbHistory = (e, projectId) => ({
  id: e.id,
  project_id: projectId,
  action: e.action,
  entity_type: e.entityType,
  entity_id: e.entityId,
  entity_name: e.entityName,
  changes: e.changes || null,
  user_id: e.userId || null,
  user_name: e.userName || null,
});

export const useSupabaseProject = (user) => {
  const loadProject = useCallback(async (projectId) => {
    if (!isSupabaseConfigured || !user) return null;

    const projectResult = await api.getProject(projectId);
    // No row (missing or hidden by RLS) or an id that is not a UUID: there is no such project
    if (['not_found', '22P02'].includes(projectResult.error?.code)) return null;
    const project = throwOnError(projectResult, 'loadProject');

    const dbTeams = throwOnError(await api.getTeams(projectId), 'loadTeams');

    let dbLanes = [];
    if (dbTeams?.length > 0) {
      dbLanes = throwOnError(await api.getLanes(projectId), 'loadLanes') || [];
    }

    const dbTasks = throwOnError(await api.getTasks(projectId), 'loadTasks');

    // Determine current user's role
    let role = 'viewer';
    if (project.owner_id === user.id) {
      role = 'owner';
    } else {
      const membership = throwOnError(await api.getMembership(projectId), 'loadMembership');
      if (membership) role = membership.role;
    }

    return {
      id: project.id,
      title: project.title,
      ownerId: project.owner_id,
      role,
      teams: fromDbTeams(dbTeams || [], dbLanes),
      tasks: fromDbTasks(dbTasks || []),
      unassignedGroupCollapsed: project.unassigned_group_collapsed,
      viewStartDate: toLocalMonday(project.view_start_date),
      weeksShown: project.weeks_shown,
      density: project.density,
    };
  }, [user]);

  const listProjects = useCallback(async () => {
    if (!isSupabaseConfigured || !user) return [];

    // RLS ensures we only see projects we own or are a member of
    // A failed read throws: an empty list would claim that there are no projects
    const data = throwOnError(await api.getProjects(), 'listProjects');

    // Fetch actual roles for shared projects
    const memberships = throwOnError(await api.getMemberships(), 'listMemberships');
    const roleMap = new Map((memberships || []).map(m => [m.project_id, m.role]));

    return (data || []).map(p => ({
      ...p,
      shared: p.owner_id !== user.id,
      role: p.owner_id === user.id ? 'owner' : (roleMap.get(p.id) || 'viewer'),
    }));
  }, [user]);

  const deleteProject = useCallback(async (projectId) => {
    if (!isSupabaseConfigured || !user) return false;
    // A delete blocked by RLS is not an error, it just matches no row
    const { data, error } = await api.deleteProject(projectId);
    if (error || !data.length) console.error('Delete project failed:', error?.message ?? 'no row was deleted');
    return !error && data.length > 0;
  }, [user]);

  const createProject = useCallback(async (title) => {
    if (!isSupabaseConfigured || !user) return null;
    const { data, error } = await api.createProject(title);
    if (error) { console.error('Create project error:', error); return null; }
    return data;
  }, [user]);

  // Granular operations for realtime sync — all throw on error for retry
  const upsertTask = useCallback(async (task, projectId) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.saveTask({ ...toDbTask(task), project_id: projectId }), 'upsertTask');
  }, []);

  const removeTask = useCallback(async (taskId) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.deleteTask(taskId), 'removeTask');
  }, []);

  const upsertTeam = useCallback(async (team, projectId, position) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.saveTeam({ ...toDbTeam(team), project_id: projectId, position }), 'upsertTeam');
  }, []);

  const removeTeam = useCallback(async (teamId) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.deleteTeam(teamId), 'removeTeam');
  }, []);

  const upsertLane = useCallback(async (lane, teamId, position) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.saveLane({ ...toDbLane(lane), team_id: teamId, position }), 'upsertLane');
  }, []);

  const removeLane = useCallback(async (laneId) => {
    if (!isSupabaseConfigured) return;
    throwOnError(await api.deleteLane(laneId), 'removeLane');
  }, []);

  const updateProjectSettings = useCallback(async (projectId, settings) => {
    if (!isSupabaseConfigured) return;
    const mapped = {};
    if ('title' in settings) mapped.title = settings.title;
    if ('viewStartDate' in settings) mapped.view_start_date = settings.viewStartDate;
    if ('weeksShown' in settings) mapped.weeks_shown = settings.weeksShown;
    if ('density' in settings) mapped.density = settings.density;
    if ('unassignedGroupCollapsed' in settings) mapped.unassigned_group_collapsed = settings.unassignedGroupCollapsed;
    if (Object.keys(mapped).length > 0) {
      throwOnError(await api.updateProject(projectId, mapped), 'updateProjectSettings');
    }
  }, []);

  // ── User-specific settings ──────────────────────────────────────────

  const loadUserProjectSettings = useCallback(async (projectId) => {
    if (!isSupabaseConfigured || !user) return null;
    const { data } = await api.getProjectSettings(projectId);
    if (!data) return null;
    return {
      viewStartDate: toLocalMonday(data.view_start_date),
      weeksShown: data.weeks_shown,
      collapsedTeamIds: data.collapsed_team_ids || [],
      unassignedCollapsed: data.unassigned_collapsed,
    };
  }, [user]);

  const saveUserProjectSettings = useCallback(async (projectId, settings) => {
    if (!isSupabaseConfigured || !user) return;
    const mapped = {};
    if ('viewStartDate' in settings) mapped.view_start_date = settings.viewStartDate;
    if ('weeksShown' in settings) mapped.weeks_shown = settings.weeksShown;
    if ('collapsedTeamIds' in settings) mapped.collapsed_team_ids = settings.collapsedTeamIds;
    if ('unassignedCollapsed' in settings) mapped.unassigned_collapsed = settings.unassignedCollapsed;
    await api.saveProjectSettings(projectId, mapped);
  }, [user]);

  const loadUserSettings = useCallback(async () => {
    if (!isSupabaseConfigured || !user) return null;
    const { data } = await api.getUserSettings();
    if (!data) return null;
    return { density: data.density };
  }, [user]);

  const saveUserSettings = useCallback(async (settings) => {
    if (!isSupabaseConfigured || !user) return;
    const mapped = {};
    if ('density' in settings) mapped.density = settings.density;
    await api.saveUserSettings(mapped);
  }, [user]);

  const uploadProject = useCallback(async (title, teams, tasks, settings, history = []) => {
    if (!isSupabaseConfigured || !user) return null;

    // Build ID mapping: local IDs (possibly non-UUID) → new UUIDs
    const idMap = new Map();
    const mapId = (oldId) => {
      if (!oldId) return null;
      if (!idMap.has(oldId)) idMap.set(oldId, crypto.randomUUID());
      return idMap.get(oldId);
    };

    const teamRows = teams.map((t, i) => ({ ...toDbTeam(t), id: mapId(t.id), position: i }));
    const laneRows = teams.flatMap(t =>
      (t.lanes || []).map((l, i) => ({ ...toDbLane(l), id: mapId(l.id), team_id: mapId(t.id), position: i })));
    const taskRows = tasks.map(t => ({
      ...toDbTask(t),
      id: mapId(t.id),
      team_id: mapId(t.teamId),
      lane_id: mapId(t.laneId),
      depends_on: (t.dependsOn ?? []).map(mapId),
    }));
    const projectId = crypto.randomUUID();

    // The project is complete without its history, so a failure here is only logged
    let historyRows = [];
    try {
      historyRows = remapHistoryIds(history.slice(0, MAX_HISTORY), mapId, projectId).map(e => ({
        ...toDbHistory(e, projectId),
        // An imported file may name users who have no profile here
        user_id: e.userId === user.id ? user.id : null,
        created_at: e.timestamp,
      }));
    } catch (historyError) {
      console.warn('[SupabaseProject] uploading the history failed:', historyError);
    }

    // One transaction: a failed upload leaves nothing behind
    const result = throwOnError(await api.uploadProject({
      project: {
        id: projectId,
        title,
        view_start_date: settings.viewStartDate || null,
        weeks_shown: settings.weeksShown || 12,
        density: settings.density || 0,
        unassigned_group_collapsed: settings.unassignedGroupCollapsed || false,
      },
      teams: teamRows,
      lanes: laneRows,
      tasks: taskRows,
      history: historyRows.map(({ project_id: _, ...row }) => row),
    }), 'uploadProject');
    if (!result.history) console.warn('[SupabaseProject] uploading the history failed');

    return { project: result.project, idMap };
  }, [user]);

  return {
    loadProject,
    listProjects,
    deleteProject,
    createProject,
    uploadProject,
    upsertTask,
    removeTask,
    upsertTeam,
    removeTeam,
    upsertLane,
    removeLane,
    updateProjectSettings,
    getProfileById: members.getProfileById,
    getMembers: members.getMembers,
    inviteMember: members.inviteMember,
    removeMember: members.removeMember,
    updateMemberRole: members.updateMemberRole,
    transferOwnership: members.transferOwnership,
    getPendingInvites: members.getPendingInvites,
    removePendingInvite: members.removePendingInvite,
    updatePendingInviteRole: members.updatePendingInviteRole,
    resendInvite: members.resendInvite,
    loadUserProjectSettings,
    saveUserProjectSettings,
    loadUserSettings,
    saveUserSettings,
    loadHistory: async (projectId) => {
      if (!isSupabaseConfigured) return [];
      const { data, error } = await api.getHistory(projectId);
      if (error) console.warn('[SupabaseProject] loadHistory failed:', error.message);
      return normalizeHistoryDates((data || []).map(row => ({
        id: row.id,
        timestamp: row.created_at,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityName: row.entity_name,
        changes: row.changes,
        userId: row.user_id,
        userName: row.user_name,
      })));
    },
    insertHistory: async (projectId, entries) => {
      if (!isSupabaseConfigured || !entries.length) return;
      const rows = entries.map(e => toDbHistory(e, projectId));
      const { error } = await api.saveHistory(projectId, rows);
      if (error) console.warn('[SupabaseProject] insertHistory failed:', error.message);
    },
    deleteHistoryEntries: async (entryIds) => {
      if (!isSupabaseConfigured || !entryIds.length) return;
      const { error } = await api.deleteHistory(entryIds);
      if (error) console.warn('[SupabaseProject] deleteHistoryEntries failed:', error.message);
    },
  };
};
