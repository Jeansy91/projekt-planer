# Troubleshooting

Symptoms, causes and fixes for migrations, auth, tests, builds, account functions and Docker.

## Migration Errors

| Symptom                                            | Cause                                                       | Fix                                                                                                                                                                                       |
|----------------------------------------------------|-------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `ERROR: relation "public.profiles" already exists` | Migration already applied; not all SQL uses `IF NOT EXISTS` | The Docker entrypoint prevents this via `public._migrations` tracking. Add the file name to that table if the migration was applied by hand. |
| `ERROR: syntax error at or near ...`               | Syntax error in the SQL migration file                      | Test with `yarn test:db`, fix the file, build the image again.                                                                                                                            |
| A new migration is not applied                     | The image was built before the file existed                 | Build the image again and run `up -d`.                                                                                                                                                     |
| Docker entrypoint skips migration                  | Migration already in `public._migrations`                   | Normal behavior. To re-run: `DELETE FROM public._migrations WHERE name = 'filename.sql';` and restart the container.                                                                      |
| `psql: error: connection to server ... failed`     | `DATABASE_URL` incorrect or database unreachable            | Check `DATABASE_URL` format: `postgresql://user:password@host:port/database`; verify network access.                                                                                      |

## Auth Errors

| Symptom                                             | Cause                                                                  | Fix                                                                                                                                                    |
|-----------------------------------------------------|------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------|
| `401 Unauthorized` on API requests                  | JWT missing, expired, or invalid                                       | Re-sign in; check JWT expiry (`JWT_EXPIRY`); ensure Supabase SDK is correctly initialized.                                                      |
| `403 Forbidden: MFA verification required`          | User has MFA enrolled but only AAL1 (no 2FA code entered)              | Expected behavior. User must enter TOTP code and start an AAL2 session.                                                                                |
| User sees empty project list after MFA verification | Known timing issue: The client still sends the AAL1 token after mfa.verify() | Reload the page. The Supabase SDK updates the token and RLS works correctly after reload. (Reason AAL2 check was removed from RLS.)                    |
| Email confirmation link does not work               | `PROJEKT_PLANER_URL` is not the URL the users open                     | Set it in `.env` and run `up -d`.                                                                                                                      |
| New user has no profile after registration          | Trigger `on_auth_user_created` not active or failed                    | Check with `docker compose -f docker-compose.self-hosted.yml exec db psql -U postgres -c "\d auth.users"` and the app log for failed migrations.          |

## E2E Test Errors

| Symptom                                        | Cause                                                                            | Fix                                                                                                                                              |
|------------------------------------------------|----------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------|
| `Error: connect ECONNREFUSED 127.0.0.1:5173`   | Dev server not running                                                           | Start `yarn dev` in a separate terminal and wait for the server to be ready.                                                                     |
| Tests fail due to stale localStorage data      | Previous test runs left data in browser localStorage                             | The `setupProject` helper should overwrite localStorage on setup. If not: clear browser cache manually or delete Playwright's profile directory. |
| `Timeout exceeded while waiting for element`   | UI element does not appear within 30 seconds                                     | Analyze test logs and screenshots in `test-results/`. Common causes: wrong selector, element behind modal, animation not yet complete.           |
| Tests fail in CI but not locally               | Timing differences between local and CI environment; missing system dependencies | Analyze Playwright traces in CI artifacts. Ensure `npx playwright install --with-deps` runs in CI.                                               |
| `browserType.launch: Executable doesn't exist` | Playwright browsers not installed                                                | Run `yarn playwright install --with-deps chromium`.                                                                                                       |

## Build Errors

| Symptom                                            | Cause                                                    | Fix                                                                                                 |
|----------------------------------------------------|----------------------------------------------------------|-----------------------------------------------------------------------------------------------------|
| `Cannot find module 'X'`                           | Dependency not installed                                 | Run `yarn install`; delete `node_modules` and reinstall if needed.                                  |
| Vite outputs `SUPABASE_PROJECT_URL is not defined` | `.env` file missing or variable name incorrect           | Create `.env` in the project root with `SUPABASE_PROJECT_URL=...`; restart the Vite dev server.     |
| Docker build fails at `yarn install`               | `yarn.lock` out of date or not in the build context      | Run `yarn install` locally and commit `yarn.lock`; check `.dockerignore`.                            |

## Account function errors

Errors of the functions are in the log of the app container (`docker compose -f docker-compose.self-hosted.yml logs app`), for example `invite-user error: ...`.

| Symptom | Cause | Fix |
|---|---|---|
| `500 Internal error` | A service or the database did not answer as expected | Read the app log and check `docker compose ps`. |
| `503 MFA check failed` | Auth not reachable | Check the `auth` service. |
| `Email service not configured` | `SMTP_HOSTNAME` or `SMTP_FROM` not set | Set them in `.env` and run `up -d`. After an upgrade, take the new compose file. |
| Uploading a picture does nothing, log says `AVATARS_DIR is not set` | The compose file is from an older version | Take the new compose file and run `up -d --remove-orphans`. |
| `[avatars] picture of user ... not taken over` | The old file is missing or damaged | Restore it in the old volume and restart, or let the user upload a new one. |
| Invitation fails after some seconds | The mail server does not answer | Check `SMTP_HOSTNAME`, `SMTP_PORT` and outgoing connections. |

## Docker Errors

| Symptom                                       | Cause                                                             | Fix                                                                                                                                                       |
|-----------------------------------------------|-------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Container starts but app shows blank page     | `window.__ENV` not correctly injected; `env-config.js` not loaded | Check container logs: `docker logs <container-id>`. Ensure `SUPABASE_PROJECT_URL` and `SUPABASE_PUBLISHABLE_KEY` are set as Docker environment variables. |
| App container stops with `is empty or still the placeholder 'change-me'` | `.env` still has the example secrets | Run `sh scripts/generate-supabase-secrets.sh` and restart. |
| API calls answer `502 Bad Gateway` (self-hosted) | The Supabase service behind the path is not running | Check `docker compose -f docker-compose.self-hosted.yml ps` and the `[server]` lines in the app log. |
| No live updates behind a reverse proxy | The proxy does not pass WebSocket upgrades | See [Reverse proxy and TLS](deployment.md#3-reverse-proxy-and-tls). |
| `db` restarts and logs `NOT STARTING THE DATABASE` | The volume `db-data` of an earlier release holds data that was not moved or was used again after the move, or the first start of a new database broke off | Read the message; see [Upgrade to the official Postgres image](deployment.md#upgrade-to-the-official-postgres-image). |
| `scripts/move-database.sh` stops | A precondition or a check failed; the old database is unchanged | The message names the cause and the next step. Run the script again afterwards. |
| App container stops with `DATABASE_URL is not set` | The upstreams are set without a database connection | Use the compose file of the repository. |
