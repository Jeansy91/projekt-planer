import { describe, it, expect } from 'vitest';
import { loadVapidKeys } from './vapid.js';

// push_config with its single row; `update ... is null` only writes an empty column
const fakeConfig = (row) => ({
  query: async (sql, values) => {
    if (sql.startsWith('select')) return [{ ...row }];
    expect(sql).toContain('where vapid_keys is null');
    row.vapid_keys ??= values[0];
    return [];
  },
});

describe('loadVapidKeys', () => {
  it('should generate the key pair once, even for concurrent first calls', async () => {
    const row = { vapid_keys: null };
    const [a, b] = await Promise.all([loadVapidKeys(fakeConfig(row)), loadVapidKeys(fakeConfig(row))]);
    expect(a).toEqual(b);
    expect(a).toEqual(row.vapid_keys);
    expect(a).toMatchObject({ kty: 'EC', crv: 'P-256', d: expect.any(String) });
    expect(await loadVapidKeys(fakeConfig(row))).toEqual(a);
  });
});
