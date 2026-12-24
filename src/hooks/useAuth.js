import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '../data/supabase';
import { invokeFunction } from '../data/invokeFunction';
import { isEndedSession, markSessionEnded } from '../data/endedSession';

// How long the UI waits for a sign-out. Offline, auth-js retries an expired token for about 30 s.
const SIGN_OUT_WAIT_MS = 5000;
const SIGN_OUT_OFFLINE_WAIT_MS = 500;

// Signs out everywhere. A failed global sign-out (offline with an expired token, server error)
// leaves the session in storage, so this device is then signed out on its own.
const signOutEverywhere = async () => {
  try {
    const { error } = await supabase.auth.signOut();
    if (!error) return;
    console.error('Sign-out failed:', error);
  } catch (err) {
    console.error('Sign-out failed:', err);
  }
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (err) {
    console.error('Local sign-out failed:', err);
  }
};

// A tab that waits for the 2FA code holds a Web Lock, which ends on close or reload.
// A tab opened meanwhile sees it and asks for the code too instead of signing out everywhere.
const MFA_LOCK_PREFIX = 'projekt-planer-mfa:';

const isAnotherTabWaiting = async (ownLock) => {
  try {
    const { held } = await navigator.locks.query();
    return held.some(({ name }) => name.startsWith(MFA_LOCK_PREFIX) && name !== ownLock);
  } catch {
    return false;
  }
};

const isAal2Token = (token) => {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).aal === 'aal2';
  } catch {
    return false;
  }
};

export const useAuth = () => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCheckFailed, setMfaCheckFailed] = useState(false);
  const [awaitingCode, setAwaitingCode] = useState(false);
  const [lockName] = useState(() => `${MFA_LOCK_PREFIX}${Math.random().toString(36).slice(2)}`);
  // Until the restored session is known, a tab cannot tell that it really waits for a code
  const initialSeenRef = useRef(false);
  // Only the newest auth event may change the state
  const eventSeqRef = useRef(0);
  const sessionRef = useRef(null);
  // User held in state, and user whose 2FA status is known
  const publishedIdRef = useRef(null);
  const checkedIdRef = useRef(null);
  // Token of the session restored at startup; it is dropped if 2FA is missing
  const restoredTokenRef = useRef(null);
  const recoveryHandledRef = useRef(false);
  const mfaJustVerifiedRef = useRef(false);
  // Sign-outs run one after another, a new sign-in waits for them
  const signOutRef = useRef(Promise.resolve());

  const fetchOrCreateProfile = useCallback(async (authUser) => {
    if (!supabase) return null;
    const { data, error } = await supabase.from('profiles').select('*').eq('id', authUser.id).maybeSingle();
    if (data) return data;
    // Query failed (network/RLS error) — don't overwrite an existing profile
    if (error) return null;

    // Profile missing (user created before trigger existed) — create it
    const { data: created } = await supabase.from('profiles')
      .insert({ id: authUser.id, email: authUser.email, display_name: authUser.email?.split('@')[0] || 'User' })
      .select()
      .single();
    return created;
  }, []);

  const forgetUser = useCallback(() => {
    publishedIdRef.current = null;
    checkedIdRef.current = null;
    setUser(null);
    setProfile(null);
    setMfaRequired(false);
    setMfaCheckFailed(false);
    setAwaitingCode(false);
  }, []);

  const clearAuth = useCallback(() => {
    eventSeqRef.current += 1;
    sessionRef.current = null;
    forgetUser();
    setLoading(false);
  }, [forgetUser]);

  const queueSignOut = useCallback((task) => {
    signOutRef.current = signOutRef.current.then(task);
    return signOutRef.current;
  }, []);

  // Returns after a while at the latest, the sign-out then finishes in the background
  const endSession = useCallback(() => {
    if (sessionRef.current) markSessionEnded(sessionRef.current);
    const wait = navigator.onLine === false ? SIGN_OUT_OFFLINE_WAIT_MS : SIGN_OUT_WAIT_MS;
    return Promise.race([
      queueSignOut(signOutEverywhere),
      new Promise((resolve) => { setTimeout(resolve, wait); }),
    ]);
  }, [queueSignOut]);

  // For an ended session that is back, e.g. after a reload. Leaves a newer one alone.
  const finishSignOut = useCallback(() => queueSignOut(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session && isEndedSession(session)) await signOutEverywhere();
    } catch (err) {
      console.error('Sign-out failed:', err);
    }
  }), [queueSignOut]);

  // Synchronous up to the first query, see onAuthStateChange below
  const handleSession = useCallback((event, session) => {
    if (event === 'INITIAL_SESSION') initialSeenRef.current = true;
    const u = session?.user;
    if (!u) {
      clearAuth();
      return Promise.resolve();
    }
    // A late or restored event of a signed-out session must not sign in again
    if (isEndedSession(session)) {
      if (!sessionRef.current || isEndedSession(sessionRef.current)) {
        clearAuth();
        finishSignOut();
      }
      return Promise.resolve();
    }
    const seq = ++eventSeqRef.current;
    const isLatest = () => seq === eventSeqRef.current;
    sessionRef.current = session;
    if (event === 'INITIAL_SESSION') restoredTokenRef.current = session.access_token;

    const publish = (required, failed) => {
      publishedIdRef.current = u.id;
      setUser(u);
      setMfaRequired(required);
      setMfaCheckFailed(failed);
    };
    const settle = (required) => {
      checkedIdRef.current = u.id;
      publish(required, false);
      setAwaitingCode(required && initialSeenRef.current && session.access_token !== restoredTokenRef.current);
    };

    const wasMfaJustVerified = event === 'MFA_CHALLENGE_VERIFIED' && mfaJustVerifiedRef.current;
    // Verified in another tab: the message can arrive before the new session shows up in this
    // tab's storage, so the token it carries decides
    const isVerified = wasMfaJustVerified
      || (event === 'MFA_CHALLENGE_VERIFIED' && isAal2Token(session.access_token));
    if (isVerified) {
      mfaJustVerifiedRef.current = false;
      settle(false);
    } else if (publishedIdRef.current === u.id) {
      // Already on screen (e.g. token refresh): no flicker while checking again
      setUser(u);
    } else {
      // Not signed in before the check is done, and nothing of a previous account stays
      forgetUser();
    }

    // Defer all Supabase queries to break out of the lock
    return (async () => {
      try {
        if (!isVerified) {
          let aal = null;
          try {
            const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
            if (error) throw error;
            aal = data;
          } catch (err) {
            console.error('MFA check failed:', err);
          }
          if (!isLatest()) return;

          if (!aal) {
            // Unknown is not "no 2FA". An earlier answer for this user stays valid.
            if (checkedIdRef.current !== u.id) {
              publish(true, true);
              return;
            }
          } else if (aal.nextLevel === 'aal2' && aal.currentLevel === 'aal1') {
            if (session.access_token === restoredTokenRef.current) {
              const join = await isAnotherTabWaiting(lockName);
              if (!isLatest()) return;
              if (!join) {
                await endSession();
                clearAuth();
                return;
              }
              // This tab waits for the code as well, later events must not drop the session
              restoredTokenRef.current = null;
            }
            settle(true);
          } else {
            settle(false);
          }
        }
        const p = await fetchOrCreateProfile(u);
        if (!isLatest()) return;
        setProfile(p);
        if (p?.email) {
          await supabase.rpc('resolve_pending_invites', { p_user_id: u.id, p_email: p.email });
        }
      } catch (err) {
        console.error('Auth state post-processing failed:', err);
      } finally {
        if (isLatest()) setLoading(false);
      }
    })();
  }, [fetchOrCreateProfile, forgetUser, clearAuth, lockName, endSession, finishSignOut]);

  const retryMfaCheck = useCallback(
    () => handleSession('MFA_CHECK_RETRY', sessionRef.current),
    [handleSession],
  );

  useEffect(() => {
    if (!isSupabaseConfigured) { setLoading(false); return; }

    // IMPORTANT: This callback must be SYNC (not async) to avoid deadlocking
    // GoTrueClient's internal _acquireLock. _notifyAllSubscribers awaits all
    // callbacks via Promise.all — if the callback is async and makes Supabase
    // queries inside, those queries queue behind the lock held by the caller
    // (e.g. mfa.verify), causing a deadlock. All Supabase queries are deferred
    // to a fire-and-forget IIFE in handleSession instead.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && !recoveryHandledRef.current) {
        setPasswordRecovery(true);
      }
      handleSession(event, session);
    });

    return () => subscription.unsubscribe();
  }, [handleSession]);

  useEffect(() => {
    if (!awaitingCode) return undefined;
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    // Without Web Locks a new tab signs out as before
    navigator.locks?.request(lockName, { mode: 'shared' }, () => released)
      .catch((err) => console.warn('Holding the 2FA lock failed:', err));
    return release;
  }, [awaitingCode, lockName]);

  const checkEmailExists = useCallback(async (email) => {
    if (!supabase) return { exists: false, error: null };
    const { data, error } = await supabase.rpc('check_email_exists', { p_email: email });
    if (error) return { exists: false, error };
    return { exists: !!data, error: null };
  }, []);

  const signInWithPassword = useCallback(async (email, password) => {
    if (!supabase) return { error: { message: 'Supabase not configured' } };
    // A sign-out still running would end the new session as well
    await signOutRef.current;
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error };
  }, []);

  const signUp = useCallback(async (email, password, displayName) => {
    if (!supabase) return { error: { message: 'Supabase not configured' } };
    await signOutRef.current;
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    return { error };
  }, []);

  const resetPasswordForEmail = useCallback(async (email) => {
    if (!supabase) return { error: { message: 'Supabase not configured' } };
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    return { error };
  }, []);

  const updatePassword = useCallback(async (newPassword, oldPassword) => {
    if (!supabase) return { error: { message: 'Supabase not configured' } };
    // Password recovery flow — no old password needed, user arrived via reset link
    if (!oldPassword) {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (!error) {
        recoveryHandledRef.current = true;
        setPasswordRecovery(false);
      }
      return { error };
    }
    // Normal flow — enforce old password via edge function
    const { errorCode } = await invokeFunction('change-password', { oldPassword, newPassword });
    if (errorCode) return { error: { message: errorCode } };
    return { error: null };
  }, []);

  const verifyPassword = useCallback(async (password) => {
    if (!supabase) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('change-password', { oldPassword: password, verifyOnly: true });
    if (errorCode) return { error: errorCode };
    return { error: null };
  }, []);

  const updateEmail = useCallback(async (newEmail, password) => {
    if (!supabase) return { error: { message: 'Supabase not configured' } };
    const { errorCode } = await invokeFunction('change-email', { newEmail, password });
    if (errorCode) return { error: { message: errorCode } };
    // The session still holds the old address. The change stands even if renewing it fails.
    try {
      await supabase.auth.refreshSession();
    } catch (err) {
      console.error('Refreshing the session failed:', err);
    }
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await endSession();
    clearAuth();
  }, [endSession, clearAuth]);

  const updateProfile = useCallback(async (updates) => {
    if (!supabase || !user) return;
    const { data } = await supabase.from('profiles').update(updates).eq('id', user.id).select().single();
    if (data) setProfile(data);
  }, [user]);

  const uploadAvatar = useCallback(async (file) => {
    if (!supabase || !user) return { error: 'not_configured' };
    const ext = file.name.split('.').pop();
    const path = `${user.id}/avatar.${ext}`;
    // Remove old avatar files first
    const { data: existing } = await supabase.storage.from('avatars').list(user.id);
    if (existing?.length) {
      await supabase.storage.from('avatars').remove(existing.map(f => `${user.id}/${f.name}`));
    }
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (uploadError) return { error: uploadError.message };
    const { data: { publicUrl } } = supabase.storage.from('avatars').getPublicUrl(path);
    const avatarUrl = `${publicUrl}?t=${Date.now()}`;
    await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', user.id);
    setProfile(prev => prev ? { ...prev, avatar_url: avatarUrl } : prev);
    return { error: null, url: avatarUrl };
  }, [user]);

  const removeAvatar = useCallback(async () => {
    if (!supabase || !user) return;
    const { data: existing } = await supabase.storage.from('avatars').list(user.id);
    if (existing?.length) {
      await supabase.storage.from('avatars').remove(existing.map(f => `${user.id}/${f.name}`));
    }
    await supabase.from('profiles').update({ avatar_url: null }).eq('id', user.id);
    setProfile(prev => prev ? { ...prev, avatar_url: null } : prev);
  }, [user]);

  const deleteAccount = useCallback(async (password) => {
    if (!supabase || !user) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('delete-account', { password });
    if (errorCode) return { error: errorCode };
    clearAuth();
    return { error: null };
  }, [user, clearAuth]);

  // MFA helpers
  // Enrollment uses edge function (bypasses mfa_allow_low_aal restriction)
  const enrollMfa = useCallback(async () => {
    if (!supabase) return { error: 'not_configured' };
    const { data, errorCode } = await invokeFunction('enroll-mfa', { action: 'enroll' });
    if (errorCode) return { error: errorCode };
    return { ...data, error: null };
  }, []);

  // Challenge + verify on CLIENT so session upgrades to AAL2
  const verifyMfa = useCallback(async (factorId, code) => {
    if (!supabase) return { error: 'not_configured' };
    const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
    if (challengeError) return { error: challengeError.message };
    // Set BEFORE verify — onAuthStateChange fires DURING mfa.verify(), before it returns
    mfaJustVerifiedRef.current = true;
    const { error: verifyError } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
    if (verifyError) {
      mfaJustVerifiedRef.current = false;
      return { error: verifyError.message };
    }
    setMfaRequired(false);
    return { error: null };
  }, []);

  // List factors via edge function (admin API, bypasses AAL)
  // null = unknown: a failed lookup must not look like "no factors"
  const getMfaFactors = useCallback(async () => {
    if (!supabase) return [];
    const { data, errorCode } = await invokeFunction('enroll-mfa', { action: 'list' });
    if (errorCode) return null;
    return data.factors || [];
  }, []);

  // Unenroll via edge function (admin API)
  const unenrollMfa = useCallback(async (factorId) => {
    if (!supabase) return { error: 'not_configured' };
    const { errorCode } = await invokeFunction('enroll-mfa', { action: 'unenroll', factorId });
    if (errorCode) return { error: errorCode };
    return { error: null };
  }, []);

  return {
    user,
    profile,
    loading,
    // Only fully authenticated if no MFA challenge pending
    isAuthenticated: !!user && !mfaRequired,
    mfaRequired,
    mfaCheckFailed,
    retryMfaCheck,
    isSupabaseConfigured,
    passwordRecovery,
    checkEmailExists,
    signInWithPassword,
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
