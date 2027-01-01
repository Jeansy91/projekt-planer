// Takes the accounts of GoTrue over, at the start of the server until it has
// happened once: one transaction, so that it is done completely or not at all.
// The log names user ids, never addresses.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { isSecret, openSecret, sealSecret } from './totp.js';

export const CONVERSION = 'own-login-conversion';

const sqlOf = (name) => readFileSync(new URL(`./${name}.sql`, import.meta.url), 'utf8');

// What has to be the same on both sides, users and password hashes: counts, and
// hashes over ids and values
const COMPARE = {
  users: [
    `select id::text || ' ' || (email_confirmed_at is not null)::text as line from auth.users`,
    `select id::text || ' ' || email_verified::text as line from login.users where id in (select id from auth.users)`,
  ],
  hashes: [
    `select id::text || ' ' || encrypted_password as line from auth.users
     where deleted_at is null and coalesce(encrypted_password, '') <> ''`,
    `select user_id::text || ' ' || password as line from login.accounts where user_id in (select id from auth.users)`,
  ],
};

const summary = async (client, sql) => (await client.query(
  `select count(*)::int as count, md5(coalesce(string_agg(line, ',' order by line collate "C"), '')) as hash
   from (${sql}) as lines`)).rows[0];

// The factor used last, of those that were confirmed
const FACTORS = `
  select distinct on (f.user_id) f.user_id, f.secret,
    count(*) over (partition by f.user_id)::int as total
  from auth.mfa_factors f join auth.users u on u.id = f.user_id
  where f.status = 'verified' and f.factor_type = 'totp' and u.deleted_at is null
  order by f.user_id, f.last_challenged_at desc nulls last, f.updated_at desc nulls last, f.id`;

// Confirmed factors of another kind, such as a phone, which the app cannot check
const OTHER_FACTORS = `
  select f.user_id, string_agg(distinct f.factor_type::text, ', ') as types,
    bool_or(t.user_id is not null) as has_totp
  from auth.mfa_factors f join auth.users u on u.id = f.user_id
  left join (
    select user_id from auth.mfa_factors where status = 'verified' and factor_type = 'totp'
  ) t on t.user_id = f.user_id
  where f.status = 'verified' and f.factor_type <> 'totp' and u.deleted_at is null
  group by f.user_id
  order by f.user_id`;

// 2FA stays on: without an authenticator app nobody signs in until it is removed
const keepOtherFactors = async (client, log) => {
  const { rows } = await client.query(OTHER_FACTORS);
  const failed = [];
  for (const { user_id: userId, types, has_totp: hasTotp } of rows) {
    if (hasTotp) {
      log(`user ${userId} also had a second factor of another kind (${types}), only the authenticator app still works`);
      continue;
    }
    await client.query('update login.users set two_factor_enabled = true where id = $1', [userId]);
    failed.push(userId);
    log(`2FA of user ${userId} (${types}) cannot be taken over, this account cannot sign in until its 2FA is removed `
      + '(docs/deployment.md, "Locked out")');
  }
  return failed;
};

const convertFactors = async (client, key, log) => {
  const { rows } = await client.query(FACTORS);
  const failed = [];
  for (const { user_id: userId, secret, total } of rows) {
    // 2FA stays on whatever happens to the secret
    await client.query('update login.users set two_factor_enabled = true where id = $1', [userId]);
    await client.query('savepoint factor');
    try {
      if (!isSecret(secret)) throw new Error('the secret is no base32 text');
      const sealed = await sealSecret(key, secret);
      await client.query(
        'insert into login.two_factors (user_id, secret, backup_codes, verified) values ($1, $2, $3, true)',
        [userId, sealed, await sealSecret(key, '')]);
      const stored = await client.query('select secret from login.two_factors where user_id = $1', [userId]);
      if (await openSecret(key, stored.rows[0].secret) !== secret) throw new Error('the stored secret differs');
      await client.query('release savepoint factor');
    } catch (error) {
      await client.query('rollback to savepoint factor');
      failed.push(userId);
      log(`2FA of user ${userId} could not be taken over, this account cannot sign in until its 2FA is removed `
        + `(docs/deployment.md, "Locked out"): ${error.code ?? error.message}`);
    }
    if (total > 1) log(`user ${userId} had ${total} authenticator apps, only the one used last still works`);
  }
  return { factors: rows.length, failed };
};

// GoTrue allowed characters in addresses, such as # or /, with which the login
// refuses to sign in. The accounts are taken over unchanged all the same
const reportRefusedAddresses = async (client, acceptsEmail, log) => {
  const { rows } = await client.query(`select id, email from login.users where email not like '%@invalid' order by id`);
  for (const { id, email } of rows) {
    if (await acceptsEmail(email)) continue;
    log(`user ${id} has an address the login refuses and cannot sign in until it is changed `
      + `(docs/deployment.md, "Locked out"): node /app/server/auth/admin.js change-address ${id} <new address>`);
  }
};

/** Returns null if it has been done before. */
export const convertAccounts = async ({
  connectionString, secret, acceptsEmail, log = (line) => console.log(`[login] ${line}`),
}) => {
  const client = new pg.Client({ connectionString });
  client.on('error', () => {});
  await client.connect();
  try {
    await client.query('begin');
    // A second container waits here and then finds it done
    await client.query(`select pg_advisory_xact_lock(hashtext('projekt-planer:${CONVERSION}'))`);
    await client.query('create table if not exists public._migrations (name text primary key, applied_at timestamptz default now())');
    if ((await client.query('select 1 from public._migrations where name = $1', [CONVERSION])).rows.length) {
      await client.query('commit');
      return null;
    }
    // GoTrue must not write while it is copied
    await client.query('lock table auth.users, auth.mfa_factors in share mode');
    await client.query(sqlOf('convert-users'));
    const result = await convertFactors(client, secret, log);
    const others = await keepOtherFactors(client, log);
    result.factors += others.length;
    result.failed.push(...others);
    for (const [name, [before, after]] of Object.entries(COMPARE)) {
      const [old, own] = [await summary(client, before), await summary(client, after)];
      if (old.count !== own.count || old.hash !== own.hash) {
        throw new Error(`The ${name} taken over differ from those of GoTrue (${old.count} and ${own.count}).`);
      }
      result[name] = own.count;
    }
    const { rows } = await client.query(
      `select id from login.users where email like '%@invalid' and banned_until is distinct from 'infinity'`);
    for (const { id } of rows) log(`user ${id} has no usable address of its own and cannot sign in`);
    // Not without the server: scripts/test-db.sh runs this on an empty database
    if (acceptsEmail) await reportRefusedAddresses(client, acceptsEmail, log);
    await client.query(sqlOf('convert-switch'));
    await client.query('insert into public._migrations (name) values ($1)', [CONVERSION]);
    await client.query('commit');
    log(`accounts taken over from GoTrue: ${result.users} users, ${result.hashes} passwords, `
      + `${result.factors - result.failed.length} of ${result.factors} with 2FA`);
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  await convertAccounts({
    connectionString: process.env.DATABASE_URL, secret: process.env.AUTH_SECRET || process.env.JWT_SECRET,
  });
}
