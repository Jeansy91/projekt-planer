// Web Push with WebCrypto only: message encryption (RFC 8291, RFC 8188) and VAPID (RFC 8292)

export type PushSubscription = { endpoint: string; p256dh: string; auth: string };

const PUSH_HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/;
const RECORD_SIZE = 4096;
const TTL_SECONDS = 12 * 60 * 60;
const TIMEOUT_MS = 10_000;
// A newer reminder replaces an undelivered one. 32 base64url characters is the maximum.
const TOPIC = 'projekt-planer-daily-reminders00';
const P256 = { name: 'ECDH', namedCurve: 'P-256' };

const encoder = new TextEncoder();

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const concat = (...parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

/** The server later POSTs to the endpoint, so only the known push services are accepted. */
export const isPushEndpoint = (endpoint: string) => {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && PUSH_HOSTS.test(url.hostname);
};

/** Uncompressed P-256 point of a JWK, as browsers expect the application server key. */
export const publicKeyOf = (jwk: JsonWebKey) =>
  toBase64Url(concat(Uint8Array.of(4), fromBase64Url(jwk.x!), fromBase64Url(jwk.y!)));

const hkdf = async (salt: BufferSource, ikm: BufferSource, info: BufferSource, length: number) => {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
};

/** The browser key of the subscription is no point on the curve. Retrying cannot help. */
export class UnusableKeyError extends Error {}

/** One aes128gcm record. `salt` and `serverKeys` are only passed by tests. */
export async function encrypt(
  plaintext: Uint8Array,
  { p256dh, auth }: { p256dh: string; auth: string },
  { salt = crypto.getRandomValues(new Uint8Array(16)), serverKeys }: { salt?: Uint8Array<ArrayBuffer>; serverKeys?: CryptoKeyPair } = {},
) {
  const keys = serverKeys ?? await crypto.subtle.generateKey(P256, false, ['deriveBits']) as CryptoKeyPair;
  const clientPublic = fromBase64Url(p256dh);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const clientKey = await crypto.subtle.importKey('raw', clientPublic, P256, false, []).catch(() => {
    throw new UnusableKeyError('Unusable subscription key');
  });
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, keys.privateKey, 256));

  const keyInfo = concat(encoder.encode('WebPush: info\0'), clientPublic, serverPublic);
  const ikm = await hkdf(fromBase64Url(auth), shared, keyInfo, 32);
  const contentKey = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  // 0x02 marks the last record
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, aesKey, concat(plaintext, Uint8Array.of(2)),
  ));

  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  return concat(header, serverPublic, sealed);
}

async function vapidAuthorization(endpoint: string, jwk: JsonWebKey, subject: string) {
  const encode = (value: unknown) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + TTL_SECONDS,
    sub: subject,
  })}`;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${publicKeyOf(jwk)}`;
}

/** Returns the status of the push service. Throws if there is no response. */
export async function sendPush(
  subscription: PushSubscription,
  payload: string,
  { vapidKeys, subject }: { vapidKeys: JsonWebKey; subject: string },
) {
  if (!isPushEndpoint(subscription.endpoint)) throw new Error('Endpoint is not a push service');
  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(subscription.endpoint, vapidKeys, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(TTL_SECONDS),
      Urgency: 'normal',
      Topic: TOPIC,
    },
    body: await encrypt(encoder.encode(payload), subscription),
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.status;
}
