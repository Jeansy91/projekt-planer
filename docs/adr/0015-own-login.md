# The app server has its own login; GoTrue and supabase-js are gone

The seventh and last step away from Supabase. GoTrue was the last service besides the database, and the client of Supabase the last of its code in the browser. The app server now handles accounts, sessions, 2FA and the two mails, so that the stack is two containers with one address.

The building blocks of security come from Better Auth: sessions, cookies, the two-step sign-in with its lock, and scrypt. Its HTTP handler is not mounted. `server/auth/routes.js` calls single functions of it with fields it has checked, so that a new or renamed endpoint of the library cannot become reachable; a test holds the list of paths against what the library offers. What the app needs differently is ours: the mail links (a token behind `#`, used by a button, never signing in), the limits, the TOTP secrets of existing accounts, which the library cannot take over in their form, and the refusal of a code used before.

A session is a cookie that scripts cannot read, checked against the database on every request, instead of a token that stays valid until it expires. The database keeps deciding what a request may see: the server hands it the same claims as before, so no policy changed.

Existing accounts are taken over once at the start of the server, in one transaction that compares users and password hashes with the source. The bcrypt hashes stay until the next sign-in. The tables of GoTrue are not changed, which keeps a way back (`scripts/back-to-gotrue.sql`).

**Alternatives considered:**

- Keep GoTrue: works, but is a second service with its own settings, mail templates and admin API, and the reason for the Supabase client in the browser.
- All of the login by hand: less code of others, but sessions, cookies and 2FA are where own mistakes cost most.
- Mount the handler of Better Auth and switch off what is not wanted: every update could open a new path.

**Trade-off accepted:** everybody signs in once more at the update, and updates of Better Auth need a look at the calls, which the tests cover. There are no backup codes for 2FA; an administrator removes it.

**Revisit when:** other ways to sign in are wanted (OAuth, passkeys), which the library brings, or Better Auth stops being maintained.
