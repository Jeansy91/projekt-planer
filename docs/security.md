# Security

Authentication flow, 2FA, secret management and an OWASP Top 10 review of this stack. To report a vulnerability, see [SECURITY.md](../SECURITY.md).

## Authentication Flow

The app server handles the login itself, on Better Auth called in process (`server/auth/`, [ADR 0015](adr/0015-own-login.md)).

1. Sign-in with address and password. With 2FA the answer is only a short-lived cookie for the second step; the session starts with the code.
2. The session is a random token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` with an `https` address), stored in `login.sessions`. Scripts of the page cannot read it.
3. The data API, the functions, the pictures and the live updates read the session from the database, so ending it takes effect at once; open live connections are closed.
4. The data API hands the claims of the user to the database, where RLS decides.

A session ends after 30 days without use, at sign-out (on every device), and when the password is reset. Changing the password or the address (once confirmed) and switching 2FA on end all other sessions.

- Passwords: scrypt. Hashes taken over from GoTrue are bcrypt and are replaced at the next sign-in.
- 2FA: TOTP. The secret is encrypted with `AUTH_SECRET` and shown during setup only. A code that was accepted is not accepted again. After 10 wrong codes the account is locked for 15 minutes; only somebody who knows the password can cause that.
- Change of password, address, deletion of the account and switching 2FA on or off ask for the password again.
- Mail links work once, are stored as hashes, and expire (reset 1 hour, confirmation and new address 24 hours). They only open the app; a button uses them. A link alone never signs in.
- Confirming an address takes the link and the password of the sign-up. Somebody who signs up with the address of another gets no account: the owner of the mailbox does not know that password, and "Forgot password?" replaces it and ends all sessions.
- A new address counts only once the link mailed to it is confirmed with the password of the account. Until then nobody gets the invitations of that address, and its owner cannot be made to hand it to a foreign account with one click.
- Limits per client address for sign-in, code, sign-up and links, per account for the password of a confirmation, for mails to new addresses and for invitations, and per address and mailbox for mails, each kind on its own (`server/auth/settings.js`). Which address of a client counts: [The address of the client](deployment.md#the-address-of-the-client).
- Requests that change something and the WebSocket need the origin of the app ([The address of the app](deployment.md#the-address-of-the-app)).
- Only the paths listed in [the login API](api.md#login) exist, with exactly their fields; a test fails if the library adds a way in.

Known limits:

- Where no mails confirm addresses (`ENABLE_EMAIL_AUTOCONFIRM=true`), whoever signs up first with an address has the account. A change of the address takes effect at once as well, so a signed-in user can take an address that was invited and get its invitations.
- The old address gets no mail about a change.
- A stranger who asks for mails to an address uses up its budget: no further mail of that kind goes out for up to 15 minutes. Links already sent stay valid.
- Addresses with characters such as `#`, `/`, `!` or `{` are refused. An account that has one from GoTrue cannot sign in until an administrator changes it ([Locked out](deployment.md#locked-out)).
- The tables of GoTrue keep the old TOTP secrets in plain text and the bcrypt hashes after the upgrade, see [Going back](deployment.md#going-back).
- There are no backup codes: see [Locked out](deployment.md#locked-out).

## Secret Management

| Secret                      | Where Stored                  | Who Has Access                | Rotation                                                   |
|-----------------------------|-------------------------------|-------------------------------|------------------------------------------------------------|
| `AUTH_SECRET` (or `JWT_SECRET`) | `.env` of the stack       | App server                    | Do not change: it decrypts the 2FA secrets                 |
| SMTP credentials            | `.env`                        | App server                    | On SMTP provider rotation                                  |
| VAPID private key           | Table `push_config` (generated)| App server                   | Set `vapid_keys` to NULL; browsers have to subscribe again |
| `DATABASE_URL`              | Environment of the app        | App container (`psql`, server)| Change the database password                               |

## Database logins

- The superuser `db_admin` has no password: it works only through the socket inside the `db` container. Every login over the network needs the password (`scram-sha-256`); the database port is not published.
- `postgres`, which the server uses for migrations, account functions and reminders, is not a superuser and cannot create roles or databases. It bypasses Row Level Security.
- `anon`, `authenticated` and `service_role` cannot log in. `authenticator` has no rights of its own, can take `anon` and `authenticated` only, and shares the password of `postgres`.
- The roles are set up in `docker/db/init.sql`, see [Database](database.md#roles).

## Self-hosted API

The app server (`server/`) is the only public service; the database port is not published.

- Paths of the server are listed in `server/routes.js`, anything else below them answers 404. Paths with encoded slashes, dot segments or double slashes are rejected.
- App and API share one origin. Responses of the login, the data API, the functions and the profile pictures carry a sandbox Content-Security-Policy, so that an uploaded SVG file cannot run script or read the session.
- Profile pictures: upload and delete need a session, and the user comes from it, never from the request. The type is read from the content (PNG, JPEG, GIF, WebP, AVIF, SVG), up to 10 MB. Files get random names; a request reaches the file system only if it matches that pattern. They are public to whoever knows the address. There is no quota beyond one picture per user.
- The account functions take request bodies of up to 100 kB and answer unexpected errors with `Internal error`. Their log lines have tokens, addresses and URLs removed.
- Passwords, tokens, cookies and query strings are not logged.

## Data API

The [data API](api.md) holds no access rules of its own. The database does:

- Requests use a second connection pool that logs in as `authenticator`. That role has no rights, so a query without a role fails instead of returning data. The connection of the server for migrations, the login, account functions and reminders (`postgres`) is never used for them. The request roles have no right to the schema `login`.
- Every request runs in one transaction with `set local role authenticated` and the claims of the user in `request.jwt.claims`; reads are read-only transactions. Both end with the transaction. A connection in an unknown state is closed, not reused.
- Each transaction sets its own time limit per statement: 8 s, for `anon` 3 s.
- One client cannot exhaust the process: request bodies are bounded in size, time and in how much is held at once, and a request without a session is refused before its body is read. See [Limits](api.md#limits).
- `POST /profiles` takes id and email from the session, not from the request.
- Table and column names never come from a request; unknown fields are refused.
- Failures of the server are logged without tokens, addresses, URLs and control characters; errors of a request (4xx) are not logged. Only messages of our own SQL functions reach the client.

## Live updates

The [live connection](api.md#live-updates) holds no access rules of its own either:

- The upgrade needs the session cookie and the `Origin` of the app, so a page of another site cannot use the session of a user. Nothing is sent before the project is visible under the policies; without a project it is closed after 5 s.
- The database announces ids only. Rows are read for each subscriber with their claims, so the policies decide. Deletes carry the id and go only to connections of that project whose user still sees it.
- Removing a member or deleting the project closes the connection at once. It also ends with its session.
- `LISTEN` and `NOTIFY` know no permissions in Postgres: any database login can listen to the announced ids and can send false events. A false event can make the server read, close connections of a project it names as deleted, or report a row as gone; row contents always come through RLS. Database logins are therefore for the services of the stack only.
- Name and picture of an active user come from the database, the email from the session. A client cannot claim them.
- Messages, their number, connections per user and in total are limited, and a client that stops reading or answering is dropped, see [Limits](api.md#live-limits).

## OWASP Top 10 Checklist

| Risk                                           | Status   | Measure                                                                                                                               |
|------------------------------------------------|----------|---------------------------------------------------------------------------------------------------------------------------------------|
| A01 Broken Access Control                      | Secured  | RLS on all tables; helper functions for safe policy routing; role model (viewer/editor/admin/owner)                                   |
| A02 Cryptographic Failures                     | Secured  | Passwords with scrypt; 2FA secrets encrypted; HTTPS via reverse proxy TLS termination; secrets never in client                         |
| A03 Injection                                  | Secured  | Fixed SQL with parameters in the data API; no raw SQL strings from client; HTML in emails sanitized via `escapeHtml()`               |
| A04 Insecure Design                            | Secured  | Sensitive operations (password, email, delete account, MFA) only via the account functions, which ask for the password again          |
| A05 Security Misconfiguration                  | Note     | No CORS: only the app's own origin; set `PROJEKT_PLANER_URL` and, if clients reach the port directly, `TRUSTED_PROXIES`               |
| A06 Vulnerable and Outdated Components         | Note     | Dependabot updates npm packages, base images and Actions weekly; `yarn npm audit` runs in CI                                          |
| A07 Identification and Authentication Failures | Secured  | TOTP 2FA, limits on sign-in, codes and mails, sessions ended with password changes                                                    |
| A08 Software and Data Integrity Failures       | Secured  | Yarn lockfile in repository; `yarn install --immutable` in CI and Docker                                                             |
| A09 Security Logging and Monitoring Failures   | Partial  | The containers log errors; application-level monitoring not configured                                                                |
| A10 Server-Side Request Forgery (SSRF)         | Low risk | The server calls the services of the stack and the configured SMTP server. The one URL that comes from users, the push endpoint, is restricted to the known push services by the database and again before sending; redirects are not followed. Reminders contain task titles, so they stop when the login that registered the browser ends (sign-out, password change) |
