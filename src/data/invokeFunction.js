import { supabase } from './supabase';

// On a non-2xx answer invoke returns data=null; the JSON body is in error.context
const readErrorCode = async (error) => {
  try {
    const body = await error.context.json();
    return body?.error || error.message;
  } catch {
    return error.message;
  }
};

export const invokeFunction = async (name, body) => {
  const { data: { session } } = await supabase.auth.getSession();
  const { data, error } = await supabase.functions.invoke(name, {
    body,
    headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
  const errorCode = data?.error || (error ? await readErrorCode(error) : null);
  return { data, error, errorCode };
};
