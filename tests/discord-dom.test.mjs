import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DISCORD_CLASSES, RENDERED_CLASSES, isDiscordClass, dc } from '../core/discord-classes.mjs';
import { DERIVED_VARIABLES } from '../core/discord-variables.mjs';
import { CLASS_HISTORY } from '../core/theme-compat.mjs';

async function sources(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map(e => e.isDirectory() ? sources(path.join(dir, e.name)) : /\.(jsx?|html)$/.test(e.name) ? [path.join(dir, e.name)] : []))).flat();
}

test('every Discord class the compiler reports as present is rendered by the interface', async () => {
  const text = (await Promise.all((await sources('ui')).map(f => fs.readFile(f, 'utf8')))).join('\n');
  const unused = Object.keys(DISCORD_CLASSES).filter(key => !text.includes(`'${key}'`) && !text.includes(`"${key}"`) && !text.includes(DISCORD_CLASSES[key]));
  assert.deepEqual(unused, []);
  assert.match(text, /id="app-mount" class="appMount__51fd7"/);
  assert.match(text, /class="theme-dark visual-refresh/);
});

test('Discord class names are current-build names and the history only targets them', () => {
  for (const name of RENDERED_CLASSES) assert.ok(isDiscordClass(name), name);
  for (const [old, current] of Object.entries(CLASS_HISTORY)) {
    assert.ok(RENDERED_CLASSES.has(current), current); assert.ok(isDiscordClass(old), old);
  }
  assert.equal(dc('sidebar', false, 'channelSelected'), 'sidebar__5e434 selected_c69b6d');
  assert.throws(() => dc('nope'), /Unknown/);
});

test('tokens.css defines each refresh variable from its legacy variable', async () => {
  const tokens = await fs.readFile('ui/styles/tokens.css', 'utf8');
  for (const { name, from, fallback } of DERIVED_VARIABLES) {
    assert.ok(tokens.includes(`${name}: var(${from});`), name);
    const literal = new RegExp(`\\n\\s*${from}: ([^;]+);`).exec(tokens)?.[1];
    if (literal && !literal.startsWith('var(')) assert.equal(literal, fallback, from);
  }
});
