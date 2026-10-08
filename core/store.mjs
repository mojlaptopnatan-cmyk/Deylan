import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const newId = () => randomUUID();
const SAVE_DELAY = 150;
// Images (screenshots, pasted pictures) live in their own files, written once; the
// workspace keeps a short reference. Rewriting megabytes of base64 on every save
// blocked the app while a run was going.
const IMAGE_REF = 'deylan-image:';
const IMAGE_MIN = 8192;
const isRef = value => typeof value === 'string' && /^deylan-image:[0-9a-f]{64}$/.test(value);
// Stores with unwritten changes are written before the process exits.
const OPEN = new Set();
process.once('exit', () => { for (const store of OPEN) { try { store.flush(); } catch { /* Exiting anyway. */ } } });
export const defaultSettings = () => ({
  models: { openai: '', anthropic: '', gemini: '', ollama: '' }, modelCatalog: { openai: [], anthropic: [], gemini: [], ollama: [] },
  ollama: { enabled: false, url: 'http://127.0.0.1:11434', auto: true },
  accountMethods: {}, routing: [], autoFallback: 'openai', maxSteps: 16, maxOutputTokens: 4096,
  modelEfforts: {}, autoMaxCalls: 100, autoMaxAgents: 8, autoMaxRevisions: 2, autoParallel: 3,
  contextChars: 48000, teamBudget: 1, policies: {}, mcp: [], appearance: 'dark', semanticSearch: false, notifications: true, autoJudge: true, autoLearning: {}, commands: [], schedules: [], dailyTokenLimit: 0, embeddingModel: 'text-embedding-3-small',
  usageCredits: {}, creditLocked: {},
});
export class Store {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'workspace.json');
    this.imageFolder = path.join(directory, 'images'); this.imageHashes = new Map(); this.delay = SAVE_DELAY; this.generation = 0;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.data = { version: 1, projects: [], chats: [], chatCategories: [], settings: defaultSettings() };
    if (fs.existsSync(this.file)) {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed.version !== 1 || !Array.isArray(parsed.projects) || !Array.isArray(parsed.chats)) throw new Error('Workspace data is invalid. The existing file was preserved.');
      this.data = { ...parsed, settings: { ...defaultSettings(), ...parsed.settings } };
      this.loadImages();
    }
    if (!Array.isArray(this.data.chatCategories)) this.data.chatCategories = [];
    // Workspaces from before Gemini was added.
    this.data.settings.models = { ...defaultSettings().models, ...this.data.settings.models };
    this.data.settings.modelCatalog = { ...defaultSettings().modelCatalog, ...this.data.settings.modelCatalog };
    // Free-text project memory from earlier versions becomes the first memory entry.
    for (const project of this.data.projects) if (!project.memories) { project.memories = project.memory?.trim() ? [{ id: newId(), text: project.memory.trim().slice(0, 2000), source: 'user', chatId: null, at: Date.now() }] : []; project.memory = ''; }
    const legacyModes = this.data.chats.some(chat => Object.hasOwn(chat, 'mode'));
    for (const chat of this.data.chats) delete chat.mode;
    if (legacyModes) this.flush();
  }
  /** Puts images back in place of their references, and removes image files nothing uses. */
  loadImages() {
    const used = new Set();
    const walk = value => {
      if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) { if (isRef(value[i])) value[i] = this.readImage(value[i], used); else if (value[i] && typeof value[i] === 'object') walk(value[i]); } return; }
      for (const key of Object.keys(value)) { if (isRef(value[key])) value[key] = this.readImage(value[key], used); else if (value[key] && typeof value[key] === 'object') walk(value[key]); }
    };
    walk(this.data);
    try { for (const name of fs.readdirSync(this.imageFolder)) if (/^[0-9a-f]{64}$/.test(name) && !used.has(name)) fs.rmSync(path.join(this.imageFolder, name), { force: true }); } catch { /* No images yet. */ }
  }
  readImage(ref, used) {
    const hash = ref.slice(IMAGE_REF.length); used.add(hash);
    try { const image = fs.readFileSync(path.join(this.imageFolder, hash), 'utf8'); this.imageHashes.set(image, hash); return image; } catch { return ref; }
  }
  /** The workspace as JSON, with each large image written to its own file once. */
  serialize() {
    const seen = new Map();
    const text = JSON.stringify(this.data, (_key, value) => {
      if (typeof value !== 'string' || value.length < IMAGE_MIN || !value.startsWith('data:image/')) return value;
      let hash = this.imageHashes.get(value);
      if (!hash) {
        hash = createHash('sha256').update(value).digest('hex');
        const file = path.join(this.imageFolder, hash);
        if (!fs.existsSync(file)) { fs.mkdirSync(this.imageFolder, { recursive: true, mode: 0o700 }); fs.writeFileSync(file, value, { mode: 0o600 }); }
      }
      seen.set(value, hash); return IMAGE_REF + hash;
    });
    this.imageHashes = seen; // only images still in the workspace are remembered
    return text;
  }
  /** Schedules a write; bursts of changes (streaming, tool steps) become one write. A big workspace is written less often. */
  save() {
    this.dirty = true; OPEN.add(this);
    if (this.timer || this.writing) return;
    this.timer = setTimeout(() => this.persist(), this.delay);
  }
  /** The scheduled write: the file is written without blocking the app. */
  async persist() {
    clearTimeout(this.timer); this.timer = null; if (!this.dirty || this.writing) return;
    this.dirty = false; this.writing = true; const generation = ++this.generation;
    try {
      const started = Date.now(); const text = this.serialize();
      this.delay = Math.min(5000, Math.max(SAVE_DELAY, (Date.now() - started) * 8));
      const temporary = this.file + '.tmp-' + generation;
      await fs.promises.writeFile(temporary, text, { mode: 0o600 });
      // A newer write (flush) already landed: never put older data over it.
      if (generation === this.generation) { fs.renameSync(temporary, this.file); this.saved(); } else await fs.promises.rm(temporary, { force: true });
    } catch (error) { if (generation === this.generation) this.saveFailed(error); }
    finally {
      this.writing = false;
      if (this.dirty && !this.timer) { this.timer = setTimeout(() => this.persist(), this.lastSaveError ? Math.max(1000, this.delay) : this.delay); this.timer.unref?.(); } else if (!this.dirty) OPEN.delete(this);
    }
  }
  /** Writes pending changes now (atomically: temporary file, then rename). */
  flush() {
    clearTimeout(this.timer); this.timer = null; ++this.generation;
    try {
      const temporary = this.file + '.tmp';
      fs.writeFileSync(temporary, this.serialize(), { mode: 0o600 });
      fs.renameSync(temporary, this.file);
      this.dirty = false; OPEN.delete(this); this.saved();
    } catch (error) { this.saveFailed(error); throw error; }
  }
  saveFailed(error) {
    this.dirty = true; OPEN.add(this);
    const first = !this.lastSaveError; this.lastSaveError = error;
    if (first) this.onSaveError?.(error);
  }
  saved() { this.lastSaveError = null; }
  project(id) {
    const project = this.data.projects.find(p => p.id === id);
    if (!project) throw new Error('Project does not exist.');
    return project;
  }
  chat(id) {
    const chat = this.data.chats.find(c => c.id === id);
    if (!chat) throw new Error('Chat does not exist.');
    return chat;
  }
  addProject(name, folder) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Give the project a name.');
    const resolved = fs.realpathSync(folder);
    if (!fs.statSync(resolved).isDirectory()) throw new Error('Choose a folder.');
    const project = { id: newId(), name: name.trim().slice(0, 120), folder: resolved, instructions: '', defaultModel: 'AUTO', defaultEffort: 'default', policies: {}, mcpIds: [], files: [], memory: '', memories: [], createdAt: Date.now() };
    this.data.projects.push(project); this.save(); return project;
  }
  category(id) {
    const category = this.data.chatCategories.find(c => c.id === id);
    if (!category) throw new Error('Category does not exist.');
    return category;
  }
  addCategory(name, projectId = null) {
    if (projectId) this.project(projectId);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) throw new Error('Give the category a name under 60 characters.');
    if (this.data.chatCategories.filter(c => c.projectId === projectId).length >= 50) throw new Error('A sidebar can have up to 50 categories.');
    const category = { id: newId(), projectId, name: name.trim(), collapsed: false, createdAt: Date.now() };
    this.data.chatCategories.push(category); this.save(); return category;
  }
  addChat(projectId = null, categoryId = null) {
    if (projectId) this.project(projectId);
    if (categoryId && this.category(categoryId).projectId !== projectId) throw new Error('That category belongs to another sidebar.');
    const model = projectId ? this.project(projectId).defaultModel : 'AUTO';
    const chat = { id: newId(), projectId, title: 'New chat', messages: [], model, effort: projectId ? this.project(projectId).defaultEffort || 'default' : this.data.settings.modelEfforts[model] || 'default', team: false, categoryId: categoryId || null, summary: '', summarizedCount: 0, createdAt: Date.now(), updatedAt: Date.now() };
    this.data.chats.unshift(chat); this.save(); return chat;
  }
  rememberFile(projectId, file) {
    if (!projectId) return;
    const p = this.project(projectId);
    p.files = [{ path: file, at: Date.now() }, ...p.files.filter(f => f.path !== file)].slice(0, 100);
    this.save();
  }
}
