import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Store } from '../core/store.mjs';
import { Vault } from '../core/vault.mjs';

export async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'myai-test-')); t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const directory = path.join(root, 'data'); const folder = path.join(root, 'project'); await fs.mkdir(folder);
  const store = new Store(directory); const project = store.addProject('Fighters RNG', folder); store.flush();
  const crypto = testCrypto(); const vault = new Vault(directory, crypto);
  return { root, folder, directory, store, project, crypto, vault };
}
export function testCrypto() {
  // Test-only crypto adapter. Production uses Electron safeStorage / Windows DPAPI.
  const key = randomBytes(32);
  return { isEncryptionAvailable: () => true, encryptString: text => {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv); const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  }, decryptString: data => { const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)); decipher.setAuthTag(data.subarray(12, 28)); return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString(); } };
}
export const fakeVault = { get: () => 'test-private-api-key', redact: text => String(text).replaceAll('test-private-api-key', '[removed]'), status: () => ({ openai: true, anthropic: true }) };
