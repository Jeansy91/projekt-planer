import { describe, it, expect, vi, beforeEach } from 'vitest';
import { inviteMember, resendInvite } from './supabaseMembers';

const sb = vi.hoisted(() => ({ invite: vi.fn() }));

vi.mock('./supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('./authClient', () => ({ refreshSession: async () => {} }));
vi.mock('./api', () => ({ inviteMember: sb.invite }));

let fetchMock;
const answer = (body, status = 200) => fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const succeed = () => answer({ success: true });
const dataError = () => answer({ error: 'code_from_data' });
const non2xx = () => answer({ error: 'code_from_context' }, 403);

beforeEach(() => {
  vi.restoreAllMocks();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  sb.invite.mockReset();
  sb.invite.mockResolvedValue({ data: { success: true, pending: true }, error: null });
});

describe.each([
  ['inviteMember', () => inviteMember('p1', 'a@b.c', 'viewer')],
  ['resendInvite', () => resendInvite('p1', 'a@b.c')],
])('%s function call', (_label, run) => {
  it('sends the address and the project to invite-user', async () => {
    succeed();
    await run();
    expect(fetchMock.mock.calls).toStrictEqual([['/functions/v1/invite-user', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@b.c","projectId":"p1"}',
    }]]);
  });
});

describe('inviteMember result', () => {
  it('returns the invite_member result on success', async () => {
    succeed();
    expect(await inviteMember('p1', 'a@b.c', 'viewer')).toStrictEqual({ success: true, pending: true });
    expect(sb.invite.mock.calls).toStrictEqual([
      ['p1', 'a@b.c', 'viewer'],
    ]);
  });

  it('returns the RPC error message when invite_member fails', async () => {
    succeed();
    sb.invite.mockResolvedValue({ data: null, error: { message: 'rpc failed' } });
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'rpc failed' });
  });

  it('returns email_failed for data.error without calling the RPC', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    dataError();
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'email_failed' });
    expect(log.mock.calls).toStrictEqual([['Function invite-user failed:', 'code_from_data']]);
    expect(sb.invite).not.toHaveBeenCalled();
  });

  it('returns email_failed for a non-2xx response without calling the RPC', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    non2xx();
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'email_failed' });
    expect(log.mock.calls).toStrictEqual([['Function invite-user failed:', 'code_from_context']]);
    expect(sb.invite).not.toHaveBeenCalled();
  });
});

describe('invite-user refused by a limit', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer({ error: 'rate_limited' }, 429);
  });

  it('is told apart by inviteMember, which makes no invitation', async () => {
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'rate_limited' });
    expect(sb.invite).not.toHaveBeenCalled();
  });

  it('is told apart by resendInvite', async () => {
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'rate_limited' });
  });
});

describe('resendInvite result', () => {
  it('reports success', async () => {
    succeed();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: true });
  });

  it('reports failure for data.error', async () => {
    dataError();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'code_from_data' });
  });

  it('reports failure for a non-2xx response', async () => {
    non2xx();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'code_from_context' });
  });
});
