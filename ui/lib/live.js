// Live per-chat data (streaming reply text, token usage) kept outside React
// state, so only the components that show it re-render while a reply streams.
import { useSyncExternalStore } from 'react';

const values = new Map(); const listeners = new Set();
const notify = () => listeners.forEach(fn => fn());

export const live = {
  set(chatId, patch) { values.set(chatId, { ...values.get(chatId), ...patch }); notify(); },
  clear(chatId) { if (values.delete(chatId)) notify(); },
  get: chatId => values.get(chatId),
};

/** Live data for one chat: { text, usage, actor } or undefined. */
export function useLive(chatId) {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => values.get(chatId));
}

/** 12345 → "12.3k". */
export function formatTokens(value) {
  const n = Number(value) || 0;
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}
