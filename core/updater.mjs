// Updates from GitHub Releases. The build publishes Deylan.exe and its SHA-256
// for each new version; Deylan checks the latest release, downloads the file,
// verifies the checksum, and the window owner swaps it in on restart. A private
// repository needs a read-only GitHub token, stored encrypted like API keys.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const API = 'https://api.github.com';
const MAX_BYTES = 450_000_000;
const ASSET = 'Deylan.exe';

/** -1, 0 or 1 comparing dotted versions ("v0.5.0" works). Pre-release parts sort before releases. */
export function compareVersions(a, b) {
  const parse = v => { const [core, pre = ''] = String(v).replace(/^v/i, '').split('-'); return { parts: core.split('.').map(n => parseInt(n, 10) || 0), pre }; };
  const x = parse(a); const y = parse(b);
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i++) { const d = (x.parts[i] || 0) - (y.parts[i] || 0); if (d) return Math.sign(d); }
  if (x.pre === y.pre) return 0; if (!x.pre) return 1; if (!y.pre) return -1; return x.pre < y.pre ? -1 : 1;
}

const headers = (token, accept = 'application/vnd.github+json') => ({ Accept: accept, 'User-Agent': 'Deylan-Updater', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

/** The latest release, and whether it is newer: { available, version, notes, url, asset, checksum }. */
export async function checkForUpdate({ fetchFn = fetch, repository, current, token = null, signal }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository || '')) throw new Error('No update source is set.');
  const response = await fetchFn(`${API}/repos/${repository}/releases/latest`, { headers: headers(token), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000), redirect: 'follow' });
  if (response.status === 404) throw new Error(token ? 'No release was found. Check that the token can read this repository.' : 'No release was found. If the repository is private, add a GitHub token in Settings → Advanced → Updates.');
  if (response.status === 401 || response.status === 403) throw new Error('GitHub refused the update check. Check the token, or try again later.');
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to the update check.`);
  const release = await response.json();
  const version = String(release.tag_name || '').replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+([-.][\w.]+)?$/.test(version)) throw new Error('The latest release has no version tag.');
  const asset = (release.assets || []).find(a => a.name === ASSET); const checksum = (release.assets || []).find(a => a.name === `${ASSET}.sha256`);
  return { available: compareVersions(version, current) > 0 && Boolean(asset && checksum), version, current, notes: String(release.body || '').slice(0, 4000), url: release.html_url || '', publishedAt: release.published_at || null,
    asset: asset && { id: asset.id, size: asset.size, url: asset.url }, checksum: checksum && { id: checksum.id, url: checksum.url }, prerelease: Boolean(release.prerelease) };
}

async function download(fetchFn, asset, token, signal) {
  // The API asset address redirects to signed storage; fetch drops the token on that cross-origin hop.
  const response = await fetchFn(asset.url, { headers: headers(token, 'application/octet-stream'), redirect: 'follow', signal });
  if (!response.ok || !response.body) throw new Error(`The update download failed (${response.status}).`);
  return response;
}

/** Downloads the update into `directory` and verifies it; returns { file, version }. */
export async function downloadUpdate({ fetchFn = fetch, update, token = null, directory, signal, progress = () => {} }) {
  if (!update?.available || !update.asset || !update.checksum) throw new Error('No update is available.');
  if (update.asset.size > MAX_BYTES) throw new Error('The update is too large.');
  await fsp.mkdir(directory, { recursive: true });
  const sums = await (await download(fetchFn, update.checksum, token, signal)).text();
  const expected = /^([0-9a-f]{64})\b/i.exec(sums.trim())?.[1]?.toLowerCase(); if (!expected) throw new Error('The update checksum is missing.');
  const file = path.join(directory, `Deylan-${update.version}.exe`); const partial = file + '.partial';
  const response = await download(fetchFn, update.asset, token, signal);
  const out = fs.createWriteStream(partial, { mode: 0o700 }); const hash = createHash('sha256'); let received = 0;
  try {
    for await (const chunk of response.body) {
      received += chunk.length; if (received > MAX_BYTES) throw new Error('The update is too large.');
      hash.update(chunk); if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve));
      progress(update.asset.size ? Math.min(1, received / update.asset.size) : null);
    }
    await new Promise((resolve, reject) => out.end(error => error ? reject(error) : resolve()));
    if (hash.digest('hex') !== expected) throw new Error('The downloaded update did not match its checksum, so it was discarded.');
    await fsp.rename(partial, file);
    return { file, version: update.version };
  } catch (error) { out.destroy(); await fsp.rm(partial, { force: true }); throw error; }
}

/** PowerShell that waits for Deylan to close, replaces the portable EXE (keeping a backup) and starts it again. */
export function swapScript({ pid, source, target }) {
  const q = value => `'${String(value).replace(/'/g, "''")}'`;
  return [
    `$ErrorActionPreference = 'Stop'`,
    `try { Wait-Process -Id ${Number(pid)} -Timeout 60 -ErrorAction SilentlyContinue } catch {}`,
    `$target = ${q(target)}; $source = ${q(source)}; $backup = $target + '.previous'`,
    `for ($i = 0; $i -lt 20; $i++) { try { Copy-Item -LiteralPath $target -Destination $backup -Force; Move-Item -LiteralPath $source -Destination $target -Force; break } catch { Start-Sleep -Milliseconds 500 } }`,
    `Start-Process -FilePath $target`,
  ].join('\r\n');
}
