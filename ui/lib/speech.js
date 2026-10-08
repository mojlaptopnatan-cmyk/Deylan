// Spoken replies with the voices Windows already has (speechSynthesis), so
// nothing leaves the computer. Code is skipped; markdown is read as text.
const supported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
export const speechEvents = new EventTarget();

export function voices() { return supported() ? window.speechSynthesis.getVoices().map(v => ({ name: v.name, lang: v.lang })) : []; }

/** Markdown → something pleasant to hear. */
export function speakable(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (code in the chat) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '').replace(/^\s*[-*]\s+/gm, '').replace(/[*_~>|]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 4000);
}

export function speak(text, { voice = null, rate = 1 } = {}) {
  if (!supported()) return false;
  const words = speakable(text); if (!words) return false;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(words);
  const match = voice && window.speechSynthesis.getVoices().find(v => v.name === voice); if (match) utterance.voice = match;
  utterance.rate = Math.min(2, Math.max(0.5, Number(rate) || 1));
  utterance.onstart = () => speechEvents.dispatchEvent(new Event('change'));
  utterance.onend = utterance.onerror = () => speechEvents.dispatchEvent(new Event('change'));
  window.speechSynthesis.speak(utterance);
  speechEvents.dispatchEvent(new Event('change'));
  return true;
}
export function stopSpeaking() { if (supported()) { window.speechSynthesis.cancel(); speechEvents.dispatchEvent(new Event('change')); } }
export const speaking = () => supported() && (window.speechSynthesis.speaking || window.speechSynthesis.pending);
