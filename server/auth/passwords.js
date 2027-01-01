// New passwords are hashed with scrypt. The bcrypt hashes taken over from GoTrue
// are still accepted and replaced at the next sign-in.
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import bcrypt from 'bcryptjs';

export { hashPassword };

export const isOutdated = (hash) => hash.startsWith('$2');

export const checkPassword = ({ hash, password }) => (isOutdated(hash)
  ? bcrypt.compare(password, hash)
  : verifyPassword({ hash, password }));
