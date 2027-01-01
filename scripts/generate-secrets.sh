#!/bin/sh
#
# Writes fresh secrets for docker-compose.self-hosted.yml into .env.
#
# Usage: sh scripts/generate-secrets.sh
#
# On an installation that has secrets already it keeps them: a new
# POSTGRES_PASSWORD would lock the app out of its database, a new secret of the
# login would break the 2FA of every account.
#
# Requires openssl (on Windows: run it in Git Bash).

set -e

env_file=".env"

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required but not found." >&2
  exit 1
fi

if [ ! -f "$env_file" ]; then
  echo "Error: $env_file not found. Run: cp .env.self-hosted.example .env" >&2
  exit 1
fi

# The value of a variable, empty while it is missing or the placeholder
value() {
  sed -n "s/^$1=//p" "$env_file" | tail -n 1 | sed 's/^change-me$//'
}

# Replaces the line of a variable, or adds it
write() {
  if grep -q "^$1=" "$env_file"; then
    sed -i.bak -e "s|^$1=.*$|$1=$2|" "$env_file"
    rm -f "$env_file.bak"
  else
    printf '\n%s=%s\n' "$1" "$2" >> "$env_file"
  fi
}

written=
if [ -z "$(value POSTGRES_PASSWORD)" ]; then
  write POSTGRES_PASSWORD "$(openssl rand -hex 16)"
  written=1
fi
# Releases with GoTrue wrote JWT_SECRET, which stays in use
if [ -z "$(value AUTH_SECRET)" ] && [ -z "$(value JWT_SECRET)" ]; then
  write AUTH_SECRET "$(openssl rand -base64 30)"
  written=1
fi

if [ -n "$written" ]; then
  echo "Secrets written to $env_file. Keep this file: without it the 2FA of the accounts cannot be read."
else
  echo "$env_file already has its secrets, nothing changed."
fi
