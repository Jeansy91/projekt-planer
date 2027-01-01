// The app server as the client sees it: /api/auth and /functions/v1 over fetch,
// with the session the browser would hold in a cookie
export const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });

export const userOf = (id, email = `${id}@example.com`) => ({ id, email, user_metadata: { display_name: id } });

export const createFakeLogin = () => {
  const server = {
    session: null,
    requests: [],
    // null while the network is gone; a function to answer differently
    handler: undefined,
    functions: async () => answer({ success: true }),
    offline: false,
    hangs: false,
  };
  let sessions = 0;

  const start = (id, email) => {
    sessions += 1;
    server.session = { user: userOf(id, email), sessionId: `s-${id}-${sessions}` };
    return server.session;
  };
  server.signedIn = (id = 'u1', email) => start(id, email);

  server.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    server.requests.push({ url, body, init });
    if (server.offline) throw new TypeError('Failed to fetch');
    if (server.hangs) return new Promise(() => {});
    const own = await server.handler?.(url, body);
    if (own) return own;
    if (url.startsWith('/functions/v1/')) return server.functions(url.slice('/functions/v1/'.length), body);
    switch (url) {
      case '/api/auth/session': return answer(server.session ?? { user: null });
      case '/api/auth/sign-in': return answer(start(body.email.split('@')[0], body.email));
      case '/api/auth/sign-in/code': return answer(start('u1'));
      case '/api/auth/sign-out': server.session = null; return answer({ ok: true });
      default: return answer({ error: 'not_found' }, 404);
    }
  };

  server.count = (path) => server.requests.filter(({ url }) => url === `/api/auth/${path}`).length;
  return server;
};
