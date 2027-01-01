import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { deleteUser } from './deleteAccount.js';
import { inviteHtml } from './inviteMail.js';
import { readJson } from './readJson.js';
import { isUuid, isValidEmail } from './validate.js';

export const inviteUser = async (c, { db, smtp, appUrl }, { user }) => {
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
       exists(select 1 from login.sessions s where s.user_id = u.id) as signed_in
     from login.users u where email = $1`,
    [email.toLowerCase()]);

  // Only never-confirmed accounts (old inviteUserByEmail ghosts) are cleaned up
  const isGhost = !!existingUser && !existingUser.signed_in && !existingUser.email_verified;
  if (existingUser && !isGhost) return c.json({ success: true, registered: true });

  // User not registered (or a ghost) — send registration email via SMTP
  const origin = appUrl.replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('project', projectId);
  params.set('invite_email', email);
  const registrationUrl = `${origin}/?${params.toString()}`;

  if (!smtp.host || !smtp.from) {
    console.error('SMTP not configured');
    return c.json({ success: false, error: 'Email service not configured' }, 500);
  }

  await sendMail(smtp, {
    to: email,
    subject: projectName ? `Einladung: ${projectName}` : 'Einladung zum Projekt-Planer',
    html: inviteHtml(origin, registrationUrl, projectName),
  });

  // Deleted only once the mail is out, and before answering: the client's invite_member must not find the ghost
  if (isGhost) {
    await deleteUser(db, existingUser.id)
      .catch((error) => logError('invite-user: removing the ghost account failed:', error));
  }

  return c.json({ success: true, emailSent: true });
};
