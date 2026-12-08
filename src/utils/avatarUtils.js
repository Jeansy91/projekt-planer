export const getInitials = (name) => {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const getSupabaseProjectUrl = () =>
  globalThis.window?.__ENV?.SUPABASE_PROJECT_URL || import.meta.env?.SUPABASE_PROJECT_URL || '';

// Only render avatars from this project's public "avatars" storage bucket.
// profiles.avatar_url and presence payloads are user-controlled, so arbitrary
// URLs would act as tracking pixels. Returns the URL or null.
export const safeAvatarUrl = (url, projectUrl = getSupabaseProjectUrl()) => {
  if (!url || typeof url !== 'string' || !projectUrl) return null;
  try {
    const base = new URL(projectUrl);
    const u = new URL(url);
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
    if (u.origin !== base.origin || u.username || u.password) return null;
    const prefix = `${base.pathname.replace(/\/+$/, '')}/storage/v1/object/public/avatars/`;
    return u.pathname.startsWith(prefix) ? url : null;
  } catch {
    return null;
  }
};
