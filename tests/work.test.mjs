import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppService } from '../core/service.mjs';
import { lineDiff, propose, viewText, reviewPath } from '../core/reviews.mjs';
import { fixture } from './helpers.mjs';

async function setup(t) {
  const f = await fixture(t);
  const s = new AppService({ directory: f.directory, crypto: f.crypto, desktop: {}, integrationsDirectory: path.resolve('integrations') }); await s.start(); t.after(() => s.close());
  s.vault.set('openai', 'sk-test-openai-key-123456'); s.store.data.settings.models.openai = 'gpt-test';
  s.permissions.setAutoApprove(true);
  // Each chat follows its own script of tool calls; plain answers otherwise.
  const scripts = new Map(); const prompts = [];
  s.providers.complete = async o => {
    prompts.push(o);
    const last = o.messages.findLast(m => m.role === 'user')?.text || '';
    const key = [...scripts.keys()].find(k => last.includes(k)); const queue = key ? scripts.get(key) : null;
    const next = queue?.shift();
    return next ? { text: '', calls: [{ id: 'c' + Math.random(), name: next[0], args: next[1] }] } : { text: 'Looks fine. Verdict: apply', calls: [] };
  };
  const chat = (text) => { const c = s.store.addChat(f.project.id); c.model = 'openai:gpt-test'; return c; };
  return { ...f, s, scripts, prompts, chat };
}
const read = (folder, file) => fs.readFile(path.join(folder, file), 'utf8').catch(e => e.code);
const idle = async s => { for (let i = 0; i < 100 && s.agent.runs.size; i++) await new Promise(r => setTimeout(r, 20)); await new Promise(r => setTimeout(r, 30)); };

test('review paths and proposed reads use the canonical project root through a folder alias', async t => {
  const f = await fixture(t); const alias = path.join(f.root, 'project-link');
  await fs.symlink(f.folder, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const project = { ...f.project, folder: alias };
  const file = path.join(await fs.realpath(f.folder), 'shop.luau');
  await fs.writeFile(file, 'original');
  assert.equal(await reviewPath(project, file), 'shop.luau');
  const held = await propose(project, { chatId: 'alias-test', file, after: 'proposed' });
  assert.equal(held.proposed, 'shop.luau');
  assert.equal(await viewText(project, 'alias-test', file), 'proposed');
  assert.equal(await fs.readFile(file, 'utf8'), 'original');
});

test('history lists every change with its member and reverts by change, member or time', async t => {
  const { s, scripts, chat, folder, project } = await setup(t);
  const kai = await s.rpc('addMember', { projectId: project.id, presetId: 'scripter' });
  scripts.set('first', [['write_file', { path: 'a.luau', content: 'one' }]]);
  scripts.set('second', [['write_file', { path: 'b.luau', content: 'two' }]]);
  scripts.set('third', [['edit_file', { path: 'a.luau', oldText: 'one', newText: 'three' }]]);
  const c1 = chat(); await s.agent.send(c1.id, '@Kai first');
  const c2 = chat(); await s.agent.send(c2.id, 'second');
  const point = Date.now(); await new Promise(r => setTimeout(r, 5));
  await s.agent.send(c1.id, '@Kai third');
  const { entries } = await s.rpc('projectHistory', { projectId: project.id });
  assert.deepEqual(entries.map(e => [e.path, e.kind, e.memberId === kai.id]), [['a.luau', 'edited', true], ['b.luau', 'created', false], ['a.luau', 'created', true]]);
  assert.equal(entries[0].actor, 'Kai');
  // Back to before the point: only the third change goes.
  assert.equal((await s.rpc('revertHistory', { projectId: project.id, since: point })).undone, 1);
  assert.equal(await read(folder, 'a.luau'), 'one');
  // Everything Kai did: the remaining first change.
  assert.equal((await s.rpc('revertHistory', { projectId: project.id, memberId: kai.id })).undone, 1);
  assert.equal(await read(folder, 'a.luau'), 'ENOENT'); assert.equal(await read(folder, 'b.luau'), 'two');
  // One change, with the conflict check.
  await fs.writeFile(path.join(folder, 'b.luau'), 'edited by hand');
  const id = (await s.rpc('projectHistory', { projectId: project.id })).entries.find(e => e.path === 'b.luau').id;
  assert.equal((await s.rpc('revertHistory', { projectId: project.id, ids: [id] })).needsConfirm, true);
  assert.equal((await s.rpc('revertHistory', { projectId: project.id, ids: [id], force: true })).undone, 1);
  assert.equal(await read(folder, 'b.luau'), 'ENOENT');
  assert.ok(c2.messages.some(m => m.undoNote));
});

test('the review gate is off by default; on, changes wait for the user and reviewers comment', async t => {
  const { s, scripts, chat, folder, project, prompts } = await setup(t);
  await fs.writeFile(path.join(folder, 'shop.luau'), 'local price = 10\nreturn price\n');
  scripts.set('direct', [['write_file', { path: 'direct.luau', content: 'x' }]]);
  const c0 = chat(); await s.agent.send(c0.id, 'direct'); await idle(s);
  assert.equal(await read(folder, 'direct.luau'), 'x', 'off by default: writes land');
  const ana = await s.rpc('addMember', { projectId: project.id, presetId: 'scripter' });
  await s.rpc('setReviewGate', { projectId: project.id, gate: { enabled: true, reviewers: [ana.id, 'nobody'] } });
  assert.deepEqual(s.store.data.projects[0].reviewGate, { enabled: true, reviewers: [ana.id] });
  scripts.set('cheaper', [['edit_file', { path: 'shop.luau', oldText: '10', newText: '5' }], ['read_file', { path: 'shop.luau' }], ['edit_file', { path: 'shop.luau', oldText: 'return price', newText: 'return price * 2' }], ['write_file', { path: 'new.luau', content: 'hi' }], ['delete_file', { path: 'direct.luau' }]]);
  const c = chat(); await s.agent.send(c.id, 'make it cheaper'); await idle(s);
  assert.equal(await read(folder, 'shop.luau'), 'local price = 10\nreturn price\n', 'nothing written yet');
  assert.equal(await read(folder, 'new.luau'), 'ENOENT'); assert.equal(await read(folder, 'direct.luau'), 'x');
  const readResult = c.messages.find(m => m.name === 'read_file').result.text; assert.match(readResult, /price = 5/, 'the chat reads its own proposal');
  assert.equal(s.state().projects[0].openReviews, 1); assert.equal(s.state().projects[0].reviews, undefined);
  let [review] = await s.rpc('listReviews', { projectId: project.id });
  assert.deepEqual(review.files.map(f => [f.path, f.kind]), [['shop.luau', 'edited'], ['new.luau', 'created'], ['direct.luau', 'deleted']]);
  assert.ok(review.files[0].diff.includes('-local price = 10') && review.files[0].diff.includes('+return price * 2'));
  assert.equal(review.comments.length, 1); assert.equal(review.comments[0].name, ana.name); assert.match(review.comments[0].text, /Verdict: apply/);
  assert.ok(prompts.at(-1).messages[0].text.includes('<evidence>') && prompts.at(-1).tools.length === 0, 'reviewers get the diff as evidence, no tools');
  review = await s.rpc('commentReview', { projectId: project.id, id: review.id, text: 'Keep the price at 5' });
  assert.equal(review.comments.at(-1).by, 'user');
  // A file edited on disk meanwhile needs confirmation.
  await fs.writeFile(path.join(folder, 'direct.luau'), 'hand edit');
  assert.equal((await s.rpc('applyReview', { projectId: project.id, id: review.id })).needsConfirm, true);
  review = await s.rpc('applyReview', { projectId: project.id, id: review.id, force: true });
  assert.equal(review.status, 'applied');
  assert.equal(await read(folder, 'shop.luau'), 'local price = 5\nreturn price * 2\n'); assert.equal(await read(folder, 'new.luau'), 'hi'); assert.equal(await read(folder, 'direct.luau'), 'ENOENT');
  // Applied changes are in history and can be reverted like any other.
  const { entries } = await s.rpc('projectHistory', { projectId: project.id });
  assert.equal(entries.filter(e => e.review === review.id).length, 3);
  await s.rpc('revertHistory', { projectId: project.id, ids: entries.filter(e => e.review === review.id).map(e => e.id) });
  assert.equal(await read(folder, 'shop.luau'), 'local price = 10\nreturn price\n'); assert.equal(await read(folder, 'direct.luau'), 'hand edit');
  // Rejecting writes nothing.
  scripts.set('again', [['write_file', { path: 'nope.luau', content: 'n' }]]);
  await s.rpc('setReviewGate', { projectId: project.id, gate: { enabled: true, reviewers: [] } });
  await s.agent.send(c.id, 'again'); await idle(s);
  [review] = await s.rpc('listReviews', { projectId: project.id });
  assert.equal(review.status, 'open'); assert.equal(review.comments.length, 0, 'no reviewers, no comments');
  await s.rpc('rejectReview', { projectId: project.id, id: review.id });
  assert.equal(await read(folder, 'nope.luau'), 'ENOENT');
});

test('task board: members pick up cards, move them to review, and the stand-up reports it', async t => {
  const { s, scripts, folder, project } = await setup(t);
  const kai = await s.rpc('addMember', { projectId: project.id, presetId: 'scripter' });
  const one = await s.rpc('addTask', { projectId: project.id, title: 'Make the shop', assigneeId: kai.id });
  const two = await s.rpc('addTask', { projectId: project.id, title: 'Add a leaderboard', assigneeId: kai.id });
  await s.rpc('addTask', { projectId: project.id, title: 'Nobody yet' });
  await assert.rejects(s.rpc('addTask', { projectId: project.id, title: '' }), /title/);
  scripts.set('Make the shop', [['write_file', { path: 'shop.luau', content: 'shop' }], ['task_board', { action: 'update', id: one.id, status: 'review', notes: 'Shop done' }], ['task_board', { action: 'add', title: 'Shop sounds', assignee: 'Kai' }]]);
  scripts.set('Add a leaderboard', [['task_board', { action: 'list' }]]);
  const run = await s.rpc('runBoard', { projectId: project.id });
  assert.equal(run.started, 1, 'one card per member at a time');
  for (let i = 0; i < 200 && s.store.data.projects[0].boardRunning; i++) await new Promise(r => setTimeout(r, 20));
  await idle(s);
  const tasks = s.store.data.projects[0].tasks;
  assert.deepEqual(tasks.map(x => [x.title, x.status]), [['Make the shop', 'review'], ['Add a leaderboard', 'review'], ['Nobody yet', 'todo'], ['Shop sounds', 'review']]);
  assert.equal(tasks[0].notes, 'Shop done'); assert.equal(tasks[3].createdBy, 'Kai');
  assert.equal(await read(folder, 'shop.luau'), 'shop');
  assert.ok(tasks[0].chatId && tasks[0].chatId !== tasks[1].chatId, 'each card has its own chat');
  const chat = s.store.data.chats.find(c => c.id === tasks[0].chatId); assert.equal(chat.memberId, kai.id);
  await assert.rejects(s.rpc('runTask', { projectId: project.id, id: tasks[2].id }), /Assign the card/);
  await s.rpc('updateTask', { projectId: project.id, id: two.id, status: 'done', before: one.id });
  assert.equal(s.store.data.projects[0].tasks[0].id, two.id);
  const report = await s.rpc('standup', { projectId: project.id, chatId: chat.id });
  assert.match(report.text, /\*\*Kai\*\*/); assert.match(report.text, /Finished: .*Make the shop/); assert.match(report.text, /1 file change/);
  assert.match(report.text, /Waiting for your review: Make the shop; Shop sounds/);
  assert.equal(chat.messages.at(-1).report, true);
});

test('line diff keeps context and marks changes', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nB\nc'), [' a', '-b', '+B', ' c']);
  assert.deepEqual(lineDiff('', 'x'), ['+x']);
});
