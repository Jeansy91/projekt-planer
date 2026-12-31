import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { inviteHtml } from './inviteMail.js';
import { readJson } from './readJson.js';
import { isUuid, isValidEmail } from './validate.js';

const isPlainOrigin = (value) => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
};

export const inviteUser = async (c, { auth, db, smtp, appUrl }) => {
  const authorization = c.req.header('authorization');
  if (!authorization) return c.json({ error: 'Missing authorization' }, 401);

  // Verify the calling user is authenticated
  const user = await auth.getUser(authorization.replace('Bearer ', ''));
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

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

  // Check if user exists in auth.users
  const [existingUser] = await db.query(
    'select id, last_sign_in_at, email_confirmed_at from auth.users where lower(email) = lower($1) and deleted_at is null',
    [email]);

  // Only never-confirmed accounts (old inviteUserByEmail ghosts) are cleaned up
  const isGhost = !!existingUser && !existingUser.last_sign_in_at && !existingUser.email_confirmed_at;
  if (existingUser && !isGhost) return c.json({ success: true, registered: true });

  // User not registered (or a ghost) — send registration email via SMTP
  // Configured URL wins; the Origin header is only a fallback and must be a plain http(s) origin
  let origin = appUrl?.replace(/\/+$/, '');
  if (!origin) {
    const header = c.req.header('origin');
    if (header && !isPlainOrigin(header)) return badRequest('Invalid origin');
    origin = header || undefined;
  }
  if (!origin) return c.json({ success: false, error: 'Unknown app URL' }, 400);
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
    const cleanupFailed = (error) => logError('invite-user: removing the ghost account failed:', error);
    await auth.deleteUser(existingUser.id).then((error) => error && cleanupFailed(error), cleanupFailed);
    await db.query('delete from public.profiles where id = $1', [existingUser.id]).catch(cleanupFailed);
  }

  return c.json({ success: true, emailSent: true });
};
