import { useState, useEffect, useRef, useCallback } from 'react';
import { createLiveConnection, liveUrl } from '../data/liveConnection';
import { supabase, supabaseUrl } from '../data/supabase';
import { fromDbTaskChange, fromDbTeam, fromDbLane } from '../data/supabaseMappers';

// The changes of others and the active users of one project, over the live
// connection of the app server. Knows nothing about Pending flushes,
// Fingerprints, or state shape — it only forwards typed events to its consumer
// via callbacks.
//
// See docs/glossary.md → "Realtime channel".

const getToken = async () => {
  let { data, error } = await supabase.auth.getSession();
  if (error) {
    console.warn('[RealtimeChannel] Session refresh failed, forcing refresh:', error.message);
    ({ data } = await supabase.auth.refreshSession());
  }
  return data?.session?.access_token ?? null;
};

export const useRealtimeChannel = ({
  projectId,
  user,
  profile,
  onTaskChange,
  onTeamChange,
  onLaneChange,
  onProjectChange,
  onReconnect,
  onResumeFromIdle,
}) => {
  const connectionRef = useRef(null);
  const [activeUsers, setActiveUsers] = useState([]);

  const userRef = useRef(user);
  const profileRef = useRef(profile);
  const onTaskChangeRef = useRef(onTaskChange);
  const onTeamChangeRef = useRef(onTeamChange);
  const onLaneChangeRef = useRef(onLaneChange);
  const onProjectChangeRef = useRef(onProjectChange);
  const onReconnectRef = useRef(onReconnect);
  const onResumeFromIdleRef = useRef(onResumeFromIdle);
  useEffect(() => { userRef.current = user; }, [user]);
  useEffect(() => { profileRef.current = profile; }, [profile]);
  useEffect(() => { onTaskChangeRef.current = onTaskChange; }, [onTaskChange]);
  useEffect(() => { onTeamChangeRef.current = onTeamChange; }, [onTeamChange]);
  useEffect(() => { onLaneChangeRef.current = onLaneChange; }, [onLaneChange]);
  useEffect(() => { onProjectChangeRef.current = onProjectChange; }, [onProjectChange]);
  useEffect(() => { onReconnectRef.current = onReconnect; }, [onReconnect]);
  useEffect(() => { onResumeFromIdleRef.current = onResumeFromIdle; }, [onResumeFromIdle]);

  const userId = user?.id;

  // The local user is by definition active while the tab is open, also before
  // the server has sent the list
  const buildSelfPresence = useCallback(() => {
    const self = userRef.current;
    if (!self) return null;
    return {
      userId: self.id,
      displayName: profileRef.current?.display_name || self.user_metadata?.display_name || self.email?.split('@')[0] || '?',
      email: self.email || '',
      avatarUrl: profileRef.current?.avatar_url || null,
    };
  }, []);

  // One entry per user, the own one included
  const withSelf = useCallback((users) => {
    const byId = new Map(users.map((u) => [u.userId, u]));
    const self = buildSelfPresence();
    if (self && !byId.has(self.userId)) byId.set(self.userId, self);
    return [...byId.values()];
  }, [buildSelfPresence]);

  useEffect(() => {
    if (!supabase || !userId || !projectId) return;
    // Whether changes may have passed while there was no connection
    let missed = false;
    const connection = createLiveConnection({
      url: liveUrl(supabaseUrl),
      projectId,
      getToken,
      refreshToken: () => supabase.auth.refreshSession(),
      onReady: () => {
        setActiveUsers(withSelf);
        if (missed) onReconnectRef.current?.();
        missed = false;
      },
      onDown: () => {
        missed = true;
        setActiveUsers([]);
      },
      onResync: () => onReconnectRef.current?.(),
      onPresence: (users) => setActiveUsers(withSelf(users)),
      onChange: ({ table, event: eventType, row, id: oldId }) => {
        if (table === 'tasks') {
          onTaskChangeRef.current?.({ eventType, task: row ? fromDbTaskChange(row) : null, oldId });
        } else if (table === 'teams') {
          onTeamChangeRef.current?.({ eventType, team: row ? fromDbTeam(row) : null, oldId });
        } else if (table === 'lanes') {
          onLaneChangeRef.current?.({ eventType, lane: row ? fromDbLane(row) : null, oldId });
        } else if (table === 'projects' && eventType === 'UPDATE') {
          onProjectChangeRef.current?.({ project: row });
        }
      },
    });
    connectionRef.current = connection;
    const { data: auth } = supabase.auth.onAuthStateChange((_event, session) => {
      connection.sendToken(session?.access_token);
    });
    return () => {
      auth.subscription.unsubscribe();
      connection.close();
      connectionRef.current = null;
      setActiveUsers([]);
    };
  }, [projectId, userId, withSelf]);

  // The server reads name and picture from the database, it only has to know when
  useEffect(() => {
    connectionRef.current?.send({ type: 'profile' });
  }, [profile?.display_name, profile?.avatar_url]);

  // Back again: a full Resync, or a new connection first. Window focus, a tab
  // that becomes visible and the network coming back.
  useEffect(() => {
    if (!supabase || !userId || !projectId) return;
    const resume = (trigger) => {
      const connection = connectionRef.current;
      if (!connection) return;
      if (connection.state !== 'ready') connection.reconnect();
      else {
        connection.probe();
        onResumeFromIdleRef.current?.({ trigger });
      }
    };
    const handleOnline = () => resume('online');
    const handleFocus = () => resume('focus');
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') resume('visibility');
    };

    // Interaction does not wait for the next attempt (throttled). Not after a
    // refusal, which every movement of the mouse would repeat.
    let lastCheck = 0;
    const handleInteraction = () => {
      if (Date.now() - lastCheck < 5000) return;
      lastCheck = Date.now();
      if (connectionRef.current?.state === 'waiting') connectionRef.current.reconnect();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    const interactions = ['mousemove', 'mousedown', 'keydown'];
    interactions.forEach((type) => window.addEventListener(type, handleInteraction));
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      interactions.forEach((type) => window.removeEventListener(type, handleInteraction));
    };
  }, [projectId, userId]);

  return { activeUsers };
};
