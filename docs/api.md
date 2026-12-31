# Data API

The app server (`server/api/`) reads and writes the Cloud data below `/api/v1`. It is made for the app: named resources with fixed SQL, no generic table or filter access. The app calls it through `src/data/api.js`.

## Access

Every request carries the access token of Supabase Auth: `Authorization: Bearer <token>`. No API key is needed. Only two routes work without a session: `GET /status` and `POST /email-exists`.

The server checks the token (HS256 with `JWT_SECRET`, `exp`, `nbf`, `iat`, role `authenticated`) and runs the request in one transaction as the database role `authenticated` with the claims of the token. **The Row Level Security policies decide what each query may see or change**, see [Security](security.md#data-api).

The former `/rest/v1/` and `/realtime/v1/` answer 410 with `Clear-Site-Data: "cache"`.

## Formats

Rows have the columns and formats of the database, as JSON built by Postgres. Bodies are JSON objects; an unknown field is refused with 400. No answer is cut after a number of rows.

A write that the policies hide matches no row and is not an error. Where the app has to know, the answer lists the changed rows.

Errors are `{ "code": "...", "message": "..." }`. `code` is the SQLSTATE of the database, or `unauthorized`, `not_found`, `invalid_body`, `too_large`, `too_slow`, `busy`, `server_busy`. Only messages that our own SQL functions raise are passed on; everything else is answered generically. Only failures of the server (5xx) are logged.

| Status | Meaning |
|---|---|
| 400 | Invalid request, or a refusal of one of our SQL functions |
| 401 | No or no valid token |
| 403 | A policy refuses the new row |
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
| `POST /email-exists`: body | 10 kB, to arrive within 10 s |
| Requests without a session | 3 database connections of their own and 20 waiting; `/status` answers from one check that is at most 2 s old |
| Database connections for signed-in users | 10 |

A body is held until its transaction has ended. A request refused with `busy` or `server_busy` has not changed anything, and its body is read and dropped before the answer. The app sends it again after 1, 2, 4, 8, 16 and 32 s (`src/data/apiRequest.js`). It splits the history entries of very large actions into requests of up to 4 MB.

## Routes

| Route | Purpose |
|---|---|
| `GET /status` | Is the database reachable (shared check, see Limits) |
| `POST /email-exists` | Asked by the sign-in form |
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

`/api/v1/live` is a WebSocket (`server/live/`) with one connection per open project. Messages are JSON text.

| From the client | Meaning |
|---|---|
| `{"type":"auth","token":"…","projectId":"…"}` | First message |
| `{"type":"token","token":"…"}` | A renewed token of the same user |
| `{"type":"profile"}` | The own name or picture changed, read it again |
| `{"type":"ping"}` | Is the connection alive |

| From the server | Meaning |
|---|---|
| `{"type":"ready"}` | Token and access are checked, changes follow from now on |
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
| 4001 | Token missing, invalid or expired |
| 4003 | No access to the project, also after being removed |
| 4004 | The project was deleted |
| 4008 | No token in time |

A change is announced by a trigger with `pg_notify` (ids only). The server collects the changes of a project for 20 ms and reads them once per user, so a row changed several times arrives once, in its latest state. A row is never followed by an older state of it. A renewed token also has the access checked again. The server listens on a connection of its own; after that was lost, everyone is told to `resync`.

The app reconnects after 1, 2, 4 … 30 s, each shortened by a random part, after a stop of the server within 1 to 5 s. It sends a `ping` every 25 s and gives up a connection that does not answer within 10 s. After 4003 and 4004 it tries again only when the user returns to the tab.

### Live limits

| Limit | Value |
|---|---|
| Message from a client | 20 kB, 100 per 10 s |
| First message | within 5 s |
| Connections | 20 per user, 1,000 in total, of which 100 without a token yet. Above 100, or when the total is full, the connection that has waited longest without a token is dropped. The handshake gets 503 only if signed-in connections fill the total |
| Ping of the server | every 30 s; a connection that did not answer the last one is closed |
| Slow client | closed when 1 MB waits to be sent |
| Changes read at once | up to 100 rows; above that `resync`, after the changes have stopped for 300 ms (at most 3 s) |
| Database reads of all connections at the same time | 4 |
