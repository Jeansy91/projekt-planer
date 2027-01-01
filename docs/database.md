# Database

The Postgres schema, Row Level Security, helper functions and the migration history. The tables `teams`, `lanes`, `project_members`, `pending_invites`, `user_settings` and `user_project_settings` are defined in the migrations as well; the tables below are the ones most code touches.

## Roles

`docker/db/init.sql` creates the roles and the schema `auth` on the first start of an empty database, and the app applies `database/migrations/`. The schema `auth` holds the functions the policies read (`auth.uid()` and the like) and tables that releases with GoTrue filled and older migrations refer to; on a new installation they stay empty. The accounts are in the schema `login`, which only `postgres` reaches.

| Role | Logs in | Purpose |
|---|---|---|
| `db_admin` | only inside the `db` container | Superuser, for backup and restore. Has no password |
| `postgres` | yes | Owns the database and the tables of `public` and `login`: migrations, login, account functions, reminders, your own queries. `bypassrls`, not a superuser |
| `authenticator` | yes | The app's login for requests, without rights of its own |
| `anon`, `authenticated` | no | What a request runs as, by the role of its session; `authenticator` can take these two only |
| `service_role` | no | Bypasses Row Level Security. No request runs as it; `postgres` can take it in psql |

`postgres` and `authenticator` use `POSTGRES_PASSWORD`. New tables and functions of `postgres` in `public` are granted to `anon`, `authenticated` and `service_role`: enable Row Level Security on every table, and revoke what only the server may use. The publication `supabase_realtime` exists because the first migration adds tables to it; nothing reads it.

## Schema Overview

The schema `login` holds `users`, `accounts` (password hashes), `sessions`, `two_factors`, `verifications`, `mail_tokens`, `used_codes` and `limits`, see `database/migrations/20270101000001_own_login.sql`.

### profiles

Auto-populated on registration via trigger from `login.users`.

| Column         | Type        | Default | Description                                         |
|----------------|-------------|---------|-----------------------------------------------------|
| `id`           | uuid        | –       | Primary key = `login.users.id`                      |
| `email`        | text        | –       | User's email address                                |
| `display_name` | text        | –       | Display name (from `user_metadata` or email prefix) |
| `avatar_url`   | text        | NULL    | Public URL to avatar image in `avatars` bucket      |
| `created_at`   | timestamptz | now()   | –                                                   |

### projects

| Column                       | Type            | Default           | Description                            |
|------------------------------|-----------------|-------------------|----------------------------------------|
| `id`                         | uuid            | gen_random_uuid() | Primary key                            |
| `title`                      | text            | 'Neues Projekt'   | Project title                          |
| `owner_id`                   | uuid → profiles | –                 | Owner (foreign key, CASCADE DELETE)    |
| `view_start_date`            | text            | NULL              | ISO start date of the calendar view    |
| `weeks_shown`                | int             | 12                | Number of visible weeks                |
| `density`                    | int             | 0                 | Density level (0–2)                    |
| `unassigned_group_collapsed` | boolean         | false             | Collapse state of the unassigned group |
| `created_at / updated_at`    | timestamptz     | now()             | Auto-update via trigger                |

### tasks

| Column                    | Type            | Default           | Description                     |
|---------------------------|-----------------|-------------------|---------------------------------|
| `id`                      | uuid            | gen_random_uuid() | Primary key                     |
| `project_id`              | uuid → projects | –                 | CASCADE DELETE                  |
| `title`                   | text            | –                 | Task title                      |
| `start_date`              | text            | –                 | ISO 8601 start timestamp        |
| `duration`                | int             | 2                 | Duration in weeks               |
| `color`                   | text            | 'blue'            | Color coding                    |
| `team_id`                 | uuid → teams    | NULL              | SET NULL on team delete         |
| `lane_id`                 | uuid → lanes    | NULL              | SET NULL on lane delete         |
| `notes`                   | text            | ''                | Free-text notes                 |
| `position`                | int             | 0                 | Order within team/lane          |
| `todos`                   | jsonb           | '[]'              | Array of `{id, title, status, dueDate}` |
| `due_date`                | date            | NULL              | Explicit deadline               |
| `done`                    | boolean         | false             | Completion of a task without todos |
| `milestone`               | boolean         | false             | Marks a point; lasts one week   |
| `depends_on`              | jsonb           | '[]'              | Ids of the predecessor tasks    |
| `created_at / updated_at` | timestamptz     | now()             | Auto-update via trigger         |

### personal_tasks

Tasks outside of any project.

| Column                    | Type            | Default           | Description                     |
|---------------------------|-----------------|-------------------|---------------------------------|
| `id`                      | uuid            | gen_random_uuid() | Primary key                     |
| `user_id`                 | uuid → profiles | auth.uid()        | Owner, CASCADE DELETE           |
| `title`                   | text            | –                 | Task title                      |
| `due_date`                | date            | NULL              | Deadline                        |
| `done`                    | boolean         | false             | Completion without todos        |
| `todos`                   | jsonb           | '[]'              | Same shape as `tasks.todos`     |
| `created_at / updated_at` | timestamptz     | now()             | Auto-update via trigger         |

### push_subscriptions

One row per browser that receives push reminders. Written through `save_push_subscription()` only.

| Column         | Type            | Default           | Description                                          |
|----------------|-----------------|-------------------|------------------------------------------------------|
| `id`           | uuid            | gen_random_uuid() | Primary key                                          |
| `user_id`      | uuid → profiles | –                 | Owner, CASCADE DELETE                                |
| `endpoint`     | text (unique)   | –                 | URL at the push service                              |
| `p256dh`, `auth` | text          | –                 | Keys of the browser for message encryption           |
| `time_zone`    | text            | –                 | IANA name, `UTC` if unknown                          |
| `language`     | text            | –                 | `de` or `en`                                         |
| `session_id`   | uuid            | –                 | Login that registered the device (`auth.sessions.id`); no reminders once it has ended |
| `last_sent_on` | date            | NULL              | Local date of the last delivered or skipped reminder |
| `claimed_at`   | timestamptz     | NULL              | Lease of the run working on the device, 10 minutes   |
| `failures`     | int             | 0                 | Consecutive permanent delivery failures              |
| `created_at`   | timestamptz     | now()             | A user keeps at most 20 devices, the oldest go first |

### push_config

A single row with `vapid_keys` (JWK, generated on first use) and `trigger_secret`, which is no longer used. Only the service role and the database owner can read it.

### project_history

Audit log for task and team changes. Written by the client SDK with debouncing. Maximum 200 entries per project (trimmed by trigger).

| Column                | Type        | Description                                                |
|-----------------------|-------------|------------------------------------------------------------|
| `action`              | text        | created / updated / deleted / duplicated / moved / resized |
| `entity_type`         | text        | task, team, lane or project                                |
| `changes`             | jsonb       | Changed fields with from/to values                         |
| `user_id / user_name` | uuid / text | Author at time of change                                   |

## RLS Policies

| Table                                 | Operation                | Who May                               |
|---------------------------------------|--------------------------|---------------------------------------|
| profiles                              | SELECT                   | All authenticated users               |
| profiles                              | INSERT / UPDATE          | Own profile only (`auth.uid() = id`)  |
| projects                              | SELECT                   | Owner or project member               |
| projects                              | INSERT                   | Own owner only                        |
| projects                              | UPDATE                   | Owner or editor/admin member          |
| projects                              | DELETE                   | Owner only                            |
| teams / lanes / tasks                 | SELECT                   | Owner or any member of the project    |
| teams / lanes / tasks                 | ALL (write)              | Owner or editor/admin member          |
| project_history                       | SELECT / INSERT / DELETE | Owner or editor/admin member          |
| user_settings / user_project_settings | ALL                      | Own settings only                     |
| personal_tasks                        | ALL                      | Owner only                            |
| push_subscriptions                    | SELECT / DELETE          | Owner only (writes through the RPC)   |
| push_config                           | –                        | No user                               |

`profiles.avatar_url` holds the path of the profile picture, `/avatars/v1/<user id>/<file>`; the files are not in the database. The app takes over pictures of the former Supabase Storage from its table `storage.objects`; `scripts/move-database.sh` carries the needed columns into the new database if pictures are still to be taken over.

## Helper Functions & Triggers

| Function / Trigger                           | Type                      | Purpose                                           |
|----------------------------------------------|---------------------------|---------------------------------------------------|
| `is_project_member()`                        | SQL security definer      | Checks membership without RLS circular dependency |
| `is_project_editor()`                        | SQL security definer      | Checks editor/admin privileges                    |
| `get_project_owner()`                        | SQL security definer      | Returns owner_id without RLS circular dependency  |
| `handle_new_login_user()` / `on_login_user_created` | Trigger            | Auto-creates profile on registration              |
| `invite_member()`                            | PL/pgSQL security definer | Invites user or creates pending invite            |
| `update_member_role()`                       | PL/pgSQL security definer | Changes member role (owner/admin only)            |
| `transfer_ownership()`                       | PL/pgSQL security definer | Transfers project ownership                       |
| `trim_project_history()`                     | Trigger function          | Keeps max 200 history entries per project         |
| `save_push_subscription()`                   | PL/pgSQL security definer | Registers a browser, accepts known push services only |
| `claim_push_subscriptions()`                 | SQL security definer      | Server only: leases devices that are due and still signed in |
| `reminder_summary()`                         | SQL security definer      | Server only: first 3 items and counts for a reminder; same meaning as `src/utils/todoUtils.js` |

## Migration History

| File                                             | Date       | Contents                                                                                          |
|--------------------------------------------------|------------|---------------------------------------------------------------------------------------------------|
| `20260306000001_initial_schema.sql`              | 2026-03-06 | Creates all tables, enables RLS, helper functions, triggers, indexes, Realtime, invite_member RPC |
| `20260306000002_task_position.sql`               | 2026-03-06 | Adds `position` column to tasks; backfills by created_at                                          |
| `20260314000001_check_email_exists.sql`          | 2026-03-14 | `check_email_exists()` function; updates `handle_new_user()` for display_name from user_metadata  |
| `20260315000001_role_management.sql`             | 2026-03-15 | `update_member_role()`, `transfer_ownership()` RPCs; admin update policy for project_members      |
| `20260315000002_user_settings.sql`               | 2026-03-15 | Tables `user_project_settings` and `user_settings` with RLS and triggers                          |
| `20260316000001_avatar_and_account_deletion.sql` | 2026-03-16 | `avatar_url` column; avatars bucket and storage policies, only where Supabase Storage exists  |
| `20260316000002_enforce_mfa_aal2.sql`            | 2026-03-16 | `aal_check()` function; rebuilds all RLS policies with AAL2 check                                 |
| `20260316000003_remove_aal_from_rls.sql`         | 2026-03-16 | Removes AAL2 check from RLS (AAL2 enforced at client and function level)                     |
| `20260323000001_project_history.sql`             | 2026-03-23 | `project_history` table, indexes, RLS, history triggers, `trim_project_history()`                 |
| `20260323000002_drop_history_triggers.sql`       | 2026-03-23 | Removes DB triggers for history (client writes history with debouncing)                           |
| `20260324000001_history_delete_policy.sql`       | 2026-03-24 | Adds DELETE policy for `project_history` (for undo/redo sync)                                     |
| `20260408000001_history_project_entity_type.sql` | 2026-04-08 | Allows `project` as history entity type                                                            |
| `20260408000002_history_lane_entity_type.sql`    | 2026-04-08 | Allows `lane` as history entity type                                                               |
| `20261208000001_security_hardening.sql`          | 2026-12-08 | Tightens RLS policies and RPCs                                                                    |
| `20261223000001_task_planner.sql`                | 2026-12-23 | `todos`, `due_date`, `done` on tasks; table `personal_tasks` with owner-only RLS                  |
| `20261231000002_push_reminders.sql`              | 2026-12-31 | Tables `push_config` and `push_subscriptions`, RPCs for Web Push reminders                        |
| `20261231000003_milestones_dependencies.sql`     | 2026-12-31 | `milestone` and `depends_on` on tasks                                                             |
| `20261231000004_live_updates.sql`                | 2026-12-31 | `notify_live_change()` and triggers that announce changes on the channel `live_changes`, ids only |
| `20270101000001_own_login.sql`                   | 2027-01-01 | Schema `login`; the server moves the references from `auth` to it when it takes the accounts over |
| `20270101000002_email_change.sql`                | 2027-01-01 | A pending new address with its link in `login.mail_tokens`                                        |

## Migration Workflow

Add a file `database/migrations/<YYYYMMDDHHMMSS>_<descriptive-name>.sql`. Check it against a throw-away local Postgres with `yarn test:db`. The container applies it at start, so build the image again and run `up -d` (see [Development](development.md#with-the-backend)).

## Rollback

Migrations are forward-only. Never edit a migration that has been released. To roll back, create a new migration that reverses the changes:

    -- Example: roll back an added column
    ALTER TABLE public.tasks DROP COLUMN IF EXISTS labels;

Migrations applied by the container entrypoint are tracked in `public._migrations`:

    SELECT name, applied_at FROM public._migrations ORDER BY applied_at;
