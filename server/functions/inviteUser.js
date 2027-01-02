import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { inviteHtml } from './inviteMail.js';
import { readJson } from './readJson.js';
import { isUuid, isValidEmail } from './validate.js';

// An account made by an old invitation: nobody has set a password or signed in.
// Whoever signs up has a password, confirmed or not
const GHOST = `not u.email_verified
  and not exists(select 1 from login.sessions s where s.user_id = u.id)
  and not exists(select 1 from login.accounts a
    where a.user_id = u.id and a.provider_id = 'credential' and a.password is not null)`;

// Checked again in the same statement: sending takes seconds, and a reset link
// may have given the account a password meanwhile
const deleteGhost = (db, id) => db.query(
  `with ghost as (delete from login.users u where u.id = $1 and ${GHOST} returning id)
   delete from auth.users where id in (select id from ghost)`, [id]);

export const inviteUser = async (c, { db, smtp, appUrl, login }, { user }) => {
  const { email, projectId } = await readJson(c);
  const badRequest = (error) => c.json({ error }, 400);
  if (!email) return badRequest('Email required');
  if (!isValidEmail(email)) return badRequest('Invalid email');
  if (!isUuid(projectId)) return badRequest('Valid projectId required');

  // Caller must be owner or admin of the project
  const [project] = await db.query('select title, owner_id from public.projects where id = $1', [projectId]);
  let authorized = !!project && project.owner_id === user.id;
  if (project && !authorized) {
    const [membership] = await db.query(
      'select role from public.project_members where project_id = $1 and user_id = $2', [projectId, user.id]);
    authorized = membership?.role === 'admin';
  }
  if (!authorized) return c.json({ error: 'Forbidden' }, 403);
  const projectName = project.title;

  const [existingUser] = await db.query(
    `select id, email_verified,
       exists(select 1 from login.sessions s where s.user_id = u.id) as signed_in,
       (${GHOST}) as ghost
     from login.users u where email = $1`,
    [email.toLowerCase()]);

  if (existingUser && (existingUser.email_verified || existingUser.signed_in)) {
    return c.json({ success: true, registered: true });
  }

  // Not registered, or not confirmed yet — send registration email via SMTP
  const origin = appUrl.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('project', projectId);
  params.set('invite_email', email);
  const registrationUrl = `${origin}/?${params.toString()}`;

  if (!smtp.host || !smtp.from) {
    console.error('SMTP not configured');
    return c.json({ success: false, error: 'Email service not configured' }, 500);
  }

  // Without a limit any account could send mail to anybody as often as it likes
  if (!await login.limits.take('inviteMail', user.id)
    || !await login.limits.take('mailbox', `invite ${email.toLowerCase()}`)) {
    return c.json({ error: 'rate_limited' }, 429);
  }

  await sendMail(smtp, {
    to: email,
    subject: projectName ? `Einladung: ${projectName}` : 'Einladung zum Projekt-Planer',
    html: inviteHtml(origin, registrationUrl, projectName),
  });

  // Deleted only once the mail is out, and before answering: the client's invite_member must not find the ghost
  if (existingUser?.ghost) {
    await deleteGhost(db, existingUser.id)
      .catch((error) => logError('invite-user: removing the ghost account failed:', error));
  }

  return c.json({ success: true, emailSent: true });
};
