import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createApp, fakeLogin, post, seen, reply, APP_URL, ME, VICTIM, PROJECT } from './testServices.js';

vi.mock('nodemailer', () => ({
  default: {
    createTransport: (options) => ({
      sendMail: (message) => {
        globalThis.__transport = options;
        return globalThis.__sendMail(message);
      },
    }),
  },
}));

const SMTP = { host: 'smtp', port: 465, from: 'noreply@x.de' };
let project, membership, users;
let mails, deleted, steps;

const db = {
  query: async (sql, values) => {
    if (sql.includes('delete from login.users')) {
      deleted.push(values[0]);
      steps.push('delete user');
      return [];
    }
    if (sql.includes('from public.projects')) return project ? [project] : [];
    if (sql.includes('from public.project_members')) return membership ? [membership] : [];
    // The login keeps addresses in lower case
    expect(sql).toContain('from login.users u where email = $1');
    return users.filter((u) => u.email === values[0])
      .map((u) => ({ ...u, ghost: !u.email_verified && !u.signed_in && !u.has_password }));
  },
};

beforeEach(() => {
  project = { title: 'Mein Projekt', owner_id: ME };
  membership = null;
  users = [];
  mails = [];
  deleted = [];
  steps = [];
  globalThis.__sendMail = async (m) => { mails.push(m); steps.push('send'); };
});

const call = (body, { appUrl, smtp = {}, origin, login } = {}) => post(
  createApp({ db, login, appUrl, smtp: { ...SMTP, ...smtp } }),
  'invite-user',
  { body: JSON.stringify(body), origin: origin ?? appUrl ?? APP_URL },
);
const ok = { email: 'a@b.de', projectId: PROJECT };
const URLENV = { appUrl: APP_URL };

describe('invite-user', () => {
  it('positive: owner invites, mail goes out with configured URL', async () => {
    const res = await call(ok, URLENV);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: true });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe('a@b.de');
    expect(mails[0].html).toContain('https://app.example/?project=');
  });

  it('positive: project admin may invite', async () => {
    project = { title: 'P', owner_id: VICTIM };
    membership = { role: 'admin' };
    expect((await call(ok, URLENV)).status).toBe(200);
  });

  it('EF-4: non-member gets 403 and no mail', async () => {
    project = { title: 'Fremd', owner_id: VICTIM };
    const res = await call(ok, URLENV);
    expect(res.status).toBe(403);
    expect(mails).toEqual([]);
  });

  it('EF-4: editor member gets 403', async () => {
    project = { title: 'P', owner_id: VICTIM };
    membership = { role: 'editor' };
    expect((await call(ok, URLENV)).status).toBe(403);
  });

  it('EF-4: missing or non-uuid projectId gets 400', async () => {
    expect((await call({ email: 'a@b.de' }, URLENV)).status).toBe(400);
    expect((await call({ email: 'a@b.de', projectId: 'x' }, URLENV)).status).toBe(400);
  });

  it('EF-4: multi-recipient / malformed emails get 400', async () => {
    for (const email of ['a@b.de,c@d.de', 'a@b.de;c@d.de', 'a@b.de c@d.de', '<a@b.de>', '"x"@b.de', 'a@@b.de', 'nope', 'a@b.de>', 123, 'a'.repeat(250) + '@b.de']) {
      const res = await call({ email, projectId: PROJECT }, URLENV);
      expect(res.status, String(email)).toBe(400);
    }
    expect(mails).toEqual([]);
  });

  it('EF-5: unauthorized caller cannot delete a never-signed-in account', async () => {
    project = { title: 'Fremd', owner_id: VICTIM };
    users = [{ id: VICTIM, email: 'a@b.de', signed_in: false, email_verified: false }];
    expect((await call(ok, URLENV)).status).toBe(403);
    expect(deleted).toEqual([]);
  });

  it.each([
    ['confirmed but never signed in', { email_verified: true, signed_in: false }],
    ['signed in', { email_verified: false, signed_in: true }],
  ])('EF-5: an account that is %s is treated as registered', async (_name, state) => {
    users = [{ id: VICTIM, email: 'a@b.de', ...state }];
    const res = await call(ok, URLENV);
    expect(await res.json()).toEqual({ success: true, registered: true });
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('EF-5: authorized caller cleans up unconfirmed ghost (case-insensitive match)', async () => {
    users = [{ id: VICTIM, email: 'a@b.de', signed_in: false, email_verified: false }];
    const res = await call({ ...ok, email: 'A@B.de' }, URLENV);
    expect(res.status).toBe(200);
    expect(deleted).toEqual([VICTIM]);
    expect(mails).toHaveLength(1);
  });

  const ghost = { id: VICTIM, email: 'a@b.de', signed_in: false, email_verified: false };

  it('should delete a ghost only after the mail is sent', async () => {
    users = [ghost];
    expect((await call(ok, URLENV)).status).toBe(200);
    expect(steps).toEqual(['send', 'delete user']);
  });

  it('should keep a ghost when no mail can be sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    users = [ghost];
    expect((await call(ok, { ...URLENV, smtp: { host: '' } })).status).toBe(500);
    expect((await call(ok, { ...URLENV, smtp: { from: '' } })).status).toBe(500);
    globalThis.__sendMail = async () => { throw new Error('smtp down'); };
    expect((await call(ok, URLENV)).status).toBe(500);
    expect(steps).toEqual([]);
  });

  const unconfirmed = { ...ghost, has_password: true };

  it('should send to an unconfirmed account with a password and keep it', async () => {
    users = [unconfirmed];
    const res = await call(ok, URLENV);
    expect(await res.json()).toEqual({ success: true, emailSent: true });
    expect(mails).toHaveLength(1);
    expect(deleted).toEqual([]);
  });

  const takes = (login) => login.log.filter(([name]) => name === 'take').map(([, ...args]) => args);

  it('should count each mail for the inviting account and the mailbox', async () => {
    const login = fakeLogin();
    await call({ ...ok, email: 'A@B.de' }, { ...URLENV, login });
    expect(takes(login)).toEqual([['inviteMail', ME], ['mailbox', 'invite a@b.de']]);
  });

  it.each(['inviteMail', 'mailbox'])('should answer 429 when the limit %s is used up, and change nothing', async (used) => {
    users = [ghost];
    const login = fakeLogin({ take: (name) => name !== used });
    expect(await seen(await call(ok, { ...URLENV, login }))).toEqual(reply(429, { error: 'rate_limited' }));
    expect(steps).toEqual([]);
  });

  it('should not count against the mailbox when the account has used up its share', async () => {
    const login = fakeLogin({ take: () => false });
    await call(ok, { ...URLENV, login });
    expect(takes(login)).toEqual([['inviteMail', ME]]);
  });

  it.each([
    ['a stranger', () => { project = { title: 'Fremd', owner_id: VICTIM }; }, {}],
    ['a registered address', () => { users = [{ ...ghost, email_verified: true }]; }, {}],
    ['a server without SMTP', () => {}, { smtp: { host: '' } }],
  ])('should count nothing for %s', async (_name, arrange, options) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    const login = fakeLogin();
    await call(ok, { ...URLENV, ...options, login });
    expect(takes(login)).toEqual([]);
  });

  // PROJEKT_PLANER_URL is required, so the Origin header never becomes the link
  it('EF-3: a second name of the server does not end up in the mail', async () => {
    const app = createApp({ db, appUrl: APP_URL, smtp: SMTP });
    const res = await post(app, 'invite-user', {
      body: JSON.stringify(ok), origin: 'https://second.example', headers: { host: 'second.example' },
    });
    expect(res.status).toBe(200);
    expect(mails[0].html).not.toContain('second.example');
    expect(mails[0].html).toContain(`${APP_URL}/?project=`);
  });

  it('EF-3: template escapes origin and URL', async () => {
    await call(ok, { appUrl: `https://a.de/"'<b>`, origin: 'https://a.de' });
    expect(mails[0].html).not.toContain(`"'<b>`);
    expect(mails[0].html).toContain('&quot;&#39;&lt;b&gt;');
  });

  const answer = async (...args) => seen(await call(...args));
  const nothingWritten = () => {
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  };
  const raw = async (body) => seen(await post(createApp({ db, ...URLENV, smtp: SMTP }), 'invite-user', { body }));

  it('should answer every rejected request with exactly these responses', async () => {
    users = [{ id: VICTIM, email: 'a@b.de', signed_in: true }];
    expect(await answer({ projectId: PROJECT })).toEqual(reply(400, { error: 'Email required' }));
    expect(await answer({ email: 'nope', projectId: PROJECT })).toEqual(reply(400, { error: 'Invalid email' }));
    expect(await answer({ email: 'a@b.de' })).toEqual(reply(400, { error: 'Valid projectId required' }));
    project = { title: 'Fremd', owner_id: VICTIM };
    expect(await answer(ok)).toEqual(reply(403, { error: 'Forbidden' }));
    nothingWritten();
  });

  it('should answer every accepted request with exactly these responses', async () => {
    expect(await answer(ok, URLENV)).toEqual(reply(200, { success: true, emailSent: true }));
    users = [{ id: VICTIM, email: 'a@b.de', signed_in: true }];
    expect(await answer(ok, URLENV)).toEqual(reply(200, { success: true, registered: true }));
  });

  it('should refuse to send without SMTP', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await answer(ok, { ...URLENV, smtp: { from: '' } }))
      .toEqual(reply(500, { success: false, error: 'Email service not configured' }));
    expect(console.error).toHaveBeenCalledWith('SMTP not configured');
    expect(mails).toEqual([]);
  });

  it('should log and report exceptions', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await raw('{nope')).toEqual(reply(500, { error: 'Internal error' }));
    globalThis.__sendMail = async () => { throw new Error('smtp down'); };
    expect(await answer(ok, URLENV)).toEqual(reply(500, { error: 'Internal error' }));
    expect(console.error).toHaveBeenCalledWith('invite-user error:', 'smtp down');
  });

  it('should not wait for a mail server that does not answer', async () => {
    await call(ok, URLENV);
    expect(globalThis.__transport).toMatchObject({
      host: 'smtp', port: 465, secure: true, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    });
    expect(globalThis.__transport.auth).toBeUndefined();
  });

  it('should log neither the address of the mail server error nor tokens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.__sendMail = async () => { throw new Error('550 <a@b.de> unknown, see https://mail.example/x?t=1'); };
    await call(ok, URLENV);
    expect(console.error).toHaveBeenCalledWith('invite-user error:', '550 <<address>> unknown, see <url>');
  });
});
