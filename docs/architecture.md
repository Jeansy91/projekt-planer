# Architecture

Projekt-Planer is a single-page application built with React and Vite. Without configuration it works entirely in the browser. With the self-hosted stack it adds accounts, cloud projects and real-time collaboration. The official Postgres image holds the data. A small server in front of it serves the app, the [login](api.md#login), the [data API](api.md) and the live updates, stores the profile pictures, handles the operations that need more than the rights of the user and sends the push reminders.

## Layers

| Layer | Technology | Responsibility |
|---|---|---|
| UI | React, Tailwind CSS, Lucide icons, BlockNote | Rendering, state through hooks |
| Routing | react-router-dom | Landing page, dashboard, project view, settings |
| i18n | i18next, react-i18next | German and English, browser language detection |
| Local persistence | LocalStorage, File System Access API | Projects without an account |
| Login | `server/auth/`, Better Auth called in process | Email and password, cookie sessions, TOTP 2FA, mails ([ADR 0015](adr/0015-own-login.md)) |
| Database | Postgres 18 | Cloud projects, Row Level Security ([ADR 0014](adr/0014-official-postgres-image.md)) |
| Data API | Hono and pg in `server/api/` | Reads and writes of the Cloud data as the signed-in user ([ADR 0012](adr/0012-own-data-api.md)) |
| Live updates | `server/live/`, a WebSocket fed by `LISTEN`/`NOTIFY` | Changes and active users of the other collaborators ([ADR 0013](adr/0013-live-updates-in-the-server.md)) |
| Profile pictures | `server/avatars/`, a folder on a Docker volume | Upload, delete and public delivery below `/avatars/v1/` ([ADR 0011](adr/0011-profile-pictures-in-a-folder.md)) |
| Account functions | Hono in `server/` | Change email or password, delete account, MFA enrollment, invitations, push key |
| Hosting | Own Node server in Docker | Static files, SPA fallback, runtime config, API, reminders ([ADR 0009](adr/0009-own-server-replaces-nginx-and-kong.md), [ADR 0010](adr/0010-functions-and-reminders-in-the-server.md)) |

## Data flow

```mermaid
flowchart LR
  UI[React components] --> Store[useProjectStore]
  Store --> Local[LocalStorage / file]
  Store --> Sync[Cloud sync]
  Sync -->|/api/v1| Api[Data API]
  Api -->|as the user| DB[(Postgres)]
  DB -->|NOTIFY, ids only| Live[Live updates]
  Live -->|WebSocket /api/v1/live| Sync
  UI -->|privileged actions| Fn[Account functions]
  Fn --> DB
```

Local projects are written to LocalStorage or a file on every change. Cloud projects go through the cloud sync: changes are flushed to Postgres, and changes from other users arrive over the [live connection](api.md#live-updates). Echoes of a user's own writes are filtered out by fingerprint, see the [glossary](glossary.md) for the terms.

Concurrent edits to the same row follow last-writer-wins, see [ADR 0001](adr/0001-no-occ-on-concurrent-edits.md).

## Frontend structure

```
src/
  App.jsx                 Project view, composes the hooks and renders the layout
  AppRouter.jsx           Routes, auth state and cloud availability
  main.jsx                Entry point
  i18n.js                 i18next configuration
  components/             One component per file
    dialogs/              One dialog per file, re-exported from index.js
      auth/               Login, registration, MFA and password steps
      share/              Share dialog, member list and roles
    settings/             Settings page sections
  hooks/                  One concern per hook
    useProjectStore.js    Composes project state, view and the action hooks
    useProjectState.js    Project shape: id, title, teams, tasks
    useProjectView.js     Per-user view (visible range, collapsed groups)
    use*Actions.js        Task, team and lane actions
    useDragDrop.js        Drag intake: lifecycle, hover, source and target
    useUndoRedo.js        Undo and redo, persisted history
    useCloudSync.js       React binding of the cloud sync coordinator
    useRealtimeChannel.js Live updates and active users of the open project
  persistence/            LocalStorage and file system persistence
  data/                   Data access: data API, login, live connection, account functions, localStorage, IndexedDB
  utils/                  Pure functions, grouped by domain
    dragProjection.js     projectDrag(): next task state for a drag
    cloudSync*.js         Cloud sync coordinator, core logic and loaders
    historyCore.js        History entry schema
  locales/                de.json, en.json
```

Unit tests sit next to the code they test (`*.test.js`).

```
server/                   App server, a Yarn workspace with its own packages
  server.js, routes.js    Static files and which part of the server answers a path
  auth/                   Login: sessions, passwords, 2FA, mails, take-over from GoTrue
  api/                    Data API: session check, transaction per request, routes
  live/                   Live updates: WebSocket, listener, reads per subscriber, presence
  functions/              Routes under /functions/v1
  reminders/              Timer, delivery and Web Push
  avatars/                Profile pictures: routes, folder, take-over from Supabase Storage
  db.js, mail.js          Database and SMTP
```

## Backend

- **Login:** email and password with optional TOTP 2FA. A session exists only after the second factor; sensitive changes ask for the password again.
- **Database:** Row Level Security on every table. Helper functions (`is_project_member`, `is_project_editor`, `get_project_owner`) avoid circular policy dependencies. Details in [Database](database.md).
- **Live updates:** triggers on `projects`, `teams`, `lanes`, `tasks` and `project_members` announce each change; the server reads the row with the rights of each subscriber.
- **Profile pictures:** one file per user in a folder of the server, publicly readable; `profiles.avatar_url` holds its path. Only the server writes them, for the user of the session.
- **Account functions:** described in [Account functions](functions.md).

## Runtime configuration

The Docker image contains no environment-specific values. The server generates `env-config.js`, which only says whether there is a backend. See [Configuration](configuration.md).
