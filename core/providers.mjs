import { checkProvider } from './vault.mjs';
import { normalizeModel } from './models.mjs';

const ORIGINS = { openai: 'https://api.openai.com', anthropic: 'https://api.anthropic.com' };
const textBlock = text => ({ type: 'text', text: String(text || '') });
export class Providers {
  constructor(vault, { fetchFn = fetch, origins = ORIGINS, subscriptions, accountMethods = () => ({}) } = {}) { this.vault = vault; this.fetch = fetchFn; this.origins = origins; this.subscriptions = subscriptions; this.accountMethods = accountMethods; }
  usesSubscription(provider) { return this.subscriptions && (this.accountMethods()[provider] === 'subscription' || (!this.accountMethods()[provider] && this.subscriptions.accounts[provider]?.connected)); }
  accounts() { const keys = this.vault.status(); return Object.fromEntries(['openai', 'anthropic'].map(p => [p, this.usesSubscription(p) ? this.subscriptions.accounts[p].connected : keys[p]])); }
  async request(provider, route, body, signal) {
    checkProvider(provider);
    const key = this.vault.get(provider);
    const headers = provider === 'openai' ? { Authorization: `Bearer ${key}` } : { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    const response = await this.fetch(this.origins[provider] + route, {
      method: body ? 'POST' : 'GET', headers: { ...headers, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000),
      redirect: 'error',
    });
    let data; try { data = await response.json(); } catch { throw new Error(`Provider returned an unreadable response (${response.status}).`); }
    if (!response.ok) throw new Error(this.vault.redact(`${provider} ${response.status}: ${data.error?.message || 'Request failed. Check your API access and billing.'}`));
    return data;
  }
  async models(provider, signal) {
    if (this.usesSubscription(provider)) return this.subscriptions.models(provider);
    const items = []; let cursor = '';
    for (let page = 0; page < 20; page++) {
      const route = '/v1/models' + (provider === 'anthropic' ? `?limit=100${cursor ? '&after_id=' + encodeURIComponent(cursor) : ''}` : '');
      const data = await this.request(provider, route, null, signal);
      for (const item of data.data || []) {
        if (provider === 'openai' && (!/^(gpt-|chatgpt-|o[1-9])/.test(item.id) || /realtime|image|audio|transcribe|tts|embedding|moderation/i.test(item.id))) continue;
        items.push(normalizeModel(provider, item, 'api'));
      }
      if (provider === 'openai' || !data.has_more || !data.last_id || cursor === data.last_id) break;
      cursor = data.last_id;
    }
    return items;
  }
  async complete({ provider, model, system, messages, tools = [], maxTokens = 4096, signal, effort = 'default', capabilities }) {
    if (!model) throw new Error('Select a default model in Settings → Models.');
    capabilities ||= normalizeModel(provider, { id: model }).capabilities;
    if (effort !== 'default' && !capabilities.supportedEfforts.includes(effort)) throw new Error('This model does not support the selected reasoning setting.');
    if (effort === 'thinking' && maxTokens < 1025) throw new Error('Thinking requires an output token limit of at least 1,025.');
    if (this.usesSubscription(provider)) return this.subscriptions.complete({ provider, model, system, messages, tools, maxTokens, signal, effort });
    if (provider === 'openai') {
      const input = [];
      for (const m of messages) {
        if (m.role === 'tool') {
          input.push({ type: 'function_call_output', call_id: m.callId, output: JSON.stringify(m.result) });
          continue;
        }
        if (m.openaiOutput) { input.push(...m.openaiOutput); continue; }
        if (m.calls?.length) {
          if (m.text) input.push({ role: 'assistant', content: m.text });
          for (const c of m.calls) input.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) });
          continue;
        }
        const content = [{ type: m.role === 'assistant' ? 'output_text' : 'input_text', text: m.text || '' }];
        for (const image of m.images || []) content.push({ type: 'input_image', image_url: image.url, detail: 'auto' });
        input.push({ role: m.role, content });
      }
      const data = await this.request(provider, '/v1/responses', {
        model, instructions: system, input, store: false, include: ['reasoning.encrypted_content'], max_output_tokens: maxTokens,
        ...(effort !== 'default' ? { reasoning: { effort } } : {}),
        ...(tools.length ? { tools: tools.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema, strict: false })), parallel_tool_calls: false } : {}),
      }, signal);
      const output = data.output || [];
      const result = {
        text: output.filter(x => x.type === 'message').flatMap(x => x.content || []).map(x => x.text || x.refusal || '').join('\n'),
        calls: output.filter(x => x.type === 'function_call').map(x => ({ id: x.call_id, name: x.name, args: parseArgs(x.arguments) })),
        openaiOutput: output, usage: data.usage, truncated: data.status === 'incomplete',
      };
      return result;
    }
    const converted = [];
    for (const m of messages) {
      let role; let content;
      if (m.role === 'tool') { role = 'user'; content = [{ type: 'tool_result', tool_use_id: m.callId, content: JSON.stringify(m.result), is_error: Boolean(m.result?.error) }]; }
      else {
        role = m.role;
        content = m.anthropicContent || (m.text ? [textBlock(m.text)] : []);
        if (!m.anthropicContent) {
          for (const image of m.images || []) {
            const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(image.url);
            if (match) content.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
          }
          for (const call of m.calls || []) content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args });
        }
      }
      if (!content.length) continue;
      if (converted.at(-1)?.role === role) converted.at(-1).content.push(...content);
      else converted.push({ role, content });
    }
    const data = await this.request('anthropic', '/v1/messages', {
      model, system, messages: converted, max_tokens: maxTokens,
      ...(effort !== 'default' && capabilities.reasoningControl === 'effort' ? { output_config: { effort }, ...(capabilities.thinking === 'adaptive' ? { thinking: { type: 'adaptive' } } : {}) } : {}),
      ...(effort === 'none' && capabilities.reasoningControl === 'budget' ? { thinking: { type: 'disabled' } } : {}),
      ...(effort === 'thinking' && capabilities.reasoningControl === 'budget' ? { thinking: { type: 'enabled', budget_tokens: Math.min(4096, maxTokens - 1) } } : {}),
      ...(tools.length ? { tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.schema })) } : {}),
    }, signal);
    return { text: (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'), calls: (data.content || []).filter(c => c.type === 'tool_use').map(c => ({ id: c.id, name: c.name, args: c.input })), anthropicContent: data.content, usage: data.usage, truncated: data.stop_reason === 'max_tokens' };
  }
}
function parseArgs(value) { try { const result = JSON.parse(value); if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(); return result; } catch { throw new Error('Provider returned invalid tool arguments. No tool was executed.'); } }
