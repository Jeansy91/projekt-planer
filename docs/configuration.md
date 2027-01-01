# Configuration

All settings come from environment variables. [`.env.self-hosted.example`](../.env.self-hosted.example) is the template of the self-hosted stack, [`.env.example`](../.env.example) that of the app alone. Never commit `.env`, it is listed in `.gitignore`.

## Frontend

The app needs no settings of its own: it talks to the server it was loaded from. The server puts `CLOUD` into `env-config.js` when it has a database; without it the app runs with local projects only. The image contains no environment-specific values.

In development, two variables of `.env.local` or the shell switch the backend on: `VITE_CLOUD=true`, and `PROJEKT_PLANER_SERVER` for the address of the stack the dev server passes the API to (default `http://localhost:8080`). Vite puts every variable with the prefix `VITE_` into the browser bundle, so keep secrets out of it.

## Server

| Variable | Used for |
|---|---|
| `DATABASE_URL` | Pending migrations from `database/migrations/` at start (tracked in `public._migrations`), the login, the account functions and the reminders. Without it and `API_DATABASE_URL` the server only serves the app |
| `API_DATABASE_URL` | Connection of the [data API](api.md), logging in as `authenticator`; also used by the live updates. Required with `DATABASE_URL` |
| `AUTH_SECRET` | Protects the session cookies and encrypts the 2FA secrets, at least 32 characters. Never change it. Installations of releases with GoTrue set `JWT_SECRET` instead, which is used while `AUTH_SECRET` is empty |
| `PROJEKT_PLANER_URL` | Required with a database: the address the app is opened at. Requests of other origins are refused, and links in mails and reminders point to it ([The address of the app](deployment.md#the-address-of-the-app)) |
| `TRUSTED_PROXIES` | Reverse proxies whose `X-Forwarded-For` counts: addresses or ranges separated by commas, or `none`. Empty: the host and the networks the app container is attached to ([The address of the client](deployment.md#the-address-of-the-client)) |
| `DISABLE_SIGNUP` | `true`: no new accounts. Invitations then only add people who have one |
| `ENABLE_EMAIL_AUTOCONFIRM` | `true`: new accounts need no confirmation mail, and a changed address counts at once. For installations without mail: anyone can then take an address they do not own, with its invitations ([Known limits](security.md#authentication-flow)) |
| `SMTP_HOSTNAME`, `SMTP_FROM` | Mail server and sender of confirmation, reset, new-address and invitation mails, both required for them |
| `SMTP_PORT` | Default `465`, which uses TLS from the start |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Leave out for servers without authentication |
| `SMTP_SENDER_NAME` | Default `Projekt-Planer` |
| `AVATARS_DIR` | Folder for the profile pictures, `/avatars` in the compose file. Without it uploads are refused |
| `OLD_STORAGE_DIR` | Data of the former storage service, to take its pictures over at start. Only read |
| `PORT`, `WEB_ROOT` | Port and folder of the app, for tests. Default `80` and `public/` next to `server/` |

How long sessions and links last and the limits of sign-in are constants in `server/auth/settings.js`.

## Docker Compose

| Variable | Default | Description |
|---|---|---|
| `PROJEKT_PLANER_VERSION` | `latest` | Image tag of `ghcr.io/jeansy91/projekt-planer` |
| `PROJEKT_PLANER_PORT` | `8080` | Host port of the app |

`docker-compose.self-hosted.yml` reads its own set of variables, described in [`.env.self-hosted.example`](../.env.self-hosted.example) and in [Deployment](deployment.md#self-hosted). There, `AVATARS_DIR` names the folder on the host (default: the volume `avatars`).

## Playwright

| Variable | Default | Description |
|---|---|---|
| `BASE_URL` | `http://localhost:5173` | URL the E2E tests open |
| `CI` | – | When set, failed tests are retried twice instead of once |
| `E2E_DB_URL` | – | Used by the push reminder test, which talks to the database itself |
