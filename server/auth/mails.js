// The two mails of the login. Their links open the app with the token behind
// `#`, which no server or proxy sees; only the button there uses it, so a mail
// scanner that follows links changes nothing.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { CONFIRM_LINK_SECONDS, RESET_LINK_SECONDS } from './settings.js';

const template = (name) => readFileSync(new URL(`./templates/${name}.html`, import.meta.url), 'utf8');

const KINDS = {
  confirm: { subject: 'E-Mail bestätigen', html: template('confirm'), seconds: CONFIRM_LINK_SECONDS },
  reset: { subject: 'Passwort zurücksetzen', html: template('reset'), seconds: RESET_LINK_SECONDS },
};

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export const createMails = ({ db, smtp, appUrl, limits, send = sendMail }) => {
  const site = appUrl.replace(/\/+$/, '');

  /** A new link that works once. */
  const createLink = async (kind, userId) => {
    const token = randomBytes(32).toString('base64url');
    await db.query(
      `insert into login.mail_tokens (token_hash, kind, user_id, expires_at)
       values ($1, $2, $3, now() + make_interval(secs => $4))`,
      [hashToken(token), kind, userId, KINDS[kind].seconds]);
    return `${site}/#${kind}=${token}`;
  };

  const deliver = async (kind, user) => {
    // Silently: an answer that says so would tell that the account exists. Each
    // kind has its own budget, and the links already sent stay valid: a stranger
    // who uses one up cannot lock the owner out
    if (!await limits.take('mailbox', `${kind} ${user.email.toLowerCase()}`)) return;
    const link = await createLink(kind, user.id);
    if (!smtp.host || !smtp.from) {
      console.error(`[login] SMTP is not configured, no mail to user ${user.id}. See docs/deployment.md, "Locked out".`);
      return;
    }
    const { subject, html } = KINDS[kind];
    await send(smtp, {
      to: user.email,
      subject,
      html: html.replaceAll('{{ .ConfirmationURL }}', link).replaceAll('{{ .SiteURL }}', site),
    });
  };

  const running = new Set();
  return {
    createLink,
    // Not awaited: how long a request takes must not tell whether a mail went out
    send: (kind, user) => {
      const task = deliver(kind, user)
        .catch((error) => logError(`[login] ${kind} mail to user ${user.id} failed:`, error))
        .finally(() => running.delete(task));
      running.add(task);
    },
    /** For the tests and the shutdown. */
    settled: () => Promise.all([...running]),
  };
};
