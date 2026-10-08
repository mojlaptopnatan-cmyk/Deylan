import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Worker } from 'node:worker_threads';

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

test('malformed and partial Markdown fences cannot block the renderer parser', async () => {
  const bundle = await build({ entryPoints: ['ui/lib/markdown.jsx'], bundle: true, write: false, format: 'esm', jsx: 'automatic', platform: 'node', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } });
  const url = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64');
  const inputs = ['```lua print(1)```', '```lua `partial', '    ```a`', 'Text\n```lua `partial\n# Still reachable', '```js const name = `value`;'];
  // A separate worker lets this regression fail cleanly even if the parser
  // loops synchronously forever; a node:test timeout cannot interrupt that loop.
  await new Promise((resolve, reject) => {
    const worker = new Worker("const { parentPort, workerData } = require('node:worker_threads'); import(workerData.url).then(m => { parentPort.postMessage({ ready: true }); parentPort.postMessage({ output: workerData.inputs.map(m.parseBlocks) }); }).catch(e => { throw e; });", { eval: true, workerData: { url, inputs } });
    let timer;
    worker.on('error', error => { clearTimeout(timer); reject(error); });
    worker.on('message', value => {
      if (value.ready) { timer = setTimeout(() => { worker.terminate().then(() => reject(new Error('Markdown parser made no progress.'))); }, 2000); return; }
      clearTimeout(timer);
      try {
        for (let i = 0; i < inputs.length; i++) assert.ok(value.output[i].length > 0);
        assert.deepEqual(value.output[0], [{ type: 'paragraph', text: inputs[0] }]);
        assert.equal(value.output[3].at(-1).type, 'heading');
        worker.terminate().then(resolve, reject);
      } catch (error) { worker.terminate().then(() => reject(error)); }
    });
  });
});
