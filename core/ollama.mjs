// Ollama: local models on this computer (or a machine the user names). No key;
// requests go to the Ollama server's /api endpoints. Local models cost nothing
// per call, so Auto may use them for quick replies.
import { randomUUID } from 'node:crypto';
import { readNDJSON } from './streaming.mjs';
import { normalizeModel } from './models.mjs';

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

/** A safe Ollama base URL: http(s), no credentials, no path beyond '/'. */
export function ollamaURL(value) {
  let url; try { url = new URL(String(value || DEFAULT_OLLAMA_URL).trim()); } catch { throw new Error('Enter the Ollama address, like http://127.0.0.1:11434.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('Enter the Ollama address, like http://127.0.0.1:11434.');
  return url.origin;
}

/** Workload ratings from the model's size, so Auto can rank local models next to cloud ones. */
export function localProfile(name, details = {}, capabilities = []) {
  const size = parseFloat(String(details.parameter_size || /(\d+(?:\.\d+)?)b\b/i.exec(name)?.[1] || '7').replace(/[^\d.]/g, '')) || 7;
  const tier = size >= 60 ? 7 : size >= 25 ? 6 : size >= 12 ? 5 : size >= 6 ? 4 : 3;
  const coder = /coder|code|devstral|starcoder|qwen.*coder/i.test(name);
  const thinking = capabilities.includes('thinking');
  return {
    coding: Math.min(10, tier + (coder ? 1 : 0)), reasoning: Math.min(10, tier + (thinking ? 1 : 0)), design: Math.max(2, tier - 1),
    speed: size >= 60 ? 3 : size >= 25 ? 5 : size >= 12 ? 6 : 8, relativeCost: 0,
    vision: capabilities.length ? capabilities.includes('vision') : /llava|vision|-vl|gemma3|llama3\.2-vision|minicpm-v|moondream/i.test(name),
    tools: capabilities.length ? capabilities.includes('tools') : /llama3\.[1-3]|qwen|mistral|command-r|granite|hermes|firefunction|gpt-oss|devstral/i.test(name),
    efforts: thinking ? ['none', 'low', 'medium', 'high'] : [],
  };
}

async function call(fetchFn, base, route, body, signal, timeout = 600000) {
  const response = await fetchFn(base + route, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout), redirect: 'error',
  }).catch(error => { if (signal?.aborted) throw error; throw new Error(`Ollama is not reachable at ${base}. Start Ollama and try again.`); });
  return response;
}

export async function ollamaModels(fetchFn, base, signal) {
  const response = await call(fetchFn, base, '/api/tags', null, signal, 8000);
  if (!response.ok) throw new Error(`Ollama ${response.status}: could not list models.`);
  const data = await response.json();
  const models = (data.models || []).filter(m => m?.name && !/embed/i.test(m.name) && !(m.details?.families || []).some(f => /bert/i.test(f)));
  // Newer Ollama versions report what each model can do (tools, vision, thinking).
  const shown = await Promise.all(models.slice(0, 60).map(async m => {
    try { const r = await call(fetchFn, base, '/api/show', { model: m.name }, signal, 8000); return r.ok ? (await r.json()).capabilities || [] : []; } catch { return []; }
  }));
  return models.slice(0, 60).map((m, i) => {
    const profile = localProfile(m.name, m.details, shown[i]);
    const label = m.name.replace(/:latest$/, '');
    return normalizeModel('ollama', { id: m.name, label, description: `Local model${m.details?.parameter_size ? ` · ${m.details.parameter_size}` : ''}${m.details?.quantization_level ? ` · ${m.details.quantization_level}` : ''}. Runs on your computer.`, supportedReasoningEfforts: profile.efforts, capabilities: { ...profile, vision: profile.vision, tools: profile.tools } });
  });
}

/** Ollama /api/chat NDJSON stream → one response object. */
export async function foldOllama(events, { onText, onUsage }) {
  let text = ''; let thinking = ''; const calls = []; let final = null;
  for await (const chunk of events) {
    if (chunk.error) throw new Error(`Ollama: ${chunk.error}`);
    if (chunk.message?.content) { text += chunk.message.content; onText?.(text); }
    if (chunk.message?.thinking) thinking += chunk.message.thinking;
    if (chunk.message?.tool_calls) calls.push(...chunk.message.tool_calls);
    if (chunk.done) { final = chunk; if (chunk.prompt_eval_count || chunk.eval_count) onUsage?.({ input_tokens: chunk.prompt_eval_count || 0, output_tokens: chunk.eval_count || 0 }); }
  }
  if (!final) throw new Error('The Ollama response stream ended early.');
  return { ...final, message: { role: 'assistant', content: text, thinking, tool_calls: calls } };
}

export async function ollamaComplete({ fetchFn, base, model, system, messages, tools = [], maxTokens, signal, effort = 'default', capabilities, live }) {
  const converted = [{ role: 'system', content: system || '' }];
  for (const m of messages) {
    if (m.role === 'tool') { converted.push({ role: 'tool', content: JSON.stringify(m.result), tool_name: m.name }); continue; }
    const images = (m.images || []).map(i => /^data:image\/(?:png|jpeg|webp|gif);base64,(.+)$/.exec(i.url)?.[1]).filter(Boolean);
    converted.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text || '',
      ...(images.length && capabilities?.vision !== false ? { images } : {}),
      ...(m.calls?.length ? { tool_calls: m.calls.map(c => ({ function: { name: c.name, arguments: c.args || {} } })) } : {}) });
  }
  const think = capabilities?.supportedEfforts?.length ? (effort === 'none' ? false : effort === 'default' ? undefined : ['low', 'medium', 'high'].includes(effort) && /gpt-oss/i.test(model) ? effort : true) : undefined;
  const body = { model, messages: converted, stream: Boolean(live), options: { num_predict: maxTokens },
    ...(think !== undefined ? { think } : {}),
    ...(tools.length && capabilities?.tools !== false ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) };
  const response = await call(fetchFn, base, '/api/chat', body, signal);
  if (!response.ok) { let message = ''; try { message = (await response.json()).error; } catch {} throw new Error(`Ollama ${response.status}: ${message || 'request failed'}${/not found/i.test(message) ? '. Pull the model with Ollama first.' : ''}`); }
  const data = live && /ndjson|stream/i.test(response.headers.get('content-type') || '') ? await foldOllama(readNDJSON(response, signal), live) : await response.json();
  if (!live || !/ndjson|stream/i.test(response.headers.get('content-type') || '')) { if (data.prompt_eval_count || data.eval_count) live?.onUsage?.({ input_tokens: data.prompt_eval_count || 0, output_tokens: data.eval_count || 0 }); }
  const message = data.message || {};
  return {
    text: message.content || '',
    calls: (message.tool_calls || []).map(c => ({ id: randomUUID(), name: c.function?.name, args: typeof c.function?.arguments === 'string' ? safeJSON(c.function.arguments) : c.function?.arguments || {} })).filter(c => c.name),
    usage: { input_tokens: data.prompt_eval_count || 0, output_tokens: data.eval_count || 0 },
    truncated: data.done_reason === 'length',
  };
}
const safeJSON = text => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
