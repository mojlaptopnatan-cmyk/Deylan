// Undo for file changes made by Deylan. Every write, edit, delete and move
// records how to reverse it (a recovery copy, or "remove the new file") and a
// hash of what was written, so an undo never silently throws away edits made
// afterwards. Records live in the workspace; the window only asks by message id.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const hashText = text => createHash('sha256').update(text).digest('hex');
async function currentHash(file) { try { return hashText(await fs.readFile(file)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }

/** Reverses one recorded change. Throws { code: 'changed' } when the file was edited since, unless `force`. */
export async function undoChange(record, { backup, force = false } = {}) {
  if (!record || record.undoneAt) throw new Error('This change was already undone.');
  const { kind, file } = record;
  if (kind === 'move') {
    if (await currentHash(record.from) !== null) throw Object.assign(new Error(`${path.basename(record.from)} exists again, so the move cannot be reversed.`), { code: 'blocked' });
    if (!force && await currentHash(file) !== record.after) throw Object.assign(new Error(`${record.path} changed after it was moved.`), { code: 'changed' });
    await fs.mkdir(path.dirname(record.from), { recursive: true }); await fs.copyFile(file, record.from, 1); await fs.unlink(file);
    return { restored: record.fromPath };
  }
  const now = await currentHash(file);
  if (!force && now !== record.after) throw Object.assign(new Error(`${record.path} changed after Deylan edited it. Undoing would lose those later changes.`), { code: 'changed' });
  // The current content is kept too, so undoing is itself recoverable.
  if (now !== null) await backup(file);
  if (kind === 'created') { if (now !== null) await fs.unlink(file); return { removed: record.path }; }
  await fs.mkdir(path.dirname(file), { recursive: true }); await fs.copyFile(record.recovery, file);
  return { restored: record.path };
}
