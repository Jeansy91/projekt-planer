import { describe, it, expect } from 'vitest';
import { loadVapidKeys } from './vapid.ts';

// push_config with its single row; `update ... is null` only writes an empty column
const fakeConfig = (row: { vapid_keys: unknown }) => ({
  from: () => ({
    select: () => ({ single: async () => ({ data: { ...row }, error: null }) }),
    update: (values: any) => ({
      is: async () => {
        row.vapid_keys ??= values.vapid_keys;
        return { error: null };
      },
    }),
  }),
});

describe('loadVapidKeys', () => {
  it('should generate the key pair once, even for concurrent first calls', async () => {
    const row: { vapid_keys: unknown } = { vapid_keys: null };
    const [a, b] = await Promise.all([loadVapidKeys(fakeConfig(row)), loadVapidKeys(fakeConfig(row))]);
    expect(a).toEqual(b);
    expect(a).toEqual(row.vapid_keys);
    expect(a).toMatchObject({ kty: 'EC', crv: 'P-256', d: expect.any(String) });
    expect(await loadVapidKeys(fakeConfig(row))).toEqual(a);
  });
});
