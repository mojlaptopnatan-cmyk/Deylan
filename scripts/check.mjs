import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
function files(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]); }
const scripts = ['app', 'core', 'scripts', 'tests'].flatMap(files).filter(f => /\.(mjs|cjs)$/.test(f));
for (const file of scripts) { const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' }); if (result.status !== 0) { console.error(result.stderr); process.exit(1); } }
const html = fs.readFileSync('ui/index.html', 'utf8');
if (!html.includes("connect-src 'none'") || !html.includes("script-src 'self'")) throw new Error('The renderer content policy is missing.');
console.log(`${scripts.length} JavaScript files checked; renderer content policy present.`);
