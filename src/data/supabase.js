// Whether this installation has a Cloud. The server says so in env-config.js,
// for `vite` it is the variable VITE_CLOUD.
export const isSupabaseConfigured = (window.__ENV?.CLOUD || import.meta.env.VITE_CLOUD) === 'true';
