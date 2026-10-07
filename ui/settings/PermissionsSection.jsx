import { useState } from 'react';
import { Button } from '../components/Button.jsx';
import { Notice } from '../components/Display.jsx';
import { NativeSelect, Switch, Tabs } from '../components/Controls.jsx';
import { SettingsRow } from '../components/Navigation.jsx';
import { useApp } from '../AppContext.js';

export function PermissionsSection() {
  const { state, project, action } = useApp();
  const [scope, setScope] = useState('global'); const [policies, setPolicies] = useState(state.settings.policies);
  function choose(value) { setScope(value); setPolicies(value === 'project' ? project.policies : state.settings.policies); }
  return <>
    <SettingsRow title="Approve everything" description="Automatically approve every Deylan action this session, including commands, installs, deletion, desktop control and MCP tools. Saved Deny rules are overridden while it is on. It turns off when Deylan restarts.">
      <Switch label="Approve everything this session" checked={Boolean(state.autoApprove)} onChange={enabled => action('setAutoApprove', { enabled }).catch(() => {})}/>
    </SettingsRow>
    {state.autoApprove && <Notice tone="warning">Approve everything is ON. All categories, including Deny rules, are approved automatically this session.</Notice>}
    <div className="settings-section-title">Rules</div>
    <p className="subtext">These rules apply before every action.</p>
    {project && <Tabs label="Rule scope" value={scope} onChange={choose} items={[{ value: 'global', label: 'Global rules' }, { value: 'project', label: project.name }]}/>}
    <div className="policy-list">{Object.entries(state.categories).map(([category, title]) => <SettingsRow key={category} title={title} description={state.alwaysAsk.includes(category) ? 'Always asks — cannot be allowed permanently.' : undefined}>
      <div className="policy-row"><NativeSelect aria-label={title} value={policies[category] || 'ask'} onChange={e => setPolicies(p => ({ ...p, [category]: e.target.value }))}><option value="ask">Ask every time</option>{!state.alwaysAsk.includes(category) && <option value="allow">Allow {scope === 'project' ? 'for this project' : 'globally'}</option>}<option value="deny">Deny</option></NativeSelect></div>
    </SettingsRow>)}</div>
    <div className="button-row"><Button onClick={() => action(scope === 'project' ? 'updateProject' : 'updateSettings', { ...(scope === 'project' ? { id: project.id } : {}), policies }, 'Permissions saved').catch(() => {})}>Save permissions</Button></div>
  </>;
}
