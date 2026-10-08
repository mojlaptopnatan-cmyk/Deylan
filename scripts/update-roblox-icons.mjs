// Rebuilds core/library/roblox-lucide.json: the Roblox asset IDs and sprite
// positions of the Lucide icons uploaded by lucide-roblox (MIT, Latte Softworks).
// Usage: node scripts/update-roblox-icons.mjs [version]
import fs from 'node:fs/promises';
const version = process.argv[2] || 'latest';
const url = version === 'latest' ? 'https://github.com/latte-soft/lucide-roblox/releases/latest/download/lucide-roblox.luau' : `https://github.com/latte-soft/lucide-roblox/releases/download/v${version}/lucide-roblox.luau`;
const source = (await (await fetch(url)).text()).replace(/\s+/g, '');
const meta = /PackageVersion:([\d.]+)LucideVersion:([\d.]+)/.exec(source) || [];
const entry = /(?:\['([a-z0-9-]+)'\]|\["([a-z0-9-]+)"\]|\b([a-z][a-z0-9_]*))=\{(\d{6,14}),\{(\d+),(\d+)\},\{(\d+),(\d+)\}\}/g;
const sizes = {}; let m;
while ((m = entry.exec(source))) (sizes[m[5]] ||= {})[m[1] || m[2] || m[3]] = [Number(m[4]), Number(m[7]), Number(m[8])];
if (!sizes[48] || Object.keys(sizes[48]).length < 1000) throw new Error('Unexpected lucide-roblox format; nothing written.');
await fs.writeFile('core/library/roblox-lucide.json', JSON.stringify({ version: meta[1] || version, lucide: meta[2] || null, sizes }));
console.log(`Wrote ${Object.keys(sizes[48]).length} icons.`);
