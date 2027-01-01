#!/bin/sh
# Entrypoint of the db service, in front of the one of the postgres image.
#
# Releases before this one kept the database in the volume db-data, written by the
# supabase/postgres image. The data does not move by itself: started on an empty
# volume, the app would come up without any accounts or projects. So as long as
# db-data holds a database, postgres only starts if scripts/move-database.sh has
# moved exactly that state of it.
set -eu

OLD=/old-db

refuse() {
  echo "" >&2
  echo "[projekt-planer] NOT STARTING THE DATABASE, to protect your data." >&2
  for line in "$@"; do echo "[projekt-planer] $line" >&2; done
  echo "[projekt-planer] See docs/deployment.md, \"Upgrade to the official Postgres image\"." >&2
  echo "" >&2
  exit 1
}

# When the old database was last used, for the person who has to decide
last_used() {
  date -u -r "$OLD/global/pg_control" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || echo "an unknown date"
}

if [ "${1:-}" = postgres ]; then
  old=
  if [ -f "$OLD/PG_VERSION" ]; then old=1; fi

  # init.sql writes this file as its last step
  if [ -f "$PGDATA/PG_VERSION" ] && [ ! -f "$PGDATA/initialised" ]; then
    refuse "The first start of this database broke off, it is only half set up and never ran." \
      "Remove the volume postgres-data (docker compose down, then docker volume rm)" \
      "and start again${old:+, with sh scripts/move-database.sh: your data is in db-data}."
  fi

  if [ -n "$old" ]; then
    if [ ! -f "$PGDATA/PG_VERSION" ]; then
      refuse "Your data is still in the old volume db-data and has to be moved first." \
        "The old database was last used on $(last_used)." \
        "If you have worked with the new release since then, the volume postgres-data" \
        "is gone and db-data is out of date: do not move it, restore your backup." \
        "Otherwise nothing is lost. Run this in the folder of docker-compose.self-hosted.yml:" \
        "    sh scripts/move-database.sh"
    fi
    # Two failed reads must not count as equal
    state=$(cksum 2>/dev/null < "$OLD/global/pg_control") || state=
    moved=$(cat "$PGDATA/moved-from" 2>/dev/null) || moved=
    if [ -z "$state" ] || [ -z "$moved" ] || [ "$state" != "$moved" ]; then
      refuse "The old volume db-data was used again after its data was moved (or the data" \
        "was never moved from it, or its state cannot be read). Changes made with the" \
        "old setup are not in the new database. The old database was last used on" \
        "$(last_used). Decide which of the two to keep:" \
        "    the old one: remove the volume postgres-data, then run sh scripts/move-database.sh" \
        "    the new one: remove the volume db-data"
    fi
  fi
fi

exec docker-entrypoint.sh "$@"
