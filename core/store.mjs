import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const newId = () => randomUUID();
export const defaultSettings = () => ({
  models: { openai: '', anthropic: '' }, modelCatalog: { openai: [], anthropic: [] },
  accountMethods: {}, routing: [], autoFallback: 'openai', maxSteps: 16, maxOutputTokens: 4096,
  modelEfforts: {}, autoMaxCalls: 48, autoMaxAgents: 8, autoMaxRevisions: 2, autoParallel: 3,
  contextChars: 48000, teamBudget: 1, policies: {}, mcp: [], appearance: 'dark', semanticSearch: false, embeddingModel: 'text-embedding-3-small',
});
export class Store {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, 'workspace.json');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.data = { version: 1, projects: [], chats: [], settings: defaultSettings() };
    if (fs.existsSync(this.file)) {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed.version !== 1 || !Array.isArray(parsed.projects) || !Array.isArray(parsed.chats)) throw new Error('Workspace data is invalid. The existing file was preserved.');
      this.data = { ...parsed, settings: { ...defaultSettings(), ...parsed.settings } };
    }
    const legacyModes = this.data.chats.some(chat => Object.hasOwn(chat, 'mode'));
    for (const chat of this.data.chats) delete chat.mode;
    if (legacyModes) this.save();
  }
  save() {
    const temporary = this.file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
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
    const project = { id: newId(), name: name.trim().slice(0, 120), folder: resolved, instructions: '', defaultModel: 'AUTO', defaultEffort: 'default', policies: {}, mcpIds: [], files: [], memory: '', createdAt: Date.now() };
    this.data.projects.push(project); this.save(); return project;
  }
  addChat(projectId = null) {
    if (projectId) this.project(projectId);
    const model = projectId ? this.project(projectId).defaultModel : 'AUTO';
    const chat = { id: newId(), projectId, title: 'New chat', messages: [], model, effort: projectId ? this.project(projectId).defaultEffort || 'default' : this.data.settings.modelEfforts[model] || 'default', team: false, summary: '', summarizedCount: 0, createdAt: Date.now(), updatedAt: Date.now() };
    this.data.chats.unshift(chat); this.save(); return chat;
  }
  rememberFile(projectId, file) {
    if (!projectId) return;
    const p = this.project(projectId);
    p.files = [{ path: file, at: Date.now() }, ...p.files.filter(f => f.path !== file)].slice(0, 100);
    this.save();
  }
}
