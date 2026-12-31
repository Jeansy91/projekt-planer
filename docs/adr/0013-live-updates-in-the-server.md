# The app server sends live updates, fed by LISTEN/NOTIFY

The fifth step away from Supabase removes Realtime. Triggers announce every change of a project with `pg_notify`, with ids only. The app server listens on one connection and serves a WebSocket at `/api/v1/live`, one per open project. It reads each announced row with the claims of each subscriber, so the policies of the database stay the only place where access is decided. Presence is derived from the open connections.

A notification is limited to 8000 bytes and is visible to whoever listens, which is why it carries no contents. Reading the row afterwards means that a client gets the latest state, not each state in between. The app keeps one entry per own write and drops the older ones when a later one comes back, so this is enough for it. Large changes and anything that may have been missed become one request to load the project again, which the app already could do.

**Alternatives considered:**

- Keep Realtime: one more container with its own secrets, schema and replication slots, and the client stays bound to the Supabase protocol.
- Logical replication read by the app server: every change including its contents, but it needs replication rights, a slot that fills the disk when nobody reads it, and its own filtering by access.
- Publish from the data API after a write: misses changes made by SQL functions, cascades and other services.
- Server-sent events: the client would have to send its renewed tokens in separate requests, and a browser limits the connections per host over HTTP/1.1.

The WebSocket protocol is left to the package `ws`, used only in `server/live/transport.js`.

**Trade-off accepted:** reconnecting, presence and backpressure are our code now. One server holds all connections; a second instance would hear the same notifications but not know the connections of the first for presence. The database does one read per user and batch.

**Revisit when:** the app runs more than one server instance, or projects have far more than a few dozen active users.
