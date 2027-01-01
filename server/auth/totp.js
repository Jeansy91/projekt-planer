// Codes of authenticator apps. The secrets are stored encrypted, in the form
// Better Auth reads at sign-in: `base32:<secret>`.
import { randomBytes } from 'node:crypto';
import { base32 } from '@better-auth/utils/base32';
import { createOTP } from '@better-auth/utils/otp';
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';

const PREFIX = 'base32:';
const DIGITS = 6;
const PERIOD = 30;
export const ISSUER = 'Projekt-Planer';

export const isSecret = (value) => typeof value === 'string' && /^[A-Z2-7]{16,}=*$/i.test(value);

// 160 bits, as RFC 4226 recommends
export const newSecret = () => base32.encode(randomBytes(20), { padding: false });

export const sealSecret = (key, secret) => symmetricEncrypt({ key, data: PREFIX + secret });

export const openSecret = async (key, sealed) => {
  const text = await symmetricDecrypt({ key, data: sealed });
  if (!text.startsWith(PREFIX)) throw new Error('Unknown form of a 2FA secret');
  return text.slice(PREFIX.length);
};

const otpOf = (secret) => createOTP(base32.decode(secret.toUpperCase()), { digits: DIGITS, period: PERIOD });

export const codeAt = (secret) => otpOf(secret).totp();

export const checkCode = async (secret, code) => /^\d{6}$/.test(code) && otpOf(secret).verify(code);

export const uriOf = (secret, account) => `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(account)}`
  + `?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&digits=${DIGITS}&period=${PERIOD}`;
