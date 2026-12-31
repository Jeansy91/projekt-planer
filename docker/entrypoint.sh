#!/bin/sh
set -e

# Run pending Supabase migrations if DATABASE_URL is set
if [ -n "$DATABASE_URL" ]; then
  echo "[entrypoint] Running database migrations..."

  # Create tracking table
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c \
    "CREATE TABLE IF NOT EXISTS public._migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());" \
    >/dev/null

  # Apply each migration in order if not yet applied
  for f in /migrations/*.sql; do
    [ -f "$f" ] || continue
    name=$(basename "$f")
    applied=$(psql "$DATABASE_URL" -tAc "SELECT 1 FROM public._migrations WHERE name = '$name'" 2>/dev/null)
    if [ "$applied" != "1" ]; then
      echo "[entrypoint] Applying: $name"
      # One transaction: a failing statement aborts the container start (set -e)
      # and the migration is not marked as applied.
      psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction \
        -f "$f" \
        -c "INSERT INTO public._migrations (name) VALUES ('$name');"
    else
      echo "[entrypoint] Already applied: $name"
    fi
  done

  echo "[entrypoint] Migrations complete."
else
  echo "[entrypoint] No DATABASE_URL set, skipping migrations."
fi

# The server writes the profile pictures as the user node. A folder of the host,
# or one restored from a backup, can belong to someone else
if [ -n "$AVATARS_DIR" ]; then
  mkdir -p "$AVATARS_DIR"
  chown -R node:node "$AVATARS_DIR"
fi

# Serves the app and, in the self-hosted stack, the Supabase API (server/)
exec node /app/server/index.js
