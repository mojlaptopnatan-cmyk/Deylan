// Chat export: a readable Markdown transcript. Images are noted, not embedded;
// tool results are folded into <details> blocks; only the shown version of an
// edited or retried prompt is included.

const when = at => at ? new Date(at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '';
const fence = text => { const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map(m => m[0].length)); return '`'.repeat(longest + 1); };

export function chatToMarkdown(chat, { projectName = null } = {}) {
  const models = [...new Set(chat.messages.filter(m => m.role === 'assistant' && m.model).map(m => m.model))];
  const lines = [`# ${chat.title}`, ''];
  const meta = [projectName && `Project: ${projectName}`, `Created: ${when(chat.createdAt)}`, models.length && `Models: ${models.join(', ')}`, `Exported from Deylan: ${when(Date.now())}`].filter(Boolean);
  lines.push(meta.map(m => `> ${m}`).join('  \n'), '');
  for (const m of chat.messages) {
    if (m.role === 'user' && !m.toolCapture) lines.push(`## You · ${when(m.at)}${m.edited ? ' (edited)' : ''}`, '', m.text || '', ...(m.images?.length ? ['', `*${m.images.length} image${m.images.length === 1 ? '' : 's'} attached*`] : []), '');
    else if (m.role === 'user') lines.push(`*Captured image from a tool (${m.images?.length || 0})*`, '');
    else if (m.role === 'assistant') {
      lines.push(`## Deylan${m.model ? ` (${m.model})` : ''} · ${when(m.at)}`, '');
      if (m.text) lines.push(m.text, '');
      if (m.calls?.length) lines.push(...m.calls.map(c => `- Requested \`${c.name}\``), '');
    } else if (m.role === 'tool' || m.role === 'change') {
      const body = JSON.stringify(m.result, null, 2).slice(0, 4000); const f = fence(body);
      lines.push(`<details><summary>${m.undo ? `${m.undo.kind} ${m.undo.path}${m.undo.undoneAt ? ' (undone)' : ''}` : `Tool: ${m.name}`}</summary>`, '', `${f}json`, body, f, '', '</details>', '');
    } else if (m.role === 'notice') lines.push(`> ℹ️ ${m.text}`, '');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** A safe file name for a chat title. */
export function exportFileName(title, extension = 'md') {
  const base = String(title || 'Chat').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80) || 'Chat';
  return `${/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? base + '_' : base}.${extension}`;
}

/** Applies a bulk-rename pattern: {n} is the position (1, 2, …), {title} the current title. */
export function renamePattern(pattern, title, index) {
  const value = String(pattern).replaceAll('{n}', String(index + 1)).replaceAll('{title}', title).replace(/\s+/g, ' ').trim();
  if (!value || value.length > 120) throw new Error('Titles must be 1–120 characters.');
  return value;
}
