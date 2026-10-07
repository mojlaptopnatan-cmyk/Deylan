// Search across every chat: titles and message text. All words of the query
// must appear (in any order); results are newest first with a short excerpt.

const plain = text => String(text || '').replace(/```[\w-]*\n?|[*_~`>#]/g, '').replace(/\s+/g, ' ');

/** Matches for `query`: [{ chat, message, excerpt: [before, match, after] }]. */
export function searchChats(chats, query, { limit = 60, projectId } = {}) {
  const terms = [...new Set(String(query).toLowerCase().split(/\s+/).filter(Boolean))];
  if (!terms.length) return [];
  const results = [];
  for (const chat of chats) {
    if (projectId !== undefined && (chat.projectId || null) !== projectId) continue;
    const title = chat.title.toLowerCase();
    let titleHit = terms.every(t => title.includes(t));
    for (const message of chat.messages || []) {
      if (!['user', 'assistant'].includes(message.role) || !message.text) continue;
      const text = plain(message.text); const lower = text.toLowerCase();
      if (!terms.every(t => lower.includes(t) || title.includes(t)) || !terms.some(t => lower.includes(t))) continue;
      results.push({ chat, message, at: message.at || chat.updatedAt || 0, excerpt: excerpt(text, lower, terms) });
      titleHit = false;
    }
    if (titleHit) results.push({ chat, message: null, at: chat.updatedAt || 0, excerpt: ['', chat.title, ''] });
  }
  return results.sort((a, b) => b.at - a.at).slice(0, limit);
}

function excerpt(text, lower, terms) {
  const term = terms.find(t => lower.includes(t)); const at = lower.indexOf(term);
  const start = Math.max(0, at - 60); const end = Math.min(text.length, at + term.length + 120);
  return [(start ? '…' : '') + text.slice(start, at), text.slice(at, at + term.length), text.slice(at + term.length, end) + (end < text.length ? '…' : '')];
}
