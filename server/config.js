import { fileURLToPath } from 'node:url';
import { parseProxies } from './auth/clientAddress.js';

// Sessions, 2FA secrets and cookies are protected with it
const MIN_SECRET_LENGTH = 32;

const isWebAddress = (value) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

const readBackend = (env) => {
  // Starting beside GoTrue would take over the accounts while it still changes
  // them, and drop settings that only its compose file passed to it
  if (env.AUTH_UPSTREAM) {
    throw new Error('This release has its own login, the auth service (GoTrue) is gone.\n'
      + 'Update docker-compose.self-hosted.yml to the file of this release, see docs/deployment.md.');
  }
  // Without a database, the server only serves the app
  if (!env.DATABASE_URL && !env.API_DATABASE_URL) return null;

  const unset = ['DATABASE_URL', 'API_DATABASE_URL', 'PROJEKT_PLANER_URL'].filter((variable) => !env[variable]);
  if (unset.length) {
    throw new Error(`Missing ${unset.join(', ')}.\n`
      + 'Update docker-compose.self-hosted.yml and .env to this release, see docs/deployment.md.');
  }
  if (!isWebAddress(env.PROJEKT_PLANER_URL)) {
    throw new Error('PROJEKT_PLANER_URL must be the http(s) address the app is opened at.');
  }
  // Releases with GoTrue signed with JWT_SECRET, which installations keep
  const secret = env.AUTH_SECRET || env.JWT_SECRET;
  if (!secret || secret === 'change-me' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_SECRET is empty, the placeholder 'change-me' or shorter than ${MIN_SECRET_LENGTH} characters.\n`
      + 'Run scripts/generate-secrets.sh and restart.');
  }

  return {
    databaseUrl: env.DATABASE_URL,
    // The data API logs in as authenticator, see api/database.js
    apiDatabaseUrl: env.API_DATABASE_URL,
    secret,
    appUrl: env.PROJEKT_PLANER_URL,
    disableSignUp: env.DISABLE_SIGNUP === 'true',
    // Without mails to confirm addresses
    autoConfirm: env.ENABLE_EMAIL_AUTOCONFIRM === 'true',
    trustedProxies: parseProxies(env.TRUSTED_PROXIES),
    // Without the folder, uploads of profile pictures are refused
    avatarsDir: env.AVATARS_DIR || null,
    // The volume of the former storage service, to take its pictures over
    oldStorageDir: env.OLD_STORAGE_DIR || null,
    // Invitation, confirmation and reset mails; without host and sender none are sent
    smtp: {
      host: env.SMTP_HOSTNAME,
      port: Number(env.SMTP_PORT || 465),
      user: env.SMTP_USERNAME,
      pass: env.SMTP_PASSWORD,
      from: env.SMTP_FROM,
      senderName: env.SMTP_SENDER_NAME,
    },
  };
};

export const readConfig = (env) => ({
  port: Number(env.PORT || 80),
  webRoot: env.WEB_ROOT || fileURLToPath(new URL('../public', import.meta.url)),
  // Readable by every visitor: never add a secret here
  publicEnv: { CLOUD: env.DATABASE_URL ? 'true' : '' },
  backend: readBackend(env),
});
