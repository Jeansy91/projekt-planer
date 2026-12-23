import { supabase } from './supabase';

export const invokeFunction = async (name, body) => {
  const { data: { session } } = await supabase.auth.getSession();
  return supabase.functions.invoke(name, {
    body,
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
};
