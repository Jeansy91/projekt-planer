import { refreshSession } from './authClient';

export const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

const request = async (method, body) => {
  try {
    const response = await fetch('/avatars/v1/', { method, body });
    if (response.status === 401) refreshSession();
    const data = await response.json().catch(() => ({}));
    if (response.ok) return { error: null, url: data.url };
    // A proxy in front can refuse a large file with an answer of its own
    return { error: response.status === 413 ? 'file_too_large' : data.error || 'request_failed' };
  } catch {
    return { error: 'request_failed' };
  }
};

/** Replaces the picture of the signed-in user; the server sets profiles.avatar_url. */
export const uploadAvatarFile = async (file) =>
  (file.size > MAX_AVATAR_BYTES ? { error: 'file_too_large' } : request('POST', file));

export const removeAvatarFile = () => request('DELETE');
