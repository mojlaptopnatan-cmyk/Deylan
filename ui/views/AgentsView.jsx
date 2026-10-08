import { dc } from '../theme/discord.js';
import { Icon } from '../components/Icon.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { EmptyState } from '../components/Display.jsx';
import { Button } from '../components/Button.jsx';
import { DevRun } from '../chat/DevRun.jsx';
import { NativeSelect } from '../components/Controls.jsx';
import { useApp } from '../AppContext.js';
import { timestamp } from '../lib/format.js';

/** Dev Mode runs: the Director and its specialists for one chat at a time. */
export function AgentsView() {
  const { state, nav, navigate, openChat, createChat, safely } = useApp();
  const runs = state.chats.filter(c => c.orchestration).sort((a, b) => (b.orchestration.startedAt || 0) - (a.orchestration.startedAt || 0));
  const chat = runs.find(c => c.id === nav.runChatId) || runs[0];
  const header = <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name="bot" size={22}/><h1>{chat ? chat.title : 'Agents'}</h1><span className="divider" aria-hidden="true"/><span className="topic">Director and specialist agents in Auto Mode</span></header>;
  if (!chat) return <section className={dc('chat') + ' deylan-chat-view'} aria-label="Agents">{header}<EmptyState icon="bot" title="No Dev Mode runs yet" action={<Button icon="spark" onClick={() => safely(createChat({ team: true }))}>Start a Dev Mode chat</Button>}>Dev Mode lets a Director plan the task, pick models and reasoning effort, assign specialists, review their work and integrate the result.</EmptyState></section>;
  const all = [chat.orchestration, ...[...(chat.runs || [])].reverse()];
  const run = all.find(r => r.id === nav.runId) || all[0];
  return <section className={dc('chat') + ' deylan-chat-view'} aria-label="Agents">
    {header}
    <ScrollArea variant="auto" className="deylan-page" data-deylan-region="page">
      <div className="page-inner dev-page">
        <div className="button-row page-actions">
          <Button icon="hash" onClick={() => navigate({ area: 'devteam', chatId: chat.id, projectId: chat.projectId || undefined, runId: run.id === chat.orchestration.id ? null : run.id })}>Open #dev-team channel</Button>
          <Button variant="secondary" icon="chat" onClick={() => openChat(chat)}>Open chat</Button>
          {all.length > 1 && <label className="dev-run-picker">Run <NativeSelect aria-label="Run" value={run.id} onChange={e => navigate({ runId: e.target.value })}>{all.map((r, i) => <option key={r.id} value={r.id}>{i === 0 ? 'Latest' : timestamp(r.startedAt)} · {r.status} · {(r.goal || 'Dev Mode').slice(0, 60)}</option>)}</NativeSelect></label>}
        </div>
        <DevRun key={run.id} run={run} chat={chat} full/>
      </div>
    </ScrollArea>
  </section>;
}
