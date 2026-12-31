# Supabase configuration for the self-hosted stack

These files are used by [`docker-compose.self-hosted.yml`](../../docker-compose.self-hosted.yml).
They come from the official [Supabase Docker setup](https://github.com/supabase/supabase/tree/master/docker),
commit `a522111d516e`, licensed under the [Apache License 2.0](https://github.com/supabase/supabase/blob/master/LICENSE).

| File | Purpose | Changes |
|---|---|---|
| `realtime-entrypoint.sh` | Generates the Erlang cookie for Realtime | none |
| `db/*.sql` | Database init: role passwords, JWT expiry, Realtime schema, webhooks | none |
| `functions/main/`, `functions/deno.jsonc` | Edge Runtime router that serves the Projekt-Planer functions | none |

The official setup puts the Kong API gateway in front of these services. Here the app container does that, see [`server/`](../../server) and [ADR 0009](../../docs/adr/0009-own-server-replaces-nginx-and-kong.md).

When updating the image versions in the compose file, compare these files with the
same version of the official setup.
