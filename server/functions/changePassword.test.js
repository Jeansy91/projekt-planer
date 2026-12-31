import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp, post, json, seen, reply, stubServices, factorsPath, ME } from './testServices.js';

let updates;
let signIns;
let updateResult;
let calls;

beforeEach(() => {
  updates = [];
  signIns = [];
  updateResult = () => json({});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  calls = stubServices({
    'GET /user': () => json({ id: ME, email: 'me@x.de' }),
    [`GET ${factorsPath}`]: () => json([]),
    'POST /token': ({ body }) => { signIns.push(body); return json({}); },
    [`PUT /admin/users/${ME}`]: ({ body }) => { updates.push([ME, body]); return updateResult(); },
  });
});

afterEach(() => vi.unstubAllGlobals());

const call = async (body) => seen(await post(createApp(), 'change-password', { body }));
const ok = JSON.stringify({ oldPassword: 'pw', newPassword: 'next' });

describe('change-password', () => {
  it('should set the new password of the calling user', async () => {
    expect(await call(ok)).toEqual(reply(200, { success: true }));
    expect(signIns).toEqual([{ email: 'me@x.de', password: 'pw' }]);
    expect(updates).toEqual([[ME, { password: 'next' }]]);
  });

  it('should only check the old password in verify-only mode', async () => {
    expect(await call(JSON.stringify({ oldPassword: 'pw', verifyOnly: true }))).toEqual(reply(200, { success: true }));
    expect(signIns).toEqual([{ email: 'me@x.de', password: 'pw' }]);
    expect(updates).toEqual([]);
  });

  it.each([
    [{}, 'oldPassword required'],
    [{ newPassword: 'next' }, 'oldPassword required'],
    [{ verifyOnly: true }, 'oldPassword required'],
    [{ oldPassword: 'pw' }, 'newPassword required'],
    [{ oldPassword: 'pw', newPassword: '' }, 'newPassword required'],
  ])('should answer 400 for %o before any lookup', async (body, error) => {
    expect(await call(JSON.stringify(body))).toEqual(reply(400, { error }));
    expect(calls).toEqual([]);
  });

  it('should report a rejected update', async () => {
    updateResult = () => json({ msg: 'too weak' }, 422);
    expect(await call(ok)).toEqual(reply(500, { error: 'too weak' }));
  });

  it('should answer 500 when the update throws', async () => {
    updateResult = () => { throw new Error('boom'); };
    expect(await call(ok)).toEqual(reply(500, { error: 'Internal error' }));
  });

  it('should answer 500 for a body that is no JSON, without quoting it in the log', async () => {
    expect(await call('{"oldPassword": secret}')).toEqual(reply(500, { error: 'Internal error' }));
    expect(calls).toEqual([]);
    expect(vi.mocked(console.error).mock.calls.join()).not.toContain('secret');
  });
});
