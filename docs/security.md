# Security

Authentication flow, MFA and AAL2, secret management and an OWASP Top 10 review of this stack. To report a vulnerability, see [SECURITY.md](../SECURITY.md).

## Authentication Flow

    1. User enters email + password
       │
    2. Client calls supabase.auth.signInWithPassword()
       │
    3. GoTrue validates credentials, returns JWT
       │ JWT contains: sub (user_id), email, aal (aal1/aal2), exp
       │
    4. Client stores JWT in localStorage (Supabase SDK handles automatically)
       │
    5. All requests include Authorization: Bearer <JWT>
       │
    6. The data API checks the JWT and hands its claims to the database
       │
    7. RLS policies check auth.uid() and return only permitted data
       │
    8. For sensitive operations (change password/email, delete account, MFA):
       └── Account functions verify the JWT + AAL2 (for MFA users)

### Token Renewal

- JWT validity: `JWT_EXPIRY`, default 3600 seconds (1 hour)
- The Supabase JS SDK renews the token automatically in the background

## MFA and AAL2

The application supports TOTP-based multi-factor authentication (Google Authenticator, Authy, etc.).

### AAL Levels

- **AAL1**: Password only — access to all project data (RLS-controlled)
- **AAL2**: Password + TOTP — required for sensitive operations

### AAL2 Enforcement at Three Levels

| Level                 | Mechanism                                                                                         | Applies To                                                           |
|-----------------------|---------------------------------------------------------------------------------------------------|----------------------------------------------------------------------|
| Client-side           | `isAuthenticated = !!user && !mfaRequired` — MFA-required users redirected to 2FA page            | All protected pages/features                                         |
| Account functions     | `checkAal()` in `server/functions/aal.js` checks JWT claim `aal === 'aal2'` when TOTP factor exists | change-email, change-password, delete-account, enroll-mfa (unenroll) |
| Database (historical) | `aal_check()` function exists but no longer in RLS policies (removed in migration 20260316000003) | Not active — removed due to timing issues with Supabase JS SDK       |

## Secret Management

| Secret                      | Where Stored                  | Who Has Access                | Rotation                                                   |
|-----------------------------|-------------------------------|-------------------------------|------------------------------------------------------------|
| `SERVICE_ROLE_KEY`          | `.env` of the stack           | App server                    | New `JWT_SECRET` and keys, then restart the stack          |
| `JWT_SECRET`                | `.env` of the stack           | App server, Auth, database    | New keys as well, then restart the stack                   |
| `ANON_KEY` (publishable)    | `.env`, env-config.js (public)| Client and services           | With `JWT_SECRET`                                          |
| SMTP credentials            | `.env`                        | App server, Auth              | On SMTP provider rotation                                  |
| VAPID private key           | Table `push_config` (generated)| App server                   | Set `vapid_keys` to NULL; browsers have to subscribe again |
| `DATABASE_URL`              | Environment of the app        | App container (`psql`, server)| Change the database password                               |

**Critical:** The `SERVICE_ROLE_KEY` has full database access without RLS restrictions. It must never be embedded in the client build or exposed to the browser.

## Database logins

- The superuser `db_admin` has no password: it works only through the socket inside the `db` container. Every login over the network needs the password (`scram-sha-256`); the database port is not published.
- `postgres`, which the server uses for migrations, account functions and reminders, is not a superuser and cannot create roles or databases. It bypasses Row Level Security.
- `anon`, `authenticated` and `service_role` cannot log in. `authenticator` has no rights of its own, can take `anon` and `authenticated` only, and shares the password of `postgres`.
- The roles are set up in `docker/db/init.sql`, see [Database](database.md#roles).

## Self-hosted API

In the self-hosted stack the app server (`server/`) is the public entry point of the Supabase services:

- Only the paths the app needs are forwarded. Auth requires the anon or service role key, except `/auth/v1/verify` (links in mails); the data API, the account functions and profile pictures check access themselves. The former `/rest/v1/` and `/realtime/v1/` answer 410.
- Paths with encoded slashes, dot segments or double slashes are rejected.
- App and API share one origin. Responses from the data API, the functions and the profile pictures carry a sandbox Content-Security-Policy, so that an uploaded SVG file cannot run script or read the session.
- Profile pictures: upload and delete need a session, and the user comes from it, never from the request. The type is read from the content (PNG, JPEG, GIF, WebP, AVIF, SVG), up to 10 MB. Files get random names; a request reaches the file system only if it matches that pattern. They are public to whoever knows the address. There is no quota beyond one picture per user.
- The account functions take request bodies of up to 100 kB and answer unexpected errors with `Internal error`. Their log lines have tokens, addresses and URLs removed.
- Keys, `Authorization` headers and query strings are not logged.

## Data API

The [data API](api.md) holds no access rules of its own. The database does:

- Requests use a second connection pool that logs in as `authenticator`. That role has no rights, so a query without a role fails instead of returning data. The connection of the server for migrations, account functions and reminders (`postgres`) is never used for them.
- Every request runs in one transaction with `set local role authenticated` and the claims of the token in `request.jwt.claims`; reads are read-only transactions. Both end with the transaction. A connection in an unknown state is closed, not reused.
- Tokens: only HS256 with `JWT_SECRET`, compared in constant time; `exp` is required, `nbf` and `iat` are checked, with 30 s leeway; the role has to be `authenticated`, so the anon and service role keys are refused. As with PostgREST before, the audience is not checked and a signed-out session stays valid until its token expires. The server does not start with the placeholder `change-me` or a secret shorter than 32 characters.
- `check_email_exists` runs as `anon`, for the sign-in form.
- Each transaction sets its own time limit per statement: 8 s, for `anon` 3 s.
- One client cannot exhaust the process: request bodies are bounded in size, time and in how much is held at once, and requests without a session have their own few database connections with a short queue. See [Limits](api.md#limits).
- `POST /profiles` takes id and email from the token, not from the request.
- Table and column names never come from a request; unknown fields are refused.
- Failures of the server are logged without tokens, addresses, URLs and control characters; errors of a request (4xx) are not logged. Only messages of our own SQL functions reach the client.

## Live updates

The [live connection](api.md#live-updates) holds no access rules of its own either:

- The token travels in the first message, never in the address, and is checked like that of a request. A connection sends nothing before the token is checked and the project is visible under the policies; without a token it is closed after 5 s.
- The browser adds nothing on its own to a WebSocket (no cookie is read), so a foreign page cannot use the session of a user (no cross-site WebSocket hijacking). The origin is therefore not checked, as for the data API.
- The database announces ids only. Rows are read for each subscriber with their claims, so the policies decide. Deletes carry the id and go only to connections of that project whose user still sees it.
- Removing a member or deleting the project closes the connection at once. It also ends when the token expires without a new one, and the access is checked again with each new one.
- `LISTEN` and `NOTIFY` know no permissions in Postgres: any database login can listen to the announced ids and can send false events. A false event can make the server read, close connections of a project it names as deleted, or report a row as gone; row contents always come through RLS. Database logins are therefore for the services of the stack only.
- Name and picture of an active user come from the database, the email from the token. A client cannot claim them.
- Messages, their number, connections per user and in total are limited, and a client that stops reading or answering is dropped, see [Limits](api.md#live-limits).

## OWASP Top 10 Checklist

| Risk                                           | Status   | Measure                                                                                                                               |
|------------------------------------------------|----------|---------------------------------------------------------------------------------------------------------------------------------------|
| A01 Broken Access Control                      | Secured  | RLS on all tables; helper functions for safe policy routing; role model (viewer/editor/admin/owner)                                   |
| A02 Cryptographic Failures                     | Secured  | Passwords via GoTrue (bcrypt); JWT HS256/RS256; HTTPS via reverse proxy TLS termination; secrets never in client                      |
| A03 Injection                                  | Secured  | Fixed SQL with parameters in the data API; no raw SQL strings from client; HTML in emails sanitized via `escapeHtml()`               |
| A04 Insecure Design                            | Secured  | Sensitive operations (password, email, delete account, MFA) only via the account functions; no direct Admin API calls from client     |
| A05 Security Misconfiguration                  | Note     | CORS of the account functions: `Access-Control-Allow-Origin: *`; they accept only a bearer token, no cookies                         |
| A06 Vulnerable and Outdated Components         | Note     | Dependabot updates npm packages, base images and Actions weekly; `yarn npm audit` runs in CI                                          |
| A07 Identification and Authentication Failures | Partial  | TOTP MFA available and recommended; the stack configures no request rate limits, set them in the reverse proxy                        |
| A08 Software and Data Integrity Failures       | Secured  | Yarn lockfile in repository; `yarn install --immutable` in CI and Docker                                                             |
| A09 Security Logging and Monitoring Failures   | Partial  | The containers log errors; application-level monitoring not configured                                                                |
| A10 Server-Side Request Forgery (SSRF)         | Low risk | The server calls the services of the stack and the configured SMTP server. The one URL that comes from users, the push endpoint, is restricted to the known push services by the database and again before sending; redirects are not followed. Reminders contain task titles, so they stop when the login that registered the browser ends (sign-out, password change) |
