# Own server replaces NGINX and Kong

> Partly superseded by [ADR 0010](0010-functions-and-reminders-in-the-server.md): the server now has packages, answers `/functions/v1` itself, and hosted Supabase and older compose files are no longer supported. [ADR 0011](0011-profile-pictures-in-a-folder.md) removes `/storage/v1`.

Projekt-Planer is moving away from Supabase, one service at a time. The first step puts a small Node server (`server/`) into the app container. It serves the app, as NGINX did, and in the self-hosted stack it forwards `/auth/v1`, `/rest/v1`, `/realtime/v1`, `/storage/v1` and `/functions/v1` to the Supabase services, as the Kong gateway did. The other services are unchanged.

The server uses Node built-ins only. It routes just what the app needs and answers everything else below these prefixes with 404. App and API share one origin, so responses from PostgREST, Storage and the functions carry a sandbox Content-Security-Policy: an uploaded file cannot run script there. Without the `*_UPSTREAM` variables the server only serves the app, so the image keeps working with a hosted Supabase and with older compose files.

It is the place where the replacements of the Supabase services can grow, route by route.

**Alternatives considered:**

- Keep NGINX and configure it as the proxy: less own code, but key checks and route rules end up in NGINX configuration that is hard to test, and the later steps need an application server anyway.
- Caddy or Traefik as gateway: one more container or a new base image, and the same limits.

**Trade-off accepted:** proxying, CORS, WebSocket tunnelling and the security headers are now our code to maintain. There is no access log, and features of Kong that the app does not use (S3 protocol, OAuth and SSO endpoints, opaque `sb_` keys, the Realtime HTTP API, GraphQL) are gone.

**Revisit when:** the server has to run more than one instance or handle load that a single Node process cannot.
