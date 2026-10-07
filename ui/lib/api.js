// Renderer bridge. `window.myai` is the isolated preload API; it exposes only
// `call(method, params)` and `onEvent(callback)`.
export const api = window.myai;
export const cleanError = error => String(error?.message ?? error ?? '').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
export const providerLabel = provider => provider === 'openai' ? 'ChatGPT' : 'Claude';
