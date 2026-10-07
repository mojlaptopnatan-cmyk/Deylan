import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compareVersions, checkForUpdate, downloadUpdate, swapScript } from '../core/updater.mjs';

const exe = Buffer.from('MZ new deylan build');
const sha = createHash('sha256').update(exe).digest('hex');
function github({ tag = 'v0.6.0', status = 200, tamper = false } = {}) {
  const seen = [];
  const fetchFn = async (url, options) => {
    seen.push({ url, auth: options.headers.Authorization, accept: options.headers.Accept });
    if (url.endsWith('/releases/latest')) return status !== 200 ? new Response('{}', { status }) : Response.json({ tag_name: tag, body: 'Notes', html_url: 'https://github.com/o/r/releases/tag/' + tag, assets: [{ id: 1, name: 'Deylan.exe', size: exe.length, url: 'https://api.github.com/repos/o/r/releases/assets/1' }, { id: 2, name: 'Deylan.exe.sha256', size: 80, url: 'https://api.github.com/repos/o/r/releases/assets/2' }] });
    if (url.endsWith('/assets/1')) return new Response(tamper ? Buffer.from('MZ evil') : exe);
    if (url.endsWith('/assets/2')) return new Response(`${sha}  Deylan.exe\n`);
    return new Response('', { status: 404 });
  };
  return { fetchFn, seen };
}

test('versions compare numerically, releases after pre-releases', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1); assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1); assert.equal(compareVersions('0.4.1', '0.5.0'), -1);
});

test('a newer release is found, downloaded with the token and verified', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-update-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { fetchFn, seen } = github();
  const update = await checkForUpdate({ fetchFn, repository: 'o/r', current: '0.5.0', token: 'ghp_x' });
  assert.equal(update.available, true); assert.equal(update.version, '0.6.0'); assert.equal(seen[0].auth, 'Bearer ghp_x');
  const progress = [];
  const result = await downloadUpdate({ fetchFn, update, token: 'ghp_x', directory: dir, progress: p => progress.push(p) });
  assert.deepEqual(await fs.readFile(result.file), exe); assert.equal(progress.at(-1), 1);
  assert.equal(seen.at(-1).accept, 'application/octet-stream');
  assert.equal((await checkForUpdate({ fetchFn, repository: 'o/r', current: '0.6.0' })).available, false);
});

test('tampered downloads are discarded and missing releases explain why', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'deylan-update-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bad = github({ tamper: true }); const update = await checkForUpdate({ fetchFn: bad.fetchFn, repository: 'o/r', current: '0.1.0' });
  await assert.rejects(downloadUpdate({ fetchFn: bad.fetchFn, update, directory: dir }), /checksum/);
  assert.deepEqual(await fs.readdir(dir), []);
  await assert.rejects(checkForUpdate({ fetchFn: github({ status: 404 }).fetchFn, repository: 'o/r', current: '0.1.0' }), /private.*token/);
  await assert.rejects(checkForUpdate({ fetchFn: github().fetchFn, repository: 'bad repo', current: '0.1.0' }), /update source/);
});

test('the swap script waits for Deylan, keeps a backup and quotes paths', () => {
  const script = swapScript({ pid: 42, source: "C:\\Users\\O'Neil\\new.exe", target: 'C:\\Apps\\Deylan.exe' });
  assert.match(script, /Wait-Process -Id 42/); assert.match(script, /'C:\\Users\\O''Neil\\new\.exe'/); assert.match(script, /\.previous/); assert.match(script, /Start-Process -FilePath \$target/);
});

test('the service checks, announces, downloads and keeps the token private', async t => {
  const { AppService } = await import('../core/service.mjs'); const { fixture } = await import('./helpers.mjs');
  const f = await fixture(t); const { fetchFn, seen } = github({ tag: 'v9.0.0' }); const events = [];
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations'), updates: { repository: 'o/r', current: '0.5.0', fetchFn, auto: true, firstCheckDelay: 0, portable: true } });
  s.on('event', e => e.type === 'update-status' && events.push(e.update.status));
  await s.start(); t.after(() => s.close());
  while (!events.includes('available')) await new Promise(r => setTimeout(r, 5));
  await assert.rejects(s.rpc('setUpdateToken', { token: 'nope' }), /GitHub token/);
  await s.rpc('setUpdateToken', { token: 'github_pat_abcdefghijklmnopqrstuvwxyz0123' });
  const state = s.state(); assert.equal(state.update.hasToken, true); assert.ok(!JSON.stringify(state).includes('github_pat_abc'));
  const ready = await s.rpc('downloadUpdate');
  assert.equal(ready.status, 'ready'); assert.equal(ready.version, '9.0.0'); assert.equal(seen.at(-1).auth, 'Bearer github_pat_abcdefghijklmnopqrstuvwxyz0123');
  assert.ok(events.includes('downloading'));
  await s.rpc('setUpdateToken', { token: null }); assert.equal(s.state().update.hasToken, false);
  const bare = new AppService({ directory: path.join(f.directory, 'b'), crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') });
  await bare.start(); t.after(() => bare.close()); await assert.rejects(bare.rpc('checkForUpdate'), /installed app/);
});
