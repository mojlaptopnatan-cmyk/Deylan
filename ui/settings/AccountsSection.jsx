import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Avatar, Badge, Notice } from '../components/Display.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { providerLabel } from '../lib/api.js';

export function AccountsSection() {
  const { state, action } = useApp();
  const [keys, setKeys] = useState({ openai: '', anthropic: '' }); const [codes, setCodes] = useState({}); const [busy, setBusy] = useState(null);
  const perform = (method, params) => action(method, params).catch(() => {});
  return <>
    <p className="lead">Sign in with your ChatGPT or Claude account in your browser. Deylan sets up the official agents automatically and remembers your sign-in on this computer. Your plan’s model access and usage limits apply.</p>
    {['openai', 'anthropic'].map(provider => {
      const account = state.subscriptionAccounts?.[provider] || {}; const waiting = account.phase === 'waiting';
      const pending = !['idle', 'connected', 'error', undefined].includes(account.phase);
      const activeSubscription = state.settings.accountMethods?.[provider] === 'subscription' || (!state.settings.accountMethods?.[provider] && account.connected);
      const connected = state.accounts[provider];
      return <section key={provider} className="settings-group" aria-label={providerLabel(provider)}>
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
  </>;
}
