# Data API

The app server (`server/api/`) reads and writes the Cloud data below `/api/v1`. It is made for the app: named resources with fixed SQL, no generic table or filter access. The app calls it through `src/data/api.js`.

## Access

A request carries the session cookie of the [login](#login). Only `GET /status` works without one. The server reads the session and runs the request in one transaction as the database role `authenticated` with the claims of the user. **The Row Level Security policies decide what each query may see or change**, see [Security](security.md#data-api).

A request that changes something has to come from the app: its `Origin` has to be the [address of the app](deployment.md#the-address-of-the-app), or, without an `Origin`, `Sec-Fetch-Site` has to be `same-origin`. Otherwise it gets 403 `invalid_origin`.

Requests of older versions of the app, with a token or `apikey`, and the former `/auth/v1/`, `/rest/v1/` and `/realtime/v1/` answer 410 with `Clear-Site-Data: "cache"`; `/auth/v1/token` answers 503, so that an old tab keeps what it has not saved, and `/auth/v1/verify` leads to a notice that the link has expired.

## Login

`server/auth/routes.js` is the whole login. Only these paths exist below `/api/auth`, all `POST` with a JSON body of exactly the named fields (at most 4 kB); errors are `{ "error": code }`.

| Path | Body | Does |
|---|---|---|
| `session` | – | Who is signed in: `{ user, sessionId }` or `{ user: null }`. Moves the end of the session |
| `sign-in` | `email`, `password` | Signs in, or answers `{ mfaRequired: true }` |
| `sign-in/code` | `code` | The second step with 2FA |
| `sign-up` | `email`, `password`, `name` | New account; with confirmation mails the answer does not tell whether the address is taken |
| `sign-out` | – | Ends every session of the user |
| `request-reset` | `email` | Sends a reset link, without telling whether there is an account |
| `reset` | `token`, `password`, `code?` | New password from that link; `code` with 2FA. Ends every session |
| `confirm` | `token`, `password` | Confirms the address from the link of the confirmation mail and signs in: `{ user, sessionId }`, or `{ confirmed: true }` without a session for an account with 2FA. A wrong password (401 `invalid_password`) leaves the link valid; 10 per account in 15 minutes |
| `confirm-change` | `token`, `password` | Makes the new address of [change-email](functions.md#change-email) that of the account, from the link mailed to it: `{ changed: true }`. Never starts a session; that of the browser stays if it is of this account, every other one ends. A wrong password (401 `invalid_password`) leaves the link valid, with the limit of `confirm`. 422 `address_taken` if another account has the address by now, 400 `invalid_token` for a used, replaced or expired link |

Links in mails carry the token behind `#` and open the app, where a button sends it: a mail scanner that follows links uses nothing up. Limits answer 429 `rate_limited`; their values are in `server/auth/settings.js`. Better Auth runs in the process and its own HTTP handler is not mounted ([ADR 0015](adr/0015-own-login.md)).

## Formats

Rows have the columns and formats of the database, as JSON built by Postgres. Bodies are JSON objects; an unknown field is refused with 400. No answer is cut after a number of rows.

A write that the policies hide matches no row and is not an error. Where the app has to know, the answer lists the changed rows.

Errors are `{ "code": "...", "message": "..." }`. `code` is the SQLSTATE of the database, or `unauthorized`, `invalid_origin`, `not_found`, `invalid_body`, `too_large`, `too_slow`, `busy`, `server_busy`. Only messages that our own SQL functions raise are passed on; everything else is answered generically. Only failures of the server (5xx) are logged.

| Status | Meaning |
|---|---|
| 400 | Invalid request, or a refusal of one of our SQL functions |
| 401 | No session |
| 403 | A policy refuses the new row, or `invalid_origin` |
| 404 | No such project or route |
| 408 | The body took too long to arrive; the connection is closed |
| 409 | Duplicate or missing reference |
| 413 | Body over 10 MB (uploads 50 MB) or with too many values, or over 100,000 rows in one list |
| 429 | `busy`: the user is at one of their limits |
| 503, 504 | `server_busy`: the server is at one of its limits. Otherwise: database not available, or a time limit (8 s per statement) |

## Limits

The server is one process for everything, so what a single client can take of it is bounded (`server/api/bodies.js`):

| Limit | Value |
|---|---|
| Uploads (`POST /uploads`): body | 50 MB, to arrive within 60 s |
| Uploads at the same time | 1 per user, 2 in total |
| Other writes: body | 10 MB, to arrive within 30 s |
| Values in a body (checked before it is parsed) | 3,000,000 |
| Bodies of other writes held at the same time | 16 MB per user, 48 MB in total; bodies up to 64 kB may use 16 MB more |
| Requests without a session | 3 database connections of their own and 20 waiting; `/status` answers from one check that is at most 2 s old |
| Database connections for signed-in users | 10 |

A body is held until its transaction has ended. A request refused with `busy` or `server_busy` has not changed anything, and its body is read and dropped before the answer. The app sends it again after 1, 2, 4, 8, 16 and 32 s (`src/data/apiRequest.js`). It splits the history entries of very large actions into requests of up to 4 MB.

## Routes

| Route | Purpose |
|---|---|
| `GET /status` | Is the database reachable (shared check, see Limits) |
| `GET, POST /projects` | List, create |
| `GET, PATCH, DELETE /projects/:id` | One project, its settings, delete (answers with the deleted rows) |
| `GET /projects/:id/teams`, `lanes`, `tasks` | Content of a project |
| `PUT, DELETE /teams/:id`, `/lanes/:id`, `/tasks/:id` | Upsert and delete for the sync |
| `POST /uploads` | A local project with its history, in one transaction |
| `GET, PUT /projects/:id/history`, `POST /history/delete` | History (the newest 200 entries are read) |
| `GET, PUT /projects/:id/settings`, `GET, PUT /settings` | Settings of the signed-in user |
| `GET /memberships`, `GET /projects/:id/membership` | Own roles |
| `GET /projects/:id/members`, `PATCH, DELETE /projects/:id/members/:userId` | Members and their roles |
| `POST /projects/:id/invitations`, `POST /projects/:id/owner` | Invite, transfer ownership |
| `GET /projects/:id/pending-invites`, `PATCH, DELETE /pending-invites/:id` | Open invitations |
| `POST /invitations/resolve` | Turn invitations of the own address into memberships |
| `GET, POST /profiles`, `GET, PATCH /profiles/:id` | Names of users who share a project |
| `GET /tasks`, `PATCH /tasks/:id` | Task planner over all projects |
| `GET, POST /personal-tasks`, `PATCH, DELETE /personal-tasks/:id` | Tasks without a project |
| `POST /push-subscriptions`, `POST /push-subscriptions/delete` | Push registration of a browser |

## Live updates

`/api/v1/live` is a WebSocket (`server/live/`) with one connection per open project. The upgrade needs the session cookie and an `Origin` of the app. Messages are JSON text.

| From the client | Meaning |
|---|---|
| `{"type":"auth","projectId":"…"}` | First message |
| `{"type":"profile"}` | The own name or picture changed, read it again |
| `{"type":"ping"}` | Is the connection alive |

| From the server | Meaning |
|---|---|
| `{"type":"ready"}` | Session and access are checked, changes follow from now on |
| `{"type":"change","table":"…","event":"INSERT"\|"UPDATE","row":{…}}` | The current row of `projects`, `teams`, `lanes` or `tasks` |
| `{"type":"change","table":"…","event":"DELETE","id":"…"}` | A row of this project is gone |
| `{"type":"resync"}` | Load the project again: too many changes at once, or some may be missed |
| `{"type":"presence","users":[{"userId","displayName","email","avatarUrl"}]}` | Active users, one entry per user |
| `{"type":"pong"}` | Answer to `ping` |

| Close code | Meaning |
|---|---|
| 1001 | The server stops |
| 1008, 1009 | Invalid or too large message, or too many |
| 1011 | The server could not read the changes |
| 1013 | Too many connections of this user |
| 4001 | Not signed in, or the session has ended |
| 4003 | No access to the project, also after being removed |
| 4004 | The project was deleted |
| 4008 | No project in time |

A change is announced by a trigger with `pg_notify` (ids only). The server collects the changes of a project for 20 ms and reads them once per user, so a row changed several times arrives once, in its latest state. A row is never followed by an older state of it. Sessions are checked when one is ended and once a minute. The server listens on a connection of its own; after that was lost, everyone is told to `resync`.

The app reconnects after 1, 2, 4 … 30 s, each shortened by a random part, after a stop of the server within 1 to 5 s. It sends a `ping` every 25 s and gives up a connection that does not answer within 10 s. After 4003 and 4004 it tries again only when the user returns to the tab.

### Live limits

| Limit | Value |
|---|---|
| Message from a client | 20 kB, 100 per 10 s |
| First message | within 5 s |
| Connections | 20 per user, 1,000 in total, of which 100 without a project yet. Above 100, or when the total is full, the connection that has waited longest without one is dropped. The handshake gets 503 only if signed-in connections fill the total |
| Ping of the server | every 30 s; a connection that did not answer the last one is closed |
| Slow client | closed when 1 MB waits to be sent |
| Changes read at once | up to 100 rows; above that `resync`, after the changes have stopped for 300 ms (at most 3 s) |
| Database reads of all connections at the same time | 4 |
