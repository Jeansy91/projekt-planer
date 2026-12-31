import { createHmac } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTokenVerifier } from './token.js';

const SECRET = 's'.repeat(40);
const NOW = 1_800_000_000;
const SUB = '11111111-1111-4111-8111-111111111111';
const claims = { sub: SUB, role: 'authenticated', aud: 'authenticated', exp: NOW + 600 };

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (payload, header = { alg: 'HS256', typ: 'JWT' }, secret = SECRET, hash = 'sha256') => {
  const data = `${encode(header)}.${encode(payload)}`;
  return `${data}.${createHmac(hash, secret).update(data).digest('base64url')}`;
};
const verify = createTokenVerifier(SECRET, () => NOW);
const without = (name) => Object.fromEntries(Object.entries(claims).filter(([key]) => key !== name));

describe('access token', () => {
  it('returns all claims of a signed-in user', () => {
    const full = { ...claims, email: 'a@b.de', session_id: SUB, aal: 'aal1' };

    expect(verify(sign(full))).toStrictEqual(full);
  });

  // PostgREST accepted all of these, the audience was not configured there
  it.each([
    ['another audience', { ...claims, aud: 'other' }],
    ['no audience', without('aud')],
    ['an expiry within the leeway', { ...claims, exp: NOW - 29 }],
    ['a start within the leeway', { ...claims, nbf: NOW + 29, iat: NOW + 29 }],
  ])('accepts %s', (_name, payload) => {
    expect(verify(sign(payload)).sub).toBe(SUB);
  });

  it.each([
    ['service_role', { ...claims, role: 'service_role' }],
    ['anon', { ...claims, role: 'anon' }],
    ['the role postgres', { ...claims, role: 'postgres' }],
    ['a list of roles', { ...claims, role: ['authenticated'] }],
    ['no role', without('role')],
    ['no subject', without('sub')],
    ['a subject that is no UUID', { ...claims, sub: "' or true --" }],
    ['no expiry', without('exp')],
    ['an expiry as text', { ...claims, exp: String(NOW + 600) }],
    ['an expired token', { ...claims, exp: NOW - 31 }],
    ['a start in the future', { ...claims, nbf: NOW + 31 }],
    ['an issue date in the future', { ...claims, iat: NOW + 31 }],
    ['a start as text', { ...claims, nbf: 'now' }],
    ['a list as claims', [claims]],
    ['no claims', null],
  ])('refuses %s', (_name, payload) => {
    expect(() => verify(sign(payload))).toThrow();
  });

  it.each([
    ['alg none', `${encode({ alg: 'none' })}.${encode(claims)}.`],
    ['alg none with a signature', sign(claims, { alg: 'none' })],
    ['another algorithm', sign(claims, { alg: 'HS512' }, SECRET, 'sha512')],
    ['HS256 in another case', sign(claims, { alg: 'hs256' })],
    ['a critical header', sign(claims, { alg: 'HS256', crit: ['x'] })],
    ['a wrong secret', sign(claims, undefined, 'x'.repeat(40))],
    ['changed claims', sign(claims).replace(/\.[^.]+\./, `.${encode({ ...claims, sub: SUB.replace('1', '2') })}.`)],
    ['a short signature', sign(claims).slice(0, -4)],
    ['a fourth part', `${sign(claims)}.x`],
    ['two parts', sign(claims).split('.').slice(0, 2).join('.')],
    ['no JSON', 'a.b.c'],
    ['nothing', ''],
    ['a huge token', sign({ ...claims, more: 'x'.repeat(20_000) })],
  ])('refuses %s', (_name, token) => {
    expect(() => verify(token)).toThrow();
  });

  it('says that a token has expired', () => {
    expect(() => verify(sign({ ...claims, exp: NOW - 60 }))).toThrow('JWT expired');
  });
});
