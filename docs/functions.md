# Account functions

The operations the client cannot do with its own rights, served by `server/functions/` under `/functions/v1/` in the self-hosted stack.

All functions accept `POST` and the `OPTIONS` preflight for CORS and answer with JSON. They check the Bearer token with Auth themselves. Request bodies are limited to 100 kB.

| Status | Meaning |
|---|---|
| 404 | Unknown function |
| 405 | Method other than `POST` and `OPTIONS` |
| 413 | Body over 100 kB |
| 500 | `Internal error`; the details are in the app log |

## Shared checks

`reauthenticate` runs before `change-email`, `change-password` and `delete-account` write anything, in this order: session, AAL2, password. It answers 401 `Unauthorized`, the result of `checkAal`, or 403 `invalid_password`.

`checkAal` demands AAL2 from users with a verified factor: 403 `MFA verification required`, 401 `Invalid token`, and 503 `MFA check failed` if the factors cannot be read.

Users, passwords and factors are handled by Auth (GoTrue), which the server calls at `AUTH_UPSTREAM`. Projects, members and profiles are read from the database, avatars are files of the server.

## change-email

| Property      | Value                                        |
|---------------|----------------------------------------------|
| Endpoint      | `POST /functions/v1/change-email`            |
| Auth required | Yes — Bearer token in `Authorization` header |
| AAL2 check    | Yes — for MFA users                          |

### Request Body

    {
      "newEmail": "new-email@example.com",
      "password": "current-password"
    }

### Flow

1.  Validate Bearer token → get user ID
2.  Check AAL2 (via `checkAal`)
3.  Verify current password via signInWithPassword
4.  Update email via the admin API of Auth
5.  Sync email in `profiles` table

### Response

    { "success": true }
    { "error": "invalid_password" }  // 403
    { "error": "Unauthorized" }      // 401

## change-password

| Property      | Value                                |
|---------------|--------------------------------------|
| Endpoint      | `POST /functions/v1/change-password` |
| Auth required | Yes                                  |
| AAL2 check    | Yes — for MFA users                  |

### Request Body

    {
      "oldPassword": "current-password",
      "newPassword": "new-password",
      "verifyOnly": false  // optional: only verify, do not change
    }

## delete-account

| Property      | Value                               |
|---------------|-------------------------------------|
| Endpoint      | `POST /functions/v1/delete-account` |
| Auth required | Yes                                 |
| AAL2 check    | Yes — for MFA users                 |

### Flow

1.  Validate Bearer token
2.  Check AAL2
3.  Delete auth user via Admin API (cascades to profiles, owned projects, memberships)
4.  Delete the folder of the profile picture; a failure is only logged

### Response

    { "success": true }

## enroll-mfa

| Property      | Value                           |
|---------------|---------------------------------|
| Endpoint      | `POST /functions/v1/enroll-mfa` |
| Auth required | Yes                             |
| AAL2 check    | No (enrollment works at AAL1)   |

Supports four actions: `enroll`, `verify`, `unenroll`, `list`.

    // enroll response
    { "factorId": "uuid", "qr": "data:image/svg+xml;base64,...", "secret": "BASE32" }

    // list response
    { "factors": [ { "id": "uuid", "factor_type": "totp", "status": "verified" } ] }

The function calls Auth with the service role key as `apikey` and the token of the user.

## invite-user

| Property            | Value                            |
|---------------------|----------------------------------|
| Endpoint            | `POST /functions/v1/invite-user` |
| Auth required       | Yes                              |
| AAL2 check          | No                               |
| External dependency | SMTP server (nodemailer)         |

### Request Body

    {
      "email": "invited@example.com",
      "projectId": "uuid"
    }

### Response

    { "success": true, "registered": true }   // Already registered
    { "success": true, "emailSent": true }    // Email sent
    { "success": false, "error": "Email service not configured" }  // 500
    { "error": "Internal error" }                                  // 500, mail server failed

## Profile pictures

Not a function, but the other route of the server that acts for a user. `profiles.avatar_url` holds the path, which the app resolves against the API URL.

| Request | Does |
|---|---|
| `POST /avatars/v1/` | Body is the file itself. Replaces the picture of the signed-in user: `{ "url": "/avatars/v1/<user id>/<id>.png" }` |
| `DELETE /avatars/v1/` | Removes the picture of the signed-in user: `{ "success": true }` |
| `GET /avatars/v1/<user id>/<id>.<ext>` | Public, cached for a year; every upload gets a new name |

`POST` and `DELETE` need the Bearer token. Errors are `{ "error": ... }`: 401, 413 `file_too_large` (over 10 MB), 415 `unsupported_type` (not PNG, JPEG, GIF, WebP, AVIF or SVG by content), 503 `avatars_disabled` (no `AVATARS_DIR`).

## Push reminders

Once a day each subscribed device gets one Web Push notification about the tasks and todos that are due today or tomorrow or overdue ([ADR-0008](adr/0008-push-reminders-from-the-app-container.md), [ADR 0010](adr/0010-functions-and-reminders-in-the-server.md)).

`server/reminders/webPush.js` encrypts the message (RFC 8291, `aes128gcm`) and signs the VAPID token (RFC 8292) with WebCrypto. It sends to the known push services only (FCM, Mozilla, Apple, Windows). `server/reminders/vapid.js` reads the VAPID key pair from `push_config` and generates it on first use.

### push-public-key

`POST /functions/v1/push-public-key`, with the Bearer token of a signed-in user.

Returns `{ "publicKey": "<base64url P-256 point>" }`, the application server key for `pushManager.subscribe()`. The browser then stores its subscription with the RPC `save_push_subscription`, on every page load. The subscription belongs to that login: after sign-out or a password change it gets no reminders until it is saved again.

### Sending

A run handles the devices whose local time is between 8:00 and 19:59, which have not had their reminder that day and whose login still exists, so the server runs it one minute after its start and then every 15 minutes, never twice at once. A run claims devices for 10 minutes and marks them as done only after delivery, so what fails or is left over after 60 seconds is retried by a later run.

A device gets no message when nothing is due today or tomorrow and no item was due yesterday. A message lists up to three items and looks like this, in the language of the device:

```json
{ "title": "2 Termine stehen an, 3 überfällig", "body": "Heute: Angebot schreiben (Projekt X)\nMorgen: ...\nÜberfällig: ...\nund 2 weitere", "url": "/tasks" }
```

A run that did something logs the number of devices: `{"sent":1,"skipped":0,"removed":0,"failed":0}`. Subscriptions the push service reports as gone (404, 410) are removed. Permanent failures (other 4xx apart from 408 and 429, an unusable subscription key) are counted, and the subscription is removed after 20 in a row.
