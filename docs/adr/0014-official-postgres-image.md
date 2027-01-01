# The official Postgres image replaces supabase/postgres

The sixth step away from Supabase replaces its database image. The app uses nothing of what the image adds: no extension, none of its schemas. What it did depend on, a handful of roles, default privileges and the schema of Auth, is now written down in `docker/db/init.sql`, which also sets up the test database. `postgres` stays a role without superuser rights, as it was.

The version is 18: the data has to be dumped and restored anyway, so this saves a second move. Text is sorted with the same ICU locale as before (`en-US`).

The old data directory is not reused. The image of Supabase has its own extensions, preload libraries, settings and owners, so `scripts/move-database.sh` dumps the schemas `auth` and `public` and restores them into a new volume. It runs the old database on a copy, compares both and only then renames the finished data directory into place.

A new compose file without that move would start an empty app that looks as if all data were gone. The entrypoint of the `db` service therefore refuses to start while the old volume holds a database, unless the new one says it was moved from exactly that state: a checksum of the control file of the old cluster, which changes whenever the old database runs. It also catches going back, working on and upgrading again. For the same reason `init.sql` writes a file as its last step, and a data directory without it is refused: a first start that broke off would otherwise come up half set up the next time.

**Alternatives considered:**

- Keep `supabase/postgres`: a large image with much that is never used, and a setup that follows the releases and init scripts of Supabase.
- `pg_upgrade` or starting the new image on the old directory: needs the extensions and libraries of the old image in the new one, and changes the only copy of the data.
- Restoring in the entrypoint of the new container: needs both versions in one image, and an upgrade nobody started on purpose.
- A marker file that says "moved": it can be left over or missing. The checksum is compared with the old volume itself.

**Trade-off accepted:** an upgrade needs one manual step and a short downtime. Extensions that the image of Supabase had installed are not there any more, among them `safeupdate`, which refused an `UPDATE` or `DELETE` without `WHERE` from requests; the queries of the data API are our own and all name their rows.

**Revisit when:** Postgres 18 reaches the end of its support or a newer major version is needed; the move then needs a successor of the script.
