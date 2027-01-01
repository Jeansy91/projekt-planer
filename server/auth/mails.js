// The mails of the login. Their links open the app with the token behind
// `#`, which no server or proxy sees; only the button there uses it, so a mail
// scanner that follows links changes nothing.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { logError } from '../log.js';
import { sendMail } from '../mail.js';
import { CHANGE_LINK_SECONDS, CONFIRM_LINK_SECONDS, RESET_LINK_SECONDS } from './settings.js';

const template = (name) => readFileSync(new URL(`./templates/${name}.html`, import.meta.url), 'utf8');

const KINDS = {
  confirm: { subject: 'E-Mail bestätigen', html: template('confirm'), seconds: CONFIRM_LINK_SECONDS },
  reset: { subject: 'Passwort zurücksetzen', html: template('reset'), seconds: RESET_LINK_SECONDS },
  change: { subject: 'Neue E-Mail-Adresse bestätigen', html: template('change'), seconds: CHANGE_LINK_SECONDS },
};

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export const createMails = ({ db, smtp, appUrl, limits, send = sendMail }) => {
  const site = appUrl.replace(/\/+$/, '');

  /** A new link that works once. `email` is the address a change leads to. */
  const createLink = async (kind, userId, email = null) => {
    const token = randomBytes(32).toString('base64url');
    // An account has one pending change, the new one replaces it
    await db.query(
      `insert into login.mail_tokens (token_hash, kind, user_id, expires_at, email)
       values ($1, $2, $3, now() + make_interval(secs => $4), $5)
       on conflict (user_id) where kind = 'change'
       do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at, email = excluded.email`,
      [hashToken(token), kind, userId, KINDS[kind].seconds, email]);
    return `${site}/#${kind}=${token}`;
  };

  const configured = () => Boolean(smtp.host && smtp.from);
  // Each kind has its own budget per mailbox
  const takeMailbox = (kind, email) => limits.take('mailbox', `${kind} ${email.toLowerCase()}`);

  const post = async (kind, user, link) => {
    if (!configured()) {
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

  const deliver = async (kind, user) => {
    // Silently: an answer that says so would tell that the account exists. The
    // links already sent stay valid: a stranger who uses the budget up cannot
    // lock the owner out
    if (!await takeMailbox(kind, user.email)) return;
    await post(kind, user, await createLink(kind, user.id));
  };

  const running = new Set();
  const inBackground = (kind, user, work) => {
    const task = work()
      .catch((error) => logError(`[login] ${kind} mail to user ${user.id} failed:`, error))
      .finally(() => running.delete(task));
    running.add(task);
  };
  return {
    createLink,
    configured,
    // Not awaited: how long a request takes must not tell whether a mail went out
    send: (kind, user) => inBackground(kind, user, () => deliver(kind, user)),
    /**
     * The link to a new address, sent there. False if that mailbox has had its
     * share; a link sent before stays as it is.
     */
    sendChange: async (userId, email) => {
      if (!await takeMailbox('change', email)) return false;
      const link = await createLink('change', userId, email);
      const user = { id: userId, email };
      inBackground('change', user, () => post('change', user, link));
      return true;
    },
    /** For the tests and the shutdown. */
    settled: () => Promise.all([...running]),
  };
};
