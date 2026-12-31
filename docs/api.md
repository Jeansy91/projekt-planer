# Data API

The app server (`server/api/`) reads and writes the Cloud data below `/api/v1`. It is made for the app: named resources with fixed SQL, no generic table or filter access. The app calls it through `src/data/api.js`.

## Access

Every request carries the access token of Supabase Auth: `Authorization: Bearer <token>`. No API key is needed. Only two routes work without a session: `GET /status` and `POST /email-exists`.

The server checks the token (HS256 with `JWT_SECRET`, `exp`, `nbf`, `iat`, role `authenticated`) and runs the request in one transaction as the database role `authenticated` with the claims of the token. **The Row Level Security policies decide what each query may see or change**, see [Security](security.md#data-api).

The former `/rest/v1/` answers 410 with `Clear-Site-Data: "cache"`.

## Formats

Rows have the columns and formats of the database, as JSON built by Postgres. Bodies are JSON objects; an unknown field is refused with 400. No answer is cut after a number of rows.

A write that the policies hide matches no row and is not an error. Where the app has to know, the answer lists the changed rows.

Errors are `{ "code": "...", "message": "..." }`. `code` is the SQLSTATE of the database, or `unauthorized`, `not_found`, `invalid_body`, `too_large`. Only messages that our own SQL functions raise are passed on; everything else is logged and answered generically.

| Status | Meaning |
|---|---|
| 400 | Invalid request, or a refusal of one of our SQL functions |
| 401 | No or no valid token |
| 403 | A policy refuses the new row |
| 404 | No such project or route |
| 409 | Duplicate or missing reference |
| 413 | Body over 10 MB (uploads and history 50 MB), or over 100,000 rows in one list |
| 503, 504 | Database not available, or a time limit (8 s per statement) |

## Routes

| Route | Purpose |
|---|---|
| `GET /status` | Is the database reachable |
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
