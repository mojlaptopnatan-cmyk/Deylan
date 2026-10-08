// Streaming helpers. Each provider's event stream is folded back into the same
// response shape its non-streaming endpoint returns, so the rest of Deylan
// handles both alike; text deltas and token counts are reported as they arrive.

/** Server-sent events from a fetch Response, parsed as JSON. */
export async function* readSSE(response, signal) {
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, end); buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, '');
        const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
        if (!data || data === '[DONE]') continue;
        try { yield JSON.parse(data); } catch { /* Ignore keep-alives and partial frames. */ }
      }
    }
  } finally { reader.releaseLock?.(); }
}

/** Newline-delimited JSON from a fetch Response (Ollama). */
export async function* readNDJSON(response, signal) {
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
  try {
  for (;;) {
    signal?.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line) { try { yield JSON.parse(line); } catch { /* Ignore malformed lines. */ } }
    }
  }
  if (buffer.trim()) { try { yield JSON.parse(buffer); } catch { /* Ignore. */ } }
  } finally { reader.releaseLock?.(); }
}

/**
 * The value of the top-level "text" field of a JSON object that is still being
 * written, decoded as far as it goes. Used to show structured agent replies
 * ({"text": "...", "calls": [...]}) while they stream.
 */
export function partialJSONText(source) {
  const match = /"text"\s*:\s*"/.exec(source);
  if (!match) return '';
  let out = ''; let i = match.index + match[0].length;
  while (i < source.length) {
    const c = source[i];
    if (c === '"') break;
    if (c !== '\\') { out += c; i++; continue; }
    const next = source[i + 1];
    if (next === undefined) break;
    if (next === 'u') { const hex = source.slice(i + 2, i + 6); if (hex.length < 4) break; out += String.fromCharCode(parseInt(hex, 16)); i += 6; continue; }
    out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[next] ?? next; i += 2;
  }
  return out;
}

/** Rough token estimate for text still streaming (about four characters per token). */
export const estimateTokens = text => Math.ceil(String(text || '').length / 4);

/** OpenAI Responses stream → the final response object. */
export async function foldOpenAI(events, { onText, onUsage }) {
  let final = null; let text = '';
  for await (const event of events) {
    if (event.type === 'response.output_text.delta') { text += event.delta || ''; onText?.(text); }
    else if (event.type === 'response.completed' || event.type === 'response.incomplete') final = event.response;
    else if (event.type === 'response.failed') throw new Error(event.response?.error?.message || 'The response failed.');
    else if (event.type === 'error') throw new Error(event.message || event.error?.message || 'The response failed.');
  }
  if (!final) throw new Error('The response stream ended early.');
  if (final.usage) onUsage?.(final.usage);
  return final;
}

/** Anthropic Messages stream → the final message object. */
export async function foldAnthropic(events, { onText, onUsage }) {
  const message = { content: [], usage: {} }; let text = ''; const json = new Map();
  for await (const event of events) {
    if (event.type === 'message_start') { Object.assign(message, event.message, { content: [] }); onUsage?.(message.usage); }
    else if (event.type === 'content_block_start') message.content[event.index] = { ...event.content_block };
    else if (event.type === 'content_block_delta') {
      const block = message.content[event.index]; const d = event.delta;
      if (d.type === 'text_delta') { block.text = (block.text || '') + d.text; text += d.text; onText?.(text); }
      else if (d.type === 'input_json_delta') json.set(event.index, (json.get(event.index) || '') + d.partial_json);
      else if (d.type === 'thinking_delta') block.thinking = (block.thinking || '') + d.thinking;
      else if (d.type === 'signature_delta') block.signature = (block.signature || '') + d.signature;
    } else if (event.type === 'content_block_stop') {
      if (json.has(event.index)) { const block = message.content[event.index]; try { block.input = JSON.parse(json.get(event.index) || '{}'); } catch { block.input = {}; } }
    } else if (event.type === 'message_delta') { Object.assign(message, event.delta); message.usage = { ...message.usage, ...event.usage }; onUsage?.(message.usage); }
    else if (event.type === 'error') throw new Error(event.error?.message || 'The response failed.');
  }
  message.content = message.content.filter(Boolean);
  return message;
}

/** Gemini streamGenerateContent (SSE) → one GenerateContentResponse. */
export async function foldGemini(events, { onText, onUsage }) {
  const parts = []; let finishReason; let usageMetadata; let promptFeedback; let text = ''; let any = false;
  for await (const chunk of events) {
    any = true;
    if (chunk.error) throw new Error(chunk.error.message || 'Gemini failed.');
    if (chunk.promptFeedback) promptFeedback = chunk.promptFeedback;
    if (chunk.usageMetadata) { usageMetadata = chunk.usageMetadata; onUsage?.({ input_tokens: usageMetadata.promptTokenCount || 0, output_tokens: (usageMetadata.candidatesTokenCount || 0) + (usageMetadata.thoughtsTokenCount || 0) }); }
    const candidate = chunk.candidates?.[0];
    if (!candidate) continue;
    if (candidate.finishReason) finishReason = candidate.finishReason;
    for (const part of candidate.content?.parts || []) {
      const last = parts.at(-1);
      // Adjacent text pieces of the same kind join into one part; signatures stay with it.
      if (typeof part.text === 'string' && last && typeof last.text === 'string' && Boolean(last.thought) === Boolean(part.thought) && !last.functionCall) {
        last.text += part.text; if (part.thoughtSignature) last.thoughtSignature = part.thoughtSignature;
      } else parts.push({ ...part });
      if (typeof part.text === 'string' && !part.thought) { text += part.text; onText?.(text); }
    }
  }
  if (!any) throw new Error('Gemini returned an empty stream.');
  return { candidates: parts.length || finishReason ? [{ content: { role: 'model', parts }, finishReason }] : [], usageMetadata, promptFeedback };
}

/** { input, output } token counts from any provider's usage object. */
export function usageTokens(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const input = (usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? usage.prompt_eval_count ?? 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
  const output = usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount ?? usage.eval_count ?? 0;
  return input || output ? { input, output } : null;
}
