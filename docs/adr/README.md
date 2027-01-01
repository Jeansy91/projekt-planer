# Architecture decisions

Short records of decisions that shape the code, with the alternatives that were considered and when to revisit them.

| Record | Decision |
|---|---|
| [0001](0001-no-occ-on-concurrent-edits.md) | No optimistic concurrency control on concurrent Task/Team/Lane edits |
| [0002](0002-view-is-per-user-not-in-project-blob.md) | View settings are per-user, not part of a Project |
| [0003](0003-action-hooks-stay-direct-no-intent-dispatcher.md) | Action hooks stay direct, no intent dispatcher |
| [0004](0004-todos-as-jsonb-on-the-task.md) | Todos are stored as JSONB on the Task |
| [0005](0005-start-dates-mean-a-calendar-monday.md) | A start date means a calendar Monday, not an instant |
| [0006](0006-undo-reverts-only-the-own-change.md) | Undo reverts only the own change of a step |
| [0007](0007-dependencies-on-the-successor.md) | Dependencies live on the successor; conflicts are shown, not resolved |
| [0008](0008-push-reminders-from-the-app-container.md) | Push reminders are triggered by the app container |
| [0009](0009-own-server-replaces-nginx-and-kong.md) | An own server in the app container replaces NGINX and Kong |
| [0010](0010-functions-and-reminders-in-the-server.md) | Account functions and reminders run in the app server; no hosted Supabase |
| [0011](0011-profile-pictures-in-a-folder.md) | Profile pictures are files in a folder of the app server, without Supabase Storage |
| [0012](0012-own-data-api.md) | The app server has its own data API; Row Level Security still decides |
| [0013](0013-live-updates-in-the-server.md) | Live updates and presence come from the app server, fed by LISTEN/NOTIFY; Realtime is gone |
| [0014](0014-official-postgres-image.md) | The database is the official Postgres image; existing data is moved by dump and restore |
| [0015](0015-own-login.md) | The app server has its own login on Better Auth; GoTrue and supabase-js are gone |
