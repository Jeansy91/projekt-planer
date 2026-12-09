// Test double for https://esm.sh/@supabase/supabase-js@2; tests set globalThis.__createClient
export const createClient = (...args: unknown[]) => (globalThis as any).__createClient(...args);
