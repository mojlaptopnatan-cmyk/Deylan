import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const newId = () => randomUUID();
const SAVE_DELAY = 150;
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
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.data = { version: 1, projects: [], chats: [], chatCategories: [], settings: defaultSettings() };
    if (fs.existsSync(this.file)) {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed.version !== 1 || !Array.isArray(parsed.projects) || !Array.isArray(parsed.chats)) throw new Error('Workspace data is invalid. The existing file was preserved.');
      this.data = { ...parsed, settings: { ...defaultSettings(), ...parsed.settings } };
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
  /** Schedules a write; bursts of changes (streaming, tool steps) become one write. */
  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => { try { this.flush(); } catch (error) { this.lastSaveError = error; } }, SAVE_DELAY);
    OPEN.add(this);
  }
  /** Writes pending changes now (atomically: temporary file, then rename). */
  flush() {
    clearTimeout(this.timer); this.timer = null; OPEN.delete(this);
    const temporary = this.file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }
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
