// Renderer bridge. `window.myai` is the isolated preload API; it exposes only
// `call(method, params)` and `onEvent(callback)`.
export const api = window.myai;
export const cleanError = error => String(error?.message ?? error ?? '').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
export const PROVIDERS = ['openai', 'anthropic', 'gemini', 'ollama'];
export const providerLabel = provider => ({ openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini', ollama: 'Local (Ollama)' })[provider] || provider;
/** True when any AI account is connected. */
export const anySignedIn = state => PROVIDERS.some(p => state.accounts[p]);
