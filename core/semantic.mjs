import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

function normalize(vector) {
  if (!Array.isArray(vector) || vector.length < 1 || vector.length > 4096 || vector.some(v => !Number.isFinite(v))) throw new Error('The embedding provider returned an invalid vector.');
  const length = Math.sqrt(vector.reduce((n, v) => n + v * v, 0)); if (!length) throw new Error('Embedding has zero length.');
  return vector.map(v => v / length);
}
export class SemanticSearch {
  constructor({ store, providers, permissions, index }) { Object.assign(this, { store, providers, permissions, index }); this.cache = new Map(); }
  async build(project, signal) {
    const entries = this.index.indexes.get(project.id)?.entries.slice(0, 500) || [];
    const model = this.store.data.settings.embeddingModel;
    const file = path.join(this.store.directory, 'semantic', `${project.id}.json`);
    let existing;
    try { existing = JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw new Error('The semantic index cannot be read. Preserve it and use text search until repaired.'); }
    const saved = new Map((existing?.model === model ? existing.entries : []).map(item => [item.hash, item]));
    const current = entries.map(entry => {
      const text = `${entry.file}\n${entry.text.slice(0, 6000)}`;
      const hash = createHash('sha256').update(text).digest('hex');
      return { file: entry.file, hash, text, vector: saved.get(hash)?.vector };
    });
    const missing = current.filter(entry => !entry.vector);
    if (missing.length) {
      await this.permissions.request(project.id, 'network', { host: 'api.openai.com', purpose: 'Build optional semantic search with paid embeddings', files: missing.length, maxFiles: 500, characters: missing.reduce((n, entry) => n + entry.text.length, 0), model }, signal);
      for (let start = 0; start < missing.length; start += 32) {
        signal?.throwIfAborted(); const batch = missing.slice(start, start + 32);
        const response = await this.providers.request('openai', '/v1/embeddings', { model, input: batch.map(entry => entry.text), dimensions: 384, encoding_format: 'float' }, signal);
        if (!Array.isArray(response.data) || response.data.length !== batch.length) throw new Error('Embedding count does not match the indexed files.');
        for (const item of response.data) {
          if (!Number.isInteger(item.index) || !batch[item.index]) throw new Error('Invalid embedding index.');
          batch[item.index].vector = normalize(item.embedding);
        }
        if (batch.some(entry => !entry.vector)) throw new Error('The provider omitted a file embedding. The previous index was preserved.');
      }
    }
    const vectors = current.map(({ text, ...entry }) => entry);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file + '.tmp', JSON.stringify({ model, entries: vectors }), { mode: 0o600 }); await fs.rename(file + '.tmp', file);
    this.cache.set(project.id, vectors); return { indexed: vectors.length, newEmbeddings: missing.length, limit: 500 };
  }
  async search(project, query, signal, limit = 6) {
    if (!this.cache.has(project.id)) await this.build(project, signal);
    const entries = this.cache.get(project.id); if (!entries.length) return [];
    await this.permissions.request(project.id, 'network', { host: 'api.openai.com', purpose: 'Embed a search query for semantic lookup', query: String(query).slice(0, 2000), model: this.store.data.settings.embeddingModel }, signal);
    const result = await this.providers.request('openai', '/v1/embeddings', { model: this.store.data.settings.embeddingModel, input: [String(query).slice(0, 2000)], dimensions: 384, encoding_format: 'float' }, signal);
    const queryVector = normalize(result.data?.[0]?.embedding);
    const relevant = entries.map(entry => ({ ...entry, score: entry.vector.length === queryVector.length ? entry.vector.reduce((n, v, i) => n + v * queryVector[i], 0) : -1 })).sort((a, b) => b.score - a.score).slice(0, limit);
    const source = this.index.indexes.get(project.id)?.entries || [];
    return relevant.map(entry => ({ file: entry.file, score: entry.score, excerpt: source.find(s => s.file === entry.file)?.text.slice(0, 5000) || '' }));
  }
  invalidate(projectId) { this.cache.delete(projectId); }
}
