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

pgrun "$PG_BIN/initdb -D '$TMP/data' -U postgres --auth=trust -E UTF8" >/dev/null
pgrun "$PG_BIN/pg_ctl -D '$TMP/data' -w -l '$TMP/log' -o \"-p $PORT -k $TMP -c listen_addresses=''\" start" >/dev/null \
  || { cat "$TMP/log"; exit 1; }

# files must be readable by the postgres user (psql runs as that user)
P="$PSQL -h $TMP -p $PORT -U postgres -v ON_ERROR_STOP=1 -X -q"
# Once as on a fresh installation, without the Supabase storage service, and once
# as on an existing one that had it
status=0
for DB in app_test app_test_storage; do
  echo "#### $DB"
  pgrun "$P -d postgres -c 'create database $DB'"
  pgrun "$P -d $DB -f '$ROOT/supabase/tests/supabase_stub.sql'" >/dev/null
  if [ "$DB" = app_test_storage ]; then
    pgrun "$P -d $DB -f '$ROOT/supabase/tests/supabase_stub_storage.sql'" >/dev/null
  fi

  for f in "$ROOT"/supabase/migrations/*.sql; do
    case " ${SKIP_MIGRATIONS:-} " in *" $(basename "$f") "*) echo "skip $(basename "$f")"; continue;; esac
    pgrun "$P -d $DB -f '$f'" >/dev/null || { echo "migration failed: $f" >&2; exit 1; }
  done
  echo "migrations applied"
  # A fresh copy for the tests of the data API below
  if [ "$DB" = app_test ]; then
    pgrun "$P -d postgres -c 'create database app_test_api template app_test'"
  fi

  for f in "$ROOT"/supabase/tests/*_test.sql; do
    echo "== $(basename "$f")"
    pgrun "$P -d $DB -f '$f'" 2>&1 || status=1
  done
done
echo "#### data API"
API_TEST_HOST=$TMP API_TEST_PORT=$PORT "$ROOT/node_modules/.bin/vitest" run --root "$ROOT" --config vitest.db.config.js || status=1
exit $status
