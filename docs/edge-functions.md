# Edge Functions

The Supabase Edge Functions in `supabase/functions/`: purpose, endpoint, authentication and request and response format. They run on the Supabase Edge Runtime (Deno).

**Common pattern:** All functions accept `OPTIONS` preflight requests for CORS and respond with `Content-Type: application/json`. All protected operations first validate the Bearer token via `supabaseClient.auth.getUser()`.

`send-reminders` is the exception: no user calls it, it checks its own secret.

## Shared Modules (\_shared)

### cors.ts

Exports the `corsHeaders` constant for all responses:

    Access-Control-Allow-Origin: *
    Access-Control-Allow-Headers: authorization, x-client-info, apikey, content-type

### aal.ts — `checkAal(userJwt, userId, corsHeaders)`

Checks whether the user satisfies AAL2 (MFA level 2) if they have verified TOTP factors. Uses the Supabase Admin API with the service role key.

- Returns `{ ok: true }` if no MFA enrolled or AAL2 confirmed
- Returns `{ ok: false, response: Response(403) }` if MFA enrolled but only AAL1
- Returns `{ ok: false, response: Response(401) }` if JWT is invalid

### response.ts — `jsonResponse(body, status = 200)`

Builds every JSON response: serialised body, `corsHeaders` and `Content-Type: application/json`.

### reauth.ts — `reauthenticate(authHeader, password)`

The checks of `change-email`, `change-password` and `delete-account` before anything is written, in this order: session (`getUser`), AAL2 (`checkAal`), password (`signInWithPassword`).

- Returns `{ ok: true, user: { id, email } }` if all three pass
- Returns `{ ok: false, response }` otherwise: 401 `Unauthorized`, the response of `checkAal`, or 403 `invalid_password`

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
4.  Update email via Supabase Admin API (`updateUserById`)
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
3.  Delete avatar files from `avatars` storage bucket
4.  Delete auth user via Admin API (cascades to profiles, owned projects, memberships)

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

**Note:** This function calls the GoTrue API directly with the service role key as `apikey` to bypass AAL restrictions during the enrollment phase.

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
      "projectId": "uuid"  // optional
    }

### Response

    { "success": true, "registered": true }   // Already registered
    { "success": true, "emailSent": true }    // Email sent
    { "success": false, "error": "..." }      // 500 on SMTP error

## Deployment

```bash
# Deploy all functions to the linked project
yarn supabase functions deploy --no-verify-jwt --project-ref <ref>

# Secrets for invite-user
yarn supabase secrets set SMTP_HOSTNAME=smtp.example.com SMTP_PORT=465 \
  SMTP_USERNAME=<user> SMTP_PASSWORD=<secret> SMTP_FROM=noreply@example.com \
  PROJEKT_PLANER_URL=https://planner.example.com --project-ref <ref>
```

The functions validate the JWT themselves, hence `--no-verify-jwt`. The container entrypoint deploys them the same way when `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF` are set. In the local stack, `yarn supabase start` serves them automatically.

## Push reminders

Once a day each subscribed device gets one Web Push notification about the tasks and todos that are due today or tomorrow or overdue ([ADR-0008](adr/0008-push-reminders-from-the-app-container.md)).

`_shared/webPush.ts` encrypts the message (RFC 8291, `aes128gcm`) and signs the VAPID token (RFC 8292) with WebCrypto. It sends to the known push services only (FCM, Mozilla, Apple, Windows). `_shared/vapid.ts` reads the VAPID key pair from `push_config` and generates it on first use.

### push-public-key

`POST /functions/v1/push-public-key`, with the Bearer token of a signed-in user.

Returns `{ "publicKey": "<base64url P-256 point>" }`, the application server key for `pushManager.subscribe()`. The browser then stores its subscription with the RPC `save_push_subscription`, on every page load. The subscription belongs to that login: after sign-out or a password change it gets no reminders until it is saved again.

### send-reminders

`POST /functions/v1/send-reminders`, with the header `x-reminder-secret` set to `push_config.trigger_secret`. JWT verification is off for this function.

One call handles the devices whose local time is between 8:00 and 19:59, which have not had their reminder that day and whose login still exists, so it has to be called several times a day. The app container does this every 15 minutes. A call claims devices for 10 minutes and marks them as done only after delivery, so what fails or is left over after 60 seconds is retried by a later call.

A device gets no message when nothing is due today or tomorrow and no item was due yesterday. A message lists up to three items and looks like this, in the language of the device:

```json
{ "title": "2 Termine stehen an, 3 überfällig", "body": "Heute: Angebot schreiben (Projekt X)\nMorgen: ...\nÜberfällig: ...\nund 2 weitere", "url": "/tasks" }
```

The response counts the devices: `{ "sent": 1, "skipped": 0, "removed": 0, "failed": 0 }`. Subscriptions the push service reports as gone (404, 410) are removed. Permanent failures (other 4xx apart from 408 and 429, an unusable subscription key) are counted, and the subscription is removed after 20 in a row.

| Status | Meaning |
|---|---|
| 401 | Missing, malformed or wrong `x-reminder-secret` |
| 405 | Not a POST request |
| 500 | Database not reachable or migration missing |
