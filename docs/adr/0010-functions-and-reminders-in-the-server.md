# Functions and reminders run in the app server

> Partly superseded by [ADR 0011](0011-profile-pictures-in-a-folder.md): the server stores the profile pictures itself, without the storage service.

The second step away from Supabase moves the Edge Functions and the reminder trigger into `server/`, and the edge runtime container is gone. The client keeps calling `/functions/v1/<name>` and gets the same status codes and error strings. Hosted Supabase is no longer supported, which makes this v5: the server needs the database and the services directly.

The routes use Hono, the database access uses `pg` with parameterised SQL, mails go through nodemailer. `server/` is a Yarn workspace, so the image installs only these packages. Users, passwords and factors stay with GoTrue, called over HTTP, and avatars with the storage service, until those are replaced too. A timer in the same process sends the reminders.

**Alternatives considered:**

- Keep the edge runtime: one container and a second language more, with a router taken over from Supabase.
- A second container for functions and timer: separate restarts, but nothing here needs them.
- Keep supporting hosted Supabase: every function would exist twice.

**Trade-off accepted:** a crash or a leak in a function takes the app down with it until the container restarts, and there is no memory limit per request. Installations on hosted Supabase stay on v4.

**Revisit when:** the server has to run more than one instance. The reminders lease devices in the database and would cope, the timer then runs in each instance.
