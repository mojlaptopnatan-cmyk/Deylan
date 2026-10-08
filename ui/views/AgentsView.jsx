import { dc } from '../theme/discord.js';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Badge, EmptyState, Progress } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { AgentRow, RunActivity } from '../chat/Messages.jsx';
import { useApp } from '../AppContext.js';
import { agentPresence, timestamp } from '../lib/format.js';

/** Dev Mode runs: the Director and its specialists for one chat at a time. */
export function AgentsView() {
  const { state, nav, openChat, createChat, safely, action } = useApp();
  const runs = state.chats.filter(c => c.orchestration).sort((a, b) => (b.orchestration.startedAt || 0) - (a.orchestration.startedAt || 0));
  const chat = runs.find(c => c.id === nav.runChatId) || runs[0];
  const header = <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name="bot" size={22}/><h1>{chat ? chat.title : 'Agents'}</h1><span className="divider" aria-hidden="true"/><span className="topic">Director and specialist agents in Auto Mode</span></header>;
  if (!chat) return <section className={dc('chat') + ' deylan-chat-view'} aria-label="Agents">{header}<EmptyState icon="bot" title="No Dev Mode runs yet" action={<Button icon="spark" onClick={() => safely(createChat({ team: true }))}>Start a Dev Mode chat</Button>}>Dev Mode lets a Director plan the task, pick models and reasoning effort, assign specialists, review their work and integrate the result.</EmptyState></section>;
  const run = chat.orchestration; const running = state.running.includes(chat.id);
  const director = run.agents.find(a => a.id === 'director'); const specialists = run.agents.filter(a => a.id !== 'director');
  return <section className={dc('chat') + ' deylan-chat-view'} aria-label="Agents">
    {header}
    <ScrollArea variant="auto" className="deylan-page" data-deylan-region="page">
      <div className="page-inner">
        <h2>{run.goal || (run.finishedAt ? run.status === 'Stopped' ? 'Run stopped' : 'Planning incomplete' : 'Planning…')}</h2>
        <div className="button-row"><Badge tone={run.complete ? 'success' : agentPresence(run.status) === 'failed' ? 'danger' : 'accent'}>{run.status}</Badge><span className="subtext">Started {timestamp(run.startedAt)}</span></div>
        <dl className="page-stats">
          <div><dt>Model calls</dt><dd>{run.calls} / {run.maxCalls}</dd></div>
          <div><dt>Specialists</dt><dd>{specialists.filter(a => a.status === 'Complete').length} / {specialists.length} complete</dd></div>
          <div><dt>Revisions</dt><dd>up to {run.maxRevisions} each</dd></div>
        </dl>
        <Progress value={run.calls} max={run.maxCalls} label="Model calls used" tone={run.complete ? 'success' : undefined}/>
        <div className="button-row page-actions"><Button variant="secondary" icon="chat" onClick={() => openChat(chat)}>Open chat</Button>{running && <Button variant="danger" icon="stop" onClick={() => safely(action('stop', { chatId: chat.id }))}>Stop run</Button>}</div>
        <RunActivity run={run} open/>
        {run.architecture && <div className="page-section"><h3>Shared architecture</h3><p className="subtext">{run.architecture}</p></div>}
        {run.criteria?.length > 0 && <div className="page-section"><h3>Completion criteria</h3><ul className="criteria">{run.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
        <div className="page-section"><h3>Director</h3>{director && <AgentRow node={director} run={run} open/>}</div>
        <div className="page-section"><h3>Specialists — {specialists.length}</h3>{specialists.map(node => <AgentRow key={node.id} node={node} run={run}/>)}{!specialists.length && <p className="subtext">The Director has not assigned specialists yet.</p>}</div>
      </div>
    </ScrollArea>
  </section>;
}
