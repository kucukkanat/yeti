import { crypt } from './crypto/index.ts';

/**
 * Small encrypted storage for private things, such as decrypted messages and drafts.
 * Entries belong to an account and disappear when it signs out.
 */
export const sealedStorage = {
  put: (account: string, key: string, value: unknown) => crypt.sealPut(`${account}:${key}`, JSON.stringify(value)),
  /** All entries whose key starts with the prefix, in key order. */
  async list<T>(account: string, prefix = ''): Promise<{ key: string; value: T }[]> {
    const rows = await crypt.sealGet(`${account}:${prefix}`);
    return rows.map(([k, v]) => ({ key: k.slice(account.length + 1), value: JSON.parse(v) as T }));
  },
  remove: (account: string, prefix: string) => crypt.sealDelete(`${account}:${prefix}`),
};
