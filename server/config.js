import { fileURLToPath } from 'node:url';

// HS256 wants at least 256 bits
const MIN_JWT_SECRET_LENGTH = 32;

const readGateway = (env) => {
  // Without the address of Auth, the server only serves the app
  if (!env.AUTH_UPSTREAM) return null;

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

  const auth = new URL(env.AUTH_UPSTREAM);
  if (auth.protocol !== 'http:') throw new Error('AUTH_UPSTREAM must be an http:// URL.');
  return {
    upstreams: { auth },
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
