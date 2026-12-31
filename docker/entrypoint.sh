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

# Update Supabase site_url if PROJEKT_PLANER_URL is set
if [ -n "$PROJEKT_PLANER_URL" ] && [ -n "$SUPABASE_ACCESS_TOKEN" ] && [ -n "$SUPABASE_PROJECT_REF" ]; then
  echo "[entrypoint] Setting Supabase site_url to $PROJEKT_PLANER_URL..."
  curl -s -X PATCH \
    "https://api.supabase.com/v1/projects/$SUPABASE_PROJECT_REF/config/auth" \
    -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"site_url\": \"$PROJEKT_PLANER_URL\"}" \
    > /dev/null 2>&1 \
    && echo "[entrypoint] site_url updated." \
    || echo "[entrypoint] Warning: Failed to update site_url"
fi

# Serves the app and, in the self-hosted stack, the Supabase API (server/)
exec node /app/server/index.js
