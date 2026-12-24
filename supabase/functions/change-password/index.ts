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

    const { oldPassword, newPassword, verifyOnly } = await req.json();
    if (!oldPassword) {
      return jsonResponse({ error: 'oldPassword required' }, 400);
    }
    if (!verifyOnly && !newPassword) {
      return jsonResponse({ error: 'newPassword required' }, 400);
    }

    const auth = await reauthenticate(authHeader, oldPassword);
    if (!auth.ok) return auth.response;
    const { user } = auth;

    // Verify-only mode — just confirm the password is correct
    if (verifyOnly) {
      return jsonResponse({ success: true });
    }

    // Update password via admin API
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      password: newPassword,
    });
    if (updateError) {
      return jsonResponse({ error: updateError.message }, 500);
    }

    return jsonResponse({ success: true });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
});
