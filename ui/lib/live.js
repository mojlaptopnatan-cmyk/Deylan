// Live per-chat data (streaming reply text, token usage) kept outside React
// state, so only the components that show it re-render while a reply streams.
import { useCallback, useSyncExternalStore } from 'react';
import { createLiveStore } from './live-store.js';

export const live = createLiveStore();

/** Live data for one chat: { text, usage, actor } or undefined. */
export function useLive(chatId) {
  return useSyncExternalStore(useCallback(fn => live.subscribe(chatId, fn), [chatId]), () => live.get(chatId));
}

export function useActivity(chatId) {
  return useSyncExternalStore(useCallback(fn => live.subscribe(chatId, fn), [chatId]), () => live.get(chatId)?.activity);
}

/** 12345 → "12.3k". */
export function formatTokens(value) {
  const n = Number(value) || 0;
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}
