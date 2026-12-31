import { useCallback } from 'react';
import { supabase } from '../data/supabase';
import { fromDbTeams, fromDbTasks, toDbTask, toDbTeam, toDbLane } from '../data/supabaseMappers';
import * as members from '../data/supabaseMembers';
import { MAX_HISTORY, normalizeHistoryDates, remapHistoryIds } from '../utils/historyCore';
import { toLocalMonday } from '../utils/dateUtils';

// Throw on Supabase errors so callers (withRetry) can catch and retry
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
    if (!supabase || !user) return null;

    const projectResult = await supabase.from('projects').select('*').eq('id', projectId).single();
    // No row (missing or hidden by RLS) or an id that is not a UUID: there is no such project
    if (['PGRST116', '22P02'].includes(projectResult.error?.code)) return null;
    const project = throwOnError(projectResult, 'loadProject');

    const dbTeams = throwOnError(
      await supabase.from('teams').select('*').eq('project_id', projectId), 'loadTeams');
    const teamIds = (dbTeams || []).map(t => t.id);

    let dbLanes = [];
    if (teamIds.length > 0) {
      dbLanes = throwOnError(
        await supabase.from('lanes').select('*').in('team_id', teamIds), 'loadLanes') || [];
    }

    const dbTasks = throwOnError(
      await supabase.from('tasks').select('*').eq('project_id', projectId), 'loadTasks');

    // Determine current user's role
    let role = 'viewer';
    if (project.owner_id === user.id) {
      role = 'owner';
    } else {
      const membership = throwOnError(await supabase
        .from('project_members')
        .select('role')
        .match({ project_id: projectId, user_id: user.id })
        .maybeSingle(), 'loadMembership');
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
    if (!supabase || !user) return [];

    // RLS ensures we only see projects we own or are a member of
    // A failed read throws: an empty list would claim that there are no projects
    const data = throwOnError(await supabase
      .from('projects')
      .select('id, title, updated_at, owner_id')
      .order('updated_at', { ascending: false }), 'listProjects');

    // Fetch actual roles for shared projects
    const memberships = throwOnError(await supabase
      .from('project_members')
      .select('project_id, role')
      .eq('user_id', user.id), 'listMemberships');
    const roleMap = new Map((memberships || []).map(m => [m.project_id, m.role]));

    return (data || []).map(p => ({
      ...p,
      shared: p.owner_id !== user.id,
      role: p.owner_id === user.id ? 'owner' : (roleMap.get(p.id) || 'viewer'),
    }));
  }, [user]);

  const deleteProject = useCallback(async (projectId) => {
    if (!supabase || !user) return false;
    // A delete blocked by RLS is not an error, it just matches no row
    const { data, error } = await supabase.from('projects').delete().eq('id', projectId).select('id');
    if (error || !data.length) console.error('Delete project failed:', error?.message ?? 'no row was deleted');
    return !error && data.length > 0;
  }, [user]);

  const createProject = useCallback(async (title) => {
    if (!supabase || !user) return null;
    const { data, error } = await supabase
      .from('projects')
      .insert({ title, owner_id: user.id })
      .select()
      .single();
    if (error) { console.error('Create project error:', error); return null; }
    return data;
  }, [user]);

  // Granular operations for realtime sync — all throw on error for retry
  const upsertTask = useCallback(async (task, projectId) => {
    if (!supabase) return;
    throwOnError(await supabase.from('tasks').upsert({ ...toDbTask(task), project_id: projectId }), 'upsertTask');
  }, []);

  const removeTask = useCallback(async (taskId) => {
    if (!supabase) return;
    throwOnError(await supabase.from('tasks').delete().eq('id', taskId), 'removeTask');
  }, []);

  const upsertTeam = useCallback(async (team, projectId, position) => {
    if (!supabase) return;
    throwOnError(await supabase.from('teams').upsert({ ...toDbTeam(team), project_id: projectId, position }), 'upsertTeam');
  }, []);

  const removeTeam = useCallback(async (teamId) => {
    if (!supabase) return;
    throwOnError(await supabase.from('teams').delete().eq('id', teamId), 'removeTeam');
  }, []);

  const upsertLane = useCallback(async (lane, teamId, position) => {
    if (!supabase) return;
    throwOnError(await supabase.from('lanes').upsert({ ...toDbLane(lane), team_id: teamId, position }), 'upsertLane');
  }, []);

  const removeLane = useCallback(async (laneId) => {
    if (!supabase) return;
    throwOnError(await supabase.from('lanes').delete().eq('id', laneId), 'removeLane');
  }, []);

  const updateProjectSettings = useCallback(async (projectId, settings) => {
    if (!supabase) return;
    const mapped = {};
    if ('title' in settings) mapped.title = settings.title;
    if ('viewStartDate' in settings) mapped.view_start_date = settings.viewStartDate;
    if ('weeksShown' in settings) mapped.weeks_shown = settings.weeksShown;
    if ('density' in settings) mapped.density = settings.density;
    if ('unassignedGroupCollapsed' in settings) mapped.unassigned_group_collapsed = settings.unassignedGroupCollapsed;
    if (Object.keys(mapped).length > 0) {
      throwOnError(await supabase.from('projects').update(mapped).eq('id', projectId), 'updateProjectSettings');
    }
  }, []);

  // ── User-specific settings ──────────────────────────────────────────

  const loadUserProjectSettings = useCallback(async (projectId) => {
    if (!supabase || !user) return null;
    const { data } = await supabase
      .from('user_project_settings')
      .select('*')
      .match({ user_id: user.id, project_id: projectId })
      .maybeSingle();
    if (!data) return null;
    return {
      viewStartDate: toLocalMonday(data.view_start_date),
      weeksShown: data.weeks_shown,
      collapsedTeamIds: data.collapsed_team_ids || [],
      unassignedCollapsed: data.unassigned_collapsed,
    };
  }, [user]);

  const saveUserProjectSettings = useCallback(async (projectId, settings) => {
    if (!supabase || !user) return;
    const mapped = { user_id: user.id, project_id: projectId };
    if ('viewStartDate' in settings) mapped.view_start_date = settings.viewStartDate;
    if ('weeksShown' in settings) mapped.weeks_shown = settings.weeksShown;
    if ('collapsedTeamIds' in settings) mapped.collapsed_team_ids = settings.collapsedTeamIds;
    if ('unassignedCollapsed' in settings) mapped.unassigned_collapsed = settings.unassignedCollapsed;
    await supabase.from('user_project_settings').upsert(mapped);
  }, [user]);

  const loadUserSettings = useCallback(async () => {
    if (!supabase || !user) return null;
    const { data } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();
    if (!data) return null;
    return { density: data.density };
  }, [user]);

  const saveUserSettings = useCallback(async (settings) => {
    if (!supabase || !user) return;
    const mapped = { user_id: user.id };
    if ('density' in settings) mapped.density = settings.density;
    await supabase.from('user_settings').upsert(mapped);
  }, [user]);

  const uploadProject = useCallback(async (title, teams, tasks, settings, history = []) => {
    if (!supabase || !user) return null;

    // Build ID mapping: local IDs (possibly non-UUID) → new UUIDs
    const idMap = new Map();
    const mapId = (oldId) => {
      if (!oldId) return null;
      if (!idMap.has(oldId)) idMap.set(oldId, crypto.randomUUID());
      return idMap.get(oldId);
    };

    // Create project
    const { data: project, error } = await supabase
      .from('projects')
      .insert({
        title,
        owner_id: user.id,
        view_start_date: settings.viewStartDate || null,
        weeks_shown: settings.weeksShown || 12,
        density: settings.density || 0,
        unassigned_group_collapsed: settings.unassignedGroupCollapsed || false,
      })
      .select()
      .single();
    if (error) { console.error('Upload project error:', error); return null; }

    try {
      // Upload teams
      if (teams.length > 0) {
        const dbTeams = teams.map((t, i) => ({
          ...toDbTeam(t),
          id: mapId(t.id),
          project_id: project.id,
          position: i,
        }));
        throwOnError(await supabase.from('teams').insert(dbTeams), 'uploadTeams');

        // Upload lanes
        const dbLanes = teams.flatMap(t =>
          (t.lanes || []).map((l, i) => ({
            ...toDbLane(l),
            id: mapId(l.id),
            team_id: mapId(t.id),
            position: i,
          }))
        );
        if (dbLanes.length > 0) {
          throwOnError(await supabase.from('lanes').insert(dbLanes), 'uploadLanes');
        }
      }

      // Upload tasks
      if (tasks.length > 0) {
        const dbTasks = tasks.map(t => ({
          ...toDbTask(t),
          id: mapId(t.id),
          project_id: project.id,
          team_id: mapId(t.teamId),
          lane_id: mapId(t.laneId),
          depends_on: (t.dependsOn ?? []).map(mapId),
        }));
        throwOnError(await supabase.from('tasks').insert(dbTasks), 'uploadTasks');
      }
    } catch (uploadError) {
      // Do not leave a half uploaded project behind
      if (!(await deleteProject(project.id))) console.error('Removing the incomplete project failed:', project.id);
      throw uploadError;
    }

    // The project is complete without its history, so a failure here is only logged
    if (history.length > 0) {
      try {
        const rows = remapHistoryIds(history.slice(0, MAX_HISTORY), mapId, project.id).map(e => ({
          ...toDbHistory(e, project.id),
          // An imported file may name users who have no profile here
          user_id: e.userId === user.id ? user.id : null,
          created_at: e.timestamp,
        }));
        throwOnError(await supabase.from('project_history').insert(rows), 'uploadHistory');
      } catch (historyError) {
        console.warn('[SupabaseProject] uploading the history failed:', historyError);
      }
    }

    return { project, idMap };
  }, [user, deleteProject]);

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
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('project_history')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false })
        .limit(MAX_HISTORY);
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
      if (!supabase || !entries.length) return;
      const rows = entries.map(e => toDbHistory(e, projectId));
      const { error } = await supabase.from('project_history').upsert(rows);
      if (error) console.warn('[SupabaseProject] insertHistory failed:', error.message);
    },
    deleteHistoryEntries: async (entryIds) => {
      if (!supabase || !entryIds.length) return;
      const { error } = await supabase.from('project_history').delete().in('id', entryIds);
      if (error) console.warn('[SupabaseProject] deleteHistoryEntries failed:', error.message);
    },
  };
};
