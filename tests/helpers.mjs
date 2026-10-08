import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { ICON_SETS } from '../core/icons.mjs';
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

/** A tiny npm tarball like the Iconify packages. */
export function tarball(files) {
  const blocks = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content); const header = Buffer.alloc(512);
    header.write(name, 0); header.write('0000644\0', 100); header.write('0000000\0', 108); header.write('0000000\0', 116);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124); header.write('00000000000\0', 136); header.write('        ', 148); header.write('0', 156); header.write('ustar\0', 257); header.write('00', 263);
    let sum = 0; for (const b of header) sum += b; header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
export const GAME_ICONS = { prefix: 'game-icons', width: 512, height: 512, icons: { 'crossed-swords': { body: '<path fill="currentColor" d="M10 10h492v492H10z"/>' }, 'two-coins': { body: '<path fill="currentColor" d="M0 0h512v512H0z"/>' }, 'health-potion': { body: '<path fill="currentColor" d="M100 100h300v300H100z"/>' }, 'evil-thing': { body: '<script>alert(1)</script>' } }, aliases: { 'swords': { parent: 'crossed-swords' } } };
const LUCIDE = { prefix: 'lucide', width: 24, height: 24, icons: { 'shopping-cart': { body: '<g fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="21" r="1"/></g>' }, coins: { body: '<circle cx="12" cy="12" r="8" fill="currentColor"/>' } } };
export function iconRegistry() {
  const archives = { 'game-icons': tarball({ 'package/icons.json': JSON.stringify(GAME_ICONS), 'package/package.json': '{}' }), lucide: tarball({ 'package/icons.json': JSON.stringify(LUCIDE) }) };
  const saved = ICON_SETS.map(s => s.integrity);
  for (const s of ICON_SETS) if (archives[s.id]) s.integrity = `sha512-${createHash('sha512').update(archives[s.id]).digest('base64')}`;
  const requests = [];
  const fetchFn = async url => { requests.push(url); const id = Object.keys(archives).find(k => url.includes(`/${k}/-/`)); return id ? new Response(archives[id]) : new Response('missing', { status: 404 }); };
  return { fetchFn, requests, restore: () => ICON_SETS.forEach((s, i) => { s.integrity = saved[i]; }) };
}

