import { describe, it, expect, vi, afterEach } from 'vitest';
import { encrypt, UnusableKeyError, fromBase64Url, isPushEndpoint, publicKeyOf, sendPush, toBase64Url } from './webPush.ts';

// RFC 8291, Appendix A
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const jwkOf = (publicKey: string, privateKey: string): JsonWebKey => {
  const point = fromBase64Url(publicKey);
  return { kty: 'EC', crv: 'P-256', x: toBase64Url(point.slice(1, 33)), y: toBase64Url(point.slice(33)), d: privateKey };
};
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: RFC.uaPublic, auth: RFC.auth };
const vapidKeys = jwkOf(RFC.asPublic, RFC.asPrivate);

describe('encrypt', () => {
  it('should produce the message of RFC 8291 Appendix A', async () => {
    const P256 = { name: 'ECDH', namedCurve: 'P-256' };
    const serverKeys = {
      privateKey: await crypto.subtle.importKey('jwk', vapidKeys, P256, false, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('raw', fromBase64Url(RFC.asPublic), P256, true, []),
    };
    const body = await encrypt(new TextEncoder().encode(RFC.plaintext), subscription, {
      salt: fromBase64Url(RFC.salt), serverKeys,
    });
    expect(toBase64Url(body)).toBe(RFC.body);
  });

  it('should report a browser key that is no point on the curve', async () => {
    await expect(encrypt(new Uint8Array(1), { ...subscription, p256dh: 'B'.repeat(87) })).rejects.toThrow(UnusableKeyError);
  });

  it('should use a new salt and key for every message', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => encrypt(new Uint8Array(1), subscription)));
    expect(a.slice(0, 16)).not.toEqual(b.slice(0, 16));
    expect(a.slice(21, 86)).not.toEqual(b.slice(21, 86));
  });
});

describe('isPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/x',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://web.push.apple.com/x',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
  ])('should accept %s', (endpoint) => {
    expect(isPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    'https://fcm.googleapis.com.evil.test/x', 'https://evil.test/fcm.googleapis.com',
    'https://fcm.googleapis.com@evil.test', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:22/',
    'http://fcm.googleapis.com/x', 'https://evil.test\\@fcm.googleapis.com/x', 'https://evilpush.apple.com/x',
    'https://push.apple.com/x', 'https://a.fcm.googleapis.com/x', 'https://127.0.0.1/', 'nonsense',
  ])('should reject %s', (endpoint) => {
    expect(isPushEndpoint(endpoint)).toBe(false);
  });
});

describe('sendPush', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('should POST an encrypted message with a valid VAPID token', async () => {
    const requests: [string, any][] = [];
    vi.stubGlobal('fetch', async (url: string, init: any) => {
      requests.push([url, init]);
      return new Response(null, { status: 201 });
    });

    expect(await sendPush(subscription, 'hi', { vapidKeys, subject: 'https://app.example' })).toBe(201);

    const [url, init] = requests[0];
    expect(url).toBe(subscription.endpoint);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '43200', Urgency: 'normal' });
    expect(init.headers.Topic).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const [, token, key] = init.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(key).toBe(RFC.asPublic);
    expect(publicKeyOf(vapidKeys)).toBe(RFC.asPublic);
    const [header, claims, signature] = token.split('.');
    const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
    expect(decode(header)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(decode(claims)).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'https://app.example' });
    expect(decode(claims).exp - Date.now() / 1000).toBeGreaterThan(43000);
    expect(decode(claims).exp - Date.now() / 1000).toBeLessThanOrEqual(43200);
    const publicKey = await crypto.subtle.importKey(
      'raw', fromBase64Url(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'],
    );
    expect(await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publicKey, fromBase64Url(signature),
      new TextEncoder().encode(`${header}.${claims}`),
    )).toBe(true);
  });

  it('should not send to a host that is no push service', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(sendPush({ ...subscription, endpoint: 'https://evil.test/x' }, 'hi', { vapidKeys, subject: 'x' }))
      .rejects.toThrow('not a push service');
    expect(fetch).not.toHaveBeenCalled();
  });
});
