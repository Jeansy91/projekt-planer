#!/bin/sh
# Runs DB migrations + security tests + data API tests against a throw-away local Postgres cluster.
# Env: PG_BIN (default: the newest version below /usr/lib/postgresql), SKIP_MIGRATIONS="name1.sql name2.sql" to omit migrations.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PG_BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1)}
[ -x "$PG_BIN/initdb" ] || { echo "No Postgres server found, install one or set PG_BIN" >&2; exit 1; }
PSQL=${PSQL:-psql}
TMP=$(mktemp -d)
PORT=$(( 20000 + $$ % 20000 ))

if [ "$(id -u)" = "0" ]; then
  RUN="su postgres -s /bin/sh -c"
  chown postgres "$TMP"
  chmod 755 "$ROOT" 2>/dev/null || true
else
  RUN="sh -c"
fi
pgrun() { $RUN "$1"; }

cleanup() {
  pgrun "$PG_BIN/pg_ctl -D '$TMP/data' -m immediate stop" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM

pgrun "$PG_BIN/initdb -D '$TMP/data' -U db_admin --auth=trust -E UTF8" >/dev/null
pgrun "$PG_BIN/pg_ctl -D '$TMP/data' -w -l '$TMP/log' -o \"-p $PORT -k $TMP -c listen_addresses=''\" start" >/dev/null \
  || { cat "$TMP/log"; exit 1; }

# files must be readable by the postgres user (psql runs as that user)
P="$PSQL -h $TMP -p $PORT -v ON_ERROR_STOP=1 -X -q"
# The users of the self-hosted stack: db_admin is the superuser, postgres, which
# applies the migrations, is not
ADMIN="$P -U db_admin"
# Once as on a fresh installation, without the Supabase storage service, and once
# as on an existing one that had it
status=0
for DB in app_test app_test_storage; do
  echo "#### $DB"
  pgrun "$ADMIN -d postgres -c 'create database $DB'"
  pgrun "POSTGRES_PASSWORD=test $ADMIN -d $DB -f '$ROOT/docker/db/init.sql'" >/dev/null
  # Earlier releases created this schema, with or without the storage service
  pgrun "$ADMIN -d $DB -c 'create schema storage authorization postgres; grant usage on schema storage to anon, authenticated, service_role'" >/dev/null
  if [ "$DB" = app_test_storage ]; then
    pgrun "$ADMIN -d $DB -f '$ROOT/supabase/tests/supabase_stub_storage.sql'" >/dev/null
  fi

  for f in "$ROOT"/supabase/migrations/*.sql; do
    case " ${SKIP_MIGRATIONS:-} " in *" $(basename "$f") "*) echo "skip $(basename "$f")"; continue;; esac
    pgrun "$P -U postgres -d $DB -f '$f'" >/dev/null || { echo "migration failed: $f" >&2; exit 1; }
  done
  echo "migrations applied"
  # As the server does at its start
  AUTH_SECRET=test-secret-of-32-characters-or-more \
    DATABASE_URL="postgresql://postgres@/$DB?host=$TMP&port=$PORT" node "$ROOT/server/auth/convert.js"
  # A fresh copy for the tests of the data API below
  if [ "$DB" = app_test ]; then
    pgrun "$ADMIN -d postgres -c 'create database app_test_api template app_test owner postgres'"
  fi

  for f in "$ROOT"/supabase/tests/*_test.sql; do
    echo "== $(basename "$f")"
    pgrun "$ADMIN -d $DB -f '$f'" 2>&1 || status=1
  done
done
echo "#### data API"
API_TEST_HOST=$TMP API_TEST_PORT=$PORT "$ROOT/node_modules/.bin/vitest" run --root "$ROOT" --config vitest.db.config.js || status=1
exit $status
