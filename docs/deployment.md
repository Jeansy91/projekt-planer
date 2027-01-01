# Deployment

Every release publishes a Docker image to `ghcr.io/jeansy91/projekt-planer`. The image serves the app with its own small Node server. In the self-hosted stack it also applies the migrations, handles the login, accounts and invitations, stores the profile pictures and sends the push reminders.

## Image

The `Dockerfile` has three stages:

1. **Build** (`node` alpine image): `yarn install --immutable` and `yarn build`.
2. **Server dependencies**: `yarn workspaces focus --production` installs only the packages of `server/`.
3. **Runtime** (`node` alpine image): the built app, `server/` with its packages, the migrations, `psql` and `curl`. `docker/entrypoint.sh` is the entrypoint.

Build it yourself with:

```bash
docker build -t projekt-planer .
```

## Start

With local projects only:

```bash
docker run -d -p 8080:80 ghcr.io/jeansy91/projekt-planer:latest
```

Accounts, sharing and live updates need the [self-hosted stack](#self-hosted). Pin a version instead of `latest` (for example `ghcr.io/jeansy91/projekt-planer:<version>`); all versions are listed under [Releases](https://github.com/Jeansy91/projekt-planer/releases).

## Docker Compose

Two compose files cover the common setups: the app alone, or the app with its backend.

### App only

`docker-compose.yml` in the repository root runs the app container for local projects only:

```bash
docker compose up -d
```

`PROJEKT_PLANER_VERSION` in `.env` pins the image tag (default `latest`), `PROJEKT_PLANER_PORT` sets the host port (default `8080`).

### Self-hosted

`docker-compose.self-hosted.yml` runs Projekt-Planer with its database, two containers:

| Service | Image | Purpose |
|---|---|---|
| `app` | `ghcr.io/jeansy91/projekt-planer` | The app on one URL and port, with the login, the [data API](api.md) and the live updates; applies the migrations, runs the account functions, stores the profile pictures and sends the mails and push reminders |
| `db` | `postgres` (official image) | Database |

On the first start, `docker/db/init.sql` creates the database roles ([Database](database.md#roles)). Docker Compose 2.24 or later is required.

#### 1. Configure

```bash
git clone https://github.com/Jeansy91/projekt-planer.git
cd projekt-planer
cp .env.self-hosted.example .env
sh scripts/generate-secrets.sh
```

The script needs `openssl` (on Windows, run it in Git Bash) and writes a database password and `AUTH_SECRET` into `.env`. It keeps secrets that are there already. `AUTH_SECRET` protects the sessions and the secrets of 2FA: keep `.env` with your backups and never change it, or nobody with 2FA can sign in. The app refuses to start while the secret is the placeholder `change-me` or shorter than 32 characters.

Then edit `.env`:

| Variable | Value |
|---|---|
| `PROJEKT_PLANER_URL` | The address the app is opened at, exactly as the browser shows it, without a trailing slash, for example `https://planner.example.com`. See [The address of the app](#the-address-of-the-app) |
| `SMTP_*` | Your mail server; sign-up confirmation, password reset, a change of the email address and invitations need it |
| `ENABLE_EMAIL_AUTOCONFIRM` | Only without a mail server: `true` lets new accounts and changed addresses count without a confirmation. Anyone can then take an address they do not own, with its invitations |

For a quick test on one machine, keep the default `http://localhost:8080`.

#### 2. Start

```bash
docker compose -f docker-compose.self-hosted.yml up -d
```

On the first start, Postgres initialises, then the app applies the migrations. The app is available once `docker compose -f docker-compose.self-hosted.yml ps` shows both services as healthy.

#### 3. Reverse proxy and TLS

In production the URL must be served over HTTPS. Put a reverse proxy (Caddy, Traefik, NGINX) in front of port `8080`, and bind the port to `127.0.0.1` if the proxy runs on the same host. The proxy must:

- pass WebSocket upgrades on `/api/v1/live`, and keep such a connection open while it is idle for up to a minute
- pass the `Host` header (if it cannot, only the address in `PROJEKT_PLANER_URL` works)
- add the address of the client to `X-Forwarded-For`, see [The address of the client](#the-address-of-the-client)
- allow request bodies of up to 50 MB

Caddy does this with `reverse_proxy 127.0.0.1:8080`. NGINX needs:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 50m;
}
```

with `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block.

#### The address of the app

The login uses cookies, so the server only accepts changes and live connections from its own address. That is `PROJEKT_PLANER_URL`, and also the name a request was sent to (the `Host` header), so that a second name or the LAN address of an `http` installation works. Anything else is refused with "This address is not the one the server is set up for".

With an `https` address the cookies are `Secure`, and plain `http` is refused under every name: sign in over `https` only. With an `http` address the password and the session travel unencrypted.

On plain `http` under another name than `localhost`, browsers lack functions that parts of the app need (creating projects, teams and tasks), so use `https` also in a local network. This was so in earlier releases as well.

#### The address of the client

Sign-in attempts and the like are limited per client address, for IPv6 per `/64` network. By default, `X-Forwarded-For` counts only from loopback and from the networks the app container is directly attached to, which in the compose stack includes the host. Any other client counts by its own address, whatever it claims.

Measured with the compose stack on Linux (Docker 29, network `172.18.0.0/16`):

| Request comes | The app sees | Its `X-Forwarded-For` |
|---|---|---|
| from the host to `127.0.0.1:8080`, as from a proxy there | the gateway of the network, `172.18.0.1` | counts |
| from a proxy container in the same network | the address of that container | counts |
| from another machine to the host's address in the LAN | the address of that machine | ignored |
| from the host itself to its own LAN address | that address of the host | ignored |

So a reverse proxy on the same host has to connect to `127.0.0.1:8080`. Set `TRUSTED_PROXIES` in `.env` if the default does not fit:

| Your setup | `TRUSTED_PROXIES` |
|---|---|
| A proxy on the same host (to `127.0.0.1`) or a proxy container in the same network | leave empty |
| A proxy on another machine, or on the same host through its LAN address | the address of the proxy |
| Several proxies in a row | the addresses or ranges of all of them, separated by commas |
| No proxy | leave empty, or `none` |

The default trusts too much where Docker does not pass the address of the client on, so that every client appears as the gateway: rootless Docker, Docker Desktop, and IPv6 clients of a network without IPv6 (not measured). Clients could then send any address. Publish the port on `127.0.0.1` or IPv4 only, or set `TRUSTED_PROXIES`. The same holds with `network_mode: host`, where the whole LAN is an attached network.

If a proxy is not trusted or sends no `X-Forwarded-For`, all users share its address and its limits. A limit lifts by itself after its window, at most a quarter of an hour, but until then it holds up everybody.

#### Locked out

Wrong passwords are limited per client address for one minute. After 10 wrong 2FA codes an account is locked for 15 minutes; only somebody who knows the password can cause that. Both end by themselves.

If a password is forgotten and no mail arrives, or the authenticator is lost, an administrator of the server can help, inside the app container:

```bash
# A link to set a new password, valid once and for an hour
docker compose -f docker-compose.self-hosted.yml exec app node /app/server/auth/admin.js reset-link you@example.com
# Switch 2FA off and sign the account out everywhere
docker compose -f docker-compose.self-hosted.yml exec app node /app/server/auth/admin.js remove-2fa you@example.com
```

An account whose address the login refuses (the log line of the upgrade above) gets another one. Password, 2FA and projects stay, every device of the account is signed out:

```bash
# <old> is the address, or the user id the log names
docker compose -f docker-compose.self-hosted.yml exec app node /app/server/auth/admin.js change-address <old> new@example.com
```

Quote an address that your shell would read otherwise. The command refuses a new address that is in use or that the login would refuse too.

The reset link of an account with 2FA asks for a code as well, so remove 2FA first if the authenticator is lost. The same by SQL, if the app does not start:

```bash
docker compose -f docker-compose.self-hosted.yml exec -T db psql -U postgres -c "with gone as (delete from login.two_factors where user_id = (select id from login.users where email = 'you@example.com')) update login.users set two_factor_enabled = false where email = 'you@example.com'"
```

#### Upgrade to the own login (without GoTrue)

The app server now handles sign-up, sign-in, 2FA and mails itself, and the `auth` service (GoTrue) is gone. At its first start the app takes the accounts over: ids, addresses, passwords and 2FA. Projects and pictures are not touched.

**What your users notice**

- Everyone signs in once again, with the same password and the same authenticator.
- A tab that stayed open across the update cannot save. Within about half a minute it says that changes were not saved. Copy what you entered since the update by hand, then reload.
- Push reminders reach a device again once the app was opened and signed in on it.
- A session ends after 30 days without use, also its reminders.
- Changing the password and switching 2FA on sign out all other devices.
- The sign-in form asks for address and password at once; registration is a button of its own.
- A new account is confirmed with the link of the mail and the password chosen at sign-up.
- Links in mails sent before the update do not work any more: ask for a new one. Invitation links keep working.

**Steps**

1. Back up the database and the pictures ([Updates and backups](#updates-and-backups)) and keep your `.env`.
2. Take the new release (`git pull`) and set `PROJEKT_PLANER_VERSION` to it or newer if it pins a version. Image and compose file belong together: the new image does not start with the old file.
3. In `.env`:
   - Keep `JWT_SECRET`. It now protects the sessions and the 2FA secrets; never change it. It needs at least 32 characters.
   - Set `PROJEKT_PLANER_URL` to the address your users open, see [The address of the app](#the-address-of-the-app).
   - `ANON_KEY`, `SERVICE_ROLE_KEY`, `JWT_EXPIRY` and `SUPABASE_PUBLIC_URL` are not read any more. A separate host name for the API is gone: one address for everything.
4. A reverse proxy needs no route to `/auth/v1` or `/rest/v1` any more, see [Reverse proxy and TLS](#3-reverse-proxy-and-tls).
5. Start:

```bash
docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans
```

   Coming from the `supabase/postgres` image (v4 to v7), run `sh scripts/move-database.sh` instead ([below](#upgrade-to-the-official-postgres-image)); it starts the stack as well.

6. Check the log: `docker compose -f docker-compose.self-hosted.yml logs app` shows one line `[login] accounts taken over from GoTrue: … users, … passwords, … of … with 2FA`. The takeover is one transaction that compares what it wrote with the source. If it fails, nothing is changed, the app does not start and the log says why. Lines naming a user id are accounts that need attention: no usable address, or a 2FA secret that could not be read ([Locked out](#locked-out)).

Accounts that never confirmed their address get the mail again when they try to sign in. GoTrue allowed addresses with characters such as `#`, `/`, `!` or `{`, with which the login refuses to sign in. Such accounts are taken over unchanged, and the log names each one: `user <id> has an address the login refuses and cannot sign in until it is changed`. Give them another address with `admin.js change-address` ([Locked out](#locked-out)).

#### Going back

The tables of GoTrue stay in the database, as the way back: the schema `auth` still holds the TOTP secrets of that time **in plain text** and the bcrypt password hashes, also for accounts that have changed their password since. The request roles cannot read them, but they are in every backup. A later release removes these tables; until then, protect your database and backups accordingly.

To return to the previous release, if it already ran on the official Postgres image:

```bash
docker compose -f docker-compose.self-hosted.yml stop app
docker compose -f docker-compose.self-hosted.yml exec -T db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/back-to-gotrue.sql
git checkout <previous tag> -- docker-compose.self-hosted.yml docker
docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans
```

Set `PROJEKT_PLANER_VERSION` to the previous release before the last command. What happened to accounts since the update is lost: new accounts cannot sign in, and passwords, addresses and 2FA are as before. Data of projects stays. Keep the old variables in `.env` until you are sure.

If you came from the `supabase/postgres` image in the same step, use the way back of that move instead (below): it returns the state of the moment of the update.

#### Upgrade to the official Postgres image

The database now runs on the official `postgres` image (18) instead of `supabase/postgres` (17). The new one cannot use the old data directory, so the data has to be moved once, by dump and restore. `scripts/move-database.sh` does that. Accounts, passwords, two-factor setups, invitations, projects and pictures stay. Users sign in once again, see [Upgrade to the own login](#upgrade-to-the-own-login-without-gotrue), whose steps for `.env` apply as well.

**Do not just run `up -d` with the new compose file.** The database then refuses to start and names the script, so that you never get an empty app. This section also applies when you come directly from v4 or v5; the steps of the sections below that change `.env` or your reverse proxy still apply, their `up -d` is replaced by the script.

Before anything else, with your current setup still in place, check that the old database is where the new release looks for it:

```bash
docker volume ls --filter name=db-data
```

The list has to show `<project>_db-data`, where `<project>` is `projekt-planer` unless you start the stack with `-p` or `COMPOSE_PROJECT_NAME`; then set `COMPOSE_PROJECT_NAME` to that name for every command below. **If there is no such volume**, for example because you changed the compose file to keep the database in a folder of the host or in a volume of another name, do not upgrade like this: neither the script nor the database can see your data, and the new release would start empty.

1. Back up the database and the pictures with your current setup (see [Updates and backups](#updates-and-backups), with `-U postgres`), and keep your `.env`.
2. Make sure Docker has free disk space: three times the size of the old database volume plus 500 MB. The script checks this.
3. Take the new release (`git pull`), keep your `.env`, and set `PROJEKT_PLANER_VERSION` to this release or newer if it pins a version.
4. In the folder of `docker-compose.self-hosted.yml`, run (on Windows in Git Bash):

```bash
sh scripts/move-database.sh
```

The script reads `COMPOSE_FILE` and `COMPOSE_PROJECT_NAME` like Docker Compose does. It

- checks the preconditions and pulls the images while the app is still running,
- stops the stack, copies the old volume and runs the old database on the copy, without network access to the outside,
- dumps the schemas `auth` and `public` and restores them into the new volume `postgres-data`,
- compares row counts and a hash of every table, sequences, columns, constraints, indexes, triggers, policies, functions, grants and the sort order settings, and stops at the first difference,
- puts the new database in place and starts the stack.

The app is down from the stop of the stack until the end. With a database of a few hundred MB this took about half a minute on a test machine; a slow disk or a small server takes longer.

**If it stops with an error**, the old database is untouched and the message says what to do. Fix it and run the script again.

**If the script was killed** (a closed terminal, a reboot), it can leave its lock, the folder `.move-database.lock`, two containers, a network and the volumes `<project>_move-copy`, `<project>_move-work` and `<project>_move-config`. The volumes hold a copy of your database, password hashes included. The next run names them; to remove them by hand:

```bash
docker rm -f projekt-planer-move-old projekt-planer-move-new
docker volume rm projekt-planer_move-copy projekt-planer_move-work projekt-planer_move-config
docker network rm projekt-planer-move
rmdir .move-database.lock
```

**Things of your own.** Only what Projekt-Planer uses is moved. The script lists these and stops: tables in other schemas, or of a role of your own in the schemas of the former image, database roles, secrets in the vault, scheduled jobs, storage buckets, large objects and settings of roles or databases. Save what you need, then run it with `MIGRATE_LEAVE_BEHIND=1`. It cannot tell your work from that of the former image in every case, so check these yourself: anything created as a `supabase_*` role (for example in a Studio), functions, views and types outside `auth` and `public`, changed rights or passwords of existing roles, and files you edited in the volume `db-config`. None of them is carried over.

**Way back.** This is the way back of the move. The old volume `db-data` is only read, so the previous release still works with the data as of the move; changes made afterwards are not in it. Take the previous compose file and `docker/` folder, and set `PROJEKT_PLANER_VERSION` to the previous release:

```bash
git checkout <previous tag> -- docker-compose.self-hosted.yml docker
docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans
```

No volume of a run of the script may be left: `docker volume ls --filter name=_move-` lists nothing. Otherwise remove them as described above, they hold password hashes.

To upgrade again after that, remove the new volume first (`docker compose -f docker-compose.self-hosted.yml down`, then `docker volume rm projekt-planer_postgres-data`) and run the script again. If you forget it, the database refuses to start, because the old one has changed since the move.

**If the new volume `postgres-data` is lost** and `db-data` still exists, the database refuses to start and names the date the old database was last used. Do not run the script then if you have used the new release since that date: it would bring back the old state. Restore your latest backup instead, see [Updates and backups](#updates-and-backups).

**Delete the old volume** only when you have used the new release for a while and have a backup of it. Nothing does this for you:

```bash
docker compose -f docker-compose.self-hosted.yml down
docker volume rm projekt-planer_db-data projekt-planer_db-config
docker compose -f docker-compose.self-hosted.yml up -d
```

An empty `db-data` is created again, which the database ignores. Never use `down -v`: it deletes all volumes, including your data.

#### Upgrade to the own live updates (without Realtime)

The app server now sends the changes of others itself and the `realtime` service is gone. A migration adds triggers to the database; no data changes.

1. Back up the database (see below).
2. Take the new compose file (`git pull`), and set `PROJEKT_PLANER_VERSION` to the release that contains it, or newer, if it pins a version.
3. If your reverse proxy passes WebSocket upgrades only on certain paths, add `/api/v1/live`.
4. Run `docker compose -f docker-compose.self-hosted.yml pull app`, then `docker compose -f docker-compose.self-hosted.yml up -d --remove-orphans`. This also creates the database container anew, so expect a short interruption.
5. Ask users to reload open tabs.

Take both together: the older image does not start with the new file (`Missing REALTIME_UPSTREAM`). The new image also runs with the older file, the `realtime` container then has nothing to do.

A tab that was opened before the upgrade is refused at `/realtime/v1` with 410. It keeps working and saving, but it loses the live connection and loads the whole project again every few seconds until it is reloaded.

`SECRET_KEY_BASE` and `REALTIME_DB_ENC_KEY` in `.env` are no longer read. The schemas `realtime` and `_realtime` and the publication `supabase_realtime` stay in the database and do no harm (the [move to the official Postgres image](#upgrade-to-the-official-postgres-image) leaves the schemas behind). The replication slots of Realtime are temporary and end with its connection, so none is left behind to hold back the write-ahead log. To check, this lists no slot:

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

Setups from before 4.9 also have to do this, also when they skip v5.0. The app container serves the Supabase API itself, and the `gateway` service is gone. Before step 4 of the upgrade from v4, remove `SUPABASE_API_PORT` from `.env`:

- Remove `SUPABASE_PUBLIC_URL` from `.env` and the API host from your reverse proxy. Profile pictures are taken over whatever host they were uploaded under.
- A separate API host name is not possible any more, see [Upgrade to the own login](#upgrade-to-the-own-login-without-gotrue).

Either way, links in mails sent before the upgrade use the old address. Requests that only Kong served, such as the S3 protocol of Storage or the OAuth and SSO endpoints of Auth, are no longer available.

#### Updates and backups

- Update the app: `docker compose -f docker-compose.self-hosted.yml pull app && docker compose -f docker-compose.self-hosted.yml up -d`. New migrations run on start.
- Dependabot proposes updates of the Postgres image. They are never merged automatically. A new major version of Postgres needs the data to be moved again and will come with its own instructions.
- Data lives in the volume `postgres-data` and in the folder of the profile pictures (volume `avatars`, or `AVATARS_DIR`). Back up both, and keep a copy of `.env`: without its `AUTH_SECRET` (or `JWT_SECRET`) the 2FA secrets of a backup cannot be read.

```bash
docker compose -f docker-compose.self-hosted.yml exec -T db pg_dump -U db_admin -Fc postgres > backup.dump
docker compose -f docker-compose.self-hosted.yml exec -T app tar -C /avatars -cf - . > avatars.tar
```

- Restore the database. The backup goes into a new database first, which takes the place of the current one only if the whole backup could be read. On a new installation, start the database alone before this (`up -d --wait db`), which creates the roles. Keep the `&&`: each step only runs if the one before succeeded.

```bash
docker compose -f docker-compose.self-hosted.yml stop app
docker compose -f docker-compose.self-hosted.yml exec -T db dropdb -U db_admin --if-exists restored &&
docker compose -f docker-compose.self-hosted.yml exec -T db createdb -U db_admin -T template0 -O postgres restored &&
docker compose -f docker-compose.self-hosted.yml exec -T db pg_restore -U db_admin --exit-on-error --single-transaction -d restored < backup.dump &&
docker compose -f docker-compose.self-hosted.yml exec -T db dropdb -U db_admin --if-exists before_restore &&
docker compose -f docker-compose.self-hosted.yml exec -T db psql -U db_admin -d template1 -v ON_ERROR_STOP=1 --single-transaction -c 'alter database postgres rename to before_restore' -c 'alter database restored rename to postgres'
docker compose -f docker-compose.self-hosted.yml up -d
```

  If it fails, the current database stays as it was. After a successful restore the former one stays as `before_restore` until the next restore; remove it when you no longer need it with `docker compose -f docker-compose.self-hosted.yml exec -T db dropdb -U db_admin before_restore`.

- **A new installation while the old volume `db-data` still exists**, for example after `postgres-data` was lost: the database does not start, because it cannot know that your backup is newer. Keep a copy of the old volume, remove it, then restore as above:

```bash
docker compose -f docker-compose.self-hosted.yml down
docker run --rm -v projekt-planer_db-data:/from:ro -v "$PWD":/to postgres:18.7-trixie tar -C /from -czf /to/db-data-before-move.tar.gz .
docker volume rm projekt-planer_db-data
docker compose -f docker-compose.self-hosted.yml up -d --wait db
```

- **A backup from before the move** (made with `-U postgres` on the `supabase/postgres` image) cannot be restored into the new database; the restore above stops and changes nothing. You only need it if the old volume `db-data` is gone or damaged, otherwise [move that volume](#upgrade-to-the-official-postgres-image). To use it, restore it with the previous release and then move:

  1. Take the previous compose file and `docker/` folder and set `PROJEKT_PLANER_VERSION` (see the way back above).
  2. `docker compose -f docker-compose.self-hosted.yml down`, then remove the volumes `projekt-planer_db-data`, `projekt-planer_db-config` and `projekt-planer_postgres-data` as far as they exist. This deletes those databases: be sure the backup is the state you want.
  3. Start the old database alone, empty the schema of Auth that its image prepares, and load the backup:

```bash
docker compose -f docker-compose.self-hosted.yml up -d --wait db
docker compose -f docker-compose.self-hosted.yml exec -T db psql -h 127.0.0.1 -U supabase_admin -d postgres -c 'drop schema auth cascade'
docker compose -f docker-compose.self-hosted.yml exec -T db psql -h 127.0.0.1 -U supabase_admin -d postgres < backup.sql
docker compose -f docker-compose.self-hosted.yml up -d
```

  4. Errors saying that something in the schemas of the image `already exists` are expected. Check that you can sign in and see your projects, restore the pictures, then upgrade again.

- Restore the pictures with `docker compose -f docker-compose.self-hosted.yml exec -T app tar -C /avatars -xf - < avatars.tar`.
- A folder in `AVATARS_DIR` should hold nothing else: the container gives its content to the user `node` at start.

`db_admin` is the superuser of the database. It has no password and works only from inside the `db` container. The app and your own queries use `postgres`, which is not a superuser.

## Container start

`docker/entrypoint.sh` applies pending migrations with `psql` if `DATABASE_URL` is set (applied files are tracked in `public._migrations`) and then starts the server (`server/index.js`).

## Push reminders

There is nothing to set up: the server generates the VAPID keys on first use and looks for due reminders one minute after its start and then every 15 minutes. It needs:

- the app served over HTTPS (browsers allow push notifications only there, and on `localhost`)
- outgoing HTTPS access from the app container to the push services: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`

A device gets none once its session has ended: after sign-out, a change of the password, or 30 days without opening the app.

Only data stored in the database can be pushed. A run that sent or failed something writes a `[reminders]` line with the counts to the container log.

## Server

`server/` is a small Node server:

- serves the built app and answers every unknown path with `index.html`, so React Router handles routes such as `/project/<id>`
- generates `/env-config.js`, which tells the app whether it has a backend
- answers `/healthz` with `ok`
- if `DATABASE_URL` is set, as in `docker-compose.self-hosted.yml`: serves the [login](api.md#login) and the [data API](api.md), answers the [account functions](functions.md), stores the [profile pictures](functions.md#profile-pictures) and sends the reminders

It listens on port 80 only and runs as the user `node` once the port is bound. Terminate TLS in a reverse proxy in front of it (Traefik, Caddy, NGINX). It writes no access log.

## Production checklist

- Secrets generated, `.env` not readable by others and part of the backup
- TLS terminated in a reverse proxy
- `PROJEKT_PLANER_URL` is the address users open
- The limits see the real client addresses ([The address of the client](#the-address-of-the-client))
- SMTP tested with an invitation to an unregistered address
- Database and profile pictures backed up
- No `[reminders]` or `[server]` errors in the app log
- AGPL-3.0: if you change the code and run it for others, link your modified source (the footer links to this repository by default, see `SOURCE_CODE_URL` in `src/utils/constants.js`)
