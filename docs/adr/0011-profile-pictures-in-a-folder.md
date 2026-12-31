# Profile pictures are files of the app server

The third step away from Supabase removes its storage service, which the app used for one thing: one public picture per user. The server takes uploads and deletes for the signed-in user, keeps the files in a folder on a Docker volume and serves them below `/avatars/v1/`. `profiles.avatar_url` holds that path without a host name, so it survives a change of the URL. At start the server copies existing pictures from the old volume and never changes that volume.

**Alternatives considered:**

- Store the pictures in Postgres: one thing less to back up, but every request for a picture goes through the database and the dump grows with them.
- Keep the storage service: one more container, its own tables and policies for one small feature.
- Accept any file as before: the server would serve arbitrary content on the origin of the app.

**Trade-off accepted:** the folder has to be backed up next to the database, and several server instances would need a shared folder. Formats other than PNG, JPEG, GIF, WebP, AVIF and SVG can no longer be uploaded, and the limit is 10 MB.

**Revisit when:** the server runs more than one instance, or users can upload other files than one picture.
