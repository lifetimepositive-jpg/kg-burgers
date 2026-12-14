import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return json({ error: 'Function secrets are not configured.' }, 500);

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Sign in as admin first.' }, 401);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: 'Invalid or expired admin session.' }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from('profiles')
    .select('role,is_active').eq('id', authData.user.id).maybeSingle();
  if (profileError || !profile || profile.role !== 'admin' || profile.is_active !== true) {
    return json({ error: 'Only an active admin can create driver accounts.' }, 403);
  }

  let input: Record<string, unknown>;
  try { input = await req.json(); } catch { return json({ error: 'Invalid JSON request.' }, 400); }
  const full_name = String(input.full_name ?? '').trim();
  const phone = String(input.phone ?? '').trim();
  const email = String(input.email ?? '').trim().toLowerCase();
  const password = String(input.password ?? '');
  const preferred_language = input.preferred_language === 'si' ? 'si' : 'en';
  if (!full_name || !phone || !email || !password) return json({ error: 'Name, phone, email and password are required.' }, 400);
  if (password.length < 8) return json({ error: 'Password must contain at least 8 characters.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Enter a valid email address.' }, 400);

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name, role: 'driver' },
  });
  if (createError || !created.user) return json({ error: createError?.message || 'Could not create login account.' }, 400);

  const userId = created.user.id;
  const { error: insertProfileError } = await admin.from('profiles').insert({
    id: userId, full_name, phone, role: 'driver', preferred_language, is_active: true,
  });
  if (insertProfileError) {
    await admin.auth.admin.deleteUser(userId);
    return json({ error: `Profile creation failed: ${insertProfileError.message}` }, 400);
  }

  const { error: insertDriverError } = await admin.from('drivers').insert({
    profile_id: userId, vehicle_id: null, is_active: true,
  });
  if (insertDriverError) {
    await admin.from('profiles').delete().eq('id', userId);
    await admin.auth.admin.deleteUser(userId);
    return json({ error: `Driver record creation failed: ${insertDriverError.message}` }, 400);
  }

  return json({ success: true, driver: { id: userId, full_name, email } }, 201);
});
