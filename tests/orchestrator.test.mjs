import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { fixture } from './helpers.mjs';
import { normalizeModel, rankModels, validateEffort } from '../core/models.mjs';
import { validatePlan, Orchestrator } from '../core/orchestrator.mjs';

const json = d => ({ text: JSON.stringify(d), calls: [] });
const task = (id, dependencies = [], overrides = {}) => ({ id, role: id, task: `Complete ${id}`, dependencies, difficulty: 3, skills: { coding: 1, reasoning: 1 }, access: 'work', toolNames:['write_file'], needsImages: false, model: 'rank', effort: 'default', acceptance: [`${id} works and has evidence`], ...overrides });
const plan = tasks => ({ goal: 'Create and verify the requested systems', architecture: 'Use modules; UI depends on the server interfaces.', criteria: ['Required outputs exist and integrate'], tasks });
const phase = system => /MYAI_DIRECTOR_([A-Z_]+)/.exec(system)?.[1];
async function setup(t) {
  const f = await fixture(t); const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'test-key-openai'); s.vault.set('anthropic', 'test-key-claude');
  s.store.data.settings.modelCatalog = { openai: [normalizeModel('openai', { id: 'boss', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'], capabilities: { coding: 8, reasoning: 10, design: 7, speed: 4, tools: true } }), normalizeModel('openai', { id: 'coder', supportedReasoningEfforts: ['low', 'high'], capabilities: { coding: 10, reasoning: 8, design: 5, speed: 8, tools: true } })], anthropic: [normalizeModel('anthropic', { id: 'designer', supportedEffortLevels: ['low', 'medium', 'high'], capabilities: { coding: 6, reasoning: 7, design: 10, speed: 9, tools: true } })] };
  s.store.data.settings.models = { openai: 'boss', anthropic: 'designer' };
  const project = s.store.project(f.project.id); project.policies.read_project = 'allow'; const chat = s.store.addChat(project.id); chat.team = true; // Dev Mode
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
test('director DAG validation rejects cycles, missing dependencies and duplicate tasks before execution', () => {
  assert.throws(() => validatePlan(plan([task('a', ['b']), task('b', ['a'])])), /cyclic/);
  assert.throws(() => validatePlan(plan([task('a', ['missing'])])), /unknown/);
  assert.throws(() => validatePlan(plan([task('a'), task('a')])), /duplicate/);
});
test('Auto executes independent specialists concurrently, serializes approved tools, revises specific failures and waits for QA dependencies', async t => {
  const { s, chat, folder } = await setup(t); let concurrent = 0, peak = 0, writes = 0, peakWrites = 0, reviewRound = 0; const seen = []; let firstUI = true;
  s.on('event', e => { if (e.type === 'permission') s.permissions.respond(e.id, 'once'); });
  const toolsRun = s.tools.run.bind(s.tools); s.tools.run = async (...args) => { writes++; peakWrites = Math.max(peakWrites, writes); try { await new Promise(r => setTimeout(r, 5)); return await toolsRun(...args); } finally { writes--; } };
  s.providers.complete = async o => {
    const p = phase(o.system); seen.push({ p, model: o.model, effort: o.effort, system: o.system });
    if (p) {
      assert.equal(o.tools.length, 0);
      if (p === 'PLAN') return json(plan([task('mechanics', [], { difficulty: 4, skills: { coding: 3 }, model: 'openai:coder' }), task('ui', [], { skills: { design: 3 }, model: 'anthropic:designer' }), task('qa', ['mechanics', 'ui'], { access: 'read', toolNames:['read_file'], skills: { reasoning: 3 } })]));
      if (p === 'REVIEW') { reviewRound++; return json(reviewRound === 1 ? { passed: false, issues: [{ taskId: 'ui', feedback: 'Add stackable-item synchronization; preserve the existing panel.', strategy: 'revise' }] } : { passed: true, issues: [] }); }
      if (p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
      if (p === 'INTEGRATION') return json({ text: 'Created mechanics and synchronized UI; QA inspected both files.' });
    }
    const role = /Role: (\w+)/.exec(o.system)[1]; const last = o.messages.at(-1);
    if (last.role === 'tool') return { text: role === 'ui' && firstUI ? 'UI saved, stack synchronization is missing.' : `${role} saved and checked.`, calls: [] };
    if (role === 'qa') {
      assert.equal(chat.orchestration.agents.find(n => n.id === 'ui').status, 'Complete'); assert.equal(o.tools.some(x => x.name === 'write_file'), false);
      return { text: 'Inspecting both systems.', calls: [{ id: 'qa-read', name: 'read_file', args: { path: 'ui.lua' } }] };
    }
    if (role === 'ui' && /Director feedback: Add stackable/.test(o.system)) { firstUI = false; assert.match(o.system, /Previous result: UI saved, stack synchronization is missing/); }
    concurrent++; peak = Math.max(peak, concurrent); await new Promise(r => setTimeout(r, 20)); concurrent--;
    return { text: 'Saving assignment output.', calls: [{ id: 'write-' + role + '-' + reviewRound, name: 'write_file', args: { path: `${role}.lua`, content: role === 'ui' && !firstUI ? 'synchronized stacks' : 'initial system' } }] };
  };
  await s.agent.send(chat.id, 'Create mechanics and inventory UI with QA');
  assert.equal(chat.orchestration.status, 'Complete'); assert.equal(chat.orchestration.complete, true); assert.ok(peak >= 2); assert.equal(peakWrites, 1);
  assert.equal(await fs.readFile(path.join(folder, 'ui.lua'), 'utf8'), 'synchronized stacks'); assert.equal(chat.orchestration.agents.find(n => n.id === 'ui').revisions, 1);
  assert.equal(seen.find(x => /Role: mechanics/.test(x.system)).effort, 'high'); assert.equal(seen.find(x => /Role: ui/.test(x.system)).model, 'designer');
  assert.equal(s.state().chats[0].orchestration.agents.some(n => 'messages' in n || 'execution' in n), false);
  assert.match(chat.messages.at(-1).text, /QA inspected/);
});
test('final review invalidates downstream results and sends previous work plus actionable feedback for revision', async t => {
  const { s, chat } = await setup(t); let final = 0; const order = [];
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('architecture'), task('ui', ['architecture'])]));
    if (p === 'REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Integrated answer.' });
    if (p === 'FINAL_REVIEW') return json(++final === 1 ? { passed: false, issues: [{ taskId: 'architecture', feedback: 'The persistence contract is missing; add it and update dependent UI.', strategy: 'switch' }] } : { passed: true, issues: [] });
    const role = /Role: (\w+)/.exec(o.system)[1]; order.push({ role, model: o.model, system: o.system }); assert.ok(o.tools.some(tool => tool.name === 'write_file')); return { text: `${role} result`, calls: [] };
  };
  await s.agent.send(chat.id, 'Design architecture and dependent UI'); assert.equal(chat.orchestration.complete, true);
  assert.deepEqual(order.map(x => x.role), ['architecture', 'ui', 'architecture', 'ui']); assert.notEqual(order[0].model, order[2].model);
  assert.match(order[2].system, /Previous result: architecture result/); assert.match(order[3].system, /dependency was revised/i);
});
test('Dev Mode never claims completion when quality keeps failing or the call budget runs out, but still answers with what is done and open', async t => {
  const { s, chat } = await setup(t); s.store.data.settings.autoMaxRevisions = 1;
  s.providers.complete = async o => {
    const p = phase(o.system); if (p === 'PLAN') return json(plan([task('worker'), task('docs')]));
    if (p === 'REVIEW') { const ids = JSON.parse(o.messages.at(-1).text).tasks.map(x => x.id); return json(ids.includes('worker') ? { passed: false, issues: [{ taskId: 'worker', severity: 'blocking', feedback: 'The required implementation is absent. Implement it.', strategy: 'revise' }] } : { passed: true, issues: [] }); }
    if (p === 'INTEGRATION') { const d = JSON.parse(o.messages.at(-1).text); assert.equal(d.openIssues[0].taskId, 'worker'); return json({ text: 'Docs are written. The worker system is not finished.' }); }
    return { text: 'Only a plan', calls: [] };
  };
  await s.agent.send(chat.id, 'Implement a required system');
  const o = chat.orchestration; const last = chat.messages.at(-1);
  assert.equal(o.complete, false); assert.equal(o.status, 'Needs your input', 'the same feedback twice goes back to the user instead of looping');
  assert.equal(last.role, 'assistant'); assert.equal(last.partial, true);
  assert.match(last.text, /Docs are written/); assert.match(last.text, /\*\*Still open\*\*\n- \*\*worker:\*\* The team got stuck on the same point twice: The required implementation is absent/);
  assert.equal(o.agents.find(n => n.id === 'docs').status, 'Complete'); assert.equal(o.agents.find(n => n.id === 'worker').status, 'Needs you');
  assert.deepEqual(o.phases.map(x => x.name), ['Plan', 'Build', 'Review', 'Build', 'Review', 'Integrate', 'Done']);
  s.store.data.settings.autoMaxCalls = 2;
  await s.agent.send(chat.id, 'Try again');
  assert.ok(chat.orchestration.calls <= 6, 'a small reserve sums up the run'); assert.equal(chat.orchestration.complete, false);
  assert.equal(chat.messages.at(-1).role, 'assistant'); assert.match(chat.messages.at(-1).text, /Still open/);
  assert.equal(chat.runs.length, 1, 'the earlier run stays viewable'); assert.equal(chat.runs[0].status, 'Needs your input');
});
test('loose reviews are understood: minor notes never block, unknown task ids and empty failures are asked again', async t => {
  const { s, chat } = await setup(t); let reviews = 0; let finals = 0; const feedback = [];
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('worker')]));
    if (p === 'REVIEW') { reviews++; feedback.push(JSON.parse(o.messages.at(-1).text).responseError || null); return json(reviews === 1 ? { passed: false, issues: [] } : { passed: false, issues: [{ taskId: 'whatever', severity: 'minor', feedback: 'Consider adding comments.' }] }); }
    if (p === 'INTEGRATION') return json({ text: 'Built it.' });
    if (p === 'FINAL_REVIEW') { finals++; return json({ passed: true, issues: [{ taskId: 'worker', severity: 'nit', feedback: 'Rename a variable.' }] }); }
    return { text: 'Worker done with evidence', calls: [] };
  };
  await s.agent.send(chat.id, 'Build the worker');
  assert.equal(chat.orchestration.complete, true); assert.equal(reviews, 2); assert.equal(finals, 0, 'one specialist that passed review needs no second check');
  assert.match(feedback[1], /must name the task/, 'an empty failed review is asked again with the reason');
  assert.match(chat.messages.at(-1).text, /\*\*Suggestions from review\*\*\n- Consider adding comments\./);
});
test('a failed specialist moves to another model, and a repeated request builds on the previous run', async t => {
  const { s, chat } = await setup(t); const models = []; let plans = [];
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') { plans.push(JSON.parse(o.messages.at(-1).text)); return json(plan([task('worker')])); }
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Done.' });
    models.push(o.model); if (models.length === 1) throw new Error('Provider overloaded');
    return { text: 'Worker done', calls: [] };
  };
  await s.agent.send(chat.id, 'Make the shop');
  assert.equal(chat.orchestration.complete, true); assert.notEqual(models[0], models[1], 'the retry uses another model');
  assert.equal(chat.orchestration.agents.find(n => n.id === 'worker').reviewLog.length, 1);
  await s.agent.send(chat.id, 'Make the shop');
  assert.equal(plans[1].previousRun.status, 'Complete'); assert.equal(plans[1].previousRun.tasks[0].result, 'Worker done');
});
test('stopping a team at approval cancels all work, closes approvals and marks it incomplete', async t => {
  const { s, chat, folder } = await setup(t);
  s.on('event', e => { if (e.type === 'permission') s.agent.stop(chat.id); });
  s.providers.complete = async o => phase(o.system) === 'PLAN' ? json(plan([task('writer')])) : { text: '', calls: [{ id: 'cancel-team', name: 'write_file', args: { path: 'cancelled.lua', content: 'no' } }] };
  await s.agent.send(chat.id, 'Create a file'); assert.equal(chat.orchestration.status, 'Stopped'); assert.equal(chat.orchestration.complete, false); assert.equal(s.permissions.pending.size, 0); assert.equal(s.agent.runs.size, 0);
  await assert.rejects(fs.stat(path.join(folder, 'cancelled.lua')), /ENOENT/); assert.ok(chat.orchestration.agents.find(n => n.id === 'writer').messages.some(m => m.role === 'tool' && m.result.error));
});
test('manual selection sends the exact model and effort, persists preferences, and rejects unsupported levels', async t => {
  const { s, chat, directory } = await setup(t); await s.rpc('updateChat', { id: chat.id, model: 'openai:coder', effort: 'high' });
  await assert.rejects(s.rpc('updateChat', { id: chat.id, effort: 'medium' }), /not supported/);
  let called = 0; s.providers.complete = async o => { called++; assert.equal(o.model, 'coder'); assert.equal(o.effort, 'high'); assert.doesNotMatch(o.system, /MYAI_DIRECTOR/); return { text: 'Manual reply', calls: [] }; };
  await s.agent.send(chat.id, 'Explain this'); assert.equal(called, 1); assert.equal(chat.messages.at(-1).effort, 'high');
  await s.rpc('updateSettings', { modelEfforts: { 'openai:coder': 'low' } }); await s.rpc('updateProject', { id: chat.projectId, defaultModel: 'openai:coder', defaultEffort: 'high' });
  s.store.flush(); assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'workspace.json'), 'utf8')).settings.modelEfforts['openai:coder'], 'low'); assert.equal((await s.rpc('createChat', { projectId: chat.projectId })).effort, 'high');
});
test('director falls back to another connected model after an unavailable model without changing account methods', async t => {
  const { s, chat } = await setup(t); let first = true; const models = [];
  s.providers.complete = async o => {
    const p = phase(o.system); if (p === 'PLAN') { models.push(o.model); if (first) { first = false; throw new Error('Model is unavailable for this account'); } return json(plan([task('worker')])); }
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Reviewed answer' });
    return { text: 'Worker answer', calls: [] };
  };
  await s.agent.send(chat.id, 'Explain the architecture'); assert.equal(chat.orchestration.complete, true); assert.equal(models.length, 2); assert.notEqual(models[0], models[1]); assert.deepEqual(s.store.data.settings.accountMethods, {});
});
test('a specialist denial is returned as evidence and cannot produce a file or a false completion when review fails', async t => {
  const { s, chat, folder } = await setup(t); s.store.data.settings.autoMaxRevisions = 0;
  s.on('event', e => { if (e.type === 'permission') s.permissions.respond(e.id, 'deny'); });
  s.providers.complete = async o => {
    const p = phase(o.system); if (p === 'PLAN') return json(plan([task('writer')]));
    if (p === 'REVIEW') { const d = JSON.parse(o.messages.at(-1).text); assert.match(d.tasks[0].toolErrors[0].error, /denied/); return json({ passed: false, issues: [{ taskId: 'writer', feedback: 'The requested file was denied and was not created. Do not work around the denial.', strategy: 'revise' }] }); }
    if (o.messages.at(-1).role === 'tool') return { text: 'Write denied; file not created.', calls: [] };
    return { text: '', calls: [{ id: 'deny-team', name: 'write_file', args: { path: 'denied.lua', content: 'no' } }] };
  };
  await s.agent.send(chat.id, 'Create a file'); await assert.rejects(fs.stat(path.join(folder, 'denied.lua')), /ENOENT/); assert.equal(chat.orchestration.complete, false);
});
test('director can split a failed task into bounded independent child tasks before retrying its integration', async t => {
  const { s, chat } = await setup(t); let reviews = 0; const order = [];
  s.providers.complete = async o => {
    const p = phase(o.system); if (p === 'PLAN') return json(plan([task('system')]));
    if (p === 'REVIEW') return json(++reviews === 1 ? { passed: false, issues: [{ taskId: 'system', feedback: 'Split persistence and UI, then integrate both results.', strategy: 'split', subtasks: [task('persistence'), task('ui', ['persistence'])] }] } : { passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Integrated system' }); if (p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    order.push(/Role: (\w+)/.exec(o.system)[1]); return { text: 'Assignment result', calls: [] };
  };
  await s.agent.send(chat.id, 'Design the system'); assert.equal(chat.orchestration.complete, true); assert.deepEqual(order, ['system', 'persistence', 'ui', 'system']);
});
test('a read-only specialist cannot execute a write tool even when approve everything is on',async t=>{
 const{s,chat,folder}=await setup(t);s.permissions.setAutoApprove(true);s.providers.complete=async o=>{const p=phase(o.system);if(p==='PLAN')return json(plan([task('reader',[],{access:'read',toolNames:['read_file','write_file']})]));if(p==='REVIEW'||p==='FINAL_REVIEW')return json({passed:true,issues:[]});if(p==='INTEGRATION')return json({text:'Unavailable write rejected.'});assert.ok(o.tools.some(t=>t.name==='read_file'));assert.ok(!o.tools.some(t=>t.name==='write_file'));if(o.messages.at(-1).role==='tool'){assert.match(o.messages.at(-1).result.error,/not available/);return{text:'Write rejected',calls:[]};}return{text:'',calls:[{id:'unassigned',name:'write_file',args:{path:'unassigned.txt',content:'no'}}]};};await s.agent.send(chat.id,'Inspect the project');await assert.rejects(fs.stat(path.join(folder,'unassigned.txt')),/ENOENT/);assert.equal(s.permissions.pending.size,0);
});

test('Auto without Dev Mode answers with one model chosen for the prompt, skipping models that need credits', async t => {
  const { s, chat } = await setup(t); chat.team = false;
  s.store.data.settings.modelCatalog.anthropic.push(normalizeModel('anthropic', { id: 'claude-fable-5-1', capabilities: { coding: 10, reasoning: 10, design: 10, speed: 9, relativeCost: 1, tools: true } }));
  const seen = [];
  const judged = [];
  s.providers.complete = async o => { if (/Rate how demanding/.test(o.system)) { judged.push(o); return { text: 'not json', calls: [] }; } seen.push(o); assert.doesNotMatch(o.system, /MYAI_DIRECTOR/); return { text: 'Direct answer', calls: [] }; };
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

test('Dev Mode publishes planning, streaming metadata, exact actions, approvals and completion without exposing reasoning', async t => {
  const { s, chat } = await setup(t); const snapshots = []; let planEffort;
  s.on('event', e => {
    if (e.type === 'chat-updated' && e.chat.orchestration) snapshots.push(structuredClone(e.chat.orchestration));
    if (e.type === 'permission') s.permissions.respond(e.id, 'once');
  });
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') {
      planEffort = o.effort; o.onProgress?.('Model is reasoning'); o.onText?.('PRIVATE_PROVIDER_PAYLOAD'); o.onUsage?.({ input_tokens: 20, output_tokens: 3 });
      await new Promise(r => setTimeout(r, 5)); return json(plan([task('builder')]));
    }
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Created block.lua and reviewed it.' });
    if (o.messages.at(-1)?.role === 'tool') return { text: 'Created block.lua', calls: [] };
    o.onText?.('Writing the block');
    return { text: 'Create a block', calls: [{ id: 'block-write', name: 'write_file', args: { path: 'block.lua', content: 'return true' } }] };
  };
  await s.agent.send(chat.id, 'Build a simple block placing system');
  assert.equal(planEffort, 'low');
  assert.ok(snapshots.some(o => o.status === 'Plan' && o.agents[0].responseChars === 24 && o.agents[0].tokens?.input === 20));
  const log = chat.orchestration.activity.map(e => e.text).join('\n');
  for (const part of ['Planning tasks', 'Plan ready', 'Running write_file · block.lua', 'Waiting for approval', 'Approved', 'write_file finished', 'Passed review', 'final checks passed']) assert.ok(log.includes(part), part);
  assert.doesNotMatch(JSON.stringify(chat.orchestration), /PRIVATE_PROVIDER_PAYLOAD/);
  assert.equal(chat.orchestration.complete, true);
  assert.ok(chat.orchestration.activity.length <= 100);
});

test('a stalled director times out, reports the retry and leaves an explicit incomplete result if both attempts stall', async t => {
  const { s, chat, project } = await setup(t); const models = [];
  s.providers.complete = o => new Promise((resolve, reject) => {
    models.push(o.model);
    const timer = setTimeout(() => resolve(json(plan([task('worker')]))), 1000);
    o.signal.addEventListener('abort', () => { clearTimeout(timer); reject(o.signal.reason); }, { once: true });
  });
  const context = { system: 'Task instructions', messages: [{ role: 'user', text: 'Build a simple block' }], available: [] };
  await assert.rejects(new Orchestrator(s.agent, { decisionTimeout: 20 }).run(chat, project, context, new AbortController().signal), /timed out/);
  assert.equal(models.length, 2); assert.notEqual(models[0], models[1]);
  assert.equal(chat.orchestration.status, 'Incomplete');
  assert.match(chat.orchestration.error, /timed out/);
  assert.ok(chat.orchestration.activity.some(e => e.kind === 'retry'));
});

test('Dev Mode locks credit-refused director models and keeps them out of later specialist assignments', async t => {
  const { s, chat } = await setup(t); let refused; const used = [];
  s.providers.complete = async o => {
    const p = phase(o.system); used.push(o.model);
    if (p === 'PLAN' && !refused) { refused = o.model; throw new Error('This model requires usage credits'); }
    if (p === 'PLAN') return json(plan([task('worker')]));
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Finished' });
    return { text: 'Worker result', calls: [] };
  };
  await s.agent.send(chat.id, 'Build a simple block');
  assert.equal(chat.orchestration.complete, true);
  assert.ok(s.store.data.settings.creditLocked[`openai:${refused}`] || s.store.data.settings.creditLocked[`anthropic:${refused}`]);
  assert.ok(used.slice(1).every(model => model !== refused));
  assert.ok(chat.orchestration.activity.some(e => e.text.includes('usage credits')));
});
test('the team talks in a group chat: plan with mentions, actions, results, reviews, and notes from the user reach the team', async t => {
  const { s, chat } = await setup(t); s.permissions.setAutoApprove(true); let reviews = 0; const seen = [];
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('server'), task('ui', ['server'])]));
    if (p === 'REVIEW') { seen.push(o.messages.at(-1).text); const ids = JSON.parse(o.messages.at(-1).text).tasks.map(x => x.id); return json(++reviews === 1 && ids.includes('server') ? { passed: false, issues: [{ taskId: 'server', severity: 'blocking', feedback: 'Validate the price on the server.', strategy: 'revise' }] } : { passed: true, issues: [] }); }
    if (p === 'INTEGRATION') return json({ text: 'Shop ready.' });
    if (p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    const role = /Role: (\w+)/.exec(o.system)[1];
    if (role === 'server' && !chat.orchestration.userNotes.length) await s.rpc('teamNote', { chatId: chat.id, text: 'Use Gems, not Coins.' });
    seen.push(o.system);
    if (o.messages.at(-1).role !== 'tool') return { text: '', calls: [{ id: `w-${role}-${Math.random()}`, name: 'write_file', args: { path: `${role}.lua`, content: 'x' } }] };
    return { text: `${role} built it`, calls: [] };
  };
  await s.agent.send(chat.id, 'Make a shop');
  const feed = chat.orchestration.feed; const kinds = feed.map(f => f.kind);
  assert.equal(chat.orchestration.complete, true);
  assert.equal(feed[0].kind, 'plan'); assert.match(feed[0].text, /@server Complete server[\s\S]*@ui Complete ui \(after @server\)/); assert.deepEqual(feed[0].mentions, ['server', 'ui']);
  assert.ok(feed.some(f => f.kind === 'action' && f.tool === 'write_file' && f.status === 'done' && f.text.includes('server.lua')), 'tool use shows as finished action lines');
  const review = feed.find(f => f.kind === 'review' && f.verdict === 'changes');
  assert.match(review.text, /^@server Validate the price/); assert.equal(feed.find(f => f.id === review.replyTo).kind, 'result', 'the review replies to the result');
  assert.ok(feed.some(f => f.author === 'server' && f.kind === 'status' && /Fixing: Validate the price/.test(f.text)));
  assert.ok(feed.some(f => f.verdict === 'approved' && f.text.startsWith('@ui')));
  assert.ok(kinds.includes('user') && feed.find(f => f.kind === 'user').text === 'Use Gems, not Coins.');
  assert.ok(seen.some(x => /Use Gems, not Coins/.test(x)), 'specialists and the director read the note');
  assert.equal(feed.at(-1).kind, 'final');
  await assert.rejects(s.rpc('teamNote', { chatId: chat.id, text: 'late' }), /not working right now/);
});
test('no back-and-forth: a missing Studio stops before any call, and "wait for confirmation" goes back to the user', async t => {
  const { s, chat } = await setup(t); let calls = 0; const phases = [];
  s.providers.complete = async o => { calls++; phases.push(phase(o.system) || 'WORK'); return json({}); };
  await s.agent.send(chat.id, 'Add a lobby to the place in the open Roblox Studio');
  assert.equal(calls, 0, 'nothing is asked of a model when Studio is not connected');
  assert.equal(chat.orchestration.status, 'Needs your input'); assert.match(chat.messages.at(-1).text, /Roblox Studio is not connected[\s\S]*MCP & integrations/);
  assert.equal(chat.orchestration.feed.at(-1).kind, 'blocked');
  // The director's review asks to wait for confirmation: the task is handed back once, not revised in a loop.
  let reviews = 0; let work = 0;
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('builder')]));
    if (p === 'REVIEW') { reviews++; return json({ passed: false, issues: [{ taskId: 'builder', severity: 'blocking', feedback: 'Wait for the user confirmation that this is the correct place before editing.', strategy: 'revise' }] }); }
    if (p === 'INTEGRATION') return json({ text: 'Waiting on you to confirm the place.' });
    work++; return { text: 'Director, please confirm this is the correct place.', calls: [] };
  };
  await s.agent.send(chat.id, 'Make a lobby');
  assert.equal(reviews, 1); assert.equal(work, 1, 'no second round of the same question');
  assert.equal(chat.orchestration.status, 'Needs your input'); assert.equal(chat.orchestration.agents.find(n => n.id === 'builder').status, 'Needs you');
  assert.match(chat.messages.at(-1).text, /Still open[\s\S]*correct place/);
  // A specialist that is blocked says so and is not reviewed or retried.
  reviews = 0; work = 0;
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('builder')]));
    if (p === 'REVIEW') { reviews++; return json({ passed: true, issues: [] }); }
    if (p === 'INTEGRATION') return json({ text: 'Blocked on the MCP server.' });
    work++; assert.match(o.system, /never wait for, ask for, or report that you need confirmation/); return { text: 'BLOCKED: Connect the Roblox MCP server in MCP & integrations.', calls: [] };
  };
  await s.agent.send(chat.id, 'Make a lobby again');
  assert.equal(work, 1); assert.equal(reviews, 0, 'a blocked result costs no review call');
  assert.match(chat.orchestration.openIssues[0].text, /Connect the Roblox MCP server/);
});

test('after a stop, a message continues the same work with what the team said', async t => {
  const { s, chat } = await setup(t); let planData = null; let stopped = false;
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') { if (stopped) { planData = JSON.parse(o.messages.at(-1).text); return json(plan([task('fix')])); } return json(plan([task('builder')])); }
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Done.' });
    if (!stopped) { stopped = true; s.agent.stop(chat.id); await new Promise(r => setTimeout(r, 10)); throw new Error('aborted'); }
    return { text: 'Fixed the colour', calls: [] };
  };
  await s.agent.send(chat.id, 'Build a red shop');
  assert.equal(chat.orchestration.status, 'Stopped');
  assert.match(chat.orchestration.feed.at(-1).text, /Tell us what to change/);
  await s.agent.send(chat.id, "I don't like red, make it blue");
  assert.equal(planData.previousRun.status, 'Stopped'); assert.ok(planData.previousRun.teamChat.some(line => /Plan:/.test(line)), 'the director sees what the team said');
  assert.equal(chat.orchestration.complete, true);
});
test('a Dev Mode channel can be deleted: runs go, the chat stays (or goes too when asked)', async t => {
  const { s, chat } = await setup(t);
  s.providers.complete = async o => { const p = phase(o.system); if (p === 'PLAN') return json(plan([task('worker')])); if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] }); if (p === 'INTEGRATION') return json({ text: 'Done.' }); return { text: 'Worked', calls: [] }; };
  await s.agent.send(chat.id, 'First'); await s.agent.send(chat.id, 'Second');
  assert.ok(chat.orchestration && chat.runs.length === 1);
  const messages = chat.messages.length;
  assert.deepEqual(await s.rpc('deleteDevChannel', { chatId: chat.id }), { deleted: 'channel' });
  assert.equal(chat.orchestration, undefined); assert.equal(chat.runs, undefined); assert.equal(chat.messages.length, messages, 'the chat keeps its messages');
  assert.ok(!s.state().chats.find(c => c.id === chat.id).orchestration, 'the channel is gone from the sidebar');
  await s.agent.send(chat.id, 'Third'); assert.ok(chat.orchestration); assert.equal(chat.runs, undefined, 'a fresh channel starts');
  await s.rpc('deleteDevChannel', { chatId: chat.id, withChat: true });
  assert.ok(!s.store.data.chats.some(c => c.id === chat.id));
});
test('the reported horror-game run: an inspection handed back does not stop the builders, and a bad summary never stops the run', async t => {
  const { s, chat } = await setup(t); const ran = []; let reviews = 0; let summaries = 0; let reviewData = null;
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') { assert.match(o.system, /Never make a separate look-only or inspection task/); return json(plan([task('inspector', [], { access: 'read', toolNames: ['read_file'] }), task('builder', ['inspector'], { toolNames: [] }), task('qa', ['builder'], { toolNames: [] })])); }
    if (p === 'REVIEW') { reviews++; const d = JSON.parse(o.messages.at(-1).text); if (d.tasks[0].id === 'inspector') { reviewData = d; return json({ passed: false, issues: [{ taskId: 'inspector', severity: 'blocking', strategy: 'blocked', feedback: 'The game has not been built and the tool list is empty. Provide a connected Studio build capability to continue.' }] }); } return json({ passed: true, issues: [] }); }
    if (p === 'INTEGRATION') { summaries++; return { text: 'not json at all', calls: [] }; }
    if (p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    const role = /Role: (\w+)/.exec(o.system)[1]; ran.push(role);
    if (role === 'builder') assert.ok(o.tools.some(x => x.name === 'write_file'), 'a building task with no listed tools gets the tools it is allowed');
    return { text: `${role} done`, calls: [] };
  };
  await s.agent.send(chat.id, 'Create a simple first-person horror game');
  assert.deepEqual(ran, ['inspector', 'builder', 'qa'], 'the builders still ran');
  assert.deepEqual(reviewData.upcomingTasks.map(x => x.id), ['builder', 'qa'], 'the review knows the building comes later');
  assert.ok(summaries >= 2, 'a bad summary is asked again');
  assert.equal(chat.messages.at(-1).role, 'assistant', 'the run ends with an answer, not "We had to stop"');
  assert.notEqual(chat.orchestration.status, 'Incomplete');
});

test('the reported obby run: every agent has its tools, a false "enable tools" block is pushed back, and an unreadable director never stops the run', async t => {
  const { s, chat } = await setup(t); const tried = [];
  // 1. The director lists only one tool; the builder still gets file tools, and "BLOCKED: enable file tools" is answered once instead of handed to the user.
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('builder', [], { toolNames: ['list_files'] })]));
    if (p === 'REVIEW' || p === 'FINAL_REVIEW') return json({ passed: true, issues: [] });
    if (p === 'INTEGRATION') return json({ text: 'Course themed.' });
    assert.ok(o.tools.some(x => x.name === 'write_file') && o.tools.some(x => x.name === 'read_file'), 'file tools are there without the director naming them');
    assert.match(o.system, /You have every tool your permissions allow/);
    tried.push(/You are not blocked/.test(o.system));
    return { text: tried.length === 1 ? 'BLOCKED: Enable project file read/write tools so I can inspect default.project.json.' : 'Themed the course.', calls: [] };
  };
  await s.agent.send(chat.id, 'make a skibidi toilet obby');
  assert.deepEqual(tried, [false, true], 'pushed back once, then it worked');
  assert.equal(chat.orchestration.complete, true);
  // 2. A real block (nothing to connect from here) still goes to the user.
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return json(plan([task('builder')]));
    if (p === 'INTEGRATION') return json({ text: 'Blocked.' });
    if (p) return json({ passed: true, issues: [] });
    return { text: 'BLOCKED: Open Roblox Studio and connect it in MCP & integrations.', calls: [] };
  };
  await s.agent.send(chat.id, 'theme it more');
  assert.equal(chat.orchestration.agents.find(n => n.id === 'builder').status, 'Needs you');
  // 3. "done, check": the director answers in prose every time; the run carries on with the open work instead of "We had to stop".
  const planAsks = []; const work = [];
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') { planAsks.push(o.model); return { text: 'Sure, I will check the Studio now and make sure everything is there.', calls: [] }; }
    if (p === 'REVIEW') return { text: 'Looks fine to me!', calls: [] };
    if (p === 'INTEGRATION') return json({ text: 'Checked and finished the course.' });
    if (p) return json({ passed: true, issues: [] });
    work.push(o.system); return { text: 'Checked: the course is there, theming finished.', calls: [] };
  };
  await s.agent.send(chat.id, 'done, check');
  assert.ok(planAsks.length >= 2, 'the plan was asked again first');
  assert.equal(work.length, 1); assert.match(work[0], /Complete builder[\s\S]*The user's latest message: done, check/, 'the open task from last time is picked up');
  assert.equal(chat.messages.at(-1).role, 'assistant'); assert.notEqual(chat.orchestration.status, 'Incomplete');
  assert.ok(!chat.orchestration.feed.some(f => /We had to stop/.test(f.text)));
  assert.match(chat.messages.at(-1).text, /not independently reviewed/, 'unreviewed work is said plainly');
  // 4. A plan wrapped in a sentence is read as is.
  s.providers.complete = async o => {
    const p = phase(o.system);
    if (p === 'PLAN') return { text: `Here is the plan:\n${JSON.stringify(plan([task('builder', [], { memberId: 'nobody', difficulty: 9, acceptance: [] })]))}\nLet me know!`, calls: [] };
    if (p === 'INTEGRATION') return json({ text: 'Done.' });
    if (p) return json({ passed: true, issues: [] });
    return { text: 'Built.', calls: [] };
  };
  await s.agent.send(chat.id, 'add a finish line');
  assert.equal(chat.orchestration.complete, true);
});
