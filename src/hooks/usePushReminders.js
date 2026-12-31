import { useCallback, useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured } from '../data/supabase';
import { deletePushSubscription, fetchPushPublicKey, savePushSubscription } from '../data/pushSubscriptions';
import { forgetPushUserId, loadPushUserId, savePushUserId } from '../data/reminderSettings';
import { base64UrlToBytes, bytesToBase64Url, isAppleMobile } from '../utils/pushUtils';

// Null without a service worker (development server). `serviceWorker.ready` would then never resolve.
const findPushManager = async () => {
  if (!isSupabaseConfigured || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration?.pushManager ?? null;
};

// Safari on iPhone and iPad offers push only to apps opened from the home screen
const unavailableStatus = () =>
  !('PushManager' in window) && isAppleMobile(navigator) && !navigator.standalone ? 'needsInstall' : 'unsupported';

const inactiveStatus = () => (Notification.permission === 'denied' ? 'denied' : 'off');

const subscribeAndSave = async (pushManager, language, { keepExistingOnError }) => {
  const publicKey = base64UrlToBytes(await fetchPushPublicKey());
  let subscription = await pushManager.getSubscription();
  const usedKey = subscription?.options.applicationServerKey;
  if (subscription && (!usedKey || bytesToBase64Url(usedKey) !== bytesToBase64Url(publicKey))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  const isNew = !subscription;
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  try {
    await savePushSubscription(subscription, language);
  } catch (error) {
    if (isNew || !keepExistingOnError) await subscription.unsubscribe();
    throw error;
  }
};

/**
 * Push notifications of this device. `userId` is null when nobody is signed in.
 * status: 'unsupported' | 'needsInstall' | 'denied' | 'off' | 'on' | 'busy'
 */
export const usePushReminders = ({ userId, authReady, language }) => {
  const [status, setStatus] = useState('busy');
  const [failed, setFailed] = useState(false);
  const userRef = useRef(userId);
  userRef.current = userId;
  const queue = useRef(Promise.resolve());
  const pushLanguage = language.startsWith('en') ? 'en' : 'de';

  // Subscribing and unsubscribing must not overlap
  const serialise = useCallback((task) => {
    queue.current = queue.current.then(task).catch((error) => console.error('Push notifications failed:', error));
  }, []);

  useEffect(() => {
    if (!authReady) return;
    serialise(async () => {
      setFailed(false);
      const pushManager = await findPushManager();
      if (!pushManager) {
        setStatus(unavailableStatus());
        return;
      }
      // A shared computer must not show the tasks of someone else
      if (!userId || userId !== loadPushUserId()) {
        await (await pushManager.getSubscription())?.unsubscribe();
        setStatus(inactiveStatus());
        return;
      }
      if (Notification.permission !== 'granted') {
        setStatus(inactiveStatus());
        return;
      }
      // A newer run follows if the user has changed meanwhile
      if (userRef.current !== userId) return;
      try {
        await subscribeAndSave(pushManager, pushLanguage, { keepExistingOnError: true });
        setStatus('on');
      } catch (error) {
        const stillSubscribed = Boolean(await pushManager.getSubscription());
        setStatus(stillSubscribed ? 'on' : 'off');
        setFailed(!stillSubscribed);
        throw error;
      }
    });
  }, [userId, authReady, pushLanguage, serialise]);

  const enable = () => {
    // Safari asks only while the click is being handled: nothing may be awaited before this
    const permission = Notification.requestPermission();
    setStatus('busy');
    setFailed(false);
    // Not queued before the answer, an open prompt must not hold up unsubscribing
    permission.then((answer) => serialise(async () => {
      const pushManager = await findPushManager();
      if (!pushManager) {
        setStatus(unavailableStatus());
        return;
      }
      if (answer !== 'granted' || userRef.current !== userId) {
        setStatus(inactiveStatus());
        return;
      }
      savePushUserId(userId);
      try {
        await subscribeAndSave(pushManager, pushLanguage, { keepExistingOnError: false });
        setStatus('on');
      } catch (error) {
        forgetPushUserId();
        setStatus('off');
        setFailed(true);
        throw error;
      }
    }));
  };

  const disable = () => {
    setStatus('busy');
    setFailed(false);
    serialise(async () => {
      forgetPushUserId();
      const pushManager = await findPushManager();
      const subscription = await pushManager?.getSubscription();
      if (subscription) {
        try {
          await deletePushSubscription(subscription.endpoint);
        } catch (error) {
          // The push service reports the endpoint as gone, the server then removes it
          console.error('Deleting the push subscription failed:', error);
        }
        await subscription.unsubscribe();
      }
      setStatus('off');
    });
  };

  return { status, failed, enable, disable };
};
