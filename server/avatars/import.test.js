import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { importAvatars } from './import.js';
import { createAvatarStore } from './store.js';

const user = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const PNG = Buffer.from('\x89PNG\r\n\x1a\nimage', 'latin1');
const JPG = Buffer.from('\xff\xd8\xff\xe0image', 'latin1');
const SVG = Buffer.from('<svg/>');
const BMP = Buffer.from('BMimage');

let root;
let oldDir;
let newDir;
let store;
let profiles;
let objects;
let ready;

const oldUrl = (id, name, host = 'http://localhost:8000') => `${host}/storage/v1/object/public/avatars/${id}/${name}?t=1`;

const db = {
  query: async (sql, values) => {
    if (sql.includes('to_regclass')) return [{ ready }];
    if (sql.includes('from storage.objects')) {
      return values[0] in objects ? [{ version: objects[values[0]] }] : [];
    }
    if (sql.startsWith('update')) {
      const [id, before, after] = values;
      if (profiles[id] !== before) return [];
      profiles[id] = after;
      return [{ id }];
    }
    return Object.entries(profiles)
      .filter(([, url]) => url?.includes('/storage/v1/object/public/avatars/'))
      .map(([id, avatar_url]) => ({ id, avatar_url }));
  },
};

// As the storage service lays it out: a folder per file name, one file per version
const addOld = (id, name, content, { version = 'v-2', url = oldUrl(id, name) } = {}) => {
  const file = join(oldDir, 'stub', 'stub', 'avatars', id, name, version ?? '');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  objects[`${id}/${name}`] = version;
  profiles[id] = url;
  return file;
};

const run = () => importAvatars({ db, store, oldDir });
const stored = (id) => readFileSync(join(newDir, ...profiles[id].split('/').slice(3)));
const tree = (dir) => readdirSync(dir, { recursive: true }).sort()
  .map((path) => [path, statSync(join(dir, path)).mtimeMs]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'import-'));
  oldDir = join(root, 'old');
  newDir = join(root, 'new');
  mkdirSync(oldDir);
  store = createAvatarStore(newDir);
  profiles = {};
  objects = {};
  ready = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('importAvatars', () => {
  it('should copy the current version and point the profile at it, whatever the host was', async () => {
    addOld(user(1), 'avatar.png', PNG);
    writeFileSync(join(oldDir, 'stub', 'stub', 'avatars', user(1), 'avatar.png', 'v-1'), 'older');
    addOld(user(2), 'avatar.jpeg', JPG, { url: oldUrl(user(2), 'avatar.jpeg', 'https://api.old-host.example/base') });
    addOld(user(3), 'avatar.SVG', SVG);
    addOld(user(4), 'avatar.bmp', BMP, { version: null });
    const before = tree(oldDir);

    expect(await run()).toEqual({ imported: 4, failed: 0 });

    for (const [n, content, extension] of [[1, PNG, 'png'], [2, JPG, 'jpg'], [3, SVG, 'svg'], [4, BMP, 'bmp']]) {
      expect(profiles[user(n)]).toMatch(new RegExp(`^/avatars/v1/${user(n)}/[0-9a-f-]{36}\\.${extension}$`));
      expect(stored(user(n))).toEqual(content);
      expect(store.find(profiles[user(n)])).not.toBeNull();
    }
    expect(tree(oldDir)).toEqual(before);
  });

  it('should import nothing the second time', async () => {
    addOld(user(1), 'avatar.png', PNG);
    await run();
    const [url, files] = [profiles[user(1)], tree(newDir)];
    expect(await run()).toEqual({ imported: 0, failed: 0 });
    expect(profiles[user(1)]).toBe(url);
    expect(tree(newDir)).toEqual(files);
  });

  it('should log a broken picture, keep its URL and take over the others', async () => {
    rmSync(addOld(user(1), 'avatar.png', PNG));
    addOld(user(2), 'avatar.png', PNG);
    delete objects[`${user(2)}/avatar.png`];
    addOld(user(3), 'avatar.png', 'not a picture');
    addOld(user(4), 'avatar.png', PNG);
    const broken = [user(1), user(2), user(3)].map((id) => profiles[id]);

    expect(await run()).toEqual({ imported: 1, failed: 3 });

    expect([user(1), user(2), user(3)].map((id) => profiles[id])).toEqual(broken);
    expect(stored(user(4))).toEqual(PNG);
    expect(console.error).toHaveBeenCalledTimes(3);
    expect(readdirSync(join(newDir, '.tmp'))).toEqual([]);
  });

  it.each([
    ['the folder of another user', oldUrl(user(2), 'avatar.png')],
    ['a path out of the folder', oldUrl(user(1), '..%2f..%2fsecret')],
    ['the parent folder', oldUrl(user(1), '..')],
    ['a deeper path', `${oldUrl(user(1), 'a')}/storage/v1/object/public/avatars/`],
  ])('should not follow a URL naming %s', async (_label, url) => {
    addOld(user(2), 'avatar.png', PNG);
    profiles[user(2)] = null;
    profiles[user(1)] = url;
    expect((await run()).imported).toBe(0);
    expect(profiles[user(1)]).toBe(url);
  });

  it('should not overwrite a picture chosen in the meantime', async () => {
    addOld(user(1), 'avatar.png', PNG);
    const query = db.query;
    const spy = vi.spyOn(db, 'query').mockImplementation((sql, values) => {
      if (sql.startsWith('update')) profiles[user(1)] = '/avatars/v1/newer';
      return query(sql, values);
    });
    expect(await run()).toEqual({ imported: 0, failed: 0 });
    expect(profiles[user(1)]).toBe('/avatars/v1/newer');
    expect(readdirSync(join(newDir, user(1)))).toEqual([]);
    spy.mockRestore();
  });

  it('should do nothing on a fresh installation', async () => {
    ready = false;
    const spy = vi.spyOn(db, 'query');
    profiles[user(1)] = null;
    expect(await run()).toEqual({ imported: 0, failed: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(console.error).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('should say so when the storage tables are missing', async () => {
    addOld(user(1), 'avatar.png', PNG);
    ready = false;
    expect(await run()).toEqual({ imported: 0, failed: 0 });
    expect(console.error).toHaveBeenCalledWith('[avatars] 1 old picture(s) not taken over: the storage tables are missing');
  });
});
