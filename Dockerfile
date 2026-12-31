# Build the React app and pick the Supabase CLI binary that yarn.lock pins
FROM node:26-alpine AS build
WORKDIR /app

COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn .yarn
COPY server/package.json server/
# Node 25+ does not bundle Corepack; use the checked-in Yarn release.
RUN node "$(sed -n 's/^yarnPath: *//p' .yarnrc.yml)" install --immutable
COPY . .
RUN node "$(sed -n 's/^yarnPath: *//p' .yarnrc.yml)" build \
    && cp node_modules/@supabase/cli-linux-*-musl/bin/supabase /usr/local/bin/supabase \
    && /usr/local/bin/supabase --version

# The packages server/ needs at runtime, without those of the app
FROM node:26-alpine AS server-deps
WORKDIR /app
COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn .yarn
COPY server/package.json server/
RUN node "$(sed -n 's/^yarnPath: *//p' .yarnrc.yml)" workspaces focus @projekt-planer/server --production

# Serve the app with server/ and run migrations on startup
FROM node:26-alpine
RUN apk add --no-cache postgresql-client curl
WORKDIR /app
COPY --from=build /usr/local/bin/supabase /usr/local/bin/supabase
COPY --from=build /app/dist public
COPY --from=server-deps /app/node_modules node_modules
COPY server server
COPY supabase/migrations /migrations/
# Served for self-hosted Supabase Auth (GOTRUE_MAILER_TEMPLATES_*)
COPY supabase/email-templates public/email-templates/
COPY --chmod=755 docker/entrypoint.sh /docker-entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/docker-entrypoint.sh"]
