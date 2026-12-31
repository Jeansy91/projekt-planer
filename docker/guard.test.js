// The entrypoint of the db service (db/guard.sh), with stand-ins for the two
// data directories and for the entrypoint of the postgres image
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./db/guard.sh', import.meta.url)), 'utf8');

// The script runs in the container, so it needs a POSIX shell
describe.skipIf(process.platform === 'win32')('database guard', () => {
  let root, old, data;

  const put = (file, content) => writeFileSync(file, content);
  const cksum = (file) => execFileSync('sh', ['-c', 'cksum < "$1"', 'sh', file], { encoding: 'utf8' });
  const start = (command = 'postgres') => spawnSync('sh', [join(root, 'guard.sh'), command], {
    encoding: 'utf8',
    env: { PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`, PGDATA: data },
  });
  const newDatabase = ({ movedFrom } = {}) => {
    put(join(data, 'PG_VERSION'), '18\n');
    put(join(data, 'initialised'), '1\n');
    if (movedFrom !== undefined) put(join(data, 'moved-from'), movedFrom);
  };
  const oldDatabase = () => {
    put(join(old, 'PG_VERSION'), '17\n');
    put(join(old, 'global', 'pg_control'), 'state at the move');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'guard-'));
    old = join(root, 'old-db');
    data = join(root, 'data');
    for (const directory of [join(old, 'global'), data, join(root, 'bin')]) mkdirSync(directory, { recursive: true });
    expect(source).toContain('OLD=/old-db\n');
    put(join(root, 'guard.sh'), source.replace('OLD=/old-db\n', `OLD='${old}'\n`));
    put(join(root, 'bin', 'docker-entrypoint.sh'), '#!/bin/sh\necho "started $*"\n');
    chmodSync(join(root, 'bin', 'docker-entrypoint.sh'), 0o755);
  });
  afterEach(() => rmSync(root, { recursive: true }));

  it('starts a new installation, where the old volume is empty', () => {
    expect(start()).toMatchObject({ status: 0, stdout: 'started postgres\n', stderr: '' });
  });

  it('refuses to start an empty database next to one that was not moved', () => {
    oldDatabase();

    const result = start();

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('sh scripts/move-database.sh');
  });

  it('starts a new installation again once its first start has finished', () => {
    newDatabase();

    expect(start()).toMatchObject({ status: 0, stdout: 'started postgres\n' });
  });

  it('refuses a database whose first start broke off', () => {
    put(join(data, 'PG_VERSION'), '18\n');

    const result = start();

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('broke off');
    expect(result.stderr).not.toContain('move-database.sh');
  });

  it('starts the database that was moved from the old one', () => {
    oldDatabase();
    newDatabase({ movedFrom: cksum(join(old, 'global', 'pg_control')) });

    expect(start()).toMatchObject({ status: 0, stdout: 'started postgres\n' });
  });

  it('refuses when the old database was used again after the move, and says when', () => {
    oldDatabase();
    newDatabase({ movedFrom: cksum(join(old, 'global', 'pg_control')) });
    put(join(old, 'global', 'pg_control'), 'state after the old stack ran');
    utimesSync(join(old, 'global', 'pg_control'), new Date(), new Date('2026-03-04T05:06:00Z'));

    const result = start();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('used again');
    expect(result.stderr).toContain('2026-03-04 05:06 UTC');
  });

  it('refuses a database that was not moved from the old one', () => {
    oldDatabase();
    newDatabase();

    expect(start().status).toBe(1);
  });

  it.each([
    ['nothing', ''],
    ['the move left', undefined],
  ])('refuses when the old state cannot be read and %s is recorded', (_, movedFrom) => {
    oldDatabase();
    newDatabase({ movedFrom });
    rmSync(join(old, 'global', 'pg_control'));

    expect(start().status).toBe(1);
  });

  it('says how old the data is that still waits to be moved', () => {
    oldDatabase();
    utimesSync(join(old, 'global', 'pg_control'), new Date(), new Date('2026-03-04T05:06:00Z'));

    expect(start().stderr).toContain('2026-03-04 05:06 UTC');
  });

  it('leaves other commands of the image alone', () => {
    oldDatabase();

    expect(start('bash')).toMatchObject({ status: 0, stdout: 'started bash\n' });
  });
});
