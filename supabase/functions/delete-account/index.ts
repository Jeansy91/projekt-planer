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

    let body: any;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON' }, 400);
    }
    const password = body?.password;
    if (typeof password !== 'string' || password.length === 0) {
      return jsonResponse({ error: 'password required' }, 400);
    }

    const auth = await reauthenticate(authHeader, password);
    if (!auth.ok) return auth.response;
    const { user } = auth;

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    // Delete user's avatar from storage
    const { data: avatarFiles } = await supabaseAdmin.storage.from('avatars').list(user.id);
    if (avatarFiles && avatarFiles.length > 0) {
      await supabaseAdmin.storage.from('avatars').remove(avatarFiles.map(f => `${user.id}/${f.name}`));
    }

    // Delete the auth user — cascades to profiles, owned projects, memberships, pending invites
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(user.id);
    if (deleteError) {
      return jsonResponse({ error: deleteError.message }, 500);
    }

    return jsonResponse({ success: true });
  } catch (err) {
    console.error('delete-account error:', err.message);
    return jsonResponse({ error: err.message }, 500);
  }
});
