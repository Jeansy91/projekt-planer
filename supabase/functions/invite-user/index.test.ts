import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadHandler, jwt, ME, VICTIM, PROJECT } from '../_test/harness.ts';

const BASE_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://k', SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon',
  SMTP_HOSTNAME: 'smtp', SMTP_FROM: 'noreply@x.de',
};
let project: any, membership: any, users: any[];
let mails: any[], deleted: string[];

beforeEach(() => {
  project = { title: 'Mein Projekt', owner_id: ME };
  membership = null;
  users = [];
  mails = [];
  deleted = [];
  (globalThis as any).__sendMail = async (m: any) => { mails.push(m); };
  (globalThis as any).__createClient = () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      admin: {
        listUsers: async () => ({ data: { users } }),
        deleteUser: async (id: string) => { deleted.push(id); },
      },
    },
    from: (table: string) => {
      const q: any = {
        select: () => q, eq: () => q, delete: () => q,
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
});
