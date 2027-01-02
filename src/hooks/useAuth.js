import { useState, useEffect, useCallback } from 'react';
import * as api from '../data/api';
import * as authClient from '../data/authClient';
import { isSupabaseConfigured } from '../data/supabase';
import { invokeFunction } from '../data/invokeFunction';
import { removeAvatarFile, uploadAvatarFile } from '../data/avatars';

const NOT_CONFIGURED = { error: { code: '', message: 'Cloud not configured' } };

const fetchOrCreateProfile = async (user) => {
  const { data, error } = await api.getProfile(user.id);
  if (data) return data;
  // Query failed (network/RLS error) — don't overwrite an existing profile
  if (error) return null;

  // Profile missing (user created before trigger existed) — create it
  const { data: created } = await api.createProfile(
    { id: user.id, email: user.email, display_name: user.email?.split('@')[0] || 'User' });
  return created;
};

export const useAuth = () => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;
    // Only the newest session may change the state
    let run = 0;
    const show = async (session) => {
      const mine = ++run;
      const u = session?.user;
      if (!u) {
        setUser(null);
        setProfile(null);
        setLoading(false);
        return;
      }
      // Nothing of a previous account stays
      setProfile((previous) => (previous?.id === u.id ? previous : null));
      setUser(u);
      try {
        const p = await fetchOrCreateProfile(u);
        if (mine !== run) return;
        if (p) setProfile(p);
        if (p?.email) await api.resolveInvites(u.id, p.email);
      } catch (err) {
        console.error('Loading the profile failed:', err);
      } finally {
        if (mine === run) setLoading(false);
      }
    };
    const unsubscribe = authClient.subscribeSession(show);
    authClient.refreshSession();
    return () => {
      run += 1;
      unsubscribe();
    };
  }, []);

  const signInWithPassword = useCallback(async (email, password) => (
    isSupabaseConfigured ? authClient.signIn(email, password) : NOT_CONFIGURED), []);

  // The second step with 2FA
  const verifyCode = useCallback(async (code) => (
    isSupabaseConfigured ? authClient.signInCode(code) : NOT_CONFIGURED), []);

  const signUp = useCallback(async (email, password, displayName) => (
    isSupabaseConfigured ? authClient.signUp(email, password, displayName) : NOT_CONFIGURED), []);

  const resetPasswordForEmail = useCallback(async (email) => (
    isSupabaseConfigured ? { error: await authClient.requestReset(email) } : NOT_CONFIGURED), []);

  const updatePassword = useCallback(async (newPassword, oldPassword) => {
    if (!isSupabaseConfigured) return NOT_CONFIGURED;
    const { errorCode } = await invokeFunction('change-password', { oldPassword, newPassword });
    if (errorCode) return { error: { message: errorCode } };
    return { error: null };
  }, []);

  const verifyPassword = useCallback(async (password) => {
    if (!isSupabaseConfigured) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('change-password', { oldPassword: password, verifyOnly: true });
    if (errorCode) return { error: errorCode };
    return { error: null };
  }, []);

  const updateEmail = useCallback(async (newEmail, password) => {
    if (!isSupabaseConfigured) return NOT_CONFIGURED;
    const { data, errorCode } = await invokeFunction('change-email', { newEmail, password });
    if (errorCode) return { error: { message: errorCode } };
    // The address counts once the link in the mail is confirmed
    if (data?.confirmationSent) return { error: null, confirmationSent: true };
    await authClient.refreshSession();
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    if (isSupabaseConfigured) await authClient.signOut();
  }, []);

  const updateProfile = useCallback(async (updates) => {
    if (!isSupabaseConfigured || !user) return;
    const { data } = await api.updateProfile(user.id, updates);
    if (data) setProfile(data);
  }, [user]);

  const uploadAvatar = useCallback(async (file) => {
    if (!isSupabaseConfigured || !user) return { error: 'not_configured' };
    const result = await uploadAvatarFile(file);
    if (!result.error) setProfile(prev => prev ? { ...prev, avatar_url: result.url } : prev);
    return result;
  }, [user]);

  const removeAvatar = useCallback(async () => {
    if (!isSupabaseConfigured || !user) return;
    const { error } = await removeAvatarFile();
    if (!error) setProfile(prev => prev ? { ...prev, avatar_url: null } : prev);
  }, [user]);

  const deleteAccount = useCallback(async (password) => {
    if (!isSupabaseConfigured || !user) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('delete-account', { password });
    if (errorCode) return { error: errorCode };
    authClient.forgetSession();
    return { error: null };
  }, [user]);

  const enrollMfa = useCallback(async (password) => {
    if (!isSupabaseConfigured) return { error: 'not_configured' };
    const { data, errorCode } = await invokeFunction('enroll-mfa', { action: 'enroll', password });
    if (errorCode) return { error: errorCode };
    return { ...data, error: null };
  }, []);

  // Switches 2FA on with a first code
  const verifyMfa = useCallback(async (factorId, code) => {
    if (!isSupabaseConfigured) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('enroll-mfa', { action: 'verify', factorId, code });
    return { error: errorCode };
  }, []);

  // null = unknown: a failed lookup must not look like "no factors"
  const getMfaFactors = useCallback(async () => {
    if (!isSupabaseConfigured) return [];
    const { data, errorCode } = await invokeFunction('enroll-mfa', { action: 'list' });
    if (errorCode) return null;
    return data.factors || [];
  }, []);

  const unenrollMfa = useCallback(async (factorId, password) => {
    if (!isSupabaseConfigured) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('enroll-mfa', { action: 'unenroll', factorId, password });
    return { error: errorCode };
  }, []);

  return {
    user,
    profile,
    loading,
    isAuthenticated: !!user,
    isSupabaseConfigured,
    signInWithPassword,
    verifyCode,
    signUp,
    signOut,
    resetPasswordForEmail,
    updatePassword,
    updateEmail,
    updateProfile,
    uploadAvatar,
    removeAvatar,
    deleteAccount,
    getMfaFactors,
    enrollMfa,
    verifyMfa,
    unenrollMfa,
    verifyPassword,
  };
};
