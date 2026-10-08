import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Avatar, Badge, Notice } from '../components/Display.jsx';
import { Field, Switch, TextInput } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';
import { providerLabel } from '../lib/api.js';
import { dc } from '../theme/discord.js';

export function AccountsSection() {
  const { state, action } = useApp();
  const [keys, setKeys] = useState({ openai: '', anthropic: '', gemini: '' }); const [codes, setCodes] = useState({}); const [busy, setBusy] = useState(null);
  const perform = (method, params) => action(method, params).catch(() => {});
  return <>
    <p className="lead">Sign in with your ChatGPT, Claude or Google account in your browser. Deylan sets up the official agents automatically and remembers your sign-in on this computer. Your plan’s model access and usage limits apply.</p>
    {['openai', 'anthropic'].map(provider => {
      const account = state.subscriptionAccounts?.[provider] || {}; const waiting = account.phase === 'waiting';
      const pending = !['idle', 'connected', 'error', undefined].includes(account.phase);
      const activeSubscription = state.settings.accountMethods?.[provider] === 'subscription' || (!state.settings.accountMethods?.[provider] && account.connected);
      const connected = state.accounts[provider];
      return <section key={provider} className={dc('settingsCard') + ' settings-group'} aria-label={providerLabel(provider)}>
        <div className="group-header"><Avatar kind="agent" name={providerLabel(provider)} size={36} status={connected ? 'online' : 'offline'}/><h3>{providerLabel(provider)}</h3><Badge tone={connected ? 'success' : 'neutral'}>{connected ? activeSubscription ? 'Signed in' : 'API key connected' : 'Not connected'}</Badge></div>
        <div className="group-body">
          <p className="subtext">{provider === 'openai' ? 'Connect through the official Codex agent with your ChatGPT account.' : 'Connect through the official Claude Code agent with your Claude subscription.'}</p>
          {account.connected && <p className="account-line">{account.email || 'Account signed in'}{account.plan ? ` · ${account.plan}` : ''}</p>}
          {pending && <Notice role="status">{waiting ? 'Finish signing in in your browser. Deylan will connect automatically.' : account.phase}</Notice>}
          {account.error && <Notice tone="danger" role="alert">{account.error}</Notice>}
          <div className="button-row">
            {!pending && <Button onClick={() => perform('signInAccount', { provider })}>{account.connected ? 'Switch account' : `Sign in with ${providerLabel(provider)}`}</Button>}
            {pending && <Button variant="secondary" onClick={() => perform('cancelAccountSignIn', { provider })}>Cancel sign-in</Button>}
            {waiting && account.url && <Button variant="secondary" onClick={() => perform('openAccountSignIn', { provider })}>Open sign-in page</Button>}
            <Button variant="ghost" disabled={pending && !waiting} onClick={() => perform('checkAccountConnection', { provider })}>Check connection</Button>
            {connected && <Button variant="outline-danger" onClick={() => perform('disconnectAccount', { provider })}>Disconnect</Button>}
          </div>
          {provider === 'anthropic' && waiting && <form onSubmit={async e => { e.preventDefault(); try { await action('submitSignInCode', { provider, code: codes[provider] || '' }); setCodes(c => ({ ...c, [provider]: '' })); } catch {} }}>
            <Field label="If Claude shows a sign-in code, paste it here">{id => <TextInput id={id} type="password" aria-label="Claude sign-in code" autoComplete="off" value={codes[provider] || ''} onChange={e => setCodes(c => ({ ...c, [provider]: e.target.value }))}/>}</Field>
            <div className="button-row"><Button type="submit" disabled={!codes[provider]?.trim()}>Finish sign-in</Button></div>
          </form>}
          <details className="deylan-disclosure"><summary>Optional API key</summary>
            <p className="subtext">For separate API billing or OpenAI embeddings. Connecting a key selects API billing for this provider.</p>
            <form className="input-row" onSubmit={async e => { e.preventDefault(); setBusy(provider); try { await action('connectAccount', { provider, key: keys[provider] }, 'API account connected.'); setKeys(k => ({ ...k, [provider]: '' })); } catch {} finally { setBusy(null); } }}>
              <TextInput aria-label={`${provider === 'openai' ? 'OpenAI' : 'Anthropic'} API key`} type="password" autoComplete="off" value={keys[provider]} onChange={e => setKeys(k => ({ ...k, [provider]: e.target.value }))} placeholder="Paste an API key"/>
              <Button type="submit" busy={busy === provider} disabled={Boolean(busy) || !keys[provider].trim() || !state.secureStorage}>{busy === provider ? 'Checking…' : 'Connect account'}</Button>
            </form>
          </details>
        </div>
      </section>;
    })}
    <GeminiAccount keys={keys} setKeys={setKeys} busy={busy} setBusy={setBusy}/>
    <OllamaAccount busy={busy} setBusy={setBusy}/>
  </>;
}

const GEMINI_KEY_PAGE = 'https://aistudio.google.com/apikey';

/** Gemini: sign in with a Google account through the official Gemini CLI, or use a Gemini API key. */
function GeminiAccount({ keys, setKeys, busy, setBusy }) {
  const { state, action } = useApp();
  const [code, setCode] = useState('');
  const perform = (method, params, message) => action(method, params, message).catch(() => {});
  const account = state.subscriptionAccounts?.gemini || {}; const waiting = account.phase === 'waiting';
  const pending = !['idle', 'connected', 'error', undefined].includes(account.phase);
  const method = state.settings.accountMethods?.gemini; const signedIn = method === 'subscription' || (!method && account.connected);
  const connected = state.accounts.gemini; const hasKey = Boolean(state.apiAccounts?.gemini);
  const connect = async event => {
    event.preventDefault(); setBusy('gemini');
    try { await action('connectAccount', { provider: 'gemini', key: keys.gemini }, 'Gemini connected.'); setKeys(k => ({ ...k, gemini: '' })); } catch {} finally { setBusy(null); }
  };
  return <section className={dc('settingsCard') + ' settings-group'} aria-label="Gemini">
    <div className="group-header"><Avatar kind="agent" name="Gemini" size={36} status={connected ? 'online' : 'offline'}/><h3>Gemini</h3><Badge tone={connected ? 'success' : 'neutral'}>{connected ? signedIn ? 'Signed in with Google' : 'API key connected' : 'Not connected'}</Badge></div>
    <div className="group-body">
      <p className="subtext">Sign in with your Google account through the official Gemini CLI (free with Google’s daily limits, or your Google AI plan), or use a Gemini API key.</p>
      {account.connected && <p className="account-line">{account.email || 'Google account signed in'}</p>}
      {pending && <Notice role="status">{waiting ? 'Sign in on the Google page that opened, then paste the code Google shows below.' : account.phase}</Notice>}
      {account.error && <Notice tone="danger" role="alert">{account.error}</Notice>}
      <div className="button-row">
        {!pending && <Button onClick={() => perform('signInAccount', { provider: 'gemini' })}>{account.connected ? 'Switch Google account' : 'Sign in with Google'}</Button>}
        {pending && <Button variant="secondary" onClick={() => perform('cancelAccountSignIn', { provider: 'gemini' })}>Cancel sign-in</Button>}
        {waiting && account.url && <Button variant="secondary" onClick={() => perform('openAccountSignIn', { provider: 'gemini' })}>Open sign-in page</Button>}
        {account.connected && <Button variant="ghost" onClick={() => perform('checkAccountConnection', { provider: 'gemini' })}>Check connection</Button>}
        {connected && <Button variant="outline-danger" onClick={() => perform('disconnectAccount', { provider: 'gemini' }, 'Gemini disconnected.')}>Disconnect</Button>}
      </div>
      {waiting && <form onSubmit={async e => { e.preventDefault(); try { await action('submitSignInCode', { provider: 'gemini', code }); setCode(''); } catch {} }}>
        <Field label="Paste the authorization code from Google">{id => <TextInput id={id} type="password" aria-label="Google authorization code" autoComplete="off" value={code} onChange={e => setCode(e.target.value)}/>}</Field>
        <div className="button-row"><Button type="submit" disabled={!code.trim()}>Finish sign-in</Button></div>
      </form>}
      <details className="deylan-disclosure" open={hasKey && !signedIn ? true : undefined}><summary>Gemini API key</summary>
        <p className="subtext">Create a key in Google AI Studio (free tier available) and paste it here. The key is stored encrypted on this computer. A key also enables voice input.</p>
        <div className="button-row"><Button variant="secondary" icon="link" onClick={() => action('openLink', { link: 'gemini-key' }).catch(() => action('copyText', { text: GEMINI_KEY_PAGE }, 'Link copied').catch(() => {}))}>Get a Gemini API key</Button></div>
        <form className="input-row" onSubmit={connect}>
          <TextInput aria-label="Gemini API key" type="password" autoComplete="off" value={keys.gemini} onChange={e => setKeys(k => ({ ...k, gemini: e.target.value }))} placeholder={hasKey ? 'Paste a new key to replace the current one' : 'Paste your Gemini API key'}/>
          <Button type="submit" busy={busy === 'gemini'} disabled={Boolean(busy) || !keys.gemini.trim() || !state.secureStorage}>{busy === 'gemini' ? 'Checking…' : hasKey ? 'Replace key' : 'Connect Gemini'}</Button>
        </form>
        {!state.secureStorage && <Notice tone="warning">Secure key storage is not available on this computer, so a key cannot be saved.</Notice>}
      </details>
    </div>
  </section>;
}

/** Ollama runs models on this computer: no account or key, just its address. */
function OllamaAccount({ busy, setBusy }) {
  const { state, action } = useApp();
  const settings = state.settings.ollama || {}; const connected = state.accounts.ollama;
  const [url, setURL] = useState(settings.url || 'http://127.0.0.1:11434');
  const count = state.settings.modelCatalog.ollama?.length || 0;
  const connect = async event => {
    event.preventDefault(); setBusy('ollama');
    try { await action('connectOllama', { url }, connected ? 'Local models refreshed.' : 'Ollama connected.'); } catch {} finally { setBusy(null); }
  };
  return <section className={dc('settingsCard') + ' settings-group'} aria-label="Ollama">
    <div className="group-header"><Avatar kind="agent" name="Ollama" size={36} icon="terminal" status={connected ? 'online' : 'offline'}/><h3>Local models (Ollama)</h3><Badge tone={connected ? 'success' : 'neutral'}>{connected ? `${count} model${count === 1 ? '' : 's'}` : 'Not connected'}</Badge></div>
    <div className="group-body">
      <p className="subtext">Run models on your own computer with Ollama: free, private and works offline. Install Ollama, pull a model (for example <code>ollama pull qwen3</code>), then connect. Small local models are best for quick replies.</p>
      <form className="input-row" onSubmit={connect}>
        <TextInput aria-label="Ollama address" value={url} onChange={e => setURL(e.target.value)} placeholder="http://127.0.0.1:11434" spellCheck={false}/>
        <Button type="submit" busy={busy === 'ollama'} disabled={Boolean(busy) || !url.trim()}>{busy === 'ollama' ? 'Connecting…' : connected ? 'Refresh models' : 'Connect Ollama'}</Button>
        {connected && <Button variant="outline-danger" onClick={() => action('disconnectAccount', { provider: 'ollama' }, 'Ollama disconnected.').catch(() => {})}>Disconnect</Button>}
      </form>
      {connected && !count && <Notice tone="warning">Ollama has no chat models yet. Pull one with <code>ollama pull</code>, then refresh.</Notice>}
      {connected && <SettingsRow title="Let Auto use local models" description="Auto prefers a local model for quick replies and keeps cloud models for harder work.">
        <Switch label="Let Auto use local models" checked={settings.auto !== false} onChange={on => action('updateSettings', { ollamaAuto: on }).catch(() => {})}/>
      </SettingsRow>}
    </div>
  </section>;
}
