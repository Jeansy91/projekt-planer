/** The VAPID key pair (private JWK) of this instance, generated on first use. */
export async function loadVapidKeys(db) {
  const read = async () => (await db.query('select vapid_keys from public.push_config'))[0].vapid_keys;
  const stored = await read();
  if (stored) return stored;
  const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  // Only the first writer matches; everyone else reads that key
  await db.query('update public.push_config set vapid_keys = $1 where vapid_keys is null',
    [await crypto.subtle.exportKey('jwk', privateKey)]);
  return read();
}
