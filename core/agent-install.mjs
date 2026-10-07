import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { once } from 'node:events';
import { AGENT_PACKAGES } from './agent-packages.mjs';

// Extract a single, exact regular-file member. Archive paths never become local paths.
export async function extractBinary(archive, member, destination) {
  const source = createReadStream(archive); const zip = createGunzip(); source.on('error', e => zip.destroy(e)); source.pipe(zip);
  let pending = Buffer.alloc(0), remaining = 0, padding = 0, selected = false, found = false, output;
  try {
    for await (const chunk of zip) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length) {
        if (remaining) {
          const size = Math.min(remaining, pending.length);
          if (selected && !output.write(pending.subarray(0, size))) await once(output, 'drain');
          pending = pending.subarray(size); remaining -= size; if (remaining) break;
          continue;
        }
        if (padding) { const size = Math.min(padding, pending.length); pending = pending.subarray(size); padding -= size; if (padding) break; continue; }
        if (pending.length < 512) break;
        const h = pending.subarray(0, 512); pending = pending.subarray(512);
        if (h.every(b => b === 0)) continue;
        const field = (start, n) => h.subarray(start, start + n).toString().replace(/\0.*$/s, '');
        const name = [field(345, 155), field(0, 100)].filter(Boolean).join('/');
        const size = Number.parseInt(field(124, 12).trim(), 8);
        if (!Number.isSafeInteger(size) || size < 0 || size > 600_000_000) throw new Error('Invalid agent archive.');
        remaining = size; padding = (512 - size % 512) % 512; selected = name === member;
        if (selected) {
          if (found || ![0, 48].includes(h[156])) throw new Error('Unsafe agent archive member.');
          found = true; output = createWriteStream(destination, { flags: 'wx', mode: 0o700 });
          output.on('error', e => zip.destroy(e));
        }
      }
    }
    if (!found || remaining || padding) throw new Error('The downloaded agent archive is incomplete.');
    output.end(); await once(output, 'close');
  } catch (error) { output?.destroy(); await fs.rm(destination, { force: true }); throw error; }
}
export class AgentInstaller {
  constructor(directory, { fetchFn = fetch, platform = process.platform, arch = process.arch, packages = AGENT_PACKAGES } = {}) { Object.assign(this, { directory, fetchFn, platform, arch, packages }); this.jobs = new Map(); }
  spec(provider) { const s = this.packages[`${provider}:${this.platform}:${this.arch}`]; if (!s) throw new Error('Account sign-in is currently available on Windows x64 and Linux x64.'); return s; }
  binary(provider) { const s = this.spec(provider); return path.join(this.directory, 'agents', provider, s.version, this.platform === 'win32' ? 'agent.exe' : 'agent'); }
  async exists(provider) {
    try {
      const binary = this.binary(provider); const receipt = JSON.parse(await fs.readFile(binary + '.json', 'utf8'));
      const hash = createHash('sha256'); for await (const bytes of createReadStream(binary)) hash.update(bytes);
      return receipt.packageIntegrity === this.spec(provider).integrity && receipt.sha256 === hash.digest('hex');
    } catch { return false; }
  }
  async ensure(provider, signal, progress = () => {}) {
    if (this.jobs.has(provider)) return this.jobs.get(provider);
    const job = this.install(provider, signal, progress); this.jobs.set(provider, job);
    try { return await job; } finally { this.jobs.delete(provider); }
  }
  async install(provider, signal, progress) {
    const target = this.binary(provider); const spec = this.spec(provider);
    if (await this.exists(provider)) return target;
    const folder = path.dirname(target); await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const archive = path.join(folder, randomUUID() + '.tgz'); const temporary = target + '.' + randomUUID();
    try {
      progress('Downloading official agent…');
      const url = new URL(spec.url); if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org') throw new Error('Invalid agent download source.');
      const response = await this.fetchFn(url.href, { redirect: 'error', signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(300000)]) });
      if (!response.ok || !response.body) throw new Error('The official agent download failed. Try connecting again.');
      const out = await fs.open(archive, 'wx', 0o600); const hash = createHash('sha512'); let count = 0;
      try { for await (const bytes of response.body) { signal?.throwIfAborted(); count += bytes.length; if (count > 220_000_000) throw new Error('Agent download exceeded its size limit.'); hash.update(bytes); await out.write(bytes); } } finally { await out.close(); }
      if ('sha512-' + hash.digest('base64') !== spec.integrity) throw new Error('The agent download is incomplete or damaged. Try connecting again.');
      progress('Preparing official agent…'); await extractBinary(archive, spec.member, temporary);
      const binaryHash = createHash('sha256'); for await (const bytes of createReadStream(temporary)) binaryHash.update(bytes);
      await fs.rename(temporary, target);
      await fs.writeFile(target + '.json', JSON.stringify({ packageIntegrity: spec.integrity, sha256: binaryHash.digest('hex') }), { mode: 0o600 });
      return target;
    } finally { await fs.rm(archive, { force: true }); await fs.rm(temporary, { force: true }); }
  }
}
