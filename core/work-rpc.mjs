// Requests for the review gate and the task board, and what happens when a
// chat's run ends (reviewer comments, the board moving on).
// `workRPC` returns undefined for methods it does not handle.
import { newId } from './store.mjs';
import { cleanReviewGate, openReview, conflicts, applyFiles, diffText, publicReview } from './reviews.mjs';
import { addTask, updateTask, findTask, taskPrompt, nextFor, standup } from './tasks.mjs';
import { historyEntries } from './project-history.mjs';
import { usedToday } from './usage.mjs';

const UNHANDLED = undefined;
const review = (project, id) => { const r = (project.reviews || []).find(x => x.id === id); if (!r) throw new Error('That review no longer exists.'); return r; };

export async function workRPC(service, method, p) {
  const store = service.store;
  switch (method) {
    case 'setReviewGate': {
      const project = store.project(p.projectId); project.reviewGate = cleanReviewGate(p.gate, project.members || []); store.save(); return project.reviewGate;
    }
    case 'listReviews': {
      const project = store.project(p.projectId); const list = project.reviews || [];
      return [...list.filter(r => r.status === 'open'), ...list.filter(r => r.status !== 'open').sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0)).slice(0, 20)].map(publicReview);
    }
    case 'commentReview': {
      const project = store.project(p.projectId); const r = review(project, p.id);
      if (typeof p.text !== 'string' || !p.text.trim() || p.text.length > 4000) throw new Error('Write a comment under 4,000 characters.');
      r.comments.push({ id: newId(), by: 'user', name: 'You', text: p.text.trim(), at: Date.now() }); store.save(); return publicReview(r);
    }
    case 'askReviewers': { const project = store.project(p.projectId); await reviewerComments(service, project, review(project, p.id)); return publicReview(review(project, p.id)); }
    case 'rejectReview': {
      const project = store.project(p.projectId); const r = review(project, p.id); if (r.status !== 'open') throw new Error('This review is closed.');
      Object.assign(r, { status: 'rejected', closedAt: Date.now() }); store.save(); notice(service, r.chatId, `Rejected the changes waiting for review (${Object.keys(r.files).length} file${Object.keys(r.files).length === 1 ? '' : 's'}). Nothing was written.`);
      return publicReview(r);
    }
    case 'applyReview': {
      const project = store.project(p.projectId); const r = review(project, p.id); if (r.status !== 'open') throw new Error('This review is closed.');
      if (service.agent.runs.has(r.chatId)) throw new Error('Wait for the chat to finish before applying its changes.');
      const changed = await conflicts(project, r);
      if (changed.length && p.force !== true) return { needsConfirm: true, message: `${changed.join(', ')} changed since the review started. Applying replaces those edits (they stay recoverable from history).` };
      const records = await applyFiles(project, r, { resolve: key => service.tools.file(project, key), backup: file => service.tools.backup(file) });
      Object.assign(r, { status: 'applied', closedAt: Date.now() });
      const chat = store.data.chats.find(c => c.id === r.chatId);
      if (chat) for (const record of records) chat.messages.push({ id: newId(), role: 'change', name: 'review', result: { saved: record.path }, undo: { ...record, projectId: project.id, review: r.id, at: Date.now() }, actor: record.actor, at: Date.now() });
      service.index.indexes.delete(project.id); service.semantic?.invalidate?.(project.id);
      store.save(); notice(service, r.chatId, `Applied ${records.length} reviewed change${records.length === 1 ? '' : 's'}.`);
      return publicReview(r);
    }
    case 'addTask': { const project = store.project(p.projectId); const task = addTask(project, { title: p.title, notes: p.notes || '', assigneeId: p.assigneeId ?? null, createdBy: 'You' }); store.save(); return task; }
    case 'updateTask': {
      const project = store.project(p.projectId); const fields = {}; for (const k of ['title', 'notes', 'status', 'assigneeId']) if (p[k] !== undefined) fields[k] = p[k];
      const task = updateTask(project, p.id, fields); if (p.before !== undefined) moveBefore(project, task, p.before); store.save(); return task;
    }
    case 'removeTask': { const project = store.project(p.projectId); findTask(project, p.id); project.tasks = project.tasks.filter(t => t.id !== p.id); store.save(); return { removed: true }; }
    case 'runTask': { const project = store.project(p.projectId); return startTask(service, project, findTask(project, p.id)); }
    case 'runBoard': {
      const project = store.project(p.projectId); project.boardRunning = true; store.save();
      const started = []; for (const m of project.members || []) { const task = !busy(service, project, m.id) && nextFor(project, m.id); if (task) started.push((await startTask(service, project, task)).task.id); }
      if (!started.length) { project.boardRunning = false; store.save(); }
      return { started: started.length, running: project.boardRunning };
    }
    case 'stopBoard': { const project = store.project(p.projectId); project.boardRunning = false; store.save(); return { running: false }; }
    case 'standup': {
      const project = store.project(p.projectId);
      const text = standup(project, { history: historyEntries(store.data, project.id), usedToday: memberId => usedToday(store.data.usage, { projectId: project.id, memberId }) });
      if (p.chatId) { const chat = store.chat(p.chatId); chat.messages.push({ id: newId(), role: 'notice', report: true, text, at: Date.now() }); chat.updatedAt = Date.now(); store.save(); service.agent.changed(chat); }
      return { text };
    }
    default: return UNHANDLED;
  }
}

function moveBefore(project, task, beforeId) {
  const list = project.tasks.filter(t => t !== task); const index = beforeId ? list.findIndex(t => t.id === beforeId) : -1;
  list.splice(index < 0 ? list.length : index, 0, task); project.tasks = list;
}

function notice(service, chatId, text) {
  const chat = service.store.data.chats.find(c => c.id === chatId); if (!chat) return;
  chat.messages.push({ id: newId(), role: 'notice', undoNote: true, text, at: Date.now() }); chat.updatedAt = Date.now(); service.store.save(); service.agent.changed(chat);
}

const busy = (service, project, memberId) => (project.tasks || []).some(t => t.assigneeId === memberId && t.status === 'doing' && t.chatId && service.agent.runs.has(t.chatId));

/** A member picks up a card in its own chat. */
async function startTask(service, project, task) {
  const member = (project.members || []).find(m => m.id === task.assigneeId);
  if (!member) throw new Error('Assign the card to a member first.');
  if (task.chatId && service.agent.runs.has(task.chatId)) throw new Error(`${member.name} is already working on this card.`);
  let chat = task.chatId && service.store.data.chats.find(c => c.id === task.chatId);
  if (!chat) { chat = service.store.addChat(project.id); chat.title = task.title.slice(0, 60); chat.memberId = member.id; chat.model = project.defaultModel || chat.model; task.chatId = chat.id; }
  task.status = 'doing'; task.picked = true; task.updatedAt = Date.now(); service.store.save();
  service.agent.send(chat.id, taskPrompt(member, task)).catch(() => {});
  return { task, chatId: chat.id };
}

/** After a run: reviewers comment on new changes, and the board hands the member their next card. */
export async function afterRun(service, chatId) {
  const chat = service.store.data.chats.find(c => c.id === chatId); if (!chat?.projectId) return;
  const project = service.store.data.projects.find(x => x.id === chat.projectId); if (!project) return;
  // The member may already have moved their card to Review themselves.
  const task = (project.tasks || []).find(t => t.chatId === chatId && t.picked);
  if (task) {
    // A run that ended in an error leaves the card in Doing for the user to look at.
    const failed = chat.messages.at(-1)?.role === 'notice' && !chat.messages.at(-1).undoNote;
    delete task.picked;
    if (!failed && task.status === 'doing') { task.status = 'review'; task.updatedAt = Date.now(); }
    service.store.save();
    if (project.boardRunning && !failed) { const next = nextFor(project, task.assigneeId); if (next) await startTask(service, project, next).catch(() => {}); }
    if (project.boardRunning && !(project.tasks || []).some(t => t.status === 'doing' && t.chatId && service.agent.runs.has(t.chatId))) { project.boardRunning = false; service.store.save(); }
    service.emitEvent({ type: 'board-updated', projectId: project.id });
  }
  const r = openReview(project, chatId);
  if (r && !r.reviewedAt && Object.keys(r.files).length && project.reviewGate?.reviewers?.length) await reviewerComments(service, project, r).catch(() => {});
}

async function reviewerComments(service, project, r) {
  const reviewers = (project.reviewGate?.reviewers || []).map(id => (project.members || []).find(m => m.id === id)).filter(Boolean);
  if (!reviewers.length) throw new Error('Choose reviewer members in the project settings.');
  const diff = diffText(r);
  for (const member of reviewers) {
    service.emitEvent({ type: 'activity', chatId: r.chatId, text: `${member.name} is reviewing the changes` });
    try {
      const text = await service.agent.memberComplete(project, member, { chatId: r.chatId, instruction: 'Review these proposed changes to the game before the user applies them. Reply in at most 8 short lines: what is good, any bug, security or performance problem (with the file and line), and end with "Verdict: apply" or "Verdict: needs changes".', text: diff });
      r.comments.push({ id: newId(), by: 'member', memberId: member.id, name: member.name, text: text.slice(0, 4000), at: Date.now() });
    } catch (error) { r.comments.push({ id: newId(), by: 'member', memberId: member.id, name: member.name, text: `Could not review: ${service.vault.redact(error.message)}`, failed: true, at: Date.now() }); }
  }
  r.reviewedAt = Date.now(); service.store.save(); service.emitEvent({ type: 'reviews-updated', projectId: project.id });
}
