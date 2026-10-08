import { dc } from '../theme/discord.js';
import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Badge, Notice } from '../components/Display.jsx';
import { Field, TextInput } from '../components/Controls.jsx';
import { Icon } from '../components/Icon.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';

const FEATURES = [
  ['link', 'Deylan Sync', 'Your game as folders, live with Roblox Studio both ways. Your team edits the scripts; Studio updates in a second. No MCP setup.'],
  ['users', 'Unlimited members', 'Whole teams per project, every preset and team template.'],
  ['spark', 'The full skill library', 'Safe player data, round systems, economy, monetization, anti-exploit and more, with ready-made modules.'],
  ['image', 'Icon and asset library', 'Thousands of game icons, recolour and upload them to Roblox in one click.'],
  ['cube', 'Starter kits', 'Tycoon, simulator, obby, round-based PvP and tower defense, built into your game.'],
  ['shield', 'Publish check', 'Security, tests, playtest and phone UI checked before you publish.'],
  ['external', 'Open Cloud tools', 'Upload assets, publish places and manage DataStores from chat.'],
  ['download', 'Packs and sync', 'Share members and skills with friends; sync them across your computers.'],
];
const date = time => time ? new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '';

export function ProSection() {
  const { state, action, safely } = useApp(); const pro = state.pro;
  const [key, setKey] = useState('');
  return <>
    <div className={'deylan-pro-hero' + (pro.active ? ' active' : '')}>
      <Icon name="spark" size={28}/>
      <div><h3>Deylan Pro {pro.active ? <Badge tone="success">Active</Badge> : null}</h3><p>{pro.active ? pro.owner ? 'Owner · every Pro feature, no subscription, works offline' : `${pro.plan || 'Pro'}${pro.email ? ` · ${pro.email}` : ''}${pro.expiresAt ? ` · renews or ends ${date(pro.expiresAt)}` : ''}` : 'A whole Roblox studio of AI teammates, with the tools to ship.'}</p></div>
      {!pro.active && state.proConfig.checkoutURL && <Button onClick={() => safely(api.call('openURL', { url: state.proConfig.checkoutURL }))}>Get Pro</Button>}
    </div>
    <ul className="deylan-pro-features">{FEATURES.map(([icon, title, text]) => <li key={title} className={dc('settingsCard')}><Icon name={icon} size={20}/><div><strong>{title}</strong><span>{text}</span></div></li>)}</ul>
    {pro.error && <Notice tone="warning">{pro.error}</Notice>}
    {pro.active ? <div className="button-row">
      <span className="subtext">Key {pro.key}{pro.owner ? ' · owner key' : ` · checked ${date(pro.checkedAt)}`}</span>
      {!pro.owner && <Button variant="secondary" onClick={() => safely(action('refreshLicense', {}, 'License checked'))}>Check now</Button>}
      <Button variant="outline-danger" onClick={() => safely(action('deactivateLicense', {}, 'Pro removed from this computer'))}>Remove from this computer</Button>
    </div> : <>{!state.proConfig.onSale && <Notice tone="info">Deylan Pro is not on sale yet. If you have an owner key, enter it below.</Notice>}<form className="deylan-command-form" aria-label="License" onSubmit={e => { e.preventDefault(); safely(action('activateLicense', { key }, 'Deylan Pro is active').then(() => setKey(''))); }}>
      <Field label="License key" description={state.proConfig.onSale ? 'From your purchase email (or your owner key). It is stored encrypted on this computer.' : 'Your owner key. It is stored encrypted on this computer.'}>{id => <TextInput id={id} value={key} placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" onChange={e => setKey(e.target.value)}/>}</Field>
      <div className="button-row"><Button type="submit" disabled={key.trim().length < 16}>Activate</Button></div>
    </form></>}
  </>;
}
