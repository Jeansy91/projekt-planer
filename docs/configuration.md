# Configuration

All settings come from environment variables. [`.env.self-hosted.example`](../.env.self-hosted.example) is the template of the self-hosted stack, [`.env.example`](../.env.example) that of the app alone. Never commit `.env`, it is listed in `.gitignore`.

## Frontend

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_PROJECT_URL` | For cloud projects | API URL, in the self-hosted stack the URL of the app |
| `SUPABASE_PUBLISHABLE_KEY` | For cloud projects | Publishable (anon) key. Safe in the browser, access is controlled by Row Level Security |

Without these two values the app runs with local projects only.

In development, Vite reads them from `.env`, `.env.local` or the shell. Vite exposes every variable with the prefix `VITE_` or `SUPABASE_` to the browser (`envPrefix` in `vite.config.js`), so keep secrets out of the environment you run `yarn dev` or `yarn build` in.

In the Docker image, the server (`server/`) puts them into `env-config.js`. The image itself contains no environment-specific values.

## Server

| Variable | Used for |
|---|---|
| `DATABASE_URL` | Pending migrations from `supabase/migrations/` at start (tracked in `public._migrations`), the account functions and the reminders. Required with the upstreams |
| `PROJEKT_PLANER_URL` | Public URL of the app. Link target of invitation mails (takes precedence over the `Origin` header, which is used only if it is a plain http(s) origin) and contact in push requests, if it is an HTTPS URL |
| `SMTP_HOSTNAME`, `SMTP_FROM` | Mail server and sender of invitation mails, both required for them |
| `SMTP_PORT` | Default `465`, which uses TLS from the start |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Leave out for servers without authentication |
| `AVATARS_DIR` | Folder for the profile pictures, `/avatars` in the compose file. Without it uploads are refused |
| `OLD_STORAGE_DIR` | Data of the former storage service, to take its pictures over at start. Only read |

## Docker Compose

| Variable | Default | Description |
|---|---|---|
| `PROJEKT_PLANER_VERSION` | `latest` | Image tag of `ghcr.io/jeansy91/projekt-planer` |
| `PROJEKT_PLANER_PORT` | `8080` | Host port of the app |

The server also reads these variables, which `docker-compose.self-hosted.yml` sets. Set both upstreams or none; without them the server only serves the app.

| Variable | Effect |
|---|---|
| `AUTH_UPSTREAM`, `REALTIME_UPSTREAM` | `http://` address of the Supabase service that the server forwards to |
| `ANON_KEY`, `SERVICE_ROLE_KEY` | The API keys the server accepts. Required with the upstreams; `change-me` is refused |
| `API_DATABASE_URL` | Connection of the [data API](api.md), logging in as `authenticator`. Required with the upstreams |
| `JWT_SECRET` | Secret that signs the access tokens. Required with the upstreams, at least 32 characters |
| `PORT`, `WEB_ROOT` | Port and folder of the app, for tests. Default `80` and `public/` next to `server/` |

`docker-compose.self-hosted.yml` reads its own set of variables, described in [`.env.self-hosted.example`](../.env.self-hosted.example) and in [Deployment](deployment.md#self-hosted-supabase). There, `AVATARS_DIR` names the folder on the host (default: the volume `avatars`).

## Playwright

| Variable | Default | Description |
|---|---|---|
| `BASE_URL` | `http://localhost:5173` | URL the E2E tests open |
| `CI` | – | When set, failed tests are retried twice instead of once |
| `SUPABASE_PROJECT_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_DB_URL` | – | Used by the push reminder test, which talks to the API and the database itself |
