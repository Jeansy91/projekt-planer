import { fileURLToPath } from 'node:url';

const UPSTREAMS = ['auth', 'rest', 'realtime', 'storage', 'functions'];

const readGateway = (env) => {
  const variables = UPSTREAMS.map((name) => `${name.toUpperCase()}_UPSTREAM`);
  const missing = variables.filter((variable) => !env[variable]);
  if (missing.length === variables.length) return null;
  if (missing.length) throw new Error(`Missing ${missing.join(', ')}: set all upstream variables or none.`);

  // With the placeholder secrets anyone could sign service_role tokens
  for (const variable of ['ANON_KEY', 'SERVICE_ROLE_KEY']) {
    if (!env[variable] || env[variable] === 'change-me') {
      throw new Error(`${variable} is empty or still the placeholder 'change-me'.\n`
        + 'Run scripts/generate-supabase-secrets.sh and restart.');
    }
  }

  const upstreams = Object.fromEntries(UPSTREAMS.map((name, i) => {
    const url = new URL(env[variables[i]]);
    if (url.protocol !== 'http:') throw new Error(`${variables[i]} must be an http:// URL.`);
    return [name, url];
  }));
  return { upstreams, anonKey: env.ANON_KEY, serviceRoleKey: env.SERVICE_ROLE_KEY };
};

export const readConfig = (env) => ({
  port: Number(env.PORT || 80),
  webRoot: env.WEB_ROOT || fileURLToPath(new URL('../public', import.meta.url)),
  // Readable by every visitor: never add a secret here
  publicEnv: {
    SUPABASE_PROJECT_URL: env.SUPABASE_PROJECT_URL || '',
    SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY || '',
  },
  gateway: readGateway(env),
});
