import * as api from './api';
import { invokeFunction } from './invokeFunction';
import { bytesToBase64Url } from '../utils/pushUtils';

export const fetchPushPublicKey = async () => {
  const { data, errorCode } = await invokeFunction('push-public-key');
  if (errorCode || !data?.publicKey) throw new Error(errorCode || 'No push public key');
  return data.publicKey;
};

export const savePushSubscription = async (subscription, language) => {
  const { error } = await api.savePushSubscription({
    endpoint: subscription.endpoint,
    p256dh: bytesToBase64Url(subscription.getKey('p256dh')),
    auth: bytesToBase64Url(subscription.getKey('auth')),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language,
  });
  if (error) throw new Error(error.message);
};

export const deletePushSubscription = async (endpoint) => {
  const { error } = await api.deletePushSubscription(endpoint);
  if (error) throw new Error(error.message);
};
