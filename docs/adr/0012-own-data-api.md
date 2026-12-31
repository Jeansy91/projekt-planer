# The app server serves the data, Row Level Security still decides

The fourth step away from Supabase removes PostgREST. The app server has its own data API below `/api/v1`: named resources with fixed SQL. It connects as `authenticator`, a role without rights of its own, and runs every request in one transaction with the role and the claims of the access token. The policies of the database stay the only place where access is decided, so a check that is missing in the server opens nothing. The token is checked in the server with `JWT_SECRET`, as PostgREST did.

**Alternatives considered:**

- Check rights in the server and query as the owner of the database: every route would repeat the policies, and one forgotten condition would expose foreign data.
- A generic table and filter endpoint: the client would need no change, but we would rebuild PostgREST and its attack surface.
- Keep PostgREST: one more container, a silent cut after 1000 rows, and it keeps the client bound to Supabase.

**Trade-off accepted:** a new column or query needs a change of the server, and the routes are a breaking change for anyone who called `/rest/v1` directly.

**Revisit when:** others than the app are to use the API.
