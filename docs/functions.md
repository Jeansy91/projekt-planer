# Account functions

The operations the client cannot do with its own rights, served by `server/functions/` under `/functions/v1/` in the self-hosted stack.

All functions accept `POST` and answer with JSON. They need the session cookie and an `Origin` of the app, see [Data API](api.md#access). Request bodies are limited to 100 kB.

| Status | Meaning |
|---|---|
| 404 | Unknown function |
| 401 | No session |
| 403 | Request from another origin |
| 405 | Method other than `POST` |
| 413 | Body over 100 kB |
| 500 | `Internal error`; the details are in the app log |

## Shared checks

`reauthenticate` runs before `change-email`, `change-password`, `delete-account` and switching 2FA on or off. It asks for the password again, with a limit of its own (429 `rate_limited`), and answers 403 `invalid_password`. A session of an account with 2FA exists only after the code, so no code is asked again.

Accounts, passwords and factors are those of the [login](api.md#login) in the schema `login`.

## change-email

| Property      | Value                                        |
|---------------|----------------------------------------------|
| Endpoint      | `POST /functions/v1/change-email`            |
| Auth required | Session and password                         |

### Request Body

    {
      "newEmail": "new-email@example.com",
      "password": "current-password"
    }

### Flow

1.  `reauthenticate`
2.  Refuse an address that is not valid, or that another account has
3.  Store the wanted address with a one-time link (24 hours) and send the mail to the **new** address. Nothing else changes: the old address stays in use for sign-in, mails and invitations. A new request replaces the pending one. Limits: 3 mails per mailbox in 15 minutes, 5 per account in an hour
4.  The link opens the app (`/#change=<token>`), which asks for the password of the account and calls [`confirm-change`](api.md#login). Only that changes the address of account and profile, marks it confirmed, deletes the open mail links and ends the other sessions

Where no mails confirm addresses (`ENABLE_EMAIL_AUTOCONFIRM=true`) there is no mail: the address of account and profile changes at once, open mail links are deleted and the other sessions end.

A pending change is also dropped when the password is changed or reset, and when an administrator changes the address.

### Response

    { "success": true, "confirmationSent": true }  // the link is on its way
    { "success": true }                            // changed at once (autoconfirm)
    { "error": "invalid_password" }  // 403
    { "error": "Unauthorized" }      // 401
    { "error": "A user with this email address has already been registered" }  // 422
    { "error": "rate_limited" }      // 429
    { "error": "mail_unavailable" }  // 503, no SMTP and no autoconfirm; nothing is stored

## change-password

| Property      | Value                                |
|---------------|--------------------------------------|
| Endpoint      | `POST /functions/v1/change-password` |
| Auth required | Session and password                 |

### Request Body

    {
      "oldPassword": "current-password",
      "newPassword": "new-password",
      "verifyOnly": false  // optional: only verify, do not change
    }

A new password ends the other sessions. It needs 6 to 128 characters.

## delete-account

| Property      | Value                               |
|---------------|-------------------------------------|
| Endpoint      | `POST /functions/v1/delete-account` |
| Auth required | Session and password                |

### Flow

1.  `reauthenticate`
2.  Delete the account (cascades to profiles, owned projects, memberships)
3.  Delete the folder of the profile picture; a failure is only logged

### Response

    { "success": true }

## enroll-mfa

| Property      | Value                           |
|---------------|---------------------------------|
| Endpoint      | `POST /functions/v1/enroll-mfa` |
| Auth required | Session; `enroll` and `unenroll` also the password |

Supports four actions: `enroll`, `verify`, `unenroll`, `list`.

    // enroll response
    { "factorId": "uuid", "qr": "data:image/svg+xml;base64,...", "secret": "BASE32" }

    // enroll: { "password": "..." }
    // verify: { "factorId": "uuid", "code": "123456" } switches 2FA on and ends the other sessions
    // unenroll: { "factorId": "uuid", "password": "..." }

    // list response
    { "factors": [ { "id": "uuid", "factor_type": "totp", "status": "verified" } ] }

The secret is returned by `enroll` only.

## invite-user

| Property            | Value                            |
|---------------------|----------------------------------|
| Endpoint            | `POST /functions/v1/invite-user` |
| Auth required       | Session                          |
| External dependency | SMTP server (nodemailer)         |

### Request Body

    {
      "email": "invited@example.com",
      "projectId": "uuid"
    }

### Response

    { "success": true, "registered": true }   // Already registered
    { "success": true, "emailSent": true }    // Email sent
    { "error": "rate_limited" }                                    // 429
    { "success": false, "error": "Email service not configured" }  // 500
    { "error": "Internal error" }                                  // 500, mail server failed

-   `registered`: the account is confirmed or signed in. No mail goes out.
-   An account that is not confirmed gets the mail too and is kept. Signing up with its address again sends the confirmation link again.
-   An account without a password that was never confirmed or signed in is left over from an invitation of an earlier release. It is removed once the mail is out.
-   Limits: 30 invitation mails per inviting account in an hour, 3 per mailbox in 15 minutes. After that nothing is sent and nothing removed.

## Profile pictures

Not a function, but the other route of the server that acts for a user. `profiles.avatar_url` holds the path, which the app resolves against the API URL.

| Request | Does |
|---|---|
| `POST /avatars/v1/` | Body is the file itself. Replaces the picture of the signed-in user: `{ "url": "/avatars/v1/<user id>/<id>.png" }` |
| `DELETE /avatars/v1/` | Removes the picture of the signed-in user: `{ "success": true }` |
| `GET /avatars/v1/<user id>/<id>.<ext>` | Public, cached for a year; every upload gets a new name |

`POST` and `DELETE` need the session and an `Origin` of the app. Errors are `{ "error": ... }`: 401, 413 `file_too_large` (over 10 MB), 415 `unsupported_type` (not PNG, JPEG, GIF, WebP, AVIF or SVG by content), 503 `avatars_disabled` (no `AVATARS_DIR`).

## Push reminders

Once a day each subscribed device gets one Web Push notification about the tasks and todos that are due today or tomorrow or overdue ([ADR-0008](adr/0008-push-reminders-from-the-app-container.md), [ADR 0010](adr/0010-functions-and-reminders-in-the-server.md)).

`server/reminders/webPush.js` encrypts the message (RFC 8291, `aes128gcm`) and signs the VAPID token (RFC 8292) with WebCrypto. It sends to the known push services only (FCM, Mozilla, Apple, Windows). `server/reminders/vapid.js` reads the VAPID key pair from `push_config` and generates it on first use.

### push-public-key

`POST /functions/v1/push-public-key`, for a signed-in user.

Returns `{ "publicKey": "<base64url P-256 point>" }`, the application server key for `pushManager.subscribe()`. The browser then stores its subscription with the RPC `save_push_subscription`, on every page load. The subscription belongs to that login: after sign-out, a password change or 30 days without use it gets no reminders until it is saved again.

### Sending

A run handles the devices whose local time is between 8:00 and 19:59, which have not had their reminder that day and whose login still exists, so the server runs it one minute after its start and then every 15 minutes, never twice at once. A run claims devices for 10 minutes and marks them as done only after delivery, so what fails or is left over after 60 seconds is retried by a later run.

A device gets no message when nothing is due today or tomorrow and no item was due yesterday. A message lists up to three items and looks like this, in the language of the device:

```json
{ "title": "2 Termine stehen an, 3 überfällig", "body": "Heute: Angebot schreiben (Projekt X)\nMorgen: ...\nÜberfällig: ...\nund 2 weitere", "url": "/tasks" }
```

A run that did something logs the number of devices: `{"sent":1,"skipped":0,"removed":0,"failed":0}`. Subscriptions the push service reports as gone (404, 410) are removed. Permanent failures (other 4xx apart from 408 and 429, an unusable subscription key) are counted, and the subscription is removed after 20 in a row.
