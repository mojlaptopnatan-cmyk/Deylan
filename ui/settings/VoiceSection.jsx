import { useEffect, useState } from 'react';
import { Button } from '../components/Button.jsx';
import { NativeSelect, Slider, Switch } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';
import { voices, speak, stopSpeaking } from '../lib/speech.js';

/** Hold-to-talk and spoken replies. */
export function VoiceSection() {
  const { state, action, safely } = useApp(); const s = state.settings;
  const [list, setList] = useState(voices); const [listening, setListening] = useState(false);
  useEffect(() => { const update = () => setList(voices()); window.speechSynthesis?.addEventListener?.('voiceschanged', update); return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', update); }, []);
  useEffect(() => {
    if (!listening) return;
    const pick = e => { e.preventDefault(); e.stopPropagation(); setListening(false); if (e.code === 'Escape') return; safely(action('updateSettings', { pushToTalkKey: e.code }, `Hold ${e.code.replace(/^Key/, '')} to talk`)); };
    window.addEventListener('keydown', pick, true); return () => window.removeEventListener('keydown', pick, true);
  }, [listening]);
  const key = s.pushToTalkKey === undefined ? 'F9' : s.pushToTalkKey;
  return <>
    <p className="lead">Talk to your team like in a voice channel: hold a key to speak, let go to send, and hear the replies.</p>
    <SettingsRow title="Hold-to-talk key" description="Hold it anywhere in Deylan, speak, let go: the words are sent as a message. Needs a Gemini or OpenAI API key for speech recognition.">
      <div className="button-row"><Button size="sm" variant="secondary" onClick={() => setListening(true)}>{listening ? 'Press a key… (Esc cancels)' : key ? key.replace(/^Key/, '') : 'Not set'}</Button>{key && <Button size="sm" variant="ghost" onClick={() => safely(action('updateSettings', { pushToTalkKey: null }, 'Hold-to-talk off'))}>Turn off</Button>}</div>
    </SettingsRow>
    <SettingsRow title="Read replies aloud" description="Uses the voices installed in Windows; nothing is sent anywhere. Code is not read out."><Switch label="Read replies aloud" checked={Boolean(s.speakReplies)} onChange={on => safely(action('updateSettings', { speakReplies: on }))}/></SettingsRow>
    <SettingsRow title="Deylan's voice" description="Members can each have their own voice in their profile.">
      <div className="row-select"><NativeSelect aria-label="Deylan's voice" value={s.speechVoice || ''} onChange={e => safely(action('updateSettings', { speechVoice: e.target.value || null }))}><option value="">System default</option>{list.map(v => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}</NativeSelect></div>
    </SettingsRow>
    <SettingsRow title="Speed"><div className="row-select"><Slider label="Speech speed" value={s.speechRate || 1} min={0.5} max={2} step={0.1} format={v => `${Number(v).toFixed(1)}×`} onChange={v => safely(action('updateSettings', { speechRate: v }))}/></div></SettingsRow>
    <div className="button-row"><Button size="sm" variant="secondary" onClick={() => speak('Hi! This is how replies will sound.', { voice: s.speechVoice, rate: s.speechRate || 1 })}>Test voice</Button><Button size="sm" variant="ghost" onClick={stopSpeaking}>Stop</Button></div>
  </>;
}
