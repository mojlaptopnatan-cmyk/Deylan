import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { api, cleanError } from '../lib/api.js';

const LIMIT = 10 * 60 * 1000;
const clock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const preferredType = () => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';

/** Microphone in the composer: record, then the spoken words are added to the draft. */
export function VoiceButton({ state, disabled, onText, onSpoken, pushKey, toast, openSettings }) {
  const [phase, setPhase] = useState('idle'); const [elapsed, setElapsed] = useState(0);
  const recorder = useRef(null); const cancelled = useRef(false); const mode = useRef('click'); const phaseRef = useRef('idle'); phaseRef.current = phase;
  const available = Boolean(state.apiAccounts?.gemini || state.apiAccounts?.openai);
  useEffect(() => {
    if (phase !== 'recording') return;
    const started = Date.now(); const timer = setInterval(() => { const ms = Date.now() - started; setElapsed(ms); if (ms >= LIMIT) recorder.current?.stop(); }, 250);
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); cancelled.current = true; recorder.current?.stop(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { clearInterval(timer); window.removeEventListener('keydown', onKey, true); };
  }, [phase]);
  useEffect(() => () => { cancelled.current = true; recorder.current?.state === 'recording' && recorder.current.stop(); }, []);
  // Hold-to-talk: hold the key, speak, let go and the message is sent.
  useEffect(() => {
    if (!pushKey) return;
    const down = event => { if (event.code !== pushKey || event.repeat || disabled || phaseRef.current !== 'idle') return; event.preventDefault(); mode.current = 'hold'; start(); };
    const up = event => { if (event.code !== pushKey || mode.current !== 'hold') return; event.preventDefault(); recorder.current ? recorder.current.stop() : (mode.current = 'click'); };
    window.addEventListener('keydown', down, true); window.addEventListener('keyup', up, true);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); };
  }, [pushKey, disabled, available]);

  async function start() {
    if (!available) { toast('Voice input needs a Gemini or OpenAI API key.', { tone: 'warning', action: { label: 'Open Accounts', run: () => openSettings('Accounts') } }); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { toast('Deylan could not use the microphone. Check Windows Settings → Privacy → Microphone.', { tone: 'danger' }); return; }
    const type = preferredType(); const chunks = [];
    const media = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
    recorder.current = media; cancelled.current = false;
    media.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    media.onstop = async () => {
      stream.getTracks().forEach(track => track.stop()); recorder.current = null;
      if (cancelled.current || !chunks.length) { setPhase('idle'); return; }
      setPhase('transcribing');
      try {
        const blob = new Blob(chunks, { type: media.mimeType || type || 'audio/webm' });
        const audio = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = reject; reader.readAsDataURL(blob); });
        const { text } = await api.call('transcribe', { audio, mimeType: blob.type.replace(/\s+/g, '') });
        if (text) (mode.current === 'hold' && onSpoken ? onSpoken : onText)(text); else toast('No speech was recognized.', { tone: 'warning' });
      } catch (error) { toast(cleanError(error), { tone: 'danger' }); }
      finally { setPhase('idle'); mode.current = 'click'; }
    };
    media.start(1000); setElapsed(0); setPhase('recording');
  }
  const stop = () => recorder.current?.stop();
  const startClick = () => { mode.current = 'click'; start(); };

  if (phase === 'recording') return <Tooltip text={mode.current === 'hold' ? 'Listening — let go to send' : 'Stop and transcribe'} detail="Esc cancels"><button type="button" className="deylan-icon-button composer-voice recording" aria-label="Stop recording" onClick={stop}><span className="rec-dot" aria-hidden="true"/><span className="rec-time">{clock(elapsed)}</span></button></Tooltip>;
  return <Tooltip text={phase === 'transcribing' ? 'Transcribing…' : 'Voice input'} detail={available ? `Speak, then click again${pushKey ? ` · or hold ${pushKey.replace(/^Key/, '')} to talk` : ''}` : 'Needs a Gemini or OpenAI API key'}>
    <button type="button" className={'deylan-icon-button composer-voice' + (phase === 'transcribing' ? ' busy' : '')} aria-label={phase === 'transcribing' ? 'Transcribing' : 'Voice input'} aria-busy={phase === 'transcribing'} disabled={disabled || phase === 'transcribing'} onClick={startClick}><Icon name="mic" size={20}/></button>
  </Tooltip>;
}
