// Regenerates core/discord-class-history.json: every historical Discord class
// name that later became one of the classes Deylan renders, mapped to its
// current name. Older BetterDiscord themes are upgraded with it at import time.
//
// Source: the community change list at
// https://github.com/SyndiShanX/Update-Classes (Changes.txt, old/new line pairs
// in chronological order). Usage:
//   node scripts/update-discord-classes.mjs [path-or-url-to-Changes.txt]
import fs from 'node:fs/promises';
import { RENDERED_CLASSES, isDiscordClass } from '../core/discord-classes.mjs';

const source = process.argv[2] || 'https://raw.githubusercontent.com/SyndiShanX/Update-Classes/main/Changes.txt';
const text = /^https:\/\//.test(source) ? await (await fetch(source)).text() : await fs.readFile(source, 'utf8');
const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
if (lines.length % 2) throw new Error('The change list must contain old/new line pairs.');

const next = new Map();
for (let i = 0; i < lines.length; i += 2) next.set(lines[i], lines[i + 1]);
const current = name => { const seen = new Set(); while (next.has(name) && !seen.has(name)) { seen.add(name); name = next.get(name); } return name; };

const history = {};
for (const old of next.keys()) {
  const target = current(old);
  // Skip placeholder entries (e.g. `side_a0`) that are not real Discord class names.
  if (old !== target && isDiscordClass(old) && RENDERED_CLASSES.has(target) && !RENDERED_CLASSES.has(old)) history[old] = target;
}
const unknown = [...RENDERED_CLASSES].filter(name => !Object.values(history).includes(name) && ![...next.values()].includes(name));
const sorted = Object.fromEntries(Object.entries(history).sort(([a], [b]) => a.localeCompare(b)));
await fs.writeFile(new URL('../core/discord-class-history.json', import.meta.url), JSON.stringify(sorted) + '\n');
console.log(`${Object.keys(sorted).length} historical class names map to ${RENDERED_CLASSES.size} rendered classes.`);
if (unknown.length) console.log(`Not in the change list (check they are current): ${unknown.join(', ')}`);
