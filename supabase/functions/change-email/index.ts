import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';
import { jsonResponse } from '../_shared/response.ts';
import { reauthenticate } from '../_shared/reauth.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ error: 'Missing authorization' }, 401);
    }

    const { newEmail, password } = await req.json();
    if (!newEmail || !password) {
      return jsonResponse({ error: 'newEmail and password required' }, 400);
    }

    const auth = await reauthenticate(authHeader, password);
    if (!auth.ok) return auth.response;
    const { user } = auth;

    // Update email via admin API
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      email: newEmail,
    });
    if (updateError) {
      return jsonResponse({ error: updateError.message }, 500);
    }

    // Also update email in profiles table
    const updateProfile = () => supabaseAdmin.from('profiles').update({ email: newEmail }).eq('id', user.id);
    let { error: profileError } = await updateProfile();
    if (profileError) ({ error: profileError } = await updateProfile());
    if (profileError) {
      console.error('Updating the profile email failed:', user.id, profileError.message);
      // Undo the change, so both stay in step and the user can try again
      const { error: revertError } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
        email: user.email,
      });
      if (revertError) console.error('Restoring the old email failed:', user.id, revertError.message);
      const message = revertError ? 'Email changed, but the profile could not be updated' : profileError.message;
      return jsonResponse({ error: message }, 500);
    }

    return jsonResponse({ success: true });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
});
