// Calls to the Supabase storage service
const TIMEOUT_MS = 30_000;

export const createStorage = ({ url, serviceRoleKey }) => {
  const request = async (path, method, body) => {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`storage answered ${response.status}`);
    return response.json();
  };

  return {
    removeAvatars: async (userId) => {
      const files = await request('/object/list/avatars', 'POST', { prefix: userId });
      if (files.length) {
        await request('/object/avatars', 'DELETE', { prefixes: files.map((file) => `${userId}/${file.name}`) });
      }
    },
  };
};
