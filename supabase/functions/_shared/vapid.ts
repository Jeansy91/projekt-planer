/** The VAPID key pair (private JWK) of this instance, generated on first use. */
export async function loadVapidKeys(supabaseAdmin: any): Promise<JsonWebKey> {
  const read = async () => {
    const { data, error } = await supabaseAdmin.from('push_config').select('vapid_keys').single();
    if (error) throw new Error(`push_config: ${error.message}`);
    return data.vapid_keys as JsonWebKey | null;
  };

  const stored = await read();
  if (stored) return stored;

  const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  // Only the first writer matches; everyone else reads that key
  const { error } = await supabaseAdmin.from('push_config')
    .update({ vapid_keys: await crypto.subtle.exportKey('jwk', privateKey) })
    .is('vapid_keys', null);
  if (error) throw new Error(`push_config: ${error.message}`);
  return (await read())!;
}
