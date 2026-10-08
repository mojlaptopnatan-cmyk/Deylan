import {createHash} from 'node:crypto';
import {readOnlyMCP} from './mcp-registry.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sensitivePath, enumerate } from './context.mjs';
import { runProcess } from './process.mjs';
import { hashText } from './undo.mjs';
import { TASK_BOARD_TOOL, runTaskTool } from './tasks.mjs';
import { gateOn, openReview, propose, viewText } from './reviews.mjs';
import { RENDER_TOOL, RENDER_ROUNDS, renderCheck, blenderClient } from './blender-loop.mjs';
import { SEARCH_TOOL, INSERT_TOOL, codeRunner, searchMarketplace, insertAsset } from './marketplace.mjs';
import { IMAGE_TOOL, generateImage, imageProvider } from './images.mjs';
import { REMEMBER_TOOL, memoryList, addMemory, removeMemory } from './memory.mjs';
import { USE_SKILL_TOOL, useSkill, skillLibrary } from './members.mjs';
import { ICON_TOOLS, KIT_TOOL, PUBLISH_CHECK_TOOL, ROBLOX_ICON_TOOL, ASSET_TOOL_NAMES, runAssetTool } from './asset-tools.mjs';
import { OPENCLOUD_TOOLS } from './opencloud.mjs';
import { PLAYTEST_TOOL, PLAYTEST_ROUNDS, playtest, robloxClient, RUN_TESTS_TOOL, TESTS_FOLDER, runSavedTests } from './playtest.mjs';

const s = description => ({ type: 'string', description });
const n = description => ({ type: 'number', description });
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const definition = (name, description, properties, required, category) => ({ name, description, schema: schema(properties, required), category });
export const BUILTIN_TOOLS = [
  definition('list_files', 'List project files. Paths are relative to the project folder.', { directory: s('Subfolder; default .') }, [], 'read_project'),
  definition('search_files', 'Search text files in the project by substring. Returns line numbers.', { query: s('Text to find'), caseSensitive: { type: 'boolean' } }, ['query'], 'read_project'),
  definition('semantic_search', 'Search by meaning using optional OpenAI embeddings. Must be enabled in Advanced settings; sends approved file excerpts/search text to OpenAI.', { query: s('What to find') }, ['query'], 'read_project'),
  definition('read_file', 'Read a text file. Credential files are excluded.', { path: s('Relative path'), startLine: n('First line; default 1'), endLine: n('Last line; default first + 300') }, ['path'], 'read_project'),
  definition('write_file', 'Create or replace a text file. Existing content is backed up in app data.', { path: s('Relative path'), content: s('Complete new content') }, ['path', 'content'], 'write_project'),
  definition('edit_file', 'Replace one exact occurrence. Fails if source differs or the match is ambiguous.', { path: s('Relative path'), oldText: s('Exact existing text'), newText: s('Replacement') }, ['path', 'oldText', 'newText'], 'write_project'),
  definition('move_file', 'Move or rename a file. Never overwrite an existing destination.', { source: s('Existing relative path'), destination: s('New relative path') }, ['source', 'destination'], 'write_project'),
  definition('delete_file', 'Delete one file after approval. A recovery copy is kept; no recursive deletion.', { path: s('Relative path') }, ['path'], 'delete'),
  definition('run_command', 'Run PowerShell on Windows (or a direct executable). Every call needs approval; commands can affect the whole computer. No automatic elevation. For long-lived servers use start_server.', { command: s('PowerShell command'), executable: s('Optional direct executable, e.g. python'), args: { type: 'array', items: s('Argument') }, timeoutSeconds: n('1–120; default 45') }, [], 'command'),
  definition('start_server', 'Start a long-running executable from the project folder. The app tracks its PID; use stop_server to stop it.', { executable: s('Executable, e.g. python'), args: { type: 'array', items: s('Argument') } }, ['executable', 'args'], 'command'),
  definition('stop_server', 'Stop only a server launched by this app.', { id: s('Server id from start_server') }, ['id'], 'command'),
  definition('list_processes', 'List running processes and app-launched servers.', {}, [], 'read_project'),
  definition('http_request', 'Send an approved HTTP(S) GET or POST. No automatic redirects or credential injection.', { url: s('HTTP(S) URL'), method: { type: 'string', enum: ['GET', 'POST'] }, body: s('Optional request body') }, ['url'], 'network'),
  definition('desktop_screenshot', 'Capture the primary display for visual inspection. Output includes coordinates for desktop_action.', {}, [], 'screenshot'),
  definition('desktop_action', 'Windows primary display: click, double click, right click, type, hotkey, scroll, drag. Coordinates refer to the most recent screenshot. Every action requires approval.', { action: { type: 'string', enum: ['click', 'double_click', 'right_click', 'type', 'hotkey', 'scroll', 'drag'] }, x: n('Screenshot x'), y: n('Screenshot y'), endX: n('Drag end x'), endY: n('Drag end y'), text: s('Literal text to type'), keys: { type: 'array', items: s('Keys e.g. CTRL, A or F5') }, amount: n('Wheel notches, positive up') }, ['action'], 'computer'),
];

export function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
async function canonical(file) {
  let cursor = file; const tail = [];
  for (;;) {
    try { return path.join(await fs.realpath(cursor), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(cursor); if (parent === cursor) throw error;
      tail.push(path.basename(cursor)); cursor = parent;
    }
  }
}
export class Tools {
  constructor({ store, permissions, mcp, desktop, servers, index, semantic, vault, providers, license, icons, openCloud }) {
    Object.assign(this, { store, permissions, mcp, desktop, servers, index, semantic, vault, providers, license, icons, openCloud });
    this.backups = path.join(store.directory, 'recovery');
  }
  definitions(project) {
    const tools = [...BUILTIN_TOOLS.map(({ category, ...t }) => t), REMEMBER_TOOL, USE_SKILL_TOOL, ...(project ? [TASK_BOARD_TOOL] : [])];
    // The icon library, and Open Cloud once a key is added (Pro).
    if (this.icons) tools.push(...ICON_TOOLS, ROBLOX_ICON_TOOL);
    if (this.license?.active) tools.push(KIT_TOOL, PUBLISH_CHECK_TOOL);
    if (this.openCloud?.connected() && this.license?.active) tools.push(...OPENCLOUD_TOOLS);
    // Image generation needs a Gemini or OpenAI API key.
    if (this.providers && this.vault?.status && imageProvider(this.vault)) tools.push(IMAGE_TOOL);
    // The playtest loop is offered while Roblox Studio is connected.
    const studio = robloxClient(this.mcp, project?.id); if (studio && (project?.mcpIds?.includes(studio.config.id) || studio.config.enabledGlobally)) { tools.push(PLAYTEST_TOOL); if (codeRunner(studio)) tools.push(SEARCH_TOOL, INSERT_TOOL); if (project && studio.tools.some(t => t.name === 'run_script_in_play_mode')) tools.push(RUN_TESTS_TOOL); }
    const blender = blenderClient(this.mcp); if (blender && (project?.mcpIds?.includes(blender.config.id) || blender.config.enabledGlobally)) tools.push(RENDER_TOOL);
    this.routes = new Map();
    for(const[id,client]of this.mcp){
      if(!(project?.mcpIds?.includes(id)||client.config.enabledGlobally)||client.status!=='connected'||client.healthReady===false)continue;
      if(client.config.syncProjectId&&client.config.syncProjectId!==project?.id)continue; // Another project's Studio.
      for(const tool of client.tools){
        const name=`mcp_${id.replaceAll('-','').slice(0,12)}_${createHash('sha256').update(tool.name).digest('hex').slice(0,8)}`;
        this.routes.set(name,{id,client,tool});let inputSchema=tool.inputSchema||schema({},[]);
        if(client.config.integration==='roblox'&&client.config.studioId&&tool.name!=='list_roblox_studios'&&inputSchema.properties?.studio_id){inputSchema=structuredClone(inputSchema);delete inputSchema.properties.studio_id;inputSchema.required=(inputSchema.required||[]).filter(k=>k!=='studio_id');}
        tools.push({name,description:`[${client.config.name} / ${tool.name}] ${tool.description||''}`.slice(0,1800),schema:inputSchema});
      }
    }
    return this.vault?.publicValue?this.vault.publicValue(tools):tools;
  }
  /** Luau tests saved in the project's .deylan/tests folder. */
  async savedTests(project, names, signal) {
    const folder = await this.file(project, TESTS_FOLDER, signal); let entries = [];
    try { entries = (await fs.readdir(folder, { withFileTypes: true })).filter(e => e.isFile() && /\.luau?$/i.test(e.name)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let tests = await Promise.all(entries.slice(0, 50).map(async e => ({ name: e.name.replace(/\.luau?$/i, ''), code: (await fs.readFile(path.join(folder, e.name), 'utf8')).slice(0, 50000) })));
    if (Array.isArray(names) && names.length) { const wanted = new Set(names.map(String)); tests = tests.filter(t => wanted.has(t.name)); if (!tests.length) throw new Error(`No saved tests named ${names.join(', ')}.`); }
    return tests.sort((a, b) => a.name.localeCompare(b.name));
  }
  /** Built-in and custom skills, marked locked when the free version can't use them. */
  skills() { return skillLibrary(this.store.data.settings, Boolean(this.license?.active)); }
  isReadOnly(name) {if(name==='roblox_marketplace_search'||name==='use_skill'||name==='find_icons'||name==='find_roblox_icons')return true;if(ASSET_TOOL_NAMES.has(name))return false;if(['roblox_playtest','roblox_run_tests','remember','blender_render','generate_image','roblox_insert_asset'].includes(name))return false;const route=this.routes?.get(name);return route?readOnlyMCP(route.client.config,route.tool):['list_files','read_file','search_files','desktop_screenshot','list_processes'].includes(name);}
  async file(project, input, signal) {
    if (!project) throw new Error('Select a project before accessing files.');
    if (typeof input !== 'string' || !input || input.includes('\0') || (process.platform === 'win32' && input.includes(':') && !path.isAbsolute(input))) throw new Error('Invalid file path.');
    const [resolved, projectRoot, dataRoot] = await Promise.all([
      canonical(path.resolve(project.folder, input)), canonical(project.folder), canonical(this.store.directory),
    ]);
    if (within(dataRoot, resolved)) throw new Error('The app data folder is private. Use Settings to manage it.');
    if (sensitivePath(resolved)) throw new Error('Credential files cannot be read by agent tools. Use Accounts to connect providers.');
    if (!within(projectRoot, resolved)) await this.permissions.request(project.id, 'outside_project', { path: resolved }, signal);
    return resolved;
  }
  async backup(file) {
    try {
      const stat = await fs.stat(file); if (!stat.isFile()) throw new Error('This action accepts files only.');
      if (stat.size > 20000000) throw new Error('Recovery limit is 20 MB per file. This file was preserved.');
      await fs.mkdir(this.backups, { recursive: true, mode: 0o700 });
      const backup = path.join(this.backups, `${Date.now()}-${Math.random().toString(16).slice(2)}-${path.basename(file)}`);
      await fs.copyFile(file, backup); await fs.writeFile(backup + '.json', JSON.stringify({ original: file, at: Date.now() })); return backup;
    } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  async run(name, args, { project, signal, chatId, actor = null, memberId = null } = {}) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid tool arguments.');
    signal?.throwIfAborted();
    if (name.startsWith('mcp_')) {
      this.definitions(project);const route=this.routes.get(name);if(!route)throw new Error('MCP tool is disconnected or not enabled for this workspace.');
      const{client,tool}=route,input={...args};
      if(client.config.integration==='roblox'&&tool.name!=='list_roblox_studios'&&tool.inputSchema?.properties?.studio_id){if(input.studio_id!==undefined&&input.studio_id!==client.config.studioId)throw new Error('This tool targets a different Studio window. Select it in Connections first.');input.studio_id=client.config.studioId;}
      validateArguments(input,tool.inputSchema||{type:'object'});await this.permissions.request(project?.id,'external_tool',{server:client.config.name,tool:tool.name,arguments:input},signal);return client.call(tool.name,input,signal);
    }
    if (ASSET_TOOL_NAMES.has(name)) { validateArguments(args, [...ICON_TOOLS, ...OPENCLOUD_TOOLS, KIT_TOOL, PUBLISH_CHECK_TOOL, ROBLOX_ICON_TOOL].find(t => t.name === name).schema); return runAssetTool(this, name, args, { project, signal }); }
    if (name === TASK_BOARD_TOOL.name) {
      // No approval: the board is Deylan's own notes; the user sees every card.
      validateArguments(args, TASK_BOARD_TOOL.schema);
      const result = runTaskTool(project, args, { actor: actor || 'Deylan' }); if (args.action !== 'list') { this.store.save(); this.onBoard?.(project.id); } return result;
    }
    if (name === USE_SKILL_TOOL.name) { validateArguments(args, USE_SKILL_TOOL.schema); return useSkill(this.skills(), args.id); }
    if (name === REMEMBER_TOOL.name) {
      // No approval: memory is context only, and every save is shown in the chat with a Forget button.
      validateArguments(args, REMEMBER_TOOL.schema);
      const list = memoryList(this.store.data, project?.id || null);
      if (args.action === 'list') return { memories: list.map(m => ({ id: m.id, text: m.text })) };
      if (args.action === 'forget') { const removed = removeMemory(list, String(args.id || '')); this.store.save(); return { forgotten: removed.text }; }
      const entry = addMemory(list, args.text, { source: 'deylan', chatId: chatId || null }); this.store.save();
      return { remembered: entry.text, id: entry.id, scope: project ? 'project' : 'personal' };
    }
    if (name === SEARCH_TOOL.name || name === INSERT_TOOL.name) {
      validateArguments(args, name === SEARCH_TOOL.name ? SEARCH_TOOL.schema : INSERT_TOOL.schema);
      const client = robloxClient(this.mcp, project?.id); if (!client) throw new Error('Roblox Studio is not connected. Connect it in Connections.');
      // Searching runs a fixed, read-only script; inserting changes the place, so it is approved first.
      if (name === SEARCH_TOOL.name) return searchMarketplace(client, args, { signal, fetchFn: this.providers?.fetch || fetch });
      await this.permissions.request(project?.id, 'external_tool', { server: client.config.name, tool: 'Insert a Creator Store model', arguments: { assetId: args.assetId, ...(args.name ? { name: args.name } : {}), scripts: args.allowScripts ? 'keep running' : 'disabled' } }, signal);
      return insertAsset(client, args, { signal });
    }
    if (name === IMAGE_TOOL.name) {
      validateArguments(args, IMAGE_TOOL.schema);
      const provider = this.vault && imageProvider(this.vault); if (!provider) throw new Error('Image generation needs a Gemini or OpenAI API key. Add one in Settings → Accounts.');
      // Generating an image is a paid request to the provider and writes a file, so it is approved like one.
      await this.permissions.request(project?.id, project ? 'write_project' : 'network', { tool: 'Generate an image', provider: provider === 'gemini' ? 'Gemini' : 'OpenAI', arguments: { prompt: args.prompt, kind: args.kind || 'concept', ...(project ? { saveTo: args.path || 'assets/generated/' } : {}) } }, signal);
      const result = await generateImage({ providers: this.providers, vault: this.vault, args, project, tools: this, directory: path.join(this.store.directory, 'generated'), signal });
      if (project) { this.index.indexes?.delete?.(project.id); this.store.rememberFile?.(project.id, result.saved); }
      return result;
    }
    if (name === RENDER_TOOL.name) {
      validateArguments(args, RENDER_TOOL.schema);
      const client = blenderClient(this.mcp); if (!client) throw new Error('Blender is not connected. Connect it in Connections.');
      this.renders ||= new WeakMap(); const round = (signal && this.renders.get(signal) || 0) + 1;
      if (round > RENDER_ROUNDS) throw new Error(`The render limit (${RENDER_ROUNDS} per task) is reached. Report what still differs to the user.`);
      await this.permissions.request(project?.id, 'external_tool', { server: client.config.name, tool: 'Render in Blender', arguments: { quality: args.quality || 'preview', ...(args.goal ? { goal: args.goal } : {}) }, round: `${round} of ${RENDER_ROUNDS}` }, signal);
      if (signal) this.renders.set(signal, round);
      return renderCheck(client, args, { signal, round });
    }
    if (name === RUN_TESTS_TOOL.name) {
      validateArguments(args, RUN_TESTS_TOOL.schema);
      if (!project) throw new Error('Select a project: tests live in its folder.');
      const client = robloxClient(this.mcp, project?.id); if (!client) throw new Error('Roblox Studio is not connected. Connect it in Connections.');
      this.testRuns ||= new WeakMap(); const round = (signal && this.testRuns.get(signal) || 0) + 1;
      if (round > PLAYTEST_ROUNDS) throw new Error(`The test limit (${PLAYTEST_ROUNDS} runs per task) is reached. Report the remaining failures to the user.`);
      const tests = await this.savedTests(project, args.names, signal);
      await this.permissions.request(project.id, 'external_tool', { server: client.config.name, tool: 'Run tests in Roblox Studio', arguments: { tests: tests.map(t => t.name) }, round: `${round} of ${PLAYTEST_ROUNDS}` }, signal);
      if (signal) this.testRuns.set(signal, round);
      return runSavedTests(client, tests, { signal, round });
    }
    if (name === PLAYTEST_TOOL.name) {
      validateArguments(args, PLAYTEST_TOOL.schema);
      const client = robloxClient(this.mcp, project?.id); if (!client) throw new Error('Roblox Studio is not connected. Connect it in Connections.');
      this.playtests ||= new WeakMap(); const round = (signal && this.playtests.get(signal) || 0) + 1;
      if (round > PLAYTEST_ROUNDS) throw new Error(`The playtest limit (${PLAYTEST_ROUNDS} per task) is reached. Report the remaining errors to the user.`);
      await this.permissions.request(project?.id, 'external_tool', { server: client.config.name, tool: 'Playtest in Roblox Studio', arguments: { mode: args.mode || 'start_play', seconds: args.seconds || 10, ...(args.check ? { check: args.check } : {}) }, round: `${round} of ${PLAYTEST_ROUNDS}` }, signal);
      if (signal) this.playtests.set(signal, round);
      return playtest(client, args, { signal, round });
    }
    const definition = BUILTIN_TOOLS.find(t => t.name === name); if (!definition) throw new Error('Unknown tool.');
    validateArguments(args, definition.schema);
    await this.permissions.request(project?.id, definition.category, { tool: name, arguments: args, ...(name.includes('command') ? { warning: 'This code can affect files, install software, or access credentials. Approving it approves the exact code, without administrator elevation.' } : {}) }, signal);
    signal?.throwIfAborted();
    if (name === 'semantic_search') {
      if (!project || !this.store.data.settings.semanticSearch) throw new Error('Select a project and enable semantic search in Advanced settings.');
      if (typeof args.query !== 'string' || !args.query.trim()) throw new Error('Enter a search query.');
      if (!this.index.indexes.has(project.id)) await this.index.index(project, signal);
      return this.semantic.search(project, args.query, signal);
    }
    if (['list_files', 'search_files', 'read_file', 'write_file', 'edit_file', 'move_file', 'delete_file'].includes(name)) {
      if (!project) throw new Error('Select a project first.');
      if (name === 'search_files') {
        if (typeof args.query !== 'string' || !args.query) throw new Error('Search text cannot be empty.');
        const matches = []; const files = await enumerate(project.folder, { signal, privateDirectory: this.store.directory });
        const query = args.caseSensitive ? args.query : args.query.toLowerCase();
        for (const file of files) {
          signal?.throwIfAborted();
          const full = await this.file(project, file, signal); const stat = await fs.stat(full); if (stat.size > 200000) continue;
          const lines = (await fs.readFile(full, 'utf8')).split('\n');
          for (let i = 0; i < lines.length && matches.length < 100; i++) if ((args.caseSensitive ? lines[i] : lines[i].toLowerCase()).includes(query)) matches.push({ file, line: i + 1, text: lines[i].slice(0, 500) });
          if (matches.length >= 100) break;
        }
        return { matches, limit: 100 };
      }
      if (name === 'list_files') {
        const directory = await this.file(project, args.directory || '.', signal);
        const entries = await fs.readdir(directory, { withFileTypes: true });
        return entries.filter(e => !sensitivePath(e.name)).slice(0, 1000).map(e => ({ name: e.name, type: e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'folder' : 'file' }));
      }
      const gated = gateOn(project) && ['write_file', 'edit_file', 'move_file', 'delete_file'].includes(name);
      const hold = (file, after) => { const result = propose(project, { chatId, chatTitle: this.store.data.chats.find(c => c.id === chatId)?.title, file, after, actor, memberId }); return result.then(r => { this.store.save(); this.onReview?.(project.id); return r; }); };
      if (name === 'move_file') {
        const from = await this.file(project, args.source, signal); const to = await this.file(project, args.destination, signal);
        if (gated) {
          const text = await viewText(project, chatId, from); if (text === null) throw new Error('File does not exist.');
          if (await viewText(project, chatId, to) !== null) throw new Error('The destination already exists.');
          await hold(to, text); return hold(from, null);
        }
        if (!(await fs.stat(from)).isFile()) throw new Error('Only files may be moved.');
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.copyFile(from, to, 1); // COPYFILE_EXCL: refuse to overwrite.
        try { await fs.unlink(from); } catch (error) { throw new Error(`Destination was copied, but source could not be removed: ${error.message}`); }
        this.store.rememberFile(project.id, args.destination); return { moved: args.destination, __undo: { kind: 'move', file: to, path: args.destination, from, fromPath: args.source, after: hashText(await fs.readFile(to)) } };
      }
      const file = await this.file(project, args.path, signal);
      const proposal = chatId && openReview(project, chatId)?.files[path.relative(project.folder, file).split(path.sep).join('/')];
      if (gated) {
        if (name === 'delete_file') { if (await viewText(project, chatId, file) === null) throw new Error('File does not exist.'); return hold(file, null); }
        let content = args.content;
        if (name === 'edit_file') {
          if (typeof args.oldText !== 'string' || !args.oldText) throw new Error('oldText cannot be empty.');
          const old = await viewText(project, chatId, file); if (old === null) throw new Error('File does not exist.'); const index = old.indexOf(args.oldText);
          if (index < 0 || old.indexOf(args.oldText, index + 1) >= 0) throw new Error('The text was not found exactly once. Read the file again before editing.');
          content = old.slice(0, index) + args.newText + old.slice(index + args.oldText.length);
        }
        if (typeof content !== 'string' || Buffer.byteLength(content) > 1000000) throw new Error('Writes must contain text under 1 MB.');
        return hold(file, content);
      }
      if (name === 'read_file') {
        if (proposal && proposal.after === null) throw new Error('This file is deleted in the changes waiting for review.');
        const stat = proposal ? null : await fs.stat(file); if (stat && (!stat.isFile() || stat.size > 1000000)) throw new Error('Read limit is 1 MB for text files.');
        const text = proposal ? proposal.after : await fs.readFile(file, 'utf8'); if (text.includes('\0')) throw new Error('This is a binary file.');
        const lines = text.split('\n'); const start = Math.max(1, Math.floor(args.startLine || 1)); const end = Math.min(lines.length, Math.floor(args.endLine || start + 300), start + 1000);
        this.store.rememberFile(project.id, args.path); return { path: args.path, totalLines: lines.length, startLine: start, endLine: end, text: lines.slice(start - 1, end).map((l, i) => `${start + i}: ${l}`).join('\n') };
      }
      const backup = await this.backup(file);
      if (name === 'delete_file') { if (!backup) throw new Error('File does not exist.'); await fs.unlink(file); return { deleted: args.path, recovery: backup, __undo: { kind: 'deleted', file, path: args.path, recovery: backup, after: null } }; }
      let content = args.content;
      if (name === 'edit_file') {
        if (typeof args.oldText !== 'string' || !args.oldText) throw new Error('oldText cannot be empty.');
        const old = await fs.readFile(file, 'utf8'); const index = old.indexOf(args.oldText);
        if (index < 0 || old.indexOf(args.oldText, index + 1) >= 0) throw new Error('The text was not found exactly once. Read the file again before editing.');
        content = old.slice(0, index) + args.newText + old.slice(index + args.oldText.length);
      }
      if (typeof content !== 'string' || Buffer.byteLength(content) > 1000000) throw new Error('Writes must contain text under 1 MB.');
      await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content, 'utf8');
      this.index.indexes.delete(project.id); this.semantic?.invalidate(project.id); this.store.rememberFile(project.id, args.path); return { saved: args.path, recovery: backup, __undo: { kind: backup ? 'edited' : 'created', file, path: args.path, recovery: backup, after: hashText(content) } };
    }
    if (name === 'run_command') {
      if (!project) throw new Error('Select a project before running a command.');
      const timeout = Math.max(1, Math.min(120, Number(args.timeoutSeconds) || 45)) * 1000;
      if (args.executable) return runProcess(args.executable, args.args || [], { cwd: project.folder, signal, timeout });
      if (typeof args.command !== 'string' || !args.command.trim()) throw new Error('Supply a command or executable.');
      if (process.platform !== 'win32') return runProcess('/bin/sh', ['-c', args.command], { cwd: project.folder, signal, timeout });
      const encoded = Buffer.from(args.command, 'utf16le').toString('base64');
      return runProcess('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { cwd: project.folder, signal, timeout });
    }
    if (name === 'start_server') { if (!project) throw new Error('Select a project first.'); return this.servers.start(args.executable, args.args, project.folder); }
    if (name === 'stop_server') return this.servers.stop(args.id);
    if (name === 'list_processes') {
      const result = process.platform === 'win32' ? await runProcess('tasklist.exe', ['/fo', 'csv'], { signal }) : await runProcess('ps', ['-eo', 'pid,comm'], { signal });
      return { processes: result.stdout, servers: this.servers.list() };
    }
    if (name === 'http_request') {
      const url = new URL(args.url); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP(S) URL without credentials.');
      const response = await fetch(url, { method: args.method || 'GET', body: args.method === 'POST' ? args.body : undefined, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) });
      let text = ''; for await (const chunk of response.body || []) { text += Buffer.from(chunk).toString(); if (text.length > 100000) break; }
      return { status: response.status, body: text.slice(0, 100000) };
    }
    if (name === 'desktop_screenshot') return this.desktop.screenshot();
    if (name === 'desktop_action') return this.desktop.action(args, signal);
    throw new Error('Tool is unavailable.');
  }
}

function validateArguments(value, spec, location = 'arguments') {
  const kinds = Array.isArray(spec.type) ? spec.type : [spec.type];
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (spec.type && !kinds.includes(kind)) throw new Error(`Invalid ${location}: expected ${kinds.join(' or ')}.`);
  if (kind === 'number' && !Number.isFinite(value)) throw new Error(`Invalid ${location}: expected a finite number.`);
  if (spec.enum && !spec.enum.includes(value)) throw new Error(`Unsupported ${location} value.`);
  if (kind === 'array' && spec.items) for (const item of value) validateArguments(item, spec.items, `${location} item`);
  if (kind === 'object' && spec.properties) {
    for (const key of spec.required || []) if (!Object.hasOwn(value, key)) throw new Error(`Missing tool argument: ${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(spec.properties, key)) {
        if (spec.additionalProperties === false) throw new Error(`Unknown ${location}.${key}.`);
        continue;
      }
      validateArguments(item, spec.properties[key], `${location}.${key}`);
    }
  }
}
