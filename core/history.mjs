// Message versions and branches. Retrying or editing a user message keeps the
// earlier exchange as a version of that message: the user text, images and
// everything that followed it. Switching versions swaps that tail back in, so
// each version is a complete, separate continuation (a tree, like branches).
import { newId } from './store.mjs';

const clean = message => { const { versions, activeVersion, ...rest } = message; return rest; };

/** Index of the user message an action targets: the message itself, or the prompt before an answer. */
export function promptIndex(chat, messageId) {
  const index = chat.messages.findIndex(m => m.id === messageId);
  if (index < 0) throw new Error('That message no longer exists.');
  for (let i = index; i >= 0; i--) if (chat.messages[i].role === 'user' && !chat.messages[i].toolCapture) return i;
  throw new Error('No prompt was found before that message.');
}

/**
 * Starts a new version of the prompt at `index`: the current text and the
 * conversation after it are saved as a version and removed from the chat.
 * `text` replaces the prompt (an edit); `meta` labels the new version.
 */
export function forkPrompt(chat, index, { text, meta = {} } = {}) {
  const prompt = chat.messages[index];
  const tail = chat.messages.slice(index + 1);
  const versions = prompt.versions || [{ text: prompt.text, images: prompt.images, tail: null, at: prompt.at, ...describe(tail) }];
  const active = prompt.activeVersion ?? 0;
  versions[active] = { ...versions[active], text: prompt.text, images: prompt.images, tail, ...describe(tail) };
  versions.push({ text: text ?? prompt.text, images: prompt.images, tail: null, at: Date.now(), ...meta });
  prompt.versions = versions; prompt.activeVersion = versions.length - 1;
  if (text !== undefined) { prompt.text = text; prompt.edited = true; }
  chat.messages = chat.messages.slice(0, index + 1);
  resetSummary(chat, index);
  return prompt;
}

/** Shows version `target` of the prompt `messageId`. */
export function switchVersion(chat, messageId, target) {
  const index = chat.messages.findIndex(m => m.id === messageId);
  const prompt = chat.messages[index];
  if (!prompt?.versions || !Number.isInteger(target) || target < 0 || target >= prompt.versions.length) throw new Error('That version does not exist.');
  const active = prompt.activeVersion ?? 0;
  if (target === active) return prompt;
  const tail = chat.messages.slice(index + 1);
  prompt.versions[active] = { ...prompt.versions[active], text: prompt.text, images: prompt.images, tail, ...describe(tail) };
  const next = prompt.versions[target];
  prompt.text = next.text; prompt.images = next.images; prompt.activeVersion = target;
  chat.messages = [...chat.messages.slice(0, index + 1), ...(next.tail || [])];
  prompt.versions[target] = { ...next, tail: null };
  resetSummary(chat, index);
  return prompt;
}

/** A new chat with the conversation up to and including `messageId`. */
export function branchChat(chat, messageId) {
  const index = chat.messages.findIndex(m => m.id === messageId);
  if (index < 0) throw new Error('That message no longer exists.');
  return {
    ...structuredClone({ ...chat, messages: chat.messages.slice(0, index + 1).map(clean) }),
    id: newId(), title: `${chat.title.slice(0, 100)} (branch)`, summary: '', summarizedCount: 0, orchestration: undefined,
    branchedFrom: { chatId: chat.id, messageId }, createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/** Messages without version data, for models and size estimates. */
export const withoutVersions = messages => messages.map(m => m.versions ? clean(m) : m);

/** Version summaries for the renderer: { count, active, models }. */
export function versionSummary(message) {
  if (!message.versions) return null;
  return { count: message.versions.length, active: message.activeVersion ?? 0, labels: message.versions.map(v => v.model || null) };
}

function describe(tail) {
  const answer = tail.find(m => m.role === 'assistant');
  return answer ? { model: answer.model, provider: answer.provider } : {};
}

function resetSummary(chat, index) {
  if ((chat.summarizedCount || 0) > index) { chat.summary = ''; chat.summarizedCount = 0; }
}
