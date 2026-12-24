import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, seen, reply, preflight, parseError, ME, VICTIM, PROJECT } from '../_test/harness.ts';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon',
  SMTP_HOSTNAME: 'smtp', SMTP_FROM: 'noreply@x.de',
};
let project: any, membership: any, users: any[];
let mails: any[], deleted: string[], steps: string[];

beforeEach(() => {
  project = { title: 'Mein Projekt', owner_id: ME };
  membership = null;
  users = [];
  mails = [];
  deleted = [];
  steps = [];
  (globalThis as any).__sendMail = async (m: any) => { mails.push(m); steps.push('send'); };
  (globalThis as any).__createClient = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      admin: {
        listUsers: async () => ({ data: { users } }),
        deleteUser: async (id: string) => { deleted.push(id); steps.push('delete user'); },
      },
    },
    from: (table: string) => {
      const q: any = {
        select: () => q, eq: () => q, delete: () => { steps.push(`delete ${table}`); return q; },
        maybeSingle: async () => ({ data: table === 'projects' ? project : table === 'project_members' ? membership : null }),
        then: (r: any) => r({ data: null }),
      };
      return q;
    },
  });
});

const call = async (body: any, { env = {}, origin }: { env?: Record<string, string>; origin?: string } = {}) => {
  const h = await loadHandler('../invite-user/index.ts', { ...BASE_ENV, ...env });
  const headers: Record<string, string> = { Authorization: `Bearer ${jwt('aal1')}` };
  if (origin) headers.origin = origin;
  return h(new Request('http://f', { method: 'POST', headers, body: JSON.stringify(body) }));
};
const ok = { email: 'a@b.de', projectId: PROJECT };
const URLENV = { PROJEKT_PLANER_URL: 'https://app.example' };

describe('invite-user', () => {
  it('positive: owner invites, mail goes out with configured URL', async () => {
    const res = await call(ok, { env: URLENV });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: true });
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toBe('a@b.de');
    expect(mails[0].html).toContain('https://app.example/?project=');
  });

  it('positive: project admin may invite', async () => {
    project = { title: 'P', owner_id: VICTIM };
    membership = { role: 'admin' };
    expect((await call(ok, { env: URLENV })).status).toBe(200);
  });

  it('EF-4: non-member gets 403 and no mail', async () => {
    project = { title: 'Fremd', owner_id: VICTIM };
    const res = await call(ok, { env: URLENV });
    expect(res.status).toBe(403);
    expect(mails).toEqual([]);
  });

  it('EF-4: editor member gets 403', async () => {
    project = { title: 'P', owner_id: VICTIM };
    membership = { role: 'editor' };
    expect((await call(ok, { env: URLENV })).status).toBe(403);
  });

  it('EF-4: missing or non-uuid projectId gets 400', async () => {
    expect((await call({ email: 'a@b.de' }, { env: URLENV })).status).toBe(400);
    expect((await call({ email: 'a@b.de', projectId: 'x' }, { env: URLENV })).status).toBe(400);
  });

  it('EF-4: multi-recipient / malformed emails get 400', async () => {
    for (const email of ['a@b.de,c@d.de', 'a@b.de;c@d.de', 'a@b.de c@d.de', '<a@b.de>', '"x"@b.de', 'a@@b.de', 'nope', 'a@b.de>', 123, 'a'.repeat(250) + '@b.de']) {
      const res = await call({ email, projectId: PROJECT }, { env: URLENV });
      expect(res.status, String(email)).toBe(400);
    }
    expect(mails).toEqual([]);
  });

  it('EF-5: unauthorized caller cannot delete a never-signed-in account', async () => {
    project = { title: 'Fremd', owner_id: VICTIM };
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: null }];
    expect((await call(ok, { env: URLENV })).status).toBe(403);
    expect(deleted).toEqual([]);
  });

  it('EF-5: confirmed but never-signed-in account is treated as registered', async () => {
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: '2026-01-01' }];
    const res = await call(ok, { env: URLENV });
    expect(await res.json()).toEqual({ success: true, registered: true });
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  });

  it('EF-5: authorized caller cleans up unconfirmed ghost (case-insensitive match)', async () => {
    users = [{ id: VICTIM, email: 'A@B.de', last_sign_in_at: null, email_confirmed_at: null }];
    const res = await call(ok, { env: URLENV });
    expect(res.status).toBe(200);
    expect(deleted).toEqual([VICTIM]);
    expect(mails).toHaveLength(1);
  });

  const ghost = { id: VICTIM, email: 'a@b.de', last_sign_in_at: null, email_confirmed_at: null };

  it('should delete a ghost only after the mail is sent', async () => {
    users = [ghost];
    expect((await call(ok, { env: URLENV })).status).toBe(200);
    expect(steps).toEqual(['send', 'delete user', 'delete profiles']);
  });

  it('should keep a ghost when no mail can be sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    users = [ghost];
    expect((await call(ok)).status).toBe(400);
    expect((await call(ok, { origin: 'https://x.de/path' })).status).toBe(400);
    expect((await call(ok, { env: { ...URLENV, SMTP_HOSTNAME: '' } })).status).toBe(500);
    expect((await call(ok, { env: { ...URLENV, SMTP_FROM: '' } })).status).toBe(500);
    (globalThis as any).__sendMail = async () => { throw new Error('smtp down'); };
    expect((await call(ok, { env: URLENV })).status).toBe(500);
    expect(steps).toEqual([]);
  });

  it('EF-3: configured URL wins over a hostile Origin header', async () => {
    await call(ok, { env: URLENV, origin: 'https://evil.example' });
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
    await call(ok, { env: { PROJEKT_PLANER_URL: `https://a.de/"'<b>` } });
    expect(mails[0].html).not.toContain(`"'<b>`);
    expect(mails[0].html).toContain('&quot;&#39;&lt;b&gt;');
  });

  const answer = async (...args: Parameters<typeof call>) => seen(await call(...args));
  const nothingWritten = () => {
    expect(deleted).toEqual([]);
    expect(mails).toEqual([]);
  };
  const raw = async (body?: string, { method = 'POST', auth = true } = {}) => {
    const h = await loadHandler('../invite-user/index.ts', { ...BASE_ENV, ...URLENV });
    const headers: Record<string, string> = auth ? { Authorization: `Bearer ${jwt('aal1')}` } : {};
    return seen(await h(new Request('http://f', { method, headers, body })));
  };

  it('should answer the preflight', async () => {
    expect(await raw(undefined, { method: 'OPTIONS', auth: false })).toEqual(preflight);
  });

  it('should reject a missing header and a bad token', async () => {
    expect(await raw(JSON.stringify(ok), { auth: false })).toEqual(reply(401, { error: 'Missing authorization' }));
    for (const result of [{ data: { user: null }, error: null }, { data: { user: { id: ME } }, error: { message: 'x' } }]) {
      (globalThis as any).__createClient = () => ({ auth: { getUser: async () => result } });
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
    expect(await answer(ok, { env: URLENV })).toEqual(reply(200, { success: true, emailSent: true }));
    users = [{ id: VICTIM, email: 'a@b.de', last_sign_in_at: '2026-01-01' }];
    expect(await answer(ok, { env: URLENV })).toEqual(reply(200, { success: true, registered: true }));
  });

  it('should refuse to send without a usable app URL or SMTP', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await answer(ok, { origin: 'https://x.de/path' })).toEqual(reply(400, { error: 'Invalid origin' }));
    expect(await answer(ok)).toEqual(reply(400, { success: false, error: 'Unknown app URL' }));
    expect(await answer(ok, { env: { ...URLENV, SMTP_FROM: '' } }))
      .toEqual(reply(500, { success: false, error: 'Email service not configured' }));
    expect(console.error).toHaveBeenCalledWith('SMTP not configured');
    expect(mails).toEqual([]);
  });

  it('should log and report exceptions', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await raw('{nope')).toEqual(reply(500, { error: await parseError('{nope') }));
    (globalThis as any).__sendMail = async () => { throw new Error('smtp down'); };
    expect(await answer(ok, { env: URLENV })).toEqual(reply(500, { error: 'smtp down' }));
    expect(console.error).toHaveBeenCalledWith('invite-user error:', 'smtp down');
  });
});
