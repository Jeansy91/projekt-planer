import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, post, json, seen, reply, preflight, AUTH_URL, ME, VICTIM, PROJECT } from './testServices.js';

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
let session;

const db = {
  query: async (sql, values) => {
    if (sql.startsWith('delete from public.profiles')) {
      steps.push('delete profiles');
      return [];
    }
    if (sql.includes('from public.projects')) return project ? [project] : [];
    if (sql.includes('from public.project_members')) return membership ? [membership] : [];
    expect(sql).toContain('from auth.users where lower(email) = lower($1)');
    return users.filter((u) => u.email.toLowerCase() === values[0].toLowerCase());
  },
};

beforeEach(() => {
  project = { title: 'Mein Projekt', owner_id: ME };
  membership = null;
  users = [];
  mails = [];
  deleted = [];
  steps = [];
  session = () => json({ id: ME });
  globalThis.__sendMail = async (m) => { mails.push(m); steps.push('send'); };
  vi.stubGlobal('fetch', async (input, opts = {}) => {
    const url = String(input);
    if (url === `${AUTH_URL}/user`) return session();
    expect(opts.method).toBe('DELETE');
    deleted.push(url.split('/').pop());
    steps.push('delete user');
    return json({});
  });
});

afterEach(() => vi.unstubAllGlobals());

const call = (body, { appUrl, smtp = {}, origin } = {}) => post(
  createApp({ db, appUrl, smtp: { ...SMTP, ...smtp } }),
  'invite-user',
  { body: JSON.stringify(body), headers: origin ? { origin } : {} },
);
const ok = { email: 'a@b.de', projectId: PROJECT };
const URLENV = { appUrl: 'https://app.example' };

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
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: null }];
    expect((await call(ok, URLENV)).status).toBe(403);
    expect(deleted).toEqual([]);
  });

  it('EF-5: confirmed but never-signed-in account is treated as registered', async () => {
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: '2026-01-01' }];
    const res = await call(ok, URLENV);
    expect(await res.json()).toEqual({ success: true, registered: true });
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('EF-5: authorized caller cleans up unconfirmed ghost (case-insensitive match)', async () => {
    users = [{ id: VICTIM, email: 'A@B.de', last_sign_in_at: null, email_confirmed_at: null }];
    const res = await call(ok, URLENV);
    expect(res.status).toBe(200);
    expect(deleted).toEqual([VICTIM]);
    expect(mails).toHaveLength(1);
  });

  const ghost = { id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: null };

  it('should delete a ghost only after the mail is sent', async () => {
    users = [ghost];
    expect((await call(ok, URLENV)).status).toBe(200);
    expect(steps).toEqual(['send', 'delete user', 'delete profiles']);
  });

  it('should keep a ghost when no mail can be sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    users = [ghost];
    expect((await call(ok)).status).toBe(400);
    expect((await call(ok, { origin: 'https://x.de/path' })).status).toBe(400);
    expect((await call(ok, { ...URLENV, smtp: { host: '' } })).status).toBe(500);
    expect((await call(ok, { ...URLENV, smtp: { from: '' } })).status).toBe(500);
    globalThis.__sendMail = async () => { throw new Error('smtp down'); };
    expect((await call(ok, URLENV)).status).toBe(500);
    expect(steps).toEqual([]);
  });

  it('EF-3: configured URL wins over a hostile Origin header', async () => {
    await call(ok, { ...URLENV, origin: 'https://evil.example' });
    expect(mails[0].html).not.toContain('evil.example');
    expect(mails[0].html).toContain('https://app.example');
  });

  it('EF-3: without configured URL a non-origin Origin header gets 400', async () => {
    for (const origin of ['https://x.de"><script>', 'javascript:alert(1)', 'https://x.de/path']) {
      expect((await call(ok, { origin })).status, origin).toBe(400);
    }
    expect(mails).toEqual([]);
  });

  it('EF-3: plain https Origin is accepted as fallback', async () => {
    const res = await call(ok, { origin: 'https://ok.example' });
    expect(res.status).toBe(200);
    expect(mails[0].html).toContain('https://ok.example/?project=');
  });

  it('EF-3: template escapes origin and URL', async () => {
    await call(ok, { appUrl: `https://a.de/"'<b>` });
    expect(mails[0].html).not.toContain(`"'<b>`);
    expect(mails[0].html).toContain('&quot;&#39;&lt;b&gt;');
  });

  const answer = async (...args) => seen(await call(...args));
  const nothingWritten = () => {
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  };
  const raw = async (body, { method = 'POST', auth } = {}) =>
    seen(await post(createApp({ db, ...URLENV, smtp: SMTP }), 'invite-user', { method, auth, body }));

  it('should answer the preflight', async () => {
    expect(await raw(undefined, { method: 'OPTIONS', auth: null })).toEqual(preflight);
  });

  it('should reject a missing header and a bad token', async () => {
    expect(await raw(JSON.stringify(ok), { auth: null })).toEqual(reply(401, { error: 'Missing authorization' }));
    for (const result of [() => json(null), () => json({ msg: 'x' }, 401)]) {
      session = result;
      // the token is checked before the body is read
      expect(await raw('{nope')).toEqual(reply(401, { error: 'Unauthorized' }));
    }
    nothingWritten();
  });

  it('should answer every rejected request with exactly these responses', async () => {
    users = [{ id: VICTIM, email: 'a@b.de' }];
    expect(await answer({ projectId: PROJECT })).toEqual(reply(400, { error: 'Email required' }));
    expect(await answer({ email: 'nope', projectId: PROJECT })).toEqual(reply(400, { error: 'Invalid email' }));
    expect(await answer({ email: 'a@b.de' })).toEqual(reply(400, { error: 'Valid projectId required' }));
    project = { title: 'Fremd', owner_id: VICTIM };
    expect(await answer(ok)).toEqual(reply(403, { error: 'Forbidden' }));
    nothingWritten();
  });

  it('should answer every accepted request with exactly these responses', async () => {
    expect(await answer(ok, URLENV)).toEqual(reply(200, { success: true, emailSent: true }));
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: '2026-01-01' }];
    expect(await answer(ok, URLENV)).toEqual(reply(200, { success: true, registered: true }));
  });

  it('should refuse to send without a usable app URL or SMTP', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await answer(ok, { origin: 'https://x.de/path' })).toEqual(reply(400, { error: 'Invalid origin' }));
    expect(await answer(ok)).toEqual(reply(400, { success: false, error: 'Unknown app URL' }));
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
