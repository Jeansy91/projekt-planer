import { supabase } from './supabase';
import { invokeFunction } from './invokeFunction';
import { bytesToBase64Url } from '../utils/pushUtils';

export const fetchPushPublicKey = async () => {
  const { data, errorCode } = await invokeFunction('push-public-key');
  if (errorCode || !data?.publicKey) throw new Error(errorCode || 'No push public key');
  return data.publicKey;
};

export const savePushSubscription = async (subscription, language) => {
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: subscription.endpoint,
    p_p256dh: bytesToBase64Url(subscription.getKey('p256dh')),
    p_auth: bytesToBase64Url(subscription.getKey('auth')),
    p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_language: language,
  });
  if (error) throw new Error(error.message);
};

export const deletePushSubscription = async (endpoint) => {
  const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) throw new Error(error.message);
};
