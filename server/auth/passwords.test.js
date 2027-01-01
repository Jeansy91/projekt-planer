// @vitest-environment node
import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { checkPassword, hashPassword } from './passwords.js';

describe('passwords', () => {
  const hash = bcrypt.hashSync('correct horse', 4);

  it('check the bcrypt hashes of GoTrue, several at once', async () => {
    const attempts = ['correct horse', 'wrong', 'correct horse', 'Correct horse'];
    expect(await Promise.all(attempts.map((password) => checkPassword({ hash, password }))))
      .toEqual([true, false, true, false]);
    // Also after the thread was idle
    expect(await checkPassword({ hash, password: 'correct horse' })).toBe(true);
  });

  it('check their own', async () => {
    const own = await hashPassword('correct horse');
    expect(await checkPassword({ hash: own, password: 'correct horse' })).toBe(true);
    expect(await checkPassword({ hash: own, password: 'wrong' })).toBe(false);
  });
});
