import * as api from './api';
import { isSupabaseConfigured } from './supabase';
import { invokeFunction } from './invokeFunction';

export const getMembers = async (projectId) => {
  if (!isSupabaseConfigured) return [];
  const { data } = await api.getMembers(projectId);
  return (data || []).map(m => ({
    userId: m.user_id,
    role: m.role,
    email: m.profiles?.email,
    displayName: m.profiles?.display_name,
    avatarUrl: m.profiles?.avatar_url,
  }));
};

export const inviteMember = async (projectId, email, role = 'editor') => {
  if (!isSupabaseConfigured) return { success: false, error: 'not_configured' };

  // Clean up ghost users and send registration email BEFORE the RPC.
  // Ghost users (from old inviteUserByEmail) have auth + profile entries
  // but never signed in. The RPC checks profiles, so ghosts must be
  // removed first to get the correct pending/immediate result.
  const { data: prepData, error: prepError } = await invokeFunction('invite-user', { email, projectId });

  if (prepError) {
    console.error('Edge function invite-user failed:', prepError);
    return { success: false, error: 'email_failed' };
  }
  if (prepData?.error) {
    console.error('Invite prep error:', prepData.error);
    return { success: false, error: 'email_failed' };
  }

  const { data, error } = await api.inviteMember(projectId, email, role);
  if (error) return { success: false, error: error.message };

  return data;
};

export const removeMember = async (projectId, userId) => {
  if (!isSupabaseConfigured) return false;
  const { error } = await api.removeMember(projectId, userId);
  return !error;
};

export const getPendingInvites = async (projectId) => {
  if (!isSupabaseConfigured) return [];
  const { data } = await api.getPendingInvites(projectId);
  return data || [];
};

export const updateMemberRole = async (projectId, userId, role) => {
  if (!isSupabaseConfigured) return { error: 'not_configured' };
  const { error } = await api.updateMemberRole(projectId, userId, role);
  return { error: error?.message || null };
};

export const transferOwnership = async (projectId, newOwnerId) => {
  if (!isSupabaseConfigured) return { error: 'not_configured' };
  const { error } = await api.transferOwnership(projectId, newOwnerId);
  return { error: error?.message || null };
};

export const removePendingInvite = async (inviteId) => {
  if (!isSupabaseConfigured) return false;
  const { error } = await api.deletePendingInvite(inviteId);
  return !error;
};

export const updatePendingInviteRole = async (inviteId, role) => {
  if (!isSupabaseConfigured) return { error: 'not_configured' };
  const { error } = await api.updatePendingInvite(inviteId, { role });
  return { error: error?.message || null };
};

export const resendInvite = async (projectId, email) => {
  if (!isSupabaseConfigured) return { success: false };
  const { data, error } = await invokeFunction('invite-user', { email, projectId });
  if (error) return { success: false };
  return { success: !data?.error };
};

export const getProfileById = async (userId) => {
  if (!isSupabaseConfigured) return null;
  const { data } = await api.getProfile(userId);
  return data;
};

export const getProfilesByIds = async (userIds) => {
  if (!isSupabaseConfigured || !userIds.length) return {};
  const { data } = await api.getProfiles(userIds);
  return Object.fromEntries((data || []).map(p => [p.id, p.display_name || p.email || p.id]));
};
