import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// The renderer modules are JSX; bundle them for Node.
async function load(entry) {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', jsx: 'automatic', platform: 'node', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'));
}

test('markdown blocks: headings, nested and task lists, quotes, tables, code and rules', async () => {
  const { parseBlocks } = await load('ui/lib/markdown.jsx');
  const blocks = parseBlocks('# Title\ntext **b**\n\n- a\n  - nested\n- [x] done\n\n> q\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n```lua\nlocal x = 1\n```\n---');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'list', 'quote', 'table', 'code', 'rule']);
  assert.equal(blocks[2].items[0].children[1].type, 'list'); assert.equal(blocks[2].items[1].checked, true);
  assert.deepEqual(blocks[4].align, ['center', 'right']); assert.equal(blocks[5].language, 'lua');
  // An unfinished fence (a reply still streaming) is still a code block.
  assert.equal(parseBlocks('```py\nprint(1)').at(-1).type, 'code');
  // HTML is text, never markup.
  assert.deepEqual(parseBlocks('<script>alert(1)</script>'), [{ type: 'paragraph', text: '<script>alert(1)</script>' }]);
});

test('code highlighting uses Discord hljs classes and keeps the code intact', async () => {
  const { highlight } = await load('ui/lib/highlight.js');
  const code = 'local x = 10 -- note\nprint("hi")';
  const tokens = highlight(code, 'luau');
  assert.equal(tokens.map(t => t.text).join(''), code);
  assert.deepEqual(tokens.filter(t => t.type).map(t => [t.type, t.text]), [['keyword', 'local'], ['number', '10'], ['comment', '-- note'], ['built_in', 'print'], ['string', '"hi"']]);
  assert.deepEqual(highlight('plain', 'unknownlang'), [{ text: 'plain', type: null }]);
});
