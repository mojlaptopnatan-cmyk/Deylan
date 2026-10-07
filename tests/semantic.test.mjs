import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './helpers.mjs';
import { ContextIndex } from '../core/context.mjs';
import { SemanticSearch } from '../core/semantic.mjs';
import { Tools } from '../core/tools.mjs';

test('semantic search uses normalized vectors, caches unchanged file embeddings, and asks before uploads', async t => {
  const { folder, project, store } = await fixture(t); await fs.writeFile(path.join(folder, 'inventory.luau'), 'equip slots'); await fs.writeFile(path.join(folder, 'weather.py'), 'cloud sky');
  const index = new ContextIndex(); await index.index(project);
  const approvals = []; let requests = 0;
  const providers = { request: async (provider, endpoint, body) => { requests++; assert.equal(provider, 'openai'); assert.equal(endpoint, '/v1/embeddings'); return { data: body.input.map((text, i) => ({ index: i, embedding: /equip|inventory|slots/.test(text) ? [1, 0] : [0, 1] })) }; } };
  const semantic = new SemanticSearch({ store, index, providers, permissions: { request: async (_id, category) => approvals.push(category) } });
  assert.equal((await semantic.build(project)).newEmbeddings, 2); assert.equal((await semantic.build(project)).newEmbeddings, 0); assert.equal(requests, 1);
  assert.equal((await semantic.search(project, 'equip unit slots'))[0].file, 'inventory.luau'); assert.deepEqual(approvals, ['network', 'network']);
});
test('semantic tool cannot read or upload files after project-read denial', async t => {
  const { project, store } = await fixture(t); store.data.settings.semanticSearch = true; let indexed = false; let queried = false;
  const tools = new Tools({ store, permissions: { request: async () => { throw new Error('denied'); } }, index: { indexes: new Map(), index: async () => { indexed = true; } }, semantic: { search: async () => { queried = true; } } });
  await assert.rejects(tools.run('semantic_search', { query: 'inventory' }, { project }), /denied/); assert.equal(indexed, false); assert.equal(queried, false);
});
