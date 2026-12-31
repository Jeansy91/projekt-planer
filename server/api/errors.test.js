import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { describeError, OWN_MESSAGES } from './errors.js';

const migrations = new URL('../../supabase/migrations/', import.meta.url);
const raised = readdirSync(migrations)
  .flatMap((file) => [...readFileSync(new URL(file, migrations), 'utf8')
    .matchAll(/raise exception '([^']*)'(?: using errcode = '(\w+)')?/gi)]);

const error = (code, message) => Object.assign(new Error(message), { code });

describe('database errors', () => {
  // A new message of a migration has to be listed, or the UI gets a generic one
  it('passes every message our SQL functions raise', () => {
    expect(raised.length).toBeGreaterThan(10);
    for (const [, message, code = 'P0001'] of raised) {
      expect(describeError(error(code, message)).body.message).toBe(message);
    }
  });

  it('knows no message that no function raises', () => {
    const messages = raised.map(([, message]) => message);
    for (const message of Object.values(OWN_MESSAGES).flat()) expect(messages).toContain(message);
  });

  it.each([
    ['42501', 'new row violates row-level security policy for table "tasks"', 403],
    ['22023', 'role "nobody" does not exist', 400],
    ['22P02', 'invalid input syntax for type uuid: "x"', 400],
    ['23505', 'duplicate key value violates unique constraint "tasks_pkey"', 409],
    ['23503', 'violates foreign key constraint', 409],
    ['23514', 'violates check constraint', 400],
    ['57014', 'canceling statement due to statement timeout', 504],
    [undefined, 'timeout exceeded when trying to connect', 504],
    ['ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.1:5432', 503],
    ['57P01', 'terminating connection due to administrator command', 503],
    [undefined, 'Connection terminated unexpectedly', 503],
    ['XX000', 'secret detail', 500],
  ])('answers %s generically: %s', (code, message, status) => {
    const answer = describeError(error(code, message));

    expect(answer.status).toBe(status);
    expect(answer.own).toBe(false);
    expect(answer.body.message).not.toContain(message);
  });
});
