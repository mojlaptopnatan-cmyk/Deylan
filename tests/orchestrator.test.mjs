import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';
import { normalizeModel, rankModels, validateEffort } from '../core/models.mjs';

const LEAD = /MYAI_DEV_LEAD/; const MATE = /MYAI_DEV_TEAMMATE/;
const roleOf = system => /Role: ([^.]+)\./.exec(system)?.[1];
const write = (id, file, content = 'x') => ({ id, name: 'write_file', args: { path: file, content } });
const delegate = (id, tasks) => ({ id, name: 'delegate', args: { tasks } });
async function setup(t) {
  const f = await fixture(t); const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'test-key-openai'); s.vault.set('anthropic', 'test-key-claude');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'boss', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'], capabilities: { coding: 10, reasoning: 10, design: 7, speed: 4, tools: true } }), normalizeModel('openai', { id: 'coder', supportedReasoningEfforts: ['low', 'high'], capabilities: { coding: 7, reasoning: 6, design: 5, speed: 8, tools: true } })], anthropic: [normalizeModel('anthropic', { id: 'designer', supportedEffortLevels: ['low', 'medium', 'high'], capabilities: { coding: 6, reasoning: 7, design: 10, speed: 9, tools: true } })] };
  s.store.data.settings.models = { openai: 'boss', anthropic: 'designer' };
  const project = s.store.project(f.project.id); project.policies.read_project = 'allow'; project.policies.write_project = 'allow';
  const chat = s.store.addChat(project.id); chat.team = true; // Dev Mode
  return { ...f, s, project, chat };
}
test('capabilities preserve provider effort restrictions, unknown support and workload ranking without model-name branches', () => {
  const unknown = normalizeModel('openai', { id: 'future-model' }); assert.deepEqual(unknown.capabilities.supportedEfforts, []); assert.equal(unknown.capabilities.contextWindow, null);
  const raw = normalizeModel('openai', { id: 'new-coder', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], capabilities: { coding: 10, reasoning: 8, tools: true } });
  const settings = { modelCatalog: { openai: [raw] } }; assert.equal(validateEffort(settings, 'openai:new-coder', 'high'), 'high'); assert.throws(() => validateEffort(settings, 'openai:new-coder', 'low'), /not supported/);
  assert.throws(() => validateEffort(settings, 'AUTO', 'high'), /not supported/);
  assert.equal(rankModels([{ ...unknown, selection: 'unknown' }, { ...raw, selection: 'new' }], { difficulty: 4, skills: { coding: 3 } })[0].selection, 'new');
  const claude = normalizeModel('anthropic', { id: 'future-claude', capabilities: { reasoning_effort: { supported: true, low: { supported: true }, max: { supported: false } }, thinking: { types: { adaptive: { supported: true } } } } });
  assert.deepEqual(claude.capabilities.supportedEfforts, ['low']); assert.equal(claude.capabilities.thinking, 'adaptive');
});

test('Dev Mode: the lead does a simple task itself on the strongest model, with the whole conversation, every tool and room for long scripts', async t => {
  const { s, chat, folder } = await setup(t); const calls = [];
  chat.messages.push({ id: 'earlier', role: 'user', text: 'The game is a Skibidi Toilet obby.', at: 1 }, { id: 'earlier-reply', role: 'assistant', text: 'Got it.', at: 2 });
  s.providers.complete = async o => {
    calls.push(o); assert.match(o.system, LEAD);
    if (calls.length === 1) return { text: 'Writing the checkpoint script.', calls: [write('w1', 'Checkpoint.lua', 'local checkpoint = true')] };
    assert.equal(o.messages.at(-1).role, 'tool'); return { text: 'Added Checkpoint.lua and read it back.', calls: [] };
  };
  await s.agent.send(chat.id, 'Add a checkpoint script');
  assert.equal(calls.length, 2, 'two model calls: no plan, review or summary rounds');
  assert.equal(calls[0].model, 'boss'); assert.ok(calls[0].maxTokens >= 16000);
  assert.ok(calls[0].messages.some(m => m.text === 'The game is a Skibidi Toilet obby.'), 'the lead sees the conversation');
  assert.ok(['write_file', 'read_file', 'delegate'].every(n => calls[0].tools.some(x => x.name === n)));
  assert.equal(await fs.readFile(path.join(folder, 'Checkpoint.lua'), 'utf8'), 'local checkpoint = true');
  const o = chat.orchestration;
  assert.equal(o.version, 2); assert.equal(o.status, 'Complete'); assert.equal(o.complete, true);
  assert.equal(chat.messages.at(-1).text, 'Added Checkpoint.lua and read it back.');
  assert.ok(o.feed.some(f => f.kind === 'action' && f.tool === 'write_file' && f.status === 'done'));
  assert.ok(o.feed.some(f => f.kind === 'status' && f.text === 'Writing the checkpoint script.'), 'notes in between go to the team chat');
  assert.deepEqual(o.phases.map(p => p.name), ['Plan', 'Build', 'Done']);
});

test('Dev Mode: delegated tasks run at the same time with full tools, and their reports come back to the lead', async t => {
  const { s, chat } = await setup(t); let running = 0, peak = 0; const mates = []; let report = null;
  s.providers.complete = async o => {
    if (LEAD.test(o.system)) {
      const last = o.messages.at(-1);
      if (last.role === 'tool') { report = last.result; return { text: 'Both parts are in and checked.', calls: [] }; }
      return { text: 'Splitting this up.', calls: [delegate('d1', [{ to: 'Server Scripter', task: 'Write Shop.server.lua' }, { to: 'UI Designer', task: 'Write ShopGui.client.lua' }, { to: 'QA Tester', task: 'Look for errors in src', readOnly: true }])] };
    }
    assert.match(o.system, MATE); mates.push(o);
    assert.match(o.system, /Never ask for confirmation/); assert.match(o.messages[0].text, /^Task from Lead: /);
    running++; peak = Math.max(peak, running); await new Promise(r => setTimeout(r, 30)); running--;
    return { text: `${roleOf(o.system)} finished.`, calls: [] };
  };
  await s.agent.send(chat.id, 'Build a shop with a GUI');
  assert.equal(peak, 3, 'all three worked at the same time');
  const tools = role => mates.find(o => roleOf(o.system) === role).tools.map(x => x.name);
  assert.ok(tools('Server Scripter').includes('write_file'), 'builders get every tool they are allowed');
  assert.ok(!tools('QA Tester').includes('write_file') && tools('QA Tester').includes('read_file'), 'read-only checks cannot change anything');
  assert.ok(!tools('UI Designer').includes('delegate'), 'teammates do not delegate further');
  assert.deepEqual(report.results.map(r => [r.to, r.status, r.report]), [['Server Scripter', 'done', 'Server Scripter finished.'], ['UI Designer', 'done', 'UI Designer finished.'], ['QA Tester', 'done', 'QA Tester finished.']]);
  const o = chat.orchestration;
  assert.deepEqual(o.agents.map(n => n.status), ['Complete', 'Complete', 'Complete', 'Complete']);
  assert.ok(o.feed.some(f => f.kind === 'plan' && /@Server Scripter Write Shop/.test(f.text)));
  assert.equal(o.feed.filter(f => f.kind === 'result').length, 3);
  assert.equal(chat.messages.at(-1).text, 'Both parts are in and checked.');
});

test('Dev Mode: a teammate that fails is reported to the lead, which carries on', async t => {
  const { s, chat } = await setup(t); let report;
  s.providers.complete = async o => {
    if (LEAD.test(o.system)) { const last = o.messages.at(-1); if (last.role === 'tool') { report = last.result; return { text: 'The helper failed, so I did it myself.', calls: [] }; } return { text: '', calls: [delegate('d', [{ to: 'Helper', task: 'Do it' }])] }; }
    throw new Error('Provider is overloaded');
  };
  await s.agent.send(chat.id, 'Do the thing');
  assert.equal(report.results[0].status, 'failed'); assert.match(report.results[0].report, /overloaded/);
  assert.equal(chat.orchestration.status, 'Complete'); assert.equal(chat.orchestration.agents[1].status, 'Failed');
});

test('Dev Mode: notes from the team chat reach the lead on its next step', async t => {
  const { s, chat } = await setup(t); let step = 0; let seen = null;
  s.providers.complete = async o => {
    step++;
    if (step === 1) { await s.rpc('teamNote', { chatId: chat.id, text: 'make the checkpoints green' }); return { text: '', calls: [write('w', 'a.lua')] }; }
    seen = o.messages.find(m => /make the checkpoints green/.test(m.text || '')); return { text: 'Done, and green.', calls: [] };
  };
  await s.agent.send(chat.id, 'Build checkpoints');
  assert.ok(seen); assert.equal(seen.role, 'user');
  assert.ok(chat.orchestration.feed.some(f => f.author === 'you'));
});

test('Dev Mode: a reply cut off at the output limit runs nothing and the lead continues in smaller pieces', async t => {
  const { s, chat, folder } = await setup(t); let step = 0;
  s.providers.complete = async o => {
    step++;
    if (step === 1) return { text: 'Writing a huge file', calls: [write('w', 'huge.lua', 'partial')], truncated: true };
    if (step === 2) { assert.match(o.messages.at(-1).text, /cut off at the output limit/); assert.deepEqual(o.messages.at(-2).calls, []); return { text: '', calls: [write('w2', 'part1.lua', 'ok')] }; }
    return { text: 'Wrote it in parts.', calls: [] };
  };
  await s.agent.send(chat.id, 'Write a big system');
  await assert.rejects(fs.stat(path.join(folder, 'huge.lua')), /ENOENT/);
  assert.equal(await fs.readFile(path.join(folder, 'part1.lua'), 'utf8'), 'ok');
  assert.equal(chat.orchestration.status, 'Complete');
});

test('Dev Mode: at the call budget the lead is told to wrap up, and a run that still goes on ends with what is done', async t => {
  const { s, chat } = await setup(t); s.store.data.settings.autoMaxCalls = 6; let wrapUp = 0; let n = 0;
  s.providers.complete = async o => { if (o.messages.some(m => /used its call budget/.test(m.text || ''))) wrapUp++; return { text: `Step ${++n}`, calls: [write(`w${n}`, `f${n}.lua`)] }; };
  await s.agent.send(chat.id, 'Keep going forever');
  assert.ok(wrapUp >= 1, 'the lead was told to wrap up');
  assert.equal(chat.orchestration.status, 'Partly complete'); assert.equal(chat.messages.at(-1).role, 'assistant');
  assert.match(chat.messages.at(-1).text, /call budget used[\s\S]*continue/);
  assert.ok(!chat.orchestration.feed.some(f => /We had to stop/.test(f.text)));
});

test('Dev Mode: a missing Studio stops before any call; a lead that is truly blocked says what you must do', async t => {
  const { s, chat } = await setup(t); let calls = 0;
  s.providers.complete = async () => { calls++; return { text: 'x', calls: [] }; };
  await s.agent.send(chat.id, 'Add a lobby to the place in the open Roblox Studio');
  assert.equal(calls, 0); assert.equal(chat.orchestration.status, 'Needs your input');
  assert.match(chat.messages.at(-1).text, /Roblox Studio is not connected[\s\S]*MCP & integrations/);
  s.providers.complete = async () => ({ text: 'BLOCKED: Sign in to Roblox Open Cloud in Settings → Accounts.', calls: [] });
  await s.agent.send(chat.id, 'Publish the update');
  assert.equal(chat.orchestration.status, 'Needs your input'); assert.match(chat.orchestration.blocked, /Open Cloud/);
});

test('Dev Mode: a lead model that needs credits is locked and the next model leads', async t => {
  const { s, chat } = await setup(t); const models = [];
  s.providers.complete = async o => { models.push(o.model); if (models.length === 1) throw new Error('You have run out of usage credits for this model.'); return { text: 'Led by the next model.', calls: [] }; };
  await s.agent.send(chat.id, 'Do it');
  assert.notEqual(models[0], models[1]); assert.equal(chat.orchestration.status, 'Complete');
  assert.ok(s.store.data.settings.creditLocked[`openai:${models[0]}`]);
});

test('Dev Mode: stopping at an approval cancels the work, closes approvals and nothing is written', async t => {
  const { s, chat, folder, project } = await setup(t); project.policies.write_project = 'ask';
  s.on('event', e => { if (e.type === 'permission') s.agent.stop(chat.id); });
  s.providers.complete = async () => ({ text: '', calls: [write('w', 'cancelled.lua', 'no')] });
  await s.agent.send(chat.id, 'Create a file');
  assert.equal(chat.orchestration.status, 'Stopped'); assert.equal(chat.orchestration.complete, false);
  assert.equal(s.permissions.pending.size, 0); assert.equal(s.agent.runs.size, 0);
  await assert.rejects(fs.stat(path.join(folder, 'cancelled.lua')), /ENOENT/);
});

test('Dev Mode: earlier runs stay in the channel, and a channel can be deleted (chat kept, or deleted too)', async t => {
  const { s, chat } = await setup(t);
  s.providers.complete = async () => ({ text: 'Worked', calls: [] });
  await s.agent.send(chat.id, 'First'); await s.agent.send(chat.id, 'Second');
  assert.ok(chat.orchestration && chat.runs.length === 1);
  const messages = chat.messages.length;
  assert.deepEqual(await s.rpc('deleteDevChannel', { chatId: chat.id }), { deleted: 'channel' });
  assert.equal(chat.orchestration, undefined); assert.equal(chat.runs, undefined); assert.equal(chat.messages.length, messages);
  await s.agent.send(chat.id, 'Third'); assert.ok(chat.orchestration); assert.equal(chat.runs, undefined);
  await s.rpc('deleteDevChannel', { chatId: chat.id, withChat: true });
  assert.ok(!s.store.data.chats.some(c => c.id === chat.id));
});

test('manual selection sends the exact model and effort, persists preferences, and rejects unsupported levels', async t => {
  const { s, chat, directory } = await setup(t); await s.rpc('updateChat', { id: chat.id, model: 'openai:coder', effort: 'high' });
  await assert.rejects(s.rpc('updateChat', { id: chat.id, effort: 'medium' }), /not supported/);
  let called = 0; s.providers.complete = async o => { called++; assert.equal(o.model, 'coder'); assert.equal(o.effort, 'high'); assert.doesNotMatch(o.system, /MYAI_DEV_LEAD/); return { text: 'Manual reply', calls: [] }; };
  await s.agent.send(chat.id, 'Explain this'); assert.equal(called, 1); assert.equal(chat.messages.at(-1).effort, 'high');
  await s.rpc('updateSettings', { modelEfforts: { 'openai:coder': 'low' } }); await s.rpc('updateProject', { id: chat.projectId, defaultModel: 'openai:coder', defaultEffort: 'high' });
  s.store.flush(); assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'workspace.json'), 'utf8')).settings.modelEfforts['openai:coder'], 'low'); assert.equal((await s.rpc('createChat', { projectId: chat.projectId })).effort, 'high');
});
test('Auto without Dev Mode answers with one model chosen for the prompt, skipping models that need credits', async t => {
  const { s, chat } = await setup(t); chat.team = false;
  s.store.data.settings.modelCatalog.anthropic.push(normalizeModel('anthropic', { id: 'claude-fable-5-1', capabilities: { coding: 10, reasoning: 10, design: 10, speed: 9, relativeCost: 1, tools: true } }));
  const seen = [];
  const judged = [];
  s.providers.complete = async o => { if (/Rate how demanding/.test(o.system)) { judged.push(o); return { text: 'not json', calls: [] }; } seen.push(o); assert.doesNotMatch(o.system, /MYAI_DEV_LEAD/); return { text: 'Direct answer', calls: [] }; };
  await s.agent.send(chat.id, 'hi');
  await s.agent.send(chat.id, 'Refactor the inventory architecture across multiple files, migrate the DataStore schema and debug the race condition. Explain the trade-offs.');
  assert.equal(seen.length, 2); assert.equal(chat.orchestration, undefined);
  assert.ok([...seen, ...judged].every(o => o.model !== 'claude-fable-5-1'), 'credit-billed model was chosen');
  assert.ok(judged.length <= 1, 'only borderline prompts get a second opinion');
  assert.equal(seen[0].effort, 'low'); assert.ok(['high', 'xhigh'].includes(seen[1].effort), seen[1].effort);
});
test('a model refused for missing credits is locked and Auto moves to the next model', async t => {
  const { s, chat } = await setup(t); chat.team = false; const models = [];
  s.providers.complete = async o => { models.push(o.model); if (models.length === 1) throw new Error('You have run out of usage credits for this model.'); return { text: 'Answered', calls: [] }; };
  await s.agent.send(chat.id, 'Explain how stamina regen should work');
  assert.equal(models.length, 2); assert.notEqual(models[0], models[1]); assert.equal(chat.messages.at(-1).text, 'Answered');
  const locked = Object.keys(s.store.data.settings.creditLocked);
  assert.equal(locked.length, 1);
  assert.match(s.state().settings && (await s.rpc('updateChat', { id: chat.id, model: locked[0] }).catch(e => e.message)), /usage credits/);
  await s.rpc('updateSettings', { usageCredits: { [locked[0].split(':')[0]]: true } });
  assert.equal((await s.rpc('updateChat', { id: chat.id, model: locked[0] })).model, locked[0]);
});
