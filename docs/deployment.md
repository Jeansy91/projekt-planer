# Deployment

Every release publishes a Docker image to `ghcr.io/jeansy91/projekt-planer`. The image serves the app with its own small Node server and can prepare a Supabase project at start: apply migrations, deploy the Edge Functions and set their secrets.

## Image

The `Dockerfile` builds in two stages:

1. **Build** (`node` alpine image): `yarn install --immutable` and `yarn build`. The Supabase CLI binary comes from `node_modules` (the musl build pinned in `yarn.lock`), so the CLI in the image always matches the one used in development and CI.
2. **Runtime** (`node` alpine image): the built app, the server from `server/`, the migrations, the Edge Functions, the email templates (served under `/email-templates/` for self-hosted Supabase Auth), `psql`, `curl` and the Supabase CLI. `docker/entrypoint.sh` is the entrypoint.

Build it yourself with:

```bash
docker build -t projekt-planer .
```

## Start

With local projects only:

```bash
docker run -d -p 8080:80 ghcr.io/jeansy91/projekt-planer:latest
```

With a hosted Supabase project, preparing it at start:

```bash
docker run -d -p 8080:80 \
  -e SUPABASE_PROJECT_URL=https://<ref>.supabase.co \
  -e SUPABASE_PUBLISHABLE_KEY=<publishable-key> \
  -e DATABASE_URL=postgresql://... \
  -e SUPABASE_ACCESS_TOKEN=<access-token> \
  -e SUPABASE_PROJECT_REF=<ref> \
  -e PROJEKT_PLANER_URL=https://planner.example.com \
  -e SMTP_HOSTNAME=smtp.example.com \
  -e SMTP_PORT=465 \
  -e SMTP_USERNAME=<user> \
  -e SMTP_PASSWORD=<password> \
  -e SMTP_FROM=noreply@example.com \
  ghcr.io/jeansy91/projekt-planer:latest
```

All variables are described in [Configuration](configuration.md). Pin a version instead of `latest` (for example `ghcr.io/jeansy91/projekt-planer:<version>`); all versions are listed under [Releases](https://github.com/Jeansy91/projekt-planer/releases).

## Docker Compose

Two compose files cover the common setups: the app alone, or the app with its own Supabase.

### App only

`docker-compose.yml` in the repository root runs the app container. Use it with a hosted Supabase project, or without Supabase for local projects only:

```bash
cp .env.example .env    # fill in the Supabase values, or leave them empty
docker compose up -d
```

`PROJEKT_PLANER_VERSION` pins the image tag (default `latest`), `PROJEKT_PLANER_PORT` sets the host port (default `8080`).

### Self-hosted Supabase

`docker-compose.self-hosted.yml` runs Projekt-Planer with its own Supabase backend. It contains only the services the app uses:

| Service | Image | Purpose |
|---|---|---|
| `app` | `ghcr.io/jeansy91/projekt-planer` | The app and the Supabase API on one URL and port; applies the migrations and installs the Edge Functions on start |
| `db` | Supabase Postgres | Database |
| `auth` | GoTrue | Sign-up, login, MFA, mails |
| `rest` | PostgREST | Data API |
| `realtime` | Supabase Realtime | Live updates between collaborators |
| `storage` | Supabase Storage | Avatars, stored in a Docker volume |
| `functions` | Supabase Edge Runtime | The Projekt-Planer Edge Functions |

Studio, imgproxy, the connection pooler and the logging stack are left out. The database init scripts and the functions router come from the official Supabase Docker setup, see [`docker/supabase/README.md`](../docker/supabase/README.md).

Supabase names 4 GB of RAM as the minimum for its full stack; this one leaves out several services and needs less. Docker Compose 2.24 or later is required.

#### 1. Configure

```bash
git clone https://github.com/Jeansy91/projekt-planer.git
cd projekt-planer
cp .env.self-hosted.example .env
sh scripts/generate-supabase-secrets.sh
```

The script needs `openssl` (on Windows, run it in Git Bash) and writes a database password, the JWT secret, the anon and service role keys and the Realtime keys into `.env`. It refuses to overwrite existing secrets, because new ones lock you out of an existing database. The app refuses to start while the anon or service role key is still the placeholder `change-me`.

Then edit `.env`:

| Variable | Value |
|---|---|
| `PROJEKT_PLANER_URL` | Public URL of the app and its API, without a trailing slash, for example `https://planner.example.com` |
| `SMTP_*` | Your mail server; sign-up confirmation, password reset and invitations need it |

For a quick test on one machine, keep the default `http://localhost:8080`.

#### 2. Start

```bash
docker compose -f docker-compose.self-hosted.yml up -d
```

On the first start, Postgres initialises, Auth and Storage create their schemas, then the app applies the Projekt-Planer migrations and copies the Edge Functions into the edge runtime. The app is available once `docker compose -f docker-compose.self-hosted.yml ps` shows all services as healthy.

#### 3. Reverse proxy and TLS

In production the URL must be served over HTTPS. Put a reverse proxy (Caddy, Traefik, NGINX) in front of port `8080`, and bind the port to `127.0.0.1` if the proxy runs on the same host. The proxy must:

- pass WebSocket upgrades on `/realtime/v1/websocket`
- pass the `Host` header and set `X-Forwarded-Proto`
- allow request bodies of up to 50 MB, and responses that take up to 160 seconds below `/functions/v1/`

Caddy does this with `reverse_proxy 127.0.0.1:8080`. NGINX needs:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 160s;
    client_max_body_size 50m;
}
```

with `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block.

#### Upgrade from a setup with the Kong gateway

The app container now serves the Supabase API itself, and the `gateway` service is gone. Before you start the stack again:

1. Take the new compose file (`git pull`).
2. If `PROJEKT_PLANER_VERSION` in `.env` pins a version, set it to the release that contains this file or a newer one. An older image cannot serve the API.
3. Remove `SUPABASE_API_PORT` from `.env` and choose one of the two URL setups below.
4. Run `docker compose -f docker-compose.self-hosted.yml pull app`, then `docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans`.

URL setups:

- **One URL:** remove `SUPABASE_PUBLIC_URL` from `.env` and the API host from your reverse proxy. Profile pictures are stored with the address of the old API host and have to be uploaded again.
- **Keep the API host name:** leave `SUPABASE_PUBLIC_URL` in `.env` and point the API host name at the app port. If the browser reaches the API directly on port `8000`, without a reverse proxy, add `"8000:80"` to the `ports` of `app`.

Either way, links in mails sent before the upgrade use the old address. Requests that only Kong served, such as the S3 protocol of Storage or the OAuth and SSO endpoints of Auth, are no longer available.

#### Updates and backups

- Update the app: `docker compose -f docker-compose.self-hosted.yml pull app && docker compose -f docker-compose.self-hosted.yml up -d`. New migrations run on start.
- Dependabot proposes updates of the Supabase images. They are never merged automatically; compare `docker/supabase/` with the official setup before merging.
- Data lives in the Docker volumes `db-data` and `storage-data`. Back up the database with `docker compose -f docker-compose.self-hosted.yml exec db pg_dump -U postgres postgres > backup.sql`.

## Entrypoint

`docker/entrypoint.sh` runs these steps, each one only when its variables are set:

1. Apply pending migrations with `psql` (`DATABASE_URL`). Applied files are tracked in `public._migrations`.
2. Set the Supabase auth `site_url` (`PROJEKT_PLANER_URL`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`).
3. Copy the Edge Functions into the folder served by a self-hosted edge runtime (`FUNCTIONS_DIR`).
4. Set the Edge Function secrets and deploy all functions to a hosted project (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`).
5. Start the reminder trigger in the background (`DATABASE_URL` and `SUPABASE_INTERNAL_URL` or `SUPABASE_PROJECT_URL`).
6. Start the server (`server/index.js`).

## Push reminders

There is nothing to set up: the migration creates a trigger secret, the Edge Functions generate the VAPID keys on first use, and the container calls `send-reminders` one minute after its start and then every 15 minutes. It needs:

- `DATABASE_URL`, to read the trigger secret
- the app served over HTTPS (browsers allow push notifications only there, and on `localhost`)
- outgoing HTTPS access from the Edge Functions to the push services: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`

Only data stored in Supabase can be pushed. Failed calls show up in the container log as `[reminders] Warning`.

Without `DATABASE_URL` in the container, call the function from any other scheduler (cron, CI schedule) every 15 minutes. Read the secret once with `select trigger_secret from public.push_config;`, for example in the SQL editor of Supabase:

```bash
printf 'x-reminder-secret: %s\n' "$REMINDER_SECRET" |
  curl -sS -f -H @- -d '' https://<ref>.supabase.co/functions/v1/send-reminders
```

## Server

`server/` is a small Node server without dependencies:

- serves the built app and answers every unknown path with `index.html`, so React Router handles routes such as `/project/<id>`
- generates `/env-config.js` from `SUPABASE_PROJECT_URL` and `SUPABASE_PUBLISHABLE_KEY`
- answers `/healthz` with `ok`
- forwards the Supabase API paths if the five `*_UPSTREAM` variables are set, as in `docker-compose.self-hosted.yml`; see [Security](security.md#self-hosted-api)

It listens on port 80 only and runs as the user `node` once the port is bound. Terminate TLS in a reverse proxy in front of it (Traefik, Caddy, NGINX). It writes no access log.

## Production checklist

- `SUPABASE_PROJECT_URL` and `SUPABASE_PUBLISHABLE_KEY` set
- TLS terminated in a reverse proxy
- `PROJEKT_PLANER_URL` is the public URL, and the Supabase auth redirect URLs include it
- SMTP tested with an invitation to an unregistered address
- Edge Functions deployed (check the entrypoint log)
- No `[reminders] Warning` in the container log, if push reminders are used
- Email templates from `supabase/email-templates/` set in the Supabase dashboard (Auth, Emails); `docker-compose.self-hosted.yml` does this automatically
- The `service_role` key is never passed to the frontend
- AGPL-3.0: if you change the code and run it for others, link your modified source (the footer links to this repository by default, see `SOURCE_CODE_URL` in `src/utils/constants.js`)
