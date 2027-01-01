// For an administrator who is locked out, without working mails. Run it inside
// the app container (docs/deployment.md, "Locked out"):
//
//   node /app/server/auth/admin.js reset-link <address>
//   node /app/server/auth/admin.js remove-2fa <address>
//   node /app/server/auth/admin.js change-address <address or user id> <new address>
import pg from 'pg';
import { isUuid, isValidEmail } from '../functions/validate.js';
import { CHANGE_ADDRESS_SQL } from './address.js';
import { createLogin } from './index.js';
import { createMails } from './mails.js';

const USAGE = 'Use: node admin.js reset-link|remove-2fa <address>, or change-address <address or user id> <new address>';

// The check of sign-up and of the change in the app
const isUsable = async (email, { db, connectionString, appUrl, secret }) => {
  if (!isValidEmail(email)) return false;
  const login = createLogin({ db, connectionString, appUrl, secret });
  try {
    return await login.acceptsEmail(email);
  } finally {
    await login.end();
  }
};

const changeAddress = async (client, { old, email, ...services }) => {
  const byId = isUuid(old);
  const { rows: [user] } = await client.query(`select id from login.users where ${byId ? 'id' : 'email'} = $1`,
    [byId ? old : String(old).toLowerCase()]);
  if (!user) throw new Error(byId ? 'No account has this id.' : 'No account has this address.');
  const address = String(email ?? '').toLowerCase();
  if (!await isUsable(address, services)) throw new Error('The new address is not one the login accepts.');
  try {
    await client.query('begin');
    await client.query(CHANGE_ADDRESS_SQL, [address, user.id]);
    await client.query('delete from login.sessions where user_id = $1', [user.id]);
    await client.query('delete from login.verifications where value = $1', [user.id]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    if (error.code === '23505') throw new Error('Another account already has the new address. Nothing is changed.', { cause: error });
    throw error;
  }
  return `The address of user ${user.id} is changed and every device is signed out. `
    + 'Password and 2FA stay as they are.';
};

export const runAdmin = async ({ connectionString, appUrl, secret, command, email, newEmail }) => {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const query = async (sql, values) => (await client.query(sql, values)).rows;
  try {
    if (command === 'change-address') {
      return await changeAddress(client, {
        old: email, email: newEmail, db: { query }, connectionString, appUrl, secret,
      });
    }
    const [user] = await query('select id from login.users where email = $1', [String(email).toLowerCase()]);
    if (!user) throw new Error('No account has this address.');
    if (command === 'reset-link') {
      // Valid once and for an hour, like the link of a reset mail
      return await createMails({ db: { query }, appUrl }).createLink('reset', user.id);
    }
    if (command === 'remove-2fa') {
      await query(
        `with factor as (delete from login.two_factors where user_id = $1),
         ended as (delete from login.sessions where user_id = $1)
         update login.users set two_factor_enabled = false, updated_at = now() where id = $1`, [user.id]);
      return '2FA is removed and every device is signed out.';
    }
    throw new Error(USAGE);
  } finally {
    await client.end();
  }
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [command, email, newEmail] = process.argv.slice(2);
  try {
    console.log(await runAdmin({
      connectionString: process.env.DATABASE_URL, appUrl: process.env.PROJEKT_PLANER_URL,
      secret: process.env.AUTH_SECRET || process.env.JWT_SECRET, command, email, newEmail,
    }));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
