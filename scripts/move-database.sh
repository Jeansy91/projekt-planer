#!/bin/sh
#
# Moves the database of docker-compose.self-hosted.yml from the supabase/postgres
# image of earlier releases to the official postgres image, by dump and restore.
#
# Usage, after taking the compose file of the new release:
#   sh scripts/move-database.sh
#
# The old volume db-data is only read: the old database runs on a copy of it. The
# new database goes to the volume postgres-data and is put in place only after it
# was compared with the old one. So the script can run again after any failure.
#
# Works on Linux, macOS and Git Bash. Like docker compose it reads COMPOSE_FILE
# and COMPOSE_PROJECT_NAME.
#
# MIGRATE_LEAVE_BEHIND=1   move even if the database holds things of your own
#                          that are not moved (the script lists them)
# MIGRATE_RESERVE_KB=...   free space to keep on top of the need (default 500000)

set -eu
# Git Bash would turn paths inside containers into Windows paths
export MSYS_NO_PATHCONV=1

OLD_IMAGE=supabase/postgres:17.12.0.002
NEW_DATA=/var/lib/postgresql/18/docker
STAGING=/var/lib/postgresql/18/migrating

cd "$(dirname "$0")/.."

# One run at a time: making a folder succeeds for one of them only
lock=.move-database.lock
if ! mkdir "$lock" 2>/dev/null; then
  name=${COMPOSE_PROJECT_NAME:-projekt-planer}
  cat >&2 <<EOF
Error: another run of this script is going on, or one was killed (the folder $lock
exists here). If none is running, remove what it left, the volumes hold a copy of
your database with its password hashes, and run again:
  docker rm -f $name-move-old $name-move-new
  docker volume rm ${name}_move-copy ${name}_move-work ${name}_move-config
  docker network rm $name-move
  rmdir $lock
EOF
  exit 1
fi
trap 'rmdir "$lock"' EXIT
trap 'exit 130' HUP INT TERM

step="checking the preconditions"
project=
new_image=
started=
in_place=
# How to call Compose in the hints: a bare `docker compose` would pick
# docker-compose.yml, the app without its backend
compose="docker compose"

trap finish EXIT

say() { printf '\n== %s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

remove_temporary() {
  [ -n "$project" ] || return 0
  docker rm -f -v "$project-move-old" "$project-move-new" >/dev/null 2>&1 || true
  docker network rm "$project-move" >/dev/null 2>&1 || true
  # They hold a copy of the database, password hashes included
  for volume in "${project}_move-copy" "${project}_move-config" "${project}_move-work"; do
    docker volume rm "$volume" >/dev/null 2>&1 || true
    if docker volume inspect "$volume" >/dev/null 2>&1; then
      printf 'Warning: the volume %s could not be removed. It holds data of your database,\nremove it with:  docker volume rm %s\n' \
        "$volume" "$volume" >&2
    fi
  done
}

finish() {
  status=$?
  # After a closed terminal writing fails; the cleanup has to run all the same
  set +e
  trap - EXIT HUP INT TERM
  # Only what this run started: another run of the script may be using the rest
  if [ -n "$started" ]; then remove_temporary; fi
  if [ "$status" != 0 ] && [ -n "$in_place" ]; then
    cat >&2 <<EOF

Your data is moved and compared, but the stack did not start completely. Nothing
is lost. Next step: look at  $compose logs  fix the cause and run
  $compose up -d
EOF
  elif [ "$status" != 0 ]; then
    cat >&2 <<EOF

The move stopped while $step. Your old database (volume db-data) is unchanged.
The stack may be stopped now.
Next step: fix what the error above says and run  sh scripts/move-database.sh  again.
To go back to the previous release instead, take its docker-compose.self-hosted.yml
and docker/ folder (git checkout <previous tag> -- docker-compose.self-hosted.yml docker),
set PROJEKT_PLANER_VERSION to it and run  docker compose -f docker-compose.self-hosted.yml up -d
EOF
  fi
  rmdir "$lock" 2>/dev/null || true
  exit "$status"
}

# ── Preconditions ──────────────────────────────────────────────
say "Checking the preconditions"

command -v docker >/dev/null 2>&1 || die "docker was not found."
docker info >/dev/null 2>&1 || die "Docker is not running, or you are not allowed to use it."
[ -f .env ] || die ".env not found in $(pwd). Run this in the folder of your installation: its .env has to be used."
if [ -z "${COMPOSE_FILE:-}" ] && ! grep -q '^COMPOSE_FILE=' .env; then
  COMPOSE_FILE=docker-compose.self-hosted.yml
  export COMPOSE_FILE
  compose="docker compose -f docker-compose.self-hosted.yml"
fi

# Holds the passwords: never print it
config=$(docker compose config) || die "docker compose cannot read the compose file."
project=$(printf '%s\n' "$config" | sed -n 's/^name: //p' | head -n 1)
[ -n "$project" ] || die "No project name in the compose file."
new_image=$(docker compose config --images | grep '^postgres:' | head -n 1)
[ -n "$new_image" ] \
  || die "The compose file does not use the official postgres image. Take the one of the new release first."

volume_name() {
  printf '%s\n' "$config" | awk -v key="  $1:" '
    /^volumes:/ { inside = 1; next }
    /^[^ ]/ { inside = 0 }
    inside && /^  [^ ]/ { found = ($0 == key) }
    inside && found && /^    name:/ { print $2; exit }'
}
old_volume=$(volume_name db-data)
new_volume=$(volume_name postgres-data)
[ -n "$old_volume" ] && [ -n "$new_volume" ] \
  || die "The compose file lacks the volumes db-data and postgres-data. Take the one of the new release first."
docker volume inspect "$old_volume" >/dev/null 2>&1 \
  || die "The volume $old_volume does not exist, there is no old database to move. If your installation uses another project name, set COMPOSE_PROJECT_NAME."

for container in "$project-move-old" "$project-move-new"; do
  if [ -n "$(docker ps -q --filter "name=^/$container\$")" ]; then
    die "Another run of this script seems to be going on, from another folder. If not, remove what it left and
run again:  docker rm -f $project-move-old $project-move-new
            docker volume rm ${project}_move-copy ${project}_move-work ${project}_move-config"
  fi
done

say "Getting the images"
for image in "$OLD_IMAGE" "$new_image"; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image" || die "Cannot pull $image."
done
# The app has to be there before anything stops
docker compose pull --quiet --ignore-pull-failures app >/dev/null 2>&1 || true
for image in $(docker compose config --images); do
  docker image inspect "$image" >/dev/null 2>&1 || die "The image $image is missing and cannot be pulled."
done

# Runs a shell command in a throw-away container of the new image
in_volume() {
  mount=$1
  shift
  docker run --rm --network none -v "$mount" --entrypoint sh "$new_image" -c "$*"
}

version=$(in_volume "$old_volume:/old:ro" 'cat /old/PG_VERSION 2>/dev/null || true')
[ -n "$version" ] || die "The volume $old_volume holds no database, there is nothing to move."
[ "$version" = 17 ] || die "The old database is Postgres $version; this script moves Postgres 17."
old_state=$(in_volume "$old_volume:/old:ro" 'cksum < /old/global/pg_control')
last_used=$(in_volume "$old_volume:/old:ro" "date -u -r /old/global/pg_control '+%Y-%m-%d %H:%M UTC'")

# The new volume has to be empty, apart from what an aborted run left
if docker volume inspect "$new_volume" >/dev/null 2>&1; then
  moved=$(in_volume "$new_volume:/var/lib/postgresql:ro" "cat $NEW_DATA/moved-from 2>/dev/null || true")
  if [ "$moved" = "$old_state" ]; then
    echo "This database has been moved already. Start the stack with  $compose up -d"
    exit 0
  fi
  other=$(in_volume "$new_volume:/var/lib/postgresql:ro" \
    "find /var/lib/postgresql -path $STAGING -prune -o ! -type d -print | head -n 1")
  [ -z "$other" ] || die "The volume $new_volume is not empty. It may hold a database with changes of its own.
If you are sure it can go: $compose down, then docker volume rm $new_volume"
fi

echo "The old database was last used on $last_used. What was entered anywhere else after"
echo "that, for example in the new release before its volume got lost, is not in it."

password=$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)
[ -n "$password" ] && [ "$password" != change-me ] || die "POSTGRES_PASSWORD in .env is empty or the placeholder."
unset password

# The copy of the old database, the dump and the new database
used=$(in_volume "$old_volume:/old:ro" 'du -sk /old | cut -f1')
# shellcheck disable=SC2016  # expands in the container
free=$(in_volume "$new_volume-probe:/probe" 'df -Pk /probe | tail -n 1 | awk "{ print \$4 }"')
docker volume rm "$new_volume-probe" >/dev/null 2>&1 || true
need=$((used * 3 + ${MIGRATE_RESERVE_KB:-500000}))
echo "Old database: $((used / 1024)) MB. Needed: $((need / 1024)) MB free. Free: $((free / 1024)) MB."
[ "$free" -ge "$need" ] || die "Not enough disk space for Docker."

# ── Stop everything that could write ───────────────────────────
step="stopping the stack"
say "Stopping the stack. It is down from now until the end of the move"
running=$(docker ps -q --filter "label=com.docker.compose.project=$project")
if [ -n "$running" ]; then
  # shellcheck disable=SC2086
  docker stop -t 60 $running >/dev/null
fi
[ -z "$(docker ps -q --filter "volume=$old_volume")" ] \
  || die "A container still uses $old_volume: $(docker ps --filter "volume=$old_volume" --format '{{.Names}}')"
# Stopping the old database wrote to its volume. The guard will compare with the
# state from now on
old_state=$(in_volume "$old_volume:/old:ro" 'cksum < /old/global/pg_control')

# ── The old database, on a copy ────────────────────────────────
step="copying the old database"
say "Copying the old database"
remove_temporary
started=1
for volume in move-copy move-config move-work; do
  docker volume create "${project}_$volume" >/dev/null
done
docker run --rm --network none -v "$old_volume:/from:ro" -v "${project}_move-copy:/to" --entrypoint sh "$new_image" \
  -c 'cp -a /from/. /to/'
if docker volume inspect "${project}_db-config" >/dev/null 2>&1; then
  docker run --rm --network none -v "${project}_db-config:/from:ro" -v "${project}_move-config:/to" --entrypoint sh \
    "$new_image" -c 'cp -a /from/. /to/'
fi
# Only root, as which the commands below run, needs it
in_volume "${project}_move-work:/work" 'chmod 700 /work'

step="starting the old database"
say "Starting the old database on the copy"
# Without published ports and without a way out
docker network create --internal "$project-move" >/dev/null
docker run -d --name "$project-move-old" --network "$project-move" \
  -v "${project}_move-copy:/var/lib/postgresql/data" -v "${project}_move-config:/etc/postgresql-custom" \
  -v "${project}_move-work:/work" "$OLD_IMAGE" \
  postgres -c config_file=/etc/postgresql/postgresql.conf -c log_min_messages=fatal -c cron.launch_active_jobs=off \
  >/dev/null

wait_for() {
  tries=0
  until docker exec "$1" pg_isready -q -h 127.0.0.1 2>/dev/null; do
    tries=$((tries + 1))
    [ -n "$(docker ps -q --filter "name=^/$1\$")" ] && [ "$tries" -lt 300 ] || {
      docker logs --tail 30 "$1" >&2 || true
      die "The container $1 did not come up."
    }
    sleep 1
  done
}
wait_for "$project-move-old"

old_sql() {
  docker exec -i "$project-move-old" psql -X -q -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -U supabase_admin -d postgres "$@"
}

step="looking for data that would be left behind"
# Only the schemas auth and public are moved. Anything else of your own has to be
# named before it is left behind
left=$(old_sql <<'SQL'
select 'table ' || schemaname || '.' || tablename from pg_tables
  where schemaname not in ('auth', 'public', 'storage', 'realtime', '_realtime', 'vault', 'pgsodium', 'supabase_functions',
    'supabase_migrations', 'net', 'cron', 'graphql', 'graphql_public', 'extensions', 'pgbouncer', '_analytics', '_supavisor')
    and schemaname !~ '^pg_' and schemaname <> 'information_schema';
select 'role ' || rolname from pg_roles
  where rolname !~ '^(pg_|pgsodium_|supabase_)'
    and rolname not in ('anon', 'authenticated', 'service_role', 'authenticator', 'postgres', 'pgbouncer', 'dashboard_user');
select format('select %L || count(*) from vault.secrets having count(*) > 0', 'secrets in the vault: ')
  where to_regclass('vault.secrets') is not null \gexec
select format('select %L || count(*) from cron.job having count(*) > 0', 'scheduled jobs (pg_cron): ')
  where to_regclass('cron.job') is not null \gexec
select 'large objects: ' || count(*) from pg_largeobject_metadata having count(*) > 0;
-- Settings of roles and databases, apart from those the former image came with
select 'setting of ' || coalesce('role ' || r.rolname, 'every role') || coalesce(' in ' || d.datname, '') || ': ' || c.setting
  from pg_db_role_setting s
  cross join lateral unnest(s.setconfig) as c(setting)
  left join pg_roles r on r.oid = s.setrole
  left join pg_database d on d.oid = s.setdatabase
  where coalesce(r.rolname, '') !~ '^supabase_'
    and c.setting !~ '^app\.settings\.'
    and coalesce(r.rolname, '') || ' ' || c.setting not in (
      'anon statement_timeout=3s', 'authenticated statement_timeout=8s', 'authenticator statement_timeout=8s',
      'authenticator lock_timeout=8s', 'authenticator session_preload_libraries=supautils, safeupdate',
      'postgres search_path="\$user", public, extensions');
-- Tables of your own in the schemas of the former image, told apart by the owner
select 'table ' || schemaname || '.' || tablename || ' of role ' || tableowner from pg_tables
  where schemaname in ('storage', 'realtime', '_realtime', 'vault', 'pgsodium', 'supabase_functions', 'net', 'cron',
    'graphql', 'graphql_public', 'extensions', 'pgbouncer', '_analytics', '_supavisor')
    and tableowner !~ '^(supabase_|pgsodium_)' and tableowner <> 'pgbouncer';
select format('select %L || bucket_id || %L || count(*) from storage.objects where bucket_id <> %L group by bucket_id',
    'files in the storage bucket ', ': ', 'avatars')
  where to_regclass('storage.objects') is not null \gexec
SQL
)
if [ -n "$left" ]; then
  printf 'Not moved:\n%s\n' "$left" >&2
  [ "${MIGRATE_LEAVE_BEHIND:-}" = 1 ] \
    || die "Your database holds things that Projekt-Planer does not use. Save what you need, then run again with MIGRATE_LEAVE_BEHIND=1."
fi

# ── The new database, in a staging folder of the new volume ────
step="setting up the new database"
say "Setting up the new database"
if docker volume inspect "$new_volume" >/dev/null 2>&1; then
  in_volume "$new_volume:/var/lib/postgresql" "rm -rf $STAGING"
fi
# The entrypoint of the image, without the guard in front of it
docker compose run -d --no-deps --name "$project-move-new" -e "PGDATA=$STAGING" \
  -v "${project}_move-work:/work" --entrypoint docker-entrypoint.sh db postgres -c log_min_messages=fatal >/dev/null
wait_for "$project-move-new"

# .env has to be the one of this installation: it becomes the password of the new
# database, and the app logs in with it
step="checking the password in .env"
docker network connect "$project-move" "$project-move-new"
docker exec "$project-move-new" sh -c \
  "PGPASSWORD=\"\$POSTGRES_PASSWORD\" psql -X -q -At -h $project-move-old -U authenticator -d postgres -c 'select 1'" \
  >/dev/null || die "POSTGRES_PASSWORD in .env is not the password of the old database. Use the .env of this installation."

new_sql() {
  docker exec -i "$project-move-new" psql -X -q -At -v ON_ERROR_STOP=1 -U db_admin -d postgres "$@"
}

step="dumping the old database"
say "Dumping the old database"
docker exec "$project-move-old" \
  pg_dump -h 127.0.0.1 -U supabase_admin -Fc -n auth -n public -f /work/database.dump postgres
# The former storage service: the app takes its pictures over at its start and
# needs to know which file is the current one
old_pictures=$(old_sql <<'SQL'
select format('select count(*) from public.profiles where avatar_url like %L', '%/storage/v1/object/public/avatars/%')
  where to_regclass('storage.objects') is not null
    and exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url') \gexec
SQL
)
if [ "${old_pictures:-0}" != 0 ]; then
  old_sql -c "\\copy (select bucket_id, name, version from storage.objects where bucket_id = 'avatars') to '/work/pictures.tsv'"
fi

step="restoring into the new database"
say "Restoring into the new database"
# Grants to a role of the former image would fail without it. Removed below
new_sql -c 'create role dashboard_user nologin'
# The tables of GoTrue belong to its role. It cannot log in: GoTrue is gone, the
# app takes the accounts over at its first start
new_sql -c 'create role supabase_auth_admin nologin noinherit'
# The schema auth comes from the dump, init.sql made one without accounts
new_sql -c 'drop schema auth cascade' -c 'create schema auth' \
  -c 'grant usage on schema auth to anon, authenticated, service_role, postgres' \
  -c 'grant usage, create on schema auth to supabase_auth_admin' \
  -c 'alter default privileges for role supabase_auth_admin in schema auth grant all on tables to postgres' \
  -c 'alter default privileges for role supabase_auth_admin in schema auth grant all on sequences to postgres' \
  -c 'alter default privileges for role supabase_auth_admin in schema auth grant all on functions to postgres'
# The schemas and their grants come from docker/db/init.sql
docker exec "$project-move-new" sh -c \
  "pg_restore -l /work/database.dump > /work/all && grep -Ev ' (SCHEMA|ACL - SCHEMA|COMMENT - SCHEMA|DEFAULT ACL) ' /work/all > /work/contents"
docker exec "$project-move-new" \
  pg_restore -U db_admin -d postgres -L /work/contents --exit-on-error --single-transaction /work/database.dump
new_sql -c 'drop owned by dashboard_user' -c 'drop role dashboard_user'
if [ "${old_pictures:-0}" != 0 ]; then
  new_sql <<'SQL'
create schema storage;
grant usage on schema storage to postgres;
create table storage.objects (bucket_id text, name text, version text);
grant select on storage.objects to postgres;
\copy storage.objects from '/work/pictures.tsv'
SQL
fi
new_sql -c 'analyze'

step="comparing the two databases"
say "Comparing the two databases"
# Written inside the containers: a pipe on the host would hide a failure of psql
docker exec -i "$project-move-old" sh -c \
  'psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U supabase_admin -d postgres > /work/old.txt' < docker/db/fingerprint.sql
docker exec "$project-move-new" sh -c \
  'psql -X -q -v ON_ERROR_STOP=1 -U db_admin -d postgres -f /projekt-planer/fingerprint.sql > /work/new.txt'
docker exec "$project-move-new" sh -c 'grep -q "^rows auth.users " /work/old.txt' \
  || die "The comparison found no accounts table in the old database."
docker exec "$project-move-new" diff /work/old.txt /work/new.txt \
  || die "The new database differs from the old one (lines starting with < are the old one)."
if [ "${old_pictures:-0}" != 0 ]; then
  pictures="select count(*) || ' ' || coalesce(md5(string_agg(concat_ws(' ', name, version), ',' order by name collate \"C\")), '-') from storage.objects where bucket_id = 'avatars'"
  [ "$(old_sql -c "$pictures")" = "$(new_sql -c "$pictures")" ] || die "The list of profile pictures differs."
fi
# Sorted text has to come out the same, so the locale has to
locale="select lower(replace(concat_ws(' ', datlocprovider::text, datlocale, datcollate, pg_encoding_to_char(encoding)), '-', ''))
  from pg_database where datname = 'postgres'"
old_locale=$(old_sql -c "$locale")
new_locale=$(new_sql -c "$locale")
[ -n "$old_locale" ] && [ "$old_locale" = "$new_locale" ] || die "The old database sorts text differently ($old_locale) than the new one ($new_locale)."
echo "Identical: $(docker exec "$project-move-new" sh -c 'grep -c . /work/new.txt') checks, among them:"
docker exec "$project-move-new" sh -c \
  "grep -E '^rows (auth\.(users|mfa_factors|sessions)|public\.(projects|tasks|personal_tasks)) ' /work/new.txt | cut -d' ' -f2,3 | sed 's/^/  /; s/\$/ rows/'"

# ── Put it in place ────────────────────────────────────────────
step="putting the new database in place"
say "Putting the new database in place"
printf '%s\n' "$old_state" | docker exec -i "$project-move-new" sh -c "cat > $STAGING/moved-from"
docker stop -t 60 "$project-move-new" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$project-move-new")" = 0 ] || die "The new database did not stop cleanly."
# One rename: the guard sees either no database or the complete one
in_volume "$new_volume:/var/lib/postgresql" \
  "{ [ ! -d $NEW_DATA ] || rmdir $NEW_DATA; } && mv $STAGING $NEW_DATA && sync"
remove_temporary
started=
in_place=1

step="starting the stack"
say "Starting the stack"
docker compose up -d --wait --wait-timeout 300 --remove-orphans

say "Done"
cat <<EOF
The database is in the volume $new_volume and the stack is running. Sign in and
look at your projects. The old volume $old_volume is unchanged; keep it until you
are sure, and keep in mind that it holds your data as of now.
EOF
