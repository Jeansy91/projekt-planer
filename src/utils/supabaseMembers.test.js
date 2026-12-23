import { describe, it, expect, vi, beforeEach } from 'vitest';
import { inviteMember, resendInvite } from './supabaseMembers';

const sb = vi.hoisted(() => ({ getSession: vi.fn(), invoke: vi.fn(), rpc: vi.fn() }));

vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: sb.getSession },
    functions: { invoke: sb.invoke },
    rpc: sb.rpc,
  },
}));

const withSession = () => sb.getSession.mockResolvedValue({ data: { session: { access_token: 'tok' } } });
const withoutSession = () => sb.getSession.mockResolvedValue({ data: { session: null } });

const succeed = () => sb.invoke.mockResolvedValue({ data: { success: true }, error: null });
const dataError = () => sb.invoke.mockResolvedValue({ data: { error: 'code_from_data' }, error: null });
const non2xx = () => {
  const json = vi.fn(async () => ({ error: 'code_from_context' }));
  const error = { message: 'non-2xx', context: { json } };
  sb.invoke.mockResolvedValue({ data: null, error });
  return { json, error };
};

beforeEach(() => {
  vi.restoreAllMocks();
  sb.getSession.mockReset();
  sb.invoke.mockReset();
  sb.rpc.mockReset();
  sb.rpc.mockResolvedValue({ data: { success: true, pending: true }, error: null });
  withSession();
});

describe.each([
  ['inviteMember', () => inviteMember('p1', 'a@b.c', 'viewer')],
  ['resendInvite', () => resendInvite('p1', 'a@b.c')],
])('%s edge function call', (_label, run) => {
  const body = { email: 'a@b.c', projectId: 'p1' };

  it('sends the session token', async () => {
    succeed();
    await run();
    expect(sb.invoke.mock.calls).toStrictEqual([
      ['invite-user', { body, headers: { Authorization: 'Bearer tok' } }],
    ]);
  });

  it('sends no authorization header without a session', async () => {
    withoutSession();
    succeed();
    await run();
    expect(sb.invoke.mock.calls).toStrictEqual([['invite-user', { body, headers: {} }]]);
  });
});

describe('inviteMember result', () => {
  it('returns the invite_member result on success', async () => {
    succeed();
    expect(await inviteMember('p1', 'a@b.c', 'viewer')).toStrictEqual({ success: true, pending: true });
    expect(sb.rpc.mock.calls).toStrictEqual([
      ['invite_member', { p_project_id: 'p1', p_email: 'a@b.c', p_role: 'viewer' }],
    ]);
  });

  it('returns the RPC error message when invite_member fails', async () => {
    succeed();
    sb.rpc.mockResolvedValue({ data: null, error: { message: 'rpc failed' } });
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'rpc failed' });
  });

  it('returns email_failed for data.error without calling the RPC', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    dataError();
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'email_failed' });
    expect(log.mock.calls).toStrictEqual([['Invite prep error:', 'code_from_data']]);
    expect(sb.rpc).not.toHaveBeenCalled();
  });

  it('returns email_failed for a non-2xx response without calling the RPC', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { json, error } = non2xx();
    expect(await inviteMember('p1', 'a@b.c')).toStrictEqual({ success: false, error: 'email_failed' });
    expect(log.mock.calls).toStrictEqual([['Edge function invite-user failed:', error]]);
    expect(json).not.toHaveBeenCalled();
    expect(sb.rpc).not.toHaveBeenCalled();
  });
});

describe('resendInvite result', () => {
  it('reports success', async () => {
    succeed();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: true });
  });

  it('reports failure for data.error', async () => {
    dataError();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: false });
  });

  it('reports failure for a non-2xx response', async () => {
    const { json } = non2xx();
    expect(await resendInvite('p1', 'a@b.c')).toStrictEqual({ success: false });
    expect(json).not.toHaveBeenCalled();
  });
});
