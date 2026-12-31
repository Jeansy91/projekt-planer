// Calls to Supabase Auth, which owns users, passwords and factors
const TIMEOUT_MS = 30_000;

const errorMessage = async (response) => {
  if (response.ok) return null;
  const body = await response.json().catch(() => ({}));
  return body.msg || body.message || body.error_description || body.error || `Auth answered ${response.status}`;
};

export const createAuth = ({ url, serviceRoleKey }) => {
  // `token` is the JWT of the user for calls made in their name, else the service role key
  const request = (path, { method = 'GET', token = serviceRoleKey, body } = {}) => fetch(new URL(path, url), {
    method,
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${token}`,
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  return {
    request,
    /** The user of the session, or null if Auth does not accept the token. */
    getUser: async (token) => {
      const response = await request('/user', { token });
      return response.ok ? response.json() : null;
    },
    verifyPassword: async (email, password) =>
      (await request('/token?grant_type=password', { method: 'POST', body: { email, password } })).ok,
    // Both return the message of Auth if it refuses
    updateUser: async (id, attributes) =>
      errorMessage(await request(`/admin/users/${id}`, { method: 'PUT', body: attributes })),
    deleteUser: async (id) => errorMessage(await request(`/admin/users/${id}`, { method: 'DELETE' })),
    listFactors: (userId) => request(`/admin/users/${userId}/factors`),
    deleteFactor: (userId, factorId) => request(`/admin/users/${userId}/factors/${factorId}`, { method: 'DELETE' }),
  };
};
