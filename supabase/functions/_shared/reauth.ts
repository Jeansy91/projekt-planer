import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from './cors.ts';
import { checkAal } from './aal.ts';
import { jsonResponse } from './response.ts';

/**
 * Verify the session, then AAL2, then the password, before a sensitive change.
 * Returns { ok: true, user } or { ok: false, response } with the error to send.
 */
export async function reauthenticate(authHeader: string, password: string) {
  // Verify the calling user's session
  const supabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } }
  );
  const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
  if (authError || !user?.email) {
    return { ok: false as const, response: jsonResponse({ error: 'Unauthorized' }, 401) };
  }

  // Enforce AAL2 if user has MFA enrolled
  const userJwt = authHeader.replace('Bearer ', '');
  const aalResult = await checkAal(userJwt, user.id, corsHeaders);
  if (!aalResult.ok) return { ok: false as const, response: aalResult.response! };

  // Verify password by attempting sign-in
  const verifyClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
  );
  const { error: signInError } = await verifyClient.auth.signInWithPassword({
    email: user.email,
    password,
  });
  if (signInError) {
    return { ok: false as const, response: jsonResponse({ error: 'invalid_password' }, 403) };
  }

  return { ok: true as const, user: { id: user.id, email: user.email } };
}
