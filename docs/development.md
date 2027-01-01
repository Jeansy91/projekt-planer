# Development

## Requirements

- Node.js (the version used in CI is set in `.github/workflows/`)
- Docker, only for the backend

Yarn is checked into the repository (`.yarn/releases/`), so `corepack enable` is enough. Always use `yarn`, never `npm`.

## Without the backend

```bash
corepack enable
yarn install
yarn dev
```

The app runs on `http://localhost:5173` with local projects only (browser and file).

## With the backend

`yarn dev` runs against the self-hosted compose stack. Once:

```bash
cp .env.self-hosted.example .env
sh scripts/generate-supabase-secrets.sh
```

Set these values in `.env`:

```bash
PROJEKT_PLANER_URL=http://localhost:5173    # links in mails open the dev server
SUPABASE_PUBLIC_URL=http://localhost:8080   # the API of the stack
PROJEKT_PLANER_VERSION=dev                  # the image built from your checkout
ENABLE_EMAIL_AUTOCONFIRM=true               # no confirmation mail after sign-up
```

Then:

```bash
docker build -t ghcr.io/jeansy91/projekt-planer:dev .
docker compose -f docker-compose.self-hosted.yml up -d
echo "SUPABASE_PROJECT_URL=http://localhost:8080" > .env.local
echo "SUPABASE_PUBLISHABLE_KEY=$(sed -n 's/^ANON_KEY=//p' .env)" >> .env.local
yarn dev
```

A stack that you set up before the database moved to the official Postgres image refuses to start: remove it with `down -v` if its data does not matter, or [move it](deployment.md#upgrade-to-the-official-postgres-image). Changes in `docker/db/init.sql` reach only a new database (`down -v`).

Changes in `server/` and new migrations reach the stack when you build the image again and run `up -d`. `docker compose -f docker-compose.self-hosted.yml down -v` removes the stack and its data.

To read the mails, start a mail catcher in the network of the stack, set `SMTP_HOSTNAME=mailpit` and `SMTP_PORT=1025` in `.env`, run `up -d` again and open `http://localhost:8025`:

```bash
docker run -d --name mailpit --network projekt-planer_default -p 127.0.0.1:8025:8025 axllent/mailpit
```

Every `SUPABASE_*` variable in `.env` and `.env.local` ends up in the browser bundle (`envPrefix` in `vite.config.js`). Never put secrets under that prefix.

## Tests

| Command | What it runs |
|---|---|
| `yarn lint` | ESLint, warnings do not fail |
| `yarn test` | Unit tests (Vitest), files `src/**/*.test.js(x)`, `server/**/*.test.js` and `docker/**/*.test.js` |
| `yarn test:db` | Migrations, database tests and the tests of the data API (`server/**/*.dbtest.js`) against a throw-away local Postgres, set up with the roles of `docker/db/init.sql` |
| `yarn test:e2e` | Playwright project `local`: local projects, no backend needed |
| `yarn test:e2e:cloud` | Playwright project `cloud`: registration, login, sharing and live updates, needs the self-hosted stack |
| `yarn test:e2e:headed` | Like `test:e2e`, with a visible browser |

The E2E tests expect the dev server on `http://localhost:5173` (override with `BASE_URL`). Install the browser once with `yarn playwright install --with-deps chromium`.

For the cloud tests, set up the stack and `yarn dev` as described above, publish the database port and pass the settings to the tests:

```bash
docker compose -f docker-compose.self-hosted.yml -f e2e/compose.db-port.yml up -d
set -a; . ./.env.local; set +a
export SUPABASE_DB_URL="postgresql://postgres:$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)@127.0.0.1:54322/postgres"
yarn test:e2e:cloud
```

Each test registers fresh users with random addresses, so the tests do not depend on each other or on old data. CI runs the same tests against the built image, directly and through the dev server, see `.github/workflows/e2e.yml`.

### Conventions

- Test names follow `should_<expected behavior>_when_<condition>`, the body follows Arrange, Act, Assert.
- Local specs seed LocalStorage with `setupProject()` from `e2e/helpers.js`. Cloud specs use the helpers in `e2e/cloud/helpers.js`.
- No `waitForTimeout`: wait for elements or use `waitForFunction`.
- No conditional assertions, no commented-out code, no duplicate tests.
- Prefer copying a short setup into the test over deep `beforeEach` chains.
- Select elements by `data-testid`.

## Screenshots

`yarn screenshots` regenerates the screenshots in `public/screenshots/` (light and dark) with demo data. The dev server must be running.

## Project conventions

See [CONTRIBUTING.md](../CONTRIBUTING.md) for the code guidelines and the commit format, and [Architecture](architecture.md) for the structure.
