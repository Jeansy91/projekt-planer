export const getInitials = (name) => {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const getSupabaseProjectUrl = () =>
  globalThis.window?.__ENV?.SUPABASE_PROJECT_URL || import.meta.env?.SUPABASE_PROJECT_URL || '';

// The server names every picture like this (server/avatars/store.js)
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PICTURE = new RegExp(`^/avatars/v1/${UUID}/${UUID}\\.(png|jpg|gif|webp|avif|svg|bmp|ico)$`);

// Only render pictures our own server stores. profiles.avatar_url and presence
// payloads are user-controlled, so arbitrary URLs would act as tracking pixels.
// They hold a path, which is resolved against the API. Returns the URL or null.
export const safeAvatarUrl = (url, projectUrl = getSupabaseProjectUrl()) => {
  if (typeof url !== 'string' || !PICTURE.test(url) || !projectUrl) return null;
  try {
    const base = new URL(projectUrl);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
    return `${base.origin}${base.pathname.replace(/\/+$/, '')}${url}`;
  } catch {
    return null;
  }
};
