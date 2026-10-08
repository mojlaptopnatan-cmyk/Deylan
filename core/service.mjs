import { EventEmitter } from 'node:events';
import { Store, newId } from './store.mjs';
import { Vault, checkProvider, PROVIDERS, LOCAL_PROVIDERS } from './vault.mjs';
import { ollamaURL } from './ollama.mjs';
import { Providers } from './providers.mjs';
import { Permissions, CATEGORIES, ALWAYS_ASK } from './permissions.mjs';
import { Connections } from './connections.mjs';
import { ContextIndex } from './context.mjs';
import { Tools } from './tools.mjs';
import { Servers } from './servers.mjs';
import { Agent } from './agent.mjs';
import { Subscriptions } from './subscriptions.mjs';
import { SemanticSearch } from './semantic.mjs';
import { validateEffort, normalizeModel, listModels, modelLock, claudeLabel } from './models.mjs';
import { publicChat } from './orchestrator.mjs';
import { promptIndex, forkPrompt, switchVersion, branchChat } from './history.mjs';
import { recordAutoFeedback } from './auto.mjs';
import { undoChange } from './undo.mjs';
import { historyEntries, revertTargets } from './project-history.mjs';
import { workRPC, afterRun } from './work-rpc.mjs';
import { insertAsset } from './marketplace.mjs';
import { robloxClient } from './playtest.mjs';
import { cleanCommand } from './commands.mjs';
import { Scheduler } from './scheduler.mjs';
import { License } from './pro.mjs';
import { teamRPC, teamState } from './team-rpc.mjs';
import { assetRPC, assetState } from './asset-rpc.mjs';
import { IconLibrary } from './icons.mjs';
import { OpenCloud } from './opencloud.mjs';
import { Sync, recordDeleted } from './sync.mjs';
import { StudioSync } from './studio-sync/index.mjs';
import { Backups, missingFolders, readBackup, summarize as summarizeBackup } from './backup.mjs';
import fsSync from 'node:fs';
import { projectFiles, cleanFiles } from './attachments.mjs';
import { enumerate } from './context.mjs';
import { chatToMarkdown, exportFileName, renamePattern } from './export.mjs';
import { memoryList, addMemory, updateMemory, removeMemory } from './memory.mjs';
import { within } from './tools.mjs';
import { transcribe, voiceProvider } from './voice.mjs';
import { recordUsage } from './usage.mjs';
import { usageTokens } from './streaming.mjs';
import { ThemeManager } from './themes.mjs';
import { ThemeStore } from './theme-store.mjs';
import { checkForUpdate, downloadUpdate } from './updater.mjs';
import path from 'node:path';

const SYNCED = new Set(['addMember', 'updateMember', 'removeMember', 'addTeam', 'saveAgent', 'removeAgent', 'addAgentToProject', 'saveMemberAsAgent', 'agentFromPreset', 'addTeamToLibrary', 'saveSkill', 'removeSkill', 'saveCommand', 'removeCommand', 'importPack']);
export class AppService extends EventEmitter {
  constructor({ directory, crypto, desktop, providersOptions, subscriptionsOptions, integrationsDirectory, connectionsOptions, themesOptions, schedulerOptions = {}, proOptions = {}, assetOptions = {}, studioSyncOptions = null, updates = null }) {
    super(); this.updates = updates && { fetchFn: fetch, ...updates, directory: path.join(directory, 'updates') }; this.update = { status: 'idle', current: updates?.current || null }; this.integrationsDirectory = integrationsDirectory; this.closed = false; this.accountTasks = new Set();
    this.store = new Store(directory); this.vault = new Vault(directory, crypto);
    let migratedPolicies=false; for(const scope of [this.store.data.settings,...this.store.data.projects]) for(const category of ['roblox_read','roblox_write','blender_read','blender_write']) if(scope.policies&&Object.hasOwn(scope.policies,category)){delete scope.policies[category];migratedPolicies=true;} if(migratedPolicies)this.store.save();
    for (const provider of PROVIDERS) this.store.data.settings.modelCatalog[provider] = (this.store.data.settings.modelCatalog[provider] || []).map(m => m.capabilities ? m : normalizeModel(provider, m, this.store.data.settings.accountMethods[provider] === 'subscription' ? 'subscription' : 'api'));
    // Claude models saved before names carried their version get them now ("Claude Opus 4.6", not "Opus").
    this.store.data.settings.modelCatalog.anthropic = (this.store.data.settings.modelCatalog.anthropic || []).map(m => ({ ...m, label: claudeLabel({ label: m.label, description: m.description }, m.id) }));
    this.emitEvent = event => {
      // Redact all events crossing into the renderer, including third-party logs.
      this.emit('event', this.vault.publicValue(event));
      if (event.type === 'run-end' && !this.closed) setImmediate(() => afterRun(this, event.chatId).catch(() => {}));
    };
    this.store.onSaveError = () => this.emitEvent({ type: 'error', text: 'Your latest changes could not be saved. Deylan will retry. Check free disk space and workspace folder access before closing.' });
    this.permissions = new Permissions(this.store, this.emitEvent);
    this.subscriptions = new Subscriptions(directory, subscriptionsOptions);
    this.subscriptions.on('change', event => this.emitEvent({ type: 'account-status', ...event }));
    const activate = provider => {
      if (this.closed) return;
      const task = this.activateSubscription(provider).catch(error => { if (!this.closed) this.emitEvent({ type: 'error', text: error.message }); }).finally(() => this.accountTasks.delete(task));
      this.accountTasks.add(task);
    };
    this.subscriptions.on('restored', provider => {
      if (this.store.data.settings.accountMethods[provider] !== 'api') activate(provider);
    });
    this.subscriptions.on('connected', activate);
    this.providers = new Providers(this.vault, { ...providersOptions, subscriptions: this.subscriptions, accountMethods: () => this.store.data.settings.accountMethods, local: () => this.store.data.settings.ollama || {} }); this.index = new ContextIndex({ privateDirectory: this.store.directory }); this.mcp = new Map();
    this.semantic = new SemanticSearch({ store: this.store, providers: this.providers, permissions: this.permissions, index: this.index });
    this.connections = new Connections({store:this.store,vault:this.vault,mcp:this.mcp,permissions:this.permissions,emit:this.emitEvent,...connectionsOptions}); this.servers = new Servers(this.emitEvent);
    this.proConfig = proOptions.config || {};
    this.license = new License({ store: this.store, vault: this.vault, config: this.proConfig, ...(proOptions.fetchFn ? { fetchFn: proOptions.fetchFn } : {}), ...(proOptions.now ? { now: proOptions.now } : {}) });
    this.icons = new IconLibrary({ directory, ...(assetOptions.fetchFn ? { fetchFn: assetOptions.fetchFn } : {}) });
    this.openCloud = new OpenCloud({ vault: this.vault, settings: () => this.store.data.settings, ...(assetOptions.openCloudFetch ? { fetchFn: assetOptions.openCloudFetch } : {}), ...(assetOptions.sleep ? { sleep: assetOptions.sleep } : {}) });
    this.tools = new Tools({ license: this.license, icons: this.icons, openCloud: this.openCloud, store: this.store, permissions: this.permissions, mcp: this.mcp, desktop, servers: this.servers, index: this.index, semantic: this.semantic, vault: this.vault, providers: this.providers });
    this.agent = new Agent({ store: this.store, providers: this.providers, vault: this.vault, tools: this.tools, permissions: this.permissions, index: this.index, semantic: this.semantic, emit: this.emitEvent });
    this.studioSync = new StudioSync({ store: this.store, license: this.license, vault: this.vault, mcp: this.mcp, emit: this.emitEvent, backup: file => this.tools.backup(file), ...(studioSyncOptions || {}) });
    this.agent.studioSync = this.studioSync; this.tools.recentWrites = new Map(); this.tools.onReview = projectId => this.emitEvent({ type: 'reviews-updated', projectId }); this.tools.onBoard = projectId => this.emitEvent({ type: 'board-updated', projectId }); this.studioSync.writes = this.tools.recentWrites;
    this.backups = new Backups({ store: this.store, version: updates?.current || null });
    this.sync = new Sync({ store: this.store, license: this.license, emit: this.emitEvent });
    this.scheduler = new Scheduler({ store: this.store, agent: this.agent, emit: this.emitEvent, ...schedulerOptions });
    // Themes are untrusted CSS; the manager never sees secrets and the renderer only receives CSS text.
    this.themes = new ThemeManager({ directory, emit: this.emitEvent, ...themesOptions }); this.themeStore = new ThemeStore(this.themes);
  }
  async start() {
    await this.themes.start();
    this.restoreTask = this.subscriptions.restore().catch(() => {});
    this.scheduler.start();
    this.sync.start();
    this.studioSync.resume().catch(() => {});
    const backup = () => this.backups.automatic().catch(() => {});
    backup(); this.backupTimer = setInterval(backup, 6 * 3600 * 1000); this.backupTimer.unref?.();
    // The license is re-checked once a day; offline, Pro keeps working for a grace period.
    const checkLicense = () => this.license.validate().then(() => this.emitEvent({ type: 'settings-updated' })).catch(() => {});
    if (this.proConfig.storeId || this.proConfig.ownerKeys?.length) { checkLicense(); this.licenseTimer = setInterval(checkLicense, 6 * 3600 * 1000); this.licenseTimer.unref?.(); }
    // Look for a new release shortly after start and every six hours; a failed check stays quiet.
    if (this.updates?.auto) {
      const check = () => { if (this.store.data.settings.autoUpdateCheck !== false) this.checkUpdate().catch(() => {}); };
      this.updateTimers = [setTimeout(check, this.updates.firstCheckDelay ?? 20000), setInterval(check, 6 * 3600 * 1000)];
      for (const timer of this.updateTimers) timer.unref?.();
    }
  }
  /** Reverses recorded changes, newest first; stops and asks when a file was edited since. */
  async revertChanges(items, force = false) {
    items = [...items].sort((a, b) => (b.message.undo.at || b.message.at) - (a.message.undo.at || a.message.at));
    for (const { chat } of items) if (this.agent.runs.has(chat.id)) throw new Error('Stop the task before undoing its changes.');
    const done = new Map(); const note = () => { for (const [chat, list] of done) if (list.length) this.recordUndo(chat, list); };
    let count = 0;
    for (const { chat, message } of items) {
      const record = message.undo; const project = record.projectId ? this.store.data.projects.find(x => x.id === record.projectId) : null;
      if (!project) { note(); throw new Error('The project for this change no longer exists.'); }
      if (within(this.store.directory, record.file)) { note(); throw new Error('This change cannot be undone.'); }
      try { const result = await undoChange(record, { backup: file => this.tools.backup(file), force }); if (!done.has(chat)) done.set(chat, []); done.get(chat).push(result); count++; }
      catch (error) { note(); if (error.code === 'changed') return { needsConfirm: true, message: error.message, undone: count }; throw error; }
      record.undoneAt = Date.now(); this.index.indexes.delete(project.id); this.semantic?.invalidate?.(project.id);
    }
    note(); return { undone: count };
  }
  recordUndo(chat, done) {
    const list = done.map(d => d.removed ? `removed ${d.removed}` : `restored ${d.restored}`).join(', ');
    chat.messages.push({ id: newId(), role: 'notice', undoNote: true, text: `Undid Deylan's file changes: ${list}.`, at: Date.now() });
    chat.updatedAt = Date.now(); this.store.save(); this.agent.changed(chat);
  }
  updateToken() { try { return this.vault.getConnection('updater').headers?.Authorization || null; } catch { return null; } }
  publicUpdate() { const { asset, checksum, file, ...rest } = this.update; return { ...rest, downloaded: Boolean(file), configured: Boolean(this.updates), repository: this.updates?.repository || null, hasToken: Boolean(this.updateToken()), portable: Boolean(this.updates?.portable) }; }
  setUpdate(patch) { this.update = { ...this.update, ...patch }; this.emitEvent({ type: 'update-status', update: this.publicUpdate() }); return this.publicUpdate(); }
  async checkUpdate() {
    if (!this.updates) throw new Error('Updates are available in the installed app.');
    if (['checking', 'downloading'].includes(this.update.status)) return this.publicUpdate();
    this.setUpdate({ status: 'checking', error: null });
    try {
      const found = await checkForUpdate({ fetchFn: this.updates.fetchFn, repository: this.updates.repository, current: this.updates.current, token: this.updateToken() });
      if (this.update.file && this.update.version === found.version) return this.setUpdate({ status: 'ready' });
      return this.setUpdate({ ...found, status: found.available ? 'available' : 'current', checkedAt: Date.now(), file: null });
    } catch (error) { this.setUpdate({ status: 'error', error: error.message }); throw error; }
  }
  async downloadUpdate() {
    if (this.update.status === 'ready') return this.publicUpdate();
    if (this.update.status !== 'available') throw new Error('Check for updates first.');
    this.setUpdate({ status: 'downloading', progress: 0, error: null }); let last = 0;
    try {
      const { file } = await downloadUpdate({ fetchFn: this.updates.fetchFn, update: this.update, token: this.updateToken(), directory: this.updates.directory,
        progress: p => { if (p !== null && (p - last >= 0.02 || p === 1)) { last = p; this.setUpdate({ progress: p }); } } });
      return this.setUpdate({ status: 'ready', file, progress: 1 });
    } catch (error) { this.setUpdate({ status: 'available', error: error.message }); throw error; }
  }

  async activateSubscription(provider) {
    this.store.data.settings.accountMethods[provider] = 'subscription'; this.store.save();
    try {
      const models = await this.subscriptions.models(provider); if (this.closed) return; this.store.data.settings.modelCatalog[provider] = models;
      if (!models.some(m => m.id === this.store.data.settings.models[provider])) this.store.data.settings.models[provider] = models[0]?.id || '';
      this.store.save();
    } finally { this.emitEvent({ type: 'accounts-updated' }); }
  }
  state() {
    const { chats, projects, ...data } = this.store.data;
    // Review contents travel on request (listReviews); the state only says how many are open.
    return { ...structuredClone(data), projects: projects.map(({ reviews, ...project }) => ({ ...structuredClone(project), openReviews: (reviews || []).filter(r => r.status === 'open').length })), chats: chats.map(c => structuredClone(publicChat(c))), accounts: this.providers.accounts(), subscriptionAccounts: this.subscriptions.status(), apiAccounts: this.vault.status(), secureStorage: this.vault.available(), update: this.publicUpdate(),
      connections: this.connections.state(), mcpStatus: Object.fromEntries([...this.mcp].map(([id, c]) => [id, { status: c.status, error: c.error, tools: c.tools.map(t => ({ name: t.name, description: t.description })) }])),
      autoApprove: this.permissions.autoApprove, categories: CATEGORIES, alwaysAsk: [...ALWAYS_ASK], running: [...this.agent.runs.keys()], servers: this.servers.list(), platform: process.platform, themes: this.themes.publicState(),
      pro: this.license.state(), sync: this.sync.status(), missingFolders: missingFolders(this.store.data.projects, folder => fsSync.existsSync(folder)), proConfig: { onSale: Boolean(this.proConfig.storeId), checkoutURL: this.proConfig.checkoutURL || null }, ...teamState(this), ...assetState(this),
      modelLocks: Object.fromEntries(listModels(this.store.data.settings, this.providers.accounts()).filter(m => m.locked).map(m => [m.selection, m.locked])) };
  }
  async rpc(method, params = {}) {
    const result = await this.handle(method, params);
    // Changes to members, skills and commands go to the sync folder shortly after.
    if (SYNCED.has(method)) this.sync.schedule();
    return result;
  }
  async handle(method, params = {}) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('Invalid request.');
    const p = params;
    switch (method) {
      case 'state': return this.state();
      case 'updateStatus': return this.publicUpdate();
      case 'checkForUpdate': return this.checkUpdate();
      case 'downloadUpdate': return this.downloadUpdate();
      case 'setUpdateToken': {
        if (p.token === null || p.token === '') { this.vault.removeConnection('updater'); return this.setUpdate({}); }
        if (typeof p.token !== 'string' || !/^(gh[pousr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{20,255})$/.test(p.token.trim())) throw new Error('Paste a GitHub token (it starts with github_pat_ or ghp_).');
        this.vault.setConnection('updater', { headers: { Authorization: p.token.trim() } }); return this.setUpdate({});
      }
      case 'transcribe': {
        const result = await transcribe({ vault: this.vault, providers: this.providers, settings: this.store.data.settings, audio: p.audio, mimeType: p.mimeType });
        const used = usageTokens(result.usage); if (used) { recordUsage(this.store.data, { provider: result.provider, model: result.model, ...used }); this.store.save(); }
        return { text: this.vault.redact(result.text), provider: result.provider };
      }
      case 'resetUsage': this.store.data.usage = { days: {}, chats: {} }; this.store.save(); return { reset: true };
      case 'setAutoApprove': return this.permissions.setAutoApprove(p.enabled);
      case 'createProject': {
        const project = this.store.addProject(p.name, p.folder);
        // Agents marked "join every new project" start on its team.
        for (const agent of (this.store.data.settings.agents || []).filter(a => a.autoJoin)) { try { await this.rpc('addAgentToProject', { agentId: agent.id, projectId: project.id }); } catch { /* Free limits or a name clash: skip that agent. */ } }
        return project;
      }
      case 'updateProject': {
        const project = this.store.project(p.id);
        if (p.defaultModel !== undefined) validateModel(p.defaultModel);
        if (p.defaultEffort !== undefined) validateEffort(this.store.data.settings, p.defaultModel ?? project.defaultModel, p.defaultEffort);
        if (p.name !== undefined) { if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120) throw new Error('Invalid project name.'); project.name = p.name.trim(); }
        for (const field of ['instructions', 'memory']) if (p[field] !== undefined) { if (typeof p[field] !== 'string' || p[field].length > 16000) throw new Error(`${field} must be under 16,000 characters.`); project[field] = p[field]; }
        if (p.defaultModel !== undefined) { validateModel(p.defaultModel); project.defaultModel = p.defaultModel; project.defaultEffort = this.store.data.settings.modelEfforts[p.defaultModel] || 'default'; }
        if (p.defaultEffort !== undefined) project.defaultEffort = validateEffort(this.store.data.settings, project.defaultModel, p.defaultEffort);
        if (p.mcpIds !== undefined) { if (!Array.isArray(p.mcpIds) || p.mcpIds.some(id => !this.store.data.settings.mcp.some(c => c.id === id))) throw new Error('Invalid MCP selection.'); project.mcpIds = p.mcpIds; }
        if (p.robloxPlaceId !== undefined) { if (!/^\d*$/.test(String(p.robloxPlaceId))) throw new Error('Place ID must contain digits.'); project.robloxPlaceId = String(p.robloxPlaceId); }
        if (p.policies !== undefined) project.policies = validatePolicies(p.policies);
        if (p.dailyTokenLimit !== undefined) { const v = Number(p.dailyTokenLimit); if (!Number.isInteger(v) || v < 0 || v > 1e10) throw new Error('Enter a whole number of tokens (0 for no limit).'); project.dailyTokenLimit = v; }
        this.store.save(); return project;
      }
      case 'removeProject': {
        this.store.project(p.id);
        if (this.store.data.chats.some(c => c.projectId === p.id && this.agent.runs.has(c.id))) throw new Error('Stop this project’s active tasks first.');
        this.store.data.projects = this.store.data.projects.filter(x => x.id !== p.id);
        for (const chat of this.store.data.chats) if (chat.projectId === p.id) { chat.projectId = null; chat.categoryId = null; }
        this.store.data.chatCategories = this.store.data.chatCategories.filter(c => c.projectId !== p.id);
        for (const schedule of this.scheduler.list()) if (schedule.projectId === p.id) Object.assign(schedule, { enabled: false, nextRun: null, lastError: 'Its project was removed.' });
        this.index.indexes.delete(p.id); this.store.save(); return { removed: true };
      }
      case 'createChat': return this.store.addChat(p.projectId || null, p.categoryId || null);
      case 'createCategory': return this.store.addCategory(p.name, p.projectId || null);
      case 'updateCategory': {
        const category = this.store.category(p.id);
        if (p.name !== undefined) { if (typeof p.name !== 'string' || !p.name.trim() || p.name.trim().length > 60) throw new Error('Give the category a name under 60 characters.'); category.name = p.name.trim(); }
        if (p.collapsed !== undefined) { if (typeof p.collapsed !== 'boolean') throw new Error('Invalid category setting.'); category.collapsed = p.collapsed; }
        if (p.position !== undefined) {
          const siblings = this.store.data.chatCategories.filter(c => c.projectId === category.projectId);
          if (!Number.isInteger(p.position) || p.position < 0 || p.position >= siblings.length) throw new Error('Invalid category position.');
          const others = this.store.data.chatCategories.filter(c => c !== category); const anchor = siblings.filter(c => c !== category)[p.position];
          others.splice(anchor ? others.indexOf(anchor) : others.length, 0, category); this.store.data.chatCategories = others;
        }
        this.store.save(); return category;
      }
      case 'removeCategory': {
        this.store.category(p.id);
        for (const chat of this.store.data.chats) if (chat.categoryId === p.id) chat.categoryId = null;
        this.store.data.chatCategories = this.store.data.chatCategories.filter(c => c.id !== p.id); this.store.save(); return { removed: true };
      }
      case 'updateChat': {
        if (p.mode !== undefined) throw new Error('Deylan has one unified assistant; mode switching is no longer supported.');
        const chat = this.store.chat(p.id); if (this.agent.runs.has(p.id) && (p.model !== undefined || p.effort !== undefined || p.team !== undefined)) throw new Error('Stop the task before changing chat settings.');
        if (p.model !== undefined) { validateModel(p.model); const lock = modelLock(this.store.data.settings, p.model); if (lock) throw new Error(lock); }
        if (p.effort !== undefined) validateEffort(this.store.data.settings, p.model ?? chat.model, p.effort);
        if (p.model !== undefined && chat.model === 'AUTO' && p.model !== 'AUTO') {
          const last = chat.messages.at(-1);
          if (last?.role === 'assistant' && last.auto) recordAutoFeedback(this.store.data.settings, { difficulty: last.auto.difficulty, selection: `${last.provider}:${last.model}` }, 'switch');
        }
        if (p.model !== undefined) { validateModel(p.model); chat.model = p.model; chat.effort = this.store.data.settings.modelEfforts[p.model] || 'default'; if (p.model !== 'AUTO') chat.team = false; }
        if (p.effort !== undefined) chat.effort = validateEffort(this.store.data.settings, chat.model, p.effort);
        if (p.team !== undefined) { if (typeof p.team !== 'boolean') throw new Error('Invalid team mode.'); chat.team = p.team; }
        if (p.title !== undefined) { if (typeof p.title !== 'string' || !p.title.trim() || p.title.length > 120) throw new Error('Invalid title.'); chat.title = p.title; }
        if (p.pinned !== undefined) { if (typeof p.pinned !== 'boolean') throw new Error('Invalid pin setting.'); chat.pinned = p.pinned; }
        if (p.categoryId !== undefined) { if (p.categoryId !== null && this.store.category(p.categoryId).projectId !== chat.projectId) throw new Error('That category belongs to another sidebar.'); chat.categoryId = p.categoryId; }
        this.store.save(); return publicChat(chat);
      }
      case 'updateChats': {
        // Several chats at once: pin, move to a category, or rename with a pattern.
        if (!Array.isArray(p.ids) || !p.ids.length || p.ids.length > 500) throw new Error('Choose chats.');
        const chats = p.ids.map(id => this.store.chat(id));
        if (p.pinned !== undefined && typeof p.pinned !== 'boolean') throw new Error('Invalid pin setting.');
        if (p.categoryId !== undefined && p.categoryId !== null) { const category = this.store.category(p.categoryId); if (chats.some(c => (c.projectId || null) !== category.projectId)) throw new Error('That category belongs to another sidebar.'); }
        const titles = p.renamePattern !== undefined ? chats.map((c, i) => renamePattern(p.renamePattern, c.title, i)) : null;
        chats.forEach((chat, i) => { if (p.pinned !== undefined) chat.pinned = p.pinned; if (p.categoryId !== undefined) chat.categoryId = p.categoryId; if (titles) chat.title = titles[i]; });
        this.store.save(); return { updated: chats.length };
      }
      case 'removeChats': {
        if (!Array.isArray(p.ids) || !p.ids.length || p.ids.length > 500) throw new Error('Choose chats.');
        if (p.ids.some(id => this.agent.runs.has(id))) throw new Error('Stop running tasks before deleting their chats.');
        const ids = new Set(p.ids); this.store.data.chats = this.store.data.chats.filter(c => !ids.has(c.id));
        for (const id of ids) if (this.store.data.usage?.chats) delete this.store.data.usage.chats[id];
        this.store.save(); return { removed: ids.size };
      }
      case 'projectFiles': { const project = this.store.project(p.id); return projectFiles(project, enumerate, this.store.directory); }
      case 'chatMarkdown': { const chat = this.store.chat(p.id); return { markdown: chatToMarkdown(chat, { projectName: chat.projectId ? this.store.data.projects.find(x => x.id === chat.projectId)?.name : null }), fileName: exportFileName(chat.title) }; }
      case 'removeChat': { if (this.agent.runs.has(p.id)) throw new Error('Stop the task before deleting the chat.'); this.store.chat(p.id); this.store.data.chats = this.store.data.chats.filter(c => c.id !== p.id); if (this.store.data.usage?.chats) delete this.store.data.usage.chats[p.id]; this.store.save(); return { removed: true }; }
      case 'deleteDevChannel': {
        // The Dev Mode channel is the chat's runs: deleting it removes the team conversation and run history; the chat stays unless asked.
        const chat = this.store.chat(p.chatId); if (this.agent.runs.has(chat.id)) throw new Error('Stop the team before deleting the channel.');
        if (p.withChat === true) { this.store.data.chats = this.store.data.chats.filter(c => c.id !== chat.id); if (this.store.data.usage?.chats) delete this.store.data.usage.chats[chat.id]; this.store.save(); return { deleted: 'chat' }; }
        delete chat.orchestration; delete chat.runs; delete chat.pendingNotes;
        chat.updatedAt = Date.now(); this.store.save(); this.agent.changed(chat); return { deleted: 'channel' };
      }
      case 'send': {
        // Return promptly; errors and completion arrive as events.
        if (this.agent.runs.has(p.chatId)) throw new Error('This chat is busy.');
        cleanFiles(p.files);
        this.agent.send(p.chatId, p.text, p.images || [], { files: p.files }).catch(error => this.emitEvent({ type: 'error', text: error.message })); return { accepted: true };
      }
      case 'retryMessage': case 'editMessage': {
        // Keeps the earlier answer as a version of the prompt, then answers again.
        const chat = this.store.chat(p.chatId); if (this.agent.runs.has(p.chatId)) throw new Error('This chat is busy.');
        if (p.model !== undefined && p.model !== null) { validateModel(p.model); const lock = modelLock(this.store.data.settings, p.model); if (lock) throw new Error(lock); }
        let text;
        if (method === 'editMessage') { if (typeof p.text !== 'string' || !p.text.trim() || p.text.length > 20000) throw new Error('Enter a message under 20,000 characters.'); text = this.vault.redact(p.text); }
        if (chat.team) throw new Error('Retry and edit are not available in Dev Mode chats.');
        const index = promptIndex(chat, p.messageId);
        // Retrying an Auto answer tells Auto that model was a poor fit.
        const answered = chat.messages.slice(index + 1).find(m => m.role === 'assistant' && m.auto);
        if (answered) recordAutoFeedback(this.store.data.settings, { difficulty: answered.auto.difficulty, selection: `${answered.provider}:${answered.model}` }, 'retry');
        forkPrompt(chat, index, { text, meta: p.model ? { requested: p.model } : {} });
        chat.updatedAt = Date.now(); this.store.save(); this.agent.changed(chat);
        this.agent.send(p.chatId, null, [], { resume: true, model: p.model || null }).catch(error => this.emitEvent({ type: 'error', text: error.message })); return { accepted: true };
      }
      case 'saveCommand': {
        const command = cleanCommand(p.command); const list = this.store.data.settings.commands ||= [];
        const index = p.previousName ? list.findIndex(c => c.name === p.previousName) : -1;
        if (list.some((c, i) => c.name === command.name && i !== index)) throw new Error(`/${command.name} already exists.`);
        if (index >= 0) list[index] = command; else { if (list.length >= 100) throw new Error('You can save up to 100 commands.'); list.push(command); }
        this.store.save(); return command;
      }
      case 'saveSchedule': {
        if (!p.schedule || typeof p.schedule !== 'object') throw new Error('Invalid schedule.');
        if (p.schedule.model && p.schedule.model !== 'AUTO') validateModel(p.schedule.model);
        return this.scheduler.save(p.schedule);
      }
      case 'removeSchedule': return this.scheduler.remove(p.id);
      case 'runSchedule': {
        const schedule = this.scheduler.list().find(s => s.id === p.id); if (!schedule) throw new Error('That scheduled task no longer exists.');
        if (this.scheduler.running.has(schedule.id)) throw new Error('This task is already running.');
        const run = this.scheduler.run(schedule, { manual: true }); run.catch(error => this.emitEvent({ type: 'error', text: `${schedule.name}: ${error.message}` }));
        return { started: true };
      }
      case 'removeCommand': { const list = this.store.data.settings.commands || []; const index = list.findIndex(c => c.name === p.name); if (index < 0) throw new Error('That command no longer exists.'); list.splice(index, 1); recordDeleted(this.store.data.settings, 'command', p.name); this.store.save(); return { removed: true }; }
      case 'robloxInsertAsset': {
        // The user picked a result in the chat: insert it (scripts disabled) and note it in the chat.
        const client = robloxClient(this.mcp, p.chatId ? this.store.chat(p.chatId).projectId : null); if (!client) throw new Error('Roblox Studio is not connected. Connect it in Connections.');
        if (!Number.isInteger(p.assetId)) throw new Error('Invalid asset.');
        const result = await insertAsset(client, { assetId: p.assetId, name: typeof p.name === 'string' ? p.name.slice(0, 60) : undefined });
        if (p.chatId) { const chat = this.store.chat(p.chatId); const scripts = result.scripts?.length || 0; chat.messages.push({ id: newId(), role: 'notice', undoNote: true, text: `Inserted ${result.inserted} (Creator Store asset ${p.assetId}) into the place.${scripts ? ` ${scripts} script${scripts === 1 ? ' was' : 's were'} disabled${result.flagged ? `, ${result.flagged} flagged as possible backdoors` : ''}.` : ''} Undo with Ctrl+Z in Studio.`, at: Date.now() }); this.store.save(); this.agent.changed(chat); }
        return result;
      }
      case 'addMemory': { const entry = addMemory(memoryList(this.store.data, p.projectId || null), p.text, { source: 'user' }); this.store.save(); return entry; }
      case 'updateMemory': { const entry = updateMemory(memoryList(this.store.data, p.projectId || null), p.id, { text: p.text, pinned: p.pinned }); this.store.save(); return entry; }
      case 'removeMemory': { removeMemory(memoryList(this.store.data, p.projectId || null), p.id); this.store.save(); return { removed: true }; }
      case 'improvePrompt': {
        const chat = p.chatId ? this.store.chat(p.chatId) : null;
        const project = chat?.projectId ? this.store.project(chat.projectId) : p.projectId ? this.store.project(p.projectId) : null;
        return this.agent.improvePrompt(p.text, { project, chatId: chat?.id || null });
      }
      case 'teamNote': {
        // A message from you in the Dev Mode team chat; the Director and specialists read it on their next step.
        const chat = this.store.chat(p.chatId); const o = chat.orchestration;
        if (!this.agent.runs.has(chat.id)) throw new Error('The team is not working right now. Send a normal message instead.');
        if (typeof p.text !== 'string' || !p.text.trim() || p.text.length > 2000) throw new Error('Write a note under 2,000 characters.');
        const text = this.vault.redact(p.text.trim());
        // The next run is still starting (the chat still shows the last one): the note waits for it.
        if (!o || o.finishedAt) { chat.pendingNotes = [...(chat.pendingNotes || []), { text, at: Date.now() }].slice(-20); this.store.save(); return { ok: true, queued: true }; }
        o.userNotes = [...(o.userNotes || []), { text, at: Date.now() }].slice(-20);
        o.feed = [...(o.feed || []), { id: newId(), at: Date.now(), author: 'you', name: 'You', kind: 'user', text }];
        this.store.save(); this.agent.changed(chat); return { ok: true };
      }
      case 'undoChanges': {
        // Newest first, so a file edited twice goes back step by step.
        const chat = this.store.chat(p.chatId);
        if (!Array.isArray(p.messageIds) || !p.messageIds.length || p.messageIds.length > 200) throw new Error('Choose changes to undo.');
        const targets = chat.messages.filter(m => p.messageIds.includes(m.id) && m.undo && !m.undo.undoneAt).reverse();
        if (!targets.length) throw new Error('Those changes were already undone.');
        return this.revertChanges(targets.map(message => ({ chat, message })), p.force === true);
      }
      case 'projectHistory': { this.store.project(p.projectId); const entries = historyEntries(this.store.data, p.projectId); return { entries: entries.slice(0, Math.min(2000, Math.max(1, Number(p.limit) || 500))), total: entries.length }; }
      case 'revertHistory': {
        this.store.project(p.projectId);
        const targets = revertTargets(historyEntries(this.store.data, p.projectId), { ids: p.ids, memberId: p.memberId, since: p.since === undefined ? undefined : Number(p.since) });
        if (!targets.length) return { undone: 0 };
        return this.revertChanges(targets.map(e => { const chat = this.store.chat(e.chatId); return { chat, message: chat.messages.find(m => m.id === e.messageId) }; }), p.force === true);
      }
      case 'switchVersion': {
        const chat = this.store.chat(p.chatId); if (this.agent.runs.has(p.chatId)) throw new Error('Stop the task before switching versions.');
        switchVersion(chat, p.messageId, p.index); this.store.save(); return publicChat(chat);
      }
      case 'branchChat': {
        const source = this.store.chat(p.chatId); const chat = branchChat(source, p.messageId);
        const at = this.store.data.chats.indexOf(source); this.store.data.chats.splice(at, 0, chat); this.store.save(); return publicChat(chat);
      }
      case 'stop': this.agent.stop(p.chatId); return { stopped: true };
      case 'respondPermission': this.permissions.respond(p.id, p.choice); return { accepted: true };
      case 'signInAccount': return this.subscriptions.startLogin(p.provider);
      case 'cancelAccountSignIn': await this.subscriptions.cancelLogin(p.provider); return { cancelled: true };
      case 'submitSignInCode': return this.subscriptions.submitCode(p.provider, p.code);
      case 'openAccountSignIn': await this.subscriptions.reopenLogin(p.provider); return { opened: true };
      case 'checkAccountConnection': {
        const account = await this.subscriptions.refresh(p.provider);
        if (account.connected) await this.activateSubscription(p.provider);
        return { connected: account.connected };
      }
      case 'connectOllama': {
        const url = ollamaURL(p.url); const settings = this.store.data.settings;
        const temporary = new Providers(this.vault, { fetchFn: this.providers.fetch, local: () => ({ enabled: true, url }) });
        const models = await temporary.models('ollama');
        settings.ollama = { ...settings.ollama, enabled: true, url }; settings.modelCatalog.ollama = models;
        if (!models.some(m => m.id === settings.models.ollama)) settings.models.ollama = models[0]?.id || '';
        this.store.save(); this.emitEvent({ type: 'accounts-updated' }); return { connected: true, models };
      }
      case 'connectAccount': {
        checkProvider(p.provider); if (LOCAL_PROVIDERS.includes(p.provider)) throw new Error('Ollama connects with its address, not a key.');
        // Validate before replacing a working key. The temporary key stays in memory.
        if (typeof p.key !== 'string' || p.key.length < 10 || p.key.length > 4096 || /[\r\n]/.test(p.key)) throw new Error('Enter a valid API key.');
        if (!this.vault.available()) throw new Error('Secure operating-system credential storage is unavailable. No key was saved.');
        const testVault = { get: () => p.key.trim(), redact: text => String(text).split(p.key.trim()).join('[API key removed]') };
        const temporary = new Providers(testVault, { fetchFn: this.providers.fetch, origins: this.providers.origins });
        const models = await temporary.models(p.provider);
        this.vault.set(p.provider, p.key); this.store.data.settings.accountMethods[p.provider] = 'api'; this.store.data.settings.modelCatalog[p.provider] = models;
        if (!models.some(m => m.id === this.store.data.settings.models[p.provider])) this.store.data.settings.models[p.provider] = models[0]?.id || '';
        this.store.save(); return { connected: true, models };
      }
      case 'disconnectAccount': { checkProvider(p.provider); if (p.provider === 'ollama') { this.store.data.settings.ollama = { ...this.store.data.settings.ollama, enabled: false }; this.store.save(); return { disconnected: true }; } if (this.providers.usesSubscription(p.provider)) await this.subscriptions.logout(p.provider); else this.vault.remove(p.provider); if (p.provider === 'gemini') delete this.store.data.settings.accountMethods.gemini; else this.store.data.settings.accountMethods[p.provider] = 'subscription'; this.store.save(); return { disconnected: true }; }
      case 'refreshModels': {
        checkProvider(p.provider); const models = await this.providers.models(p.provider); this.store.data.settings.modelCatalog[p.provider] = models; this.store.save(); return models;
      }
      case 'updateSettings': {
        const settings = this.store.data.settings;
        if (p.autoImprove !== undefined) { if (typeof p.autoImprove !== 'boolean') throw new Error('Invalid setting.'); settings.autoImprove = p.autoImprove; }
        if (p.speakReplies !== undefined) { if (typeof p.speakReplies !== 'boolean') throw new Error('Invalid voice setting.'); settings.speakReplies = p.speakReplies; }
        if (p.speechVoice !== undefined) { if (p.speechVoice !== null && (typeof p.speechVoice !== 'string' || p.speechVoice.length > 200)) throw new Error('Invalid voice.'); settings.speechVoice = p.speechVoice; }
        if (p.speechRate !== undefined) { const r = Number(p.speechRate); if (!(r >= 0.5 && r <= 2)) throw new Error('Invalid speed.'); settings.speechRate = r; }
        if (p.pushToTalkKey !== undefined) { if (p.pushToTalkKey !== null && (typeof p.pushToTalkKey !== 'string' || !/^[A-Za-z0-9]{1,20}$/.test(p.pushToTalkKey))) throw new Error('Invalid key.'); settings.pushToTalkKey = p.pushToTalkKey; }
        if (p.autoBackup !== undefined) { if (typeof p.autoBackup !== 'boolean') throw new Error('Invalid backup setting.'); settings.autoBackup = p.autoBackup; }
        if (p.modelEfforts !== undefined) {
          if (!p.modelEfforts || typeof p.modelEfforts !== 'object' || Array.isArray(p.modelEfforts) || Object.keys(p.modelEfforts).length > 200) throw new Error('Invalid model effort preferences.');
          for (const [selection, effort] of Object.entries(p.modelEfforts)) { validateModel(selection); validateEffort(settings, selection, effort); }
          Object.assign(settings.modelEfforts, p.modelEfforts);
        }
        if (p.models !== undefined) {
          for (const provider of PROVIDERS) if (p.models[provider] !== undefined) { if (typeof p.models[provider] !== 'string' || p.models[provider].length > 200) throw new Error('Invalid model ID.'); settings.models[provider] = p.models[provider]; }
        }
        if (p.usageCredits !== undefined) {
          if (!p.usageCredits || typeof p.usageCredits !== 'object' || Array.isArray(p.usageCredits)) throw new Error('Invalid usage credit setting.');
          for (const [provider, enabled] of Object.entries(p.usageCredits)) {
            checkProvider(provider); if (typeof enabled !== 'boolean') throw new Error('Invalid usage credit setting.');
            settings.usageCredits = { ...settings.usageCredits, [provider]: enabled };
            // Saying the plan has credits also clears models locked after a refusal.
            if (enabled) settings.creditLocked = Object.fromEntries(Object.entries(settings.creditLocked || {}).filter(([selection]) => !selection.startsWith(provider + ':')));
          }
        }
        if (p.autoFallback !== undefined) { checkProvider(p.autoFallback); settings.autoFallback = p.autoFallback; }
        if (p.routing !== undefined) { if (!Array.isArray(p.routing) || p.routing.length > 30 || p.routing.some(r => typeof r.keywords !== 'string' || r.keywords.length > 500 || !PROVIDERS.includes(r.provider))) throw new Error('Invalid routing rules.'); settings.routing = p.routing.map(({ keywords, provider }) => ({ keywords, provider })); }
        for (const [key, min, max] of [['maxSteps', 1, 50], ['maxOutputTokens', 512, 16000], ['contextChars', 10000, 120000], ['teamBudget', 0, 3], ['autoMaxCalls', 6, 200], ['autoMaxAgents', 1, 12], ['autoMaxRevisions', 0, 4], ['autoParallel', 1, 4]]) {
          if (p[key] !== undefined) { if (!Number.isInteger(p[key]) || p[key] < min || p[key] > max) throw new Error(`${key} must be ${min}–${max}.`); settings[key] = p[key]; }
        }
        if (p.policies !== undefined) settings.policies = validatePolicies(p.policies);
        if (p.semanticSearch !== undefined) { if (typeof p.semanticSearch !== 'boolean') throw new Error('Invalid semantic search setting.'); if (p.semanticSearch && !this.vault.status().openai) throw new Error('Semantic search needs an optional OpenAI API key; ChatGPT sign-in does not include embeddings.'); settings.semanticSearch = p.semanticSearch; }
        if (p.dailyTokenLimit !== undefined) { if (!Number.isInteger(p.dailyTokenLimit) || p.dailyTokenLimit < 0 || p.dailyTokenLimit > 1e9) throw new Error('Invalid daily token budget.'); settings.dailyTokenLimit = p.dailyTokenLimit; }
        if (p.ollamaAuto !== undefined) { if (typeof p.ollamaAuto !== 'boolean') throw new Error('Invalid local model setting.'); settings.ollama = { ...settings.ollama, auto: p.ollamaAuto }; }
        if (p.autoJudge !== undefined) { if (typeof p.autoJudge !== 'boolean') throw new Error('Invalid Auto setting.'); settings.autoJudge = p.autoJudge; }
        if (p.resetAutoLearning === true) settings.autoLearning = {};
        if (p.autoUpdateCheck !== undefined) { if (typeof p.autoUpdateCheck !== 'boolean') throw new Error('Invalid update setting.'); settings.autoUpdateCheck = p.autoUpdateCheck; }
        if (p.notifications !== undefined) { if (typeof p.notifications !== 'boolean') throw new Error('Invalid notification setting.'); settings.notifications = p.notifications; }
        if (p.embeddingModel !== undefined) { if (typeof p.embeddingModel !== 'string' || !p.embeddingModel.trim() || p.embeddingModel.length > 200) throw new Error('Invalid embedding model.'); settings.embeddingModel = p.embeddingModel; this.semantic.cache.clear(); }
        this.store.save(); return settings;
      }
      case 'addMCP': return this.connections.add(p);
      case 'discoverMCP': return this.connections.discover();
      case 'importMCP': return this.connections.import(p.key);
      case 'connectIntegration': return this.connections.connect(p.kind,{install:p.install===true,repair:p.repair===true,projectId:p.projectId});
      case 'selectStudio': return this.connections.selectStudio(p.id);
      case 'startMCP': return this.connections.start(p.id);
      case 'stopMCP': await this.connections.stop(p.id); return {stopped:true};
      case 'removeMCP': await this.connections.remove(p.id); return {removed:true};
      case 'themeStyles': return this.themes.styles({ known: Array.isArray(p.known) ? p.known.filter(k => typeof k === 'string').slice(0, 500) : [] });
      case 'confirmTheme': return this.themes.confirm();
      case 'reportThemeFailure': return this.themes.reportFailure({ themeId: typeof p.themeId === 'string' ? p.themeId : null, custom: p.custom === true, message: typeof p.message === 'string' ? p.message : '' });
      case 'setTheme': return this.themes.setActive(p.id);
      case 'setThemeMode': return this.themes.setMode(p.mode);
      case 'importTheme': return this.themes.importFile({ fileName: p.fileName, content: p.content });
      case 'importThemeURL': if (typeof p.url !== 'string' || p.url.length > 2000) throw new Error('Enter a theme link.'); return this.themes.importURL(p.url);
      case 'reloadTheme': return this.themes.reload(p.id);
      case 'removeTheme': return this.themes.remove(p.id);
      case 'themeStore': return { themes: await this.themeStore.themes({ refresh: p.refresh === true }), installed: Object.fromEntries(this.themes.index.themes.filter(t => t.storeId).map(t => [t.storeId, { id: t.id, version: t.storeVersion }])) };
      case 'themeStoreThumbnail': if (!Number.isInteger(p.id)) throw new Error('Invalid theme.'); return { url: await this.themeStore.thumbnail(p.id) };
      case 'installStoreTheme': if (!Number.isInteger(p.id)) throw new Error('Invalid theme.'); return this.themeStore.install(p.id);
      case 'themeOptions': return this.themes.options(p.id);
      case 'setThemeOption': if (typeof p.name !== 'string' || (p.value !== null && typeof p.value !== 'string' && !p.image) || (p.image && (typeof p.image !== 'string' || p.image.length > 34_000_000))) throw new Error('Invalid theme option.'); return this.themes.setOption(p.id, { name: p.name, value: p.value, image: p.image });
      case 'resetThemeOptions': return this.themes.resetOptions(p.id);
      case 'setCustomCSS': return this.themes.setCustomCSS({ source: p.source, enabled: p.enabled });
      case 'indexProject': {
        const project = this.store.project(p.id); await this.permissions.request(project.id, 'read_project', { folder: project.folder, purpose: 'Build a local text search index' });
        const result = await this.index.index(project); if (this.store.data.settings.semanticSearch) return { ...result, semantic: await this.semantic.build(project) }; return result;
      }
      default: {
        const result = (await teamRPC(this, method, p)) ?? (await workRPC(this, method, p)) ?? (await assetRPC(this, method, p));
        if (result === undefined) throw new Error('This operation is not supported.');
        return result;
      }
    }
  }
  async close() {
    this.closed = true; this.scheduler.stop(); const syncClosed = this.sync.stop();
    clearInterval(this.backupTimer); await this.studioSync.close(); clearInterval(this.licenseTimer);
    for (const timer of this.updateTimers || []) clearTimeout(timer);
    const agentsClosed = this.agent.close(), subscriptionsClosed = this.subscriptions.close();
    this.permissions.close(); await this.restoreTask; await Promise.allSettled([...this.accountTasks]);
    await subscriptionsClosed; await this.connections.close(); await this.servers.close();
    await agentsClosed; await syncClosed;
    try { this.store.flush(); } catch { /* The error is surfaced by Store.onSaveError; dirty state remains registered for the exit retry. */ }
  }
}
function validateModel(model) { if (typeof model !== 'string' || model.length > 250 || (model !== 'AUTO' && !(PROVIDERS.includes(model.slice(0, model.indexOf(':'))) && /^[a-z]+:[^\s]+$/.test(model)))) throw new Error('Invalid model selection.'); }
function validatePolicies(policies) {
  if (!policies || typeof policies !== 'object' || Array.isArray(policies)) throw new Error('Invalid permission settings.');
  const output = {};
  for (const [category, value] of Object.entries(policies)) {
    if (!Object.hasOwn(CATEGORIES, category) || !['ask', 'allow', 'deny'].includes(value)) throw new Error('Invalid permission policy.');
    if (ALWAYS_ASK.has(category) && value === 'allow') throw new Error(`${CATEGORIES[category]} always requires approval.`);
    output[category] = value;
  }
  return output;
}
