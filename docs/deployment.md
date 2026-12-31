# Deployment

Every release publishes a Docker image to `ghcr.io/jeansy91/projekt-planer`. The image serves the app with its own small Node server. In the self-hosted stack it also applies the migrations, handles accounts and invitations, stores the profile pictures and sends the push reminders.

## Image

The `Dockerfile` has three stages:

1. **Build** (`node` alpine image): `yarn install --immutable` and `yarn build`.
2. **Server dependencies**: `yarn workspaces focus --production` installs only the packages of `server/`.
3. **Runtime** (`node` alpine image): the built app, `server/` with its packages, the migrations, the email templates (served under `/email-templates/` for Auth), `psql` and `curl`. `docker/entrypoint.sh` is the entrypoint.

Build it yourself with:

```bash
docker build -t projekt-planer .
```

## Start

With local projects only:

```bash
docker run -d -p 8080:80 ghcr.io/jeansy91/projekt-planer:latest
```

Accounts, sharing and live updates need the [self-hosted stack](#self-hosted-supabase). Pin a version instead of `latest` (for example `ghcr.io/jeansy91/projekt-planer:<version>`); all versions are listed under [Releases](https://github.com/Jeansy91/projekt-planer/releases).

## Docker Compose

Two compose files cover the common setups: the app alone, or the app with its backend.

### App only

`docker-compose.yml` in the repository root runs the app container for local projects only:

```bash
docker compose up -d
```

`PROJEKT_PLANER_VERSION` in `.env` pins the image tag (default `latest`), `PROJEKT_PLANER_PORT` sets the host port (default `8080`).

### Self-hosted Supabase

`docker-compose.self-hosted.yml` runs Projekt-Planer with its own Supabase backend. It contains only the services the app uses:

| Service | Image | Purpose |
|---|---|---|
| `app` | `ghcr.io/jeansy91/projekt-planer` | The app and its API on one URL and port, including the [data API](api.md) and the live updates; applies the migrations, runs the account functions, stores the profile pictures and sends the push reminders |
| `db` | Supabase Postgres | Database |
| `auth` | GoTrue | Sign-up, login, MFA, mails |

Studio, imgproxy, the connection pooler and the logging stack are left out. The database init scripts come from the official Supabase Docker setup, see [`docker/supabase/README.md`](../docker/supabase/README.md).

Supabase names 4 GB of RAM as the minimum for its full stack; this one leaves out several services and needs less. Docker Compose 2.24 or later is required.

#### 1. Configure

```bash
git clone https://github.com/Jeansy91/projekt-planer.git
cd projekt-planer
cp .env.self-hosted.example .env
sh scripts/generate-supabase-secrets.sh
```

The script needs `openssl` (on Windows, run it in Git Bash) and writes a database password, the JWT secret and the anon and service role keys into `.env`. It refuses to overwrite existing secrets, because new ones lock you out of an existing database. The app refuses to start while the anon key, the service role key or the JWT secret is still the placeholder `change-me`, or while the secret is shorter than 32 characters.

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

On the first start, Postgres initialises, Auth creates its schema, then the app applies the Projekt-Planer migrations. The app is available once `docker compose -f docker-compose.self-hosted.yml ps` shows all services as healthy.

#### 3. Reverse proxy and TLS

In production the URL must be served over HTTPS. Put a reverse proxy (Caddy, Traefik, NGINX) in front of port `8080`, and bind the port to `127.0.0.1` if the proxy runs on the same host. The proxy must:

- pass WebSocket upgrades on `/api/v1/live`, and keep such a connection open while it is idle for up to a minute
- pass the `Host` header and set `X-Forwarded-Proto`
- allow request bodies of up to 50 MB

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
    client_max_body_size 50m;
}
```

with `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block.

#### Upgrade to the own live updates (without Realtime)

The app server now sends the changes of others itself and the `realtime` service is gone. A migration adds triggers to the database; no data changes.

1. Back up the database (see below).
2. Take the new compose file (`git pull`), and set `PROJEKT_PLANER_VERSION` to the release that contains it, or newer, if it pins a version.
3. If your reverse proxy passes WebSocket upgrades only on certain paths, add `/api/v1/live`.
4. Run `docker compose -f docker-compose.self-hosted.yml pull app`, then `docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans`. This also creates the database container anew, so expect a short interruption.
5. Ask users to reload open tabs.

Take both together: the older image does not start with the new file (`Missing REALTIME_UPSTREAM`). The new image also runs with the older file, the `realtime` container then has nothing to do.

A tab that was opened before the upgrade is refused at `/realtime/v1` with 410. It keeps working and saving, but it loses the live connection and loads the whole project again every few seconds until it is reloaded.

`SECRET_KEY_BASE` and `REALTIME_DB_ENC_KEY` in `.env` are no longer read. The schemas `realtime` and `_realtime` and the publication `supabase_realtime` stay in the database and do no harm. The replication slots of Realtime are temporary and end with its connection, so none is left behind to hold back the write-ahead log. To check, this lists no slot:

```bash
docker compose -f docker-compose.self-hosted.yml exec -T db psql -U postgres -c 'select slot_name, temporary, active from pg_replication_slots'
```

#### Upgrade to the own data API (without PostgREST)

The app now reads and writes the data itself and the `rest` service is gone. The database does not change. Image and compose file belong together:

1. Back up the database (see below).
2. Ask users to let the app finish saving and to close it.
3. Take the new compose file (`git pull`), and set `PROJEKT_PLANER_VERSION` to the release that contains it, or newer, if it pins a version.
4. Run `docker compose -f docker-compose.self-hosted.yml pull app`, then `docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans`.

The new compose file passes `API_DATABASE_URL` and `JWT_SECRET` to the app. With an older file the new image does not start and logs `Missing API_DATABASE_URL, JWT_SECRET`. `JWT_SECRET` needs at least 32 characters, as PostgREST did. A `REST_UPSTREAM` that is still set does no harm.

A browser tab that was opened before the upgrade still calls `/rest/v1` and gets 410, which also tells the browser to drop its HTTP cache, so that it does not load the old page again (over HTTPS or on `localhost`; elsewhere reload with Ctrl+F5). Within 30 seconds it shows the cloud as unavailable and locks the project; changes it could not send show "not saved". Reload the page. Changes made in such a tab after the server was replaced are lost by the reload, so copy them by hand first.

This also works from earlier versions; follow their steps below as well. Other clients of `/rest/v1` have to stop using it.

#### Upgrade to profile pictures without Supabase Storage

The app now keeps the profile pictures itself and the `storage` service is gone. This also works directly from v4.

1. Back up the database (see below).
2. Take the new compose file (`git pull`), and set `PROJEKT_PLANER_VERSION` to the release that contains it, or newer, if it pins a version.
3. Run `docker compose -f docker-compose.self-hosted.yml pull app`, then `docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans`.

At start the app copies the pictures from the old volume `storage-data`, which it mounts read-only, and logs `[avatars] taken over: {"imported":…,"failed":…}`. A picture that fails is logged with the user id and tried again at the next start; that user sees their initials until they upload a new one. Pictures may now be up to 10 MB (before 50 MB).

With an older compose file the new image starts, but shows no pictures and refuses uploads until you take the new file. Nothing is lost.

The old volume can be emptied once the pictures show and the log names no failures. The compose file still mounts it, so remove it while the stack is down; an empty one is created again:

```bash
docker compose -f docker-compose.self-hosted.yml down
docker volume rm projekt-planer_storage-data
docker compose -f docker-compose.self-hosted.yml up -d
```

#### Upgrade from v4 to v5

v5 moves the Edge Functions and the reminders into the app container. The `functions` service is gone. The database and the files stay as they are.

1. Back up the database (see below).
2. Take the new compose file (`git pull`).
3. If `PROJEKT_PLANER_VERSION` in `.env` pins a version, set it to the v5 release.
4. Run:

```bash
docker compose -f docker-compose.self-hosted.yml pull app
docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans
```

The new compose file passes the mail settings to the app. With the old file a v5 image starts, but sends no invitation mails. `FUNCTIONS_MEMORY_LIMIT` in `.env` is no longer read. The two unused volumes can be removed with `docker volume rm projekt-planer_functions projekt-planer_deno-cache`.

**Hosted Supabase** is not supported any more. v5 does not deploy Edge Functions and there is no migration script that moves a hosted project to the self-hosted stack. To keep your project, pin the last v4 release, for example `ghcr.io/jeansy91/projekt-planer:4.9.0`. It receives no further fixes.

#### Upgrade from a setup with the Kong gateway

Setups from before 4.9 also have to do this, also when they skip v5.0. The app container serves the Supabase API itself, and the `gateway` service is gone. Before step 4 of the upgrade from v4, remove `SUPABASE_API_PORT` from `.env` and choose one of the two URL setups:

- **One URL:** remove `SUPABASE_PUBLIC_URL` from `.env` and the API host from your reverse proxy. Profile pictures are taken over whatever host they were uploaded under.
- **Keep the API host name:** leave `SUPABASE_PUBLIC_URL` in `.env` and point the API host name at the app port. If the browser reaches the API directly on port `8000`, without a reverse proxy, add `"8000:80"` to the `ports` of `app`.

Either way, links in mails sent before the upgrade use the old address. Requests that only Kong served, such as the S3 protocol of Storage or the OAuth and SSO endpoints of Auth, are no longer available.

#### Updates and backups

- Update the app: `docker compose -f docker-compose.self-hosted.yml pull app && docker compose -f docker-compose.self-hosted.yml up -d`. New migrations run on start.
- Dependabot proposes updates of the Supabase images. They are never merged automatically; compare `docker/supabase/` with the official setup before merging.
- Data lives in the volume `db-data` and in the folder of the profile pictures (volume `avatars`, or `AVATARS_DIR`). Back up both:

```bash
docker compose -f docker-compose.self-hosted.yml exec -T db pg_dump -U postgres postgres > backup.sql
docker compose -f docker-compose.self-hosted.yml exec -T app tar -C /avatars -cf - . > avatars.tar
```

- Restore the pictures with `docker compose -f docker-compose.self-hosted.yml exec -T app tar -C /avatars -xf - < avatars.tar`.
- A folder in `AVATARS_DIR` should hold nothing else: the container gives its content to the user `node` at start.

## Container start

`docker/entrypoint.sh` applies pending migrations with `psql` if `DATABASE_URL` is set (applied files are tracked in `public._migrations`) and then starts the server (`server/index.js`).

## Push reminders

There is nothing to set up: the server generates the VAPID keys on first use and looks for due reminders one minute after its start and then every 15 minutes. It needs:

- the app served over HTTPS (browsers allow push notifications only there, and on `localhost`)
- outgoing HTTPS access from the app container to the push services: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`

Only data stored in the database can be pushed. A run that sent or failed something writes a `[reminders]` line with the counts to the container log.

## Server

`server/` is a small Node server:

- serves the built app and answers every unknown path with `index.html`, so React Router handles routes such as `/project/<id>`
- generates `/env-config.js` from `SUPABASE_PROJECT_URL` and `SUPABASE_PUBLISHABLE_KEY`
- answers `/healthz` with `ok`
- if both `*_UPSTREAM` variables are set, as in `docker-compose.self-hosted.yml`: forwards the Supabase API paths ([Security](security.md#self-hosted-api)), serves the [data API](api.md), answers the [account functions](functions.md), stores the [profile pictures](functions.md#profile-pictures) and sends the reminders

It listens on port 80 only and runs as the user `node` once the port is bound. Terminate TLS in a reverse proxy in front of it (Traefik, Caddy, NGINX). It writes no access log.

## Production checklist

- Secrets generated, `.env` not readable by others
- TLS terminated in a reverse proxy
- `PROJEKT_PLANER_URL` is the public URL
- SMTP tested with an invitation to an unregistered address
- Database and profile pictures backed up
- No `[reminders]` or `[server]` errors in the app log
- AGPL-3.0: if you change the code and run it for others, link your modified source (the footer links to this repository by default, see `SOURCE_CODE_URL` in `src/utils/constants.js`)
