// Review gate (off unless a project turns it on). With it on, AI file changes
// do not touch the disk: each chat collects them in one open review. Reads in
// that chat see the proposed text, so the work stays consistent. Reviewer
// members comment, the user reads the diffs and applies or rejects. Applying
// checks every file is still what the review started from.
import fs from 'node:fs/promises';
import path from 'node:path';
import { newId } from './store.mjs';
import { hashText } from './undo.mjs';

const MAX_FILES = 100;
export const gateOn = project => project?.reviewGate?.enabled === true;

export function cleanReviewGate(input, members = []) {
  if (!input || typeof input !== 'object') throw new Error('Invalid review settings.');
  const reviewers = Array.isArray(input.reviewers) ? [...new Set(input.reviewers.filter(id => members.some(m => m.id === id)))].slice(0, 5) : [];
  return { enabled: input.enabled === true, reviewers };
}

export const openReview = (project, chatId) => (project.reviews || []).find(r => r.chatId === chatId && r.status === 'open') || null;

async function diskText(file) {
  try { const text = await fs.readFile(file, 'utf8'); if (text.includes('\0')) throw new Error('Binary files cannot be changed under review.'); return text; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

/** The text a chat sees for a file: its open review's proposal, else the disk. */
export async function viewText(project, chatId, file) {
  const entry = chatId && openReview(project, chatId)?.files[await reviewPath(project, file)];
  return entry ? entry.after : diskText(file);
}

// Tools return real paths. Resolve the stored project folder through the same
// async realpath API so Windows junctions/drive aliases do not turn an in-project
// file into an apparent traversal outside the project.
export async function reviewPath(project, file) {
  const root = await fs.realpath(project.folder);
  return path.relative(root, file).split(path.sep).join('/');
}

/** Holds a change in the chat's open review instead of writing it. */
export async function propose(project, { chatId, chatTitle, file, after, actor = null, memberId = null }) {
  if (!chatId) throw new Error('Changes under review need a chat.');
  project.reviews ||= [];
  let review = openReview(project, chatId);
  if (!review) { review = { id: newId(), chatId, title: chatTitle || 'Changes', status: 'open', files: {}, comments: [], createdAt: Date.now(), updatedAt: Date.now() }; project.reviews.push(review); }
  const key = await reviewPath(project, file);
  if (!review.files[key] && Object.keys(review.files).length >= MAX_FILES) throw new Error(`A review holds up to ${MAX_FILES} files. Ask the user to apply or reject it first.`);
  const entry = review.files[key] || { before: await diskText(file) };
  Object.assign(entry, { after, actor, memberId, at: Date.now() });
  if (entry.before === entry.after) delete review.files[key]; else review.files[key] = entry;
  review.updatedAt = Date.now(); review.reviewedAt = null;
  // Old closed reviews are trimmed so the workspace stays small.
  const closed = project.reviews.filter(r => r.status !== 'open'); if (closed.length > 50) project.reviews = project.reviews.filter(r => r.status === 'open' || closed.slice(-50).includes(r));
  return { proposed: key, review: review.id, note: 'Held for review: the user sees the diff and applies it. Later reads in this chat show the proposed text. Tell the user the changes are waiting in Reviews.' };
}

/** Files of a review that changed on disk since it started. */
export async function conflicts(project, review) {
  const out = [];
  for (const [key, entry] of Object.entries(review.files)) if (await diskText(path.resolve(project.folder, key)) !== entry.before) out.push(key);
  return out;
}

/** Writes an applied review to disk; returns undo records so history can revert it. */
export async function applyFiles(project, review, { resolve, backup }) {
  const records = [];
  for (const [key, entry] of Object.entries(review.files)) {
    const file = await resolve(key);
    const exists = await diskText(file) !== null; const recovery = exists ? await backup(file) : null;
    if (entry.after === null) { if (exists) await fs.unlink(file); records.push({ kind: 'deleted', file, path: key, recovery, after: null, actor: entry.actor, memberId: entry.memberId }); continue; }
    await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, entry.after, 'utf8');
    records.push({ kind: exists ? 'edited' : 'created', file, path: key, recovery, after: hashText(entry.after), actor: entry.actor, memberId: entry.memberId });
  }
  return records;
}

/** A unified-style diff for reviewers (line based, trimmed). */
export function diffText(review, limit = 50000) {
  const parts = [];
  for (const [key, { before, after }] of Object.entries(review.files)) {
    parts.push(`--- ${before === null ? '(new file)' : key}\n+++ ${after === null ? '(deleted)' : key}`);
    for (const line of lineDiff(before ?? '', after ?? '')) parts.push(line);
  }
  return parts.join('\n').slice(0, limit);
}

/** Minimal line diff (LCS); good enough for script-sized files. */
export function lineDiff(a, b) {
  const x = a === '' ? [] : a.split('\n'); const y = b === '' ? [] : b.split('\n');
  if (x.length * y.length > 4_000_000) return [...x.map(l => `-${l}`), ...y.map(l => `+${l}`)];
  let start = 0; while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0; while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const xs = x.slice(start, x.length - end); const ys = y.slice(start, y.length - end);
  const table = Array.from({ length: xs.length + 1 }, () => new Uint32Array(ys.length + 1));
  for (let i = xs.length - 1; i >= 0; i--) for (let j = ys.length - 1; j >= 0; j--) table[i][j] = xs[i] === ys[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out = []; for (let k = Math.max(0, start - 3); k < start; k++) out.push(` ${x[k]}`);
  let i = 0; let j = 0;
  while (i < xs.length || j < ys.length) {
    if (i < xs.length && j < ys.length && xs[i] === ys[j]) { out.push(` ${xs[i]}`); i++; j++; }
    else if (i < xs.length && (j >= ys.length || table[i + 1][j] >= table[i][j + 1])) out.push(`-${xs[i++]}`);
    else out.push(`+${ys[j++]}`);
  }
  for (let k = x.length - end; k < Math.min(x.length, x.length - end + 3); k++) out.push(` ${x[k]}`);
  return out;
}

export function publicReview(review) {
  return { id: review.id, chatId: review.chatId, title: review.title, status: review.status, createdAt: review.createdAt, updatedAt: review.updatedAt, closedAt: review.closedAt || null, reviewedAt: review.reviewedAt || null, comments: review.comments,
    files: Object.entries(review.files).map(([path, f]) => ({ path, kind: f.before === null ? 'created' : f.after === null ? 'deleted' : 'edited', actor: f.actor, memberId: f.memberId, diff: lineDiff(f.before ?? '', f.after ?? '').slice(0, 4000) })) };
}
