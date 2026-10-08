import fs from 'node:fs/promises';
import path from 'node:path';
import { withoutVersions } from './history.mjs';

const IGNORE = new Set(['node_modules', '.git', '.svn', 'dist', 'release', '__pycache__', '.venv', 'venv', '.ssh', '.aws', '.azure']);
const TEXT_EXT = /\.(?:lua|luau|py|js|jsx|ts|tsx|json|md|txt|toml|yaml|yml|xml|html|css|csv|ini|cfg)$/i;
export function sensitivePath(file) {
  return /(^|[\\/])(?:\.env(?:\.[^\\/]*)?|credentials(?:\.[^\\/]*)?|secrets?(?:\.[^\\/]*)?|id_(?:rsa|ed25519)|\.ssh|\.aws|\.azure|\.npmrc|\.pypirc|.*\.(?:pem|key|pfx|p12))($|[\\/])/i.test(file);
}
export async function enumerate(folder, { max = 3000, signal, privateDirectory } = {}) {
  const files = []; const stack = [''];
  while (stack.length && files.length < max) {
    signal?.throwIfAborted();
    const relative = stack.pop(); let entries;
    try { entries = await fs.readdir(path.join(folder, relative), { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const item = path.join(relative, entry.name);
      if (privateDirectory) {
        const full = path.resolve(folder, item); const privateRelative = path.relative(privateDirectory, full);
        if (!privateRelative || (privateRelative !== '..' && !privateRelative.startsWith('..' + path.sep) && !path.isAbsolute(privateRelative))) continue;
      }
      if (entry.isSymbolicLink() || sensitivePath(item)) continue;
      if (entry.isDirectory() && !IGNORE.has(entry.name)) stack.push(item);
      else if (entry.isFile() && TEXT_EXT.test(entry.name)) files.push(item);
      if (files.length >= max) break;
    }
  }
  return files;
}
const words = text => [...new Set(String(text).toLowerCase().match(/[a-z0-9_]{3,}/g) || [])];
export class ContextIndex {
  constructor({ privateDirectory } = {}) { this.indexes = new Map(); this.privateDirectory = privateDirectory; }
  async index(project, signal) {
    const files = await enumerate(project.folder, { signal, privateDirectory: this.privateDirectory }); const entries = [];
    for (const file of files) {
      signal?.throwIfAborted();
      try {
        const full = path.join(project.folder, file); const stat = await fs.stat(full);
        if (stat.size > 200000) continue;
        const text = await fs.readFile(full, 'utf8'); if (text.includes('\0')) continue;
        entries.push({ file, text, terms: words(file + '\n' + text), mtime: stat.mtimeMs });
      } catch { /* Files can disappear while an editor saves. */ }
    }
    this.indexes.set(project.id, { at: Date.now(), entries }); return { files: entries.length, at: Date.now() };
  }
  search(project, query, limit = 6) {
    const terms = words(query); const index = this.indexes.get(project.id);
    if (!index) return [];
    const scored = index.entries.map(entry => {
      const score = terms.reduce((n, term) => n + (entry.file.toLowerCase().includes(term) ? 4 : 0) + (entry.terms.includes(term) ? 1 : 0), 0);
      const recent = project.files.some(f => f.path === entry.file) ? 1 : 0;
      return { ...entry, score: score + (score > 0 ? recent : 0) };
    }).filter(e => e.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
    return scored.map(entry => {
      const lines = entry.text.split('\n'); const hits = [];
      for (let i = 0; i < lines.length; i++) if (terms.some(term => lines[i].toLowerCase().includes(term))) hits.push(i);
      const selected = new Set();
      for (const hit of hits.slice(0, 8)) for (let i = Math.max(0, hit - 3); i <= Math.min(lines.length - 1, hit + 8); i++) selected.add(i);
      const excerpt = [...selected].sort((a, b) => a - b).map(i => `${i + 1}: ${lines[i]}`).join('\n').slice(0, 5000);
      return { file: entry.file, score: entry.score, excerpt };
    });
  }
}
export function compactConversation(chat, maxChars) {
  // Compact only complete previous turns; the latest turn is never split from its tool results.
  const messages = withoutVersions(chat.messages);
  const users = messages.flatMap((m, i) => m.role === "user" && !m.toolCapture ? [i] : []);
  // JSON array overhead is two brackets plus one comma between messages.
  // Count each message once instead of serializing every shrinking suffix.
  const lengths = messages.map(m => JSON.stringify(m).length + 1);
  let remaining = 1 + lengths.reduce((sum, length) => sum + length, 0), start = 0;
  for (let turn = 1; turn < users.length && remaining > maxChars; turn++) {
    const next = users[turn];
    while (start < next) remaining -= lengths[start++];
  }
  if (start > chat.summarizedCount) {
    const removed = chat.messages.slice(chat.summarizedCount, start).map(m => m.role === 'tool' ? `Tool ${m.name}: ${JSON.stringify(m.result).slice(0, 350)}` : `${m.role}: ${(m.text || '').slice(0, 800)}`).join('\n');
    chat.summary = (chat.summary + '\n' + removed).slice(-8000); chat.summarizedCount = start;
  }
  return messages.slice(start);
}
