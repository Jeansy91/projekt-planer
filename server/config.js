import { fileURLToPath } from 'node:url';

const UPSTREAMS = ['auth', 'rest', 'realtime'];

// HS256 wants at least 256 bits
const MIN_JWT_SECRET_LENGTH = 32;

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

  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set: the account functions and the reminders need the database.');
  }
  const unset = ['API_DATABASE_URL', 'JWT_SECRET'].filter((variable) => !env[variable]);
  if (unset.length) {
    throw new Error(`Missing ${unset.join(', ')}: the data API needs ${unset.length > 1 ? 'them' : 'it'}.\n`
      + 'Update docker-compose.self-hosted.yml to the file of this release, see docs/deployment.md.');
  }
  // With a guessable secret anyone could sign tokens of any user
  if (env.JWT_SECRET === 'change-me' || env.JWT_SECRET.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET is the placeholder 'change-me' or shorter than ${MIN_JWT_SECRET_LENGTH} characters.\n`
      + 'Run scripts/generate-supabase-secrets.sh and restart.');
  }

  const upstreams = Object.fromEntries(UPSTREAMS.map((name, i) => {
    const url = new URL(env[variables[i]]);
    if (url.protocol !== 'http:') throw new Error(`${variables[i]} must be an http:// URL.`);
    return [name, url];
  }));
  return {
    upstreams,
    anonKey: env.ANON_KEY,
    serviceRoleKey: env.SERVICE_ROLE_KEY,
    databaseUrl: env.DATABASE_URL,
    // The data API logs in as authenticator, see api/database.js
    apiDatabaseUrl: env.API_DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    // Without the folder, uploads of profile pictures are refused
    avatarsDir: env.AVATARS_DIR || null,
    // The volume of the former storage service, to take its pictures over
    oldStorageDir: env.OLD_STORAGE_DIR || null,
    // Invitation mails; without host and sender they are refused
    smtp: {
      host: env.SMTP_HOSTNAME,
      port: Number(env.SMTP_PORT || 465),
      user: env.SMTP_USERNAME,
      pass: env.SMTP_PASSWORD,
      from: env.SMTP_FROM,
    },
    appUrl: env.PROJEKT_PLANER_URL,
  };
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
