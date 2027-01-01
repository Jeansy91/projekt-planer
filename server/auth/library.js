// Better Auth, which creates and reads the sessions and runs the sign-in with
// 2FA. Its HTTP handler is never mounted: routes.js calls single endpoints with
// values it has checked itself, so nothing else of the library is reachable.
import { betterAuth } from 'better-auth';
import { twoFactor } from 'better-auth/plugins';
import { checkPassword, hashPassword } from './passwords.js';
import {
  CODE_LOCK_ATTEMPTS, CODE_LOCK_SECONDS, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, SESSION_IDLE_SECONDS,
  SESSION_REFRESH_SECONDS,
} from './settings.js';
import { logError } from '../log.js';
import { ISSUER } from './totp.js';

const times = { createdAt: 'created_at', updatedAt: 'updated_at' };

export const createLibrary = ({
  pool, secret, appUrl, disableSignUp, autoConfirm, sendConfirmation, lockAttempts = CODE_LOCK_ATTEMPTS,
  lockSeconds = CODE_LOCK_SECONDS,
}) => betterAuth({
  baseURL: new URL(appUrl).origin,
  basePath: '/api/auth',
  secret,
  database: pool,
  telemetry: { enabled: false },
  // limits.js counts instead, the limiter of the library only covers its handler
  rateLimit: { enabled: false },
  advanced: { database: { generateId: 'uuid' }, ipAddress: { ipAddressHeaders: ['x-client-address'] } },
  logger: { level: 'error', log: (level, message) => logError(`[login] ${message}`) },
  user: { modelName: 'users', fields: { emailVerified: 'email_verified', ...times } },
  session: {
    modelName: 'sessions',
    expiresIn: SESSION_IDLE_SECONDS,
    updateAge: SESSION_REFRESH_SECONDS,
    fields: { userId: 'user_id', expiresAt: 'expires_at', ipAddress: 'ip_address', userAgent: 'user_agent', ...times },
  },
  account: {
    modelName: 'accounts',
    fields: {
      userId: 'user_id', accountId: 'account_id', providerId: 'provider_id', accessToken: 'access_token',
      refreshToken: 'refresh_token', idToken: 'id_token', accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at', ...times,
    },
  },
  verification: { modelName: 'verifications', fields: { expiresAt: 'expires_at', ...times } },
  emailAndPassword: {
    enabled: true,
    disableSignUp,
    // Nobody gets a session with an unconfirmed address. Without mails
    // (autoConfirm) new accounts count as confirmed, see below
    requireEmailVerification: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    password: { hash: hashPassword, verify: checkPassword },
    // Signing up again does not change the first password, it only sends the link
    // again. Confirming takes that password (index.js), so that whoever signed up
    // with the address of somebody else gets no account with it
    onExistingUserSignUp: async ({ user }) => {
      if (!user.emailVerified) await sendConfirmation(user);
    },
  },
  emailVerification: {
    sendVerificationEmail: ({ user }) => sendConfirmation(user),
    sendOnSignUp: !autoConfirm,
    sendOnSignIn: true,
    // A link from a mail must never sign in: it would skip 2FA
    autoSignInAfterVerification: false,
  },
  plugins: [twoFactor({
    issuer: ISSUER,
    twoFactorTable: 'two_factors',
    accountLockout: { enabled: true, maxFailedAttempts: lockAttempts, durationSeconds: lockSeconds },
    schema: {
      user: { fields: { twoFactorEnabled: 'two_factor_enabled' } },
      twoFactor: {
        fields: {
          userId: 'user_id', backupCodes: 'backup_codes', failedVerificationCount: 'failed_verification_count',
          lockedUntil: 'locked_until',
        },
      },
    },
  })],
  databaseHooks: {
    user: { create: { before: async (user) => (autoConfirm ? { data: { ...user, emailVerified: true } } : undefined) } },
    // Accounts that GoTrue had banned or deleted
    session: {
      create: {
        before: async (session) => {
          const { rows } = await pool.query('select banned_until > now() as banned from login.users where id = $1',
            [session.userId]);
          if (rows[0]?.banned) return false;
          return undefined;
        },
      },
    },
  },
});
