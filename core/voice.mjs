// Voice input: speech recorded in the composer is turned into text with the
// user's own Gemini or OpenAI API key. Audio goes only to that provider and is
// never stored. Subscription sign-ins (ChatGPT/Claude) have no speech API.

const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav)(;\s*codecs=[\w.,-]+)?$/;
const MAX_BYTES = 12 * 1024 * 1024;
const PROMPT = 'Transcribe this recording exactly as spoken, in the language spoken. Return only the transcript text with natural punctuation, no notes or quotes. If nothing intelligible is said, return an empty string.';

/** Which key voice input will use, or null. Gemini first (it has a free tier). */
export function voiceProvider(vault) {
  const keys = vault.status();
  return keys.gemini ? 'gemini' : keys.openai ? 'openai' : null;
}

export async function transcribe({ vault, providers, settings, audio, mimeType, signal }) {
  if (typeof mimeType !== 'string' || !AUDIO_TYPES.test(mimeType)) throw new Error('Unsupported recording format.');
  if (typeof audio !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(audio)) throw new Error('Invalid recording.');
  const bytes = Buffer.from(audio, 'base64');
  if (!bytes.length) throw new Error('The recording was empty.');
  if (bytes.length > MAX_BYTES) throw new Error('Recordings can be up to about ten minutes.');
  const provider = voiceProvider(vault);
  if (!provider) throw new Error('Voice input needs a Gemini or OpenAI API key. Add one in Settings → Accounts.');
  const base = mimeType.split(';')[0];
  if (provider === 'gemini') {
    // The lightest Gemini model the account has; transcription needs no reasoning.
    const catalog = settings.modelCatalog.gemini || [];
    const model = (catalog.find(m => /flash-lite/.test(m.id)) || catalog.find(m => /flash/.test(m.id)) || catalog[0])?.id || 'gemini-2.5-flash';
    const data = await providers.request('gemini', `/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      contents: [{ role: 'user', parts: [{ text: PROMPT }, { inlineData: { mimeType: base, data: audio } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 4096, ...(/^gemini-2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
    }, signal);
    const text = (data.candidates?.[0]?.content?.parts || []).filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('').trim();
    return { text, provider, model, usage: data.usageMetadata && { input_tokens: data.usageMetadata.promptTokenCount || 0, output_tokens: data.usageMetadata.candidatesTokenCount || 0 } };
  }
  const form = new FormData();
  form.append('model', 'gpt-4o-mini-transcribe');
  form.append('file', new Blob([bytes], { type: base }), `speech.${base.split('/')[1].replace('x-', '').replace('mpeg', 'mp3')}`);
  const response = await providers.fetch(providers.origins.openai + '/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${vault.get('openai')}` }, body: form,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000), redirect: 'error',
  });
  let data; try { data = await response.json(); } catch { throw new Error(`OpenAI returned an unreadable response (${response.status}).`); }
  if (!response.ok) throw new Error(vault.redact(`OpenAI ${response.status}: ${data.error?.message || 'Transcription failed.'}`));
  return { text: String(data.text || '').trim(), provider, model: 'gpt-4o-mini-transcribe', usage: data.usage && { input_tokens: data.usage.input_tokens || 0, output_tokens: data.usage.output_tokens || 0 } };
}
