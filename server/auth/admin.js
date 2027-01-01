// For an administrator who is locked out, without working mails. Run it inside
// the app container (docs/deployment.md, "Locked out"):
//
//   node /app/server/auth/admin.js reset-link <address>
//   node /app/server/auth/admin.js remove-2fa <address>
import pg from 'pg';
import { createMails } from './mails.js';

export const runAdmin = async ({ connectionString, appUrl, command, email }) => {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const query = async (sql, values) => (await client.query(sql, values)).rows;
  try {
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
    throw new Error('Use: node admin.js reset-link|remove-2fa <address>');
  } finally {
    await client.end();
  }
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [command, email] = process.argv.slice(2);
  try {
    console.log(await runAdmin({
      connectionString: process.env.DATABASE_URL, appUrl: process.env.PROJEKT_PLANER_URL, command, email,
    }));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
