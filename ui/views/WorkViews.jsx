import { dc } from '../theme/discord.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, IconButton } from '../components/Button.jsx';
import { Badge, EmptyState, Notice } from '../components/Display.jsx';
import { NativeSelect, Switch, TextArea, TextInput } from '../components/Controls.jsx';
import { Icon } from '../components/Icon.jsx';
import { useConfirm } from '../components/Modal.jsx';
import { useApp } from '../AppContext.js';
import { api } from '../lib/api.js';
import { Blocks, parseBlocks } from '../lib/markdown.jsx';
import { timestamp } from '../lib/format.js';
import { MemberAvatar } from '../team/MemberAvatar.jsx';

const COLUMNS = [['todo', 'To do'], ['doing', 'Doing'], ['review', 'Review'], ['done', 'Done']];
const KIND = { created: ['Created', 'success'], edited: ['Edited', 'info'], deleted: ['Deleted', 'danger'], move: ['Moved', 'neutral'] };
const day = at => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

/** Reloads a list whenever the service says the board or reviews changed. */
function useWork(load, deps) {
  const [data, setData] = useState(null);
  const reload = useCallback(() => load().then(setData, () => {}), deps);
  useEffect(() => { reload(); const on = () => reload(); window.addEventListener('deylan-work', on); return () => window.removeEventListener('deylan-work', on); }, [reload]);
  return [data, reload];
}

function Header({ icon, title, topic, children }) {
  return <header className={dc('chatTitle') + ' deylan-chat-header'} data-deylan-region="header"><Icon name={icon} size={22}/><h1>{title}</h1>{topic && <span className="topic">{topic}</span>}<div className="script-actions">{children}</div></header>;
}

const memberOf = (project, id) => (project.members || []).find(m => m.id === id) || null;

/* ---------- #tasks ---------- */

export function TasksView() {
  const { project, state, navigate, safely, action, toast } = useApp(); const confirm = useConfirm();
  const [title, setTitle] = useState(''); const [assignee, setAssignee] = useState(''); const [report, setReport] = useState(null);
  const [dragging, setDragging] = useState(null); const [editing, setEditing] = useState(null);
  if (!project) return null;
  const tasks = project.tasks || []; const members = project.members || [];
  const update = (id, fields, done) => safely(action('updateTask', { projectId: project.id, id, ...fields }, done));
  const add = e => { e.preventDefault(); if (!title.trim()) return; safely(action('addTask', { projectId: project.id, title, assigneeId: assignee || null }).then(() => setTitle(''))); };
  const working = tasks.filter(t => t.status === 'doing' && state.running.includes(t.chatId)).length;
  return <section className={dc('chat') + ' deylan-chat-view deylan-work-view'} aria-label="Task board">
    <Header icon="hash" title="tasks" topic="Cards for your team. Members pick them up, work in their own chat and move them to Review.">
      {project.boardRunning ? <Button size="sm" variant="secondary" icon="stop" onClick={() => safely(action('stopBoard', { projectId: project.id }, 'The board stops after the current cards'))}>Stop the board</Button>
        : <Button size="sm" icon="bolt" disabled={!tasks.some(t => t.status === 'todo' && t.assigneeId)} onClick={() => safely(action('runBoard', { projectId: project.id }).then(r => toast(r.started ? `${r.started} member${r.started === 1 ? '' : 's'} started working` : 'Nobody has a card to pick up', { tone: r.started ? 'success' : 'info' })))}>Run the board</Button>}
      <Button size="sm" variant="secondary" icon="users" onClick={() => safely(api.call('standup', { projectId: project.id }).then(r => setReport(r.text)))}>Stand-up</Button>
    </Header>
    <div className="work-scroll">
      {working > 0 && <Notice tone="info">{working} card{working === 1 ? ' is' : 's are'} being worked on. Approvals still pop up as usual.</Notice>}
      {report && <div className={dc('settingsCard') + ' standup-report'} role="region" aria-label="Stand-up report"><div className="standup-head"><strong>Stand-up</strong><IconButton icon="close" size="sm" label="Close stand-up" onClick={() => setReport(null)}/></div><Blocks blocks={parseBlocks(report)}/></div>}
      <form className="task-add" aria-label="Add a card" onSubmit={add}>
        <TextInput aria-label="Card title" placeholder="Add a card, e.g. “Make the shop GUI work on phones”" value={title} onChange={e => setTitle(e.target.value)} maxLength={200}/>
        <NativeSelect aria-label="Assign to" value={assignee} onChange={e => setAssignee(e.target.value)}><option value="">Unassigned</option>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</NativeSelect>
        <Button type="submit" icon="plus" disabled={!title.trim()}>Add card</Button>
      </form>
      {!members.length && <Notice tone="info">Add members to the project so cards can be assigned and worked on.</Notice>}
      <div className="task-columns">
        {COLUMNS.map(([status, label]) => { const cards = tasks.filter(t => t.status === status); return <section key={status} className={'task-column' + (dragging ? ' droppable' : '')} aria-label={label}
          onDragOver={e => { if (dragging) e.preventDefault(); }} onDrop={e => { e.preventDefault(); if (dragging) update(dragging, { status }); setDragging(null); }}>
          <h2>{label}<span className="count">{cards.length}</span></h2>
          {cards.map(task => { const member = memberOf(project, task.assigneeId); const live = state.running.includes(task.chatId); return <article key={task.id} className={dc('settingsCard') + ' task-card' + (live ? ' live' : '')} draggable onDragStart={() => setDragging(task.id)} onDragEnd={() => setDragging(null)} aria-label={task.title}>
            {editing === task.id ? <TaskEditor task={task} members={members} close={() => setEditing(null)} save={fields => update(task.id, fields, 'Card saved')}/> : <>
              <div className="task-title">{task.title}</div>
              {task.notes && <p className="task-notes">{task.notes}</p>}
              <div className="task-meta">
                {member ? <span className="task-assignee"><MemberAvatar member={member} size={18}/>{member.name}</span> : <span className="subtext">Unassigned</span>}
                {live && <Badge tone="info">Working</Badge>}
                {task.createdBy && task.createdBy !== 'You' && <span className="subtext">by {task.createdBy}</span>}
              </div>
              <div className="task-actions">
                {member && status === 'todo' && <Button size="sm" onClick={() => safely(action('runTask', { projectId: project.id, id: task.id }).then(r => navigate({ area: 'project', projectId: project.id, chatId: r.chatId })))}>Start</Button>}
                {task.chatId && <Button size="sm" variant="ghost" onClick={() => navigate({ area: 'project', projectId: project.id, chatId: task.chatId })}>Open chat</Button>}
                {status === 'review' && <Button size="sm" variant="secondary" icon="check" onClick={() => update(task.id, { status: 'done' }, 'Done')}>Done</Button>}
                <NativeSelect aria-label={`Column for ${task.title}`} value={status} onChange={e => update(task.id, { status: e.target.value })}>{COLUMNS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect>
                <IconButton icon="edit" size="sm" label={`Edit ${task.title}`} onClick={() => setEditing(task.id)}/>
                <IconButton icon="trash" size="sm" label={`Delete ${task.title}`} onClick={async () => { if (await confirm({ title: 'Delete this card?', body: task.title, confirmLabel: 'Delete', danger: true })) safely(action('removeTask', { projectId: project.id, id: task.id })); }}/>
              </div>
            </>}
          </article>; })}
          {!cards.length && <p className="task-empty">{status === 'todo' ? 'Nothing to do yet.' : status === 'review' ? 'Finished cards wait here for you.' : '—'}</p>}
        </section>; })}
      </div>
    </div>
  </section>;
}

function TaskEditor({ task, members, close, save }) {
  const [title, setTitle] = useState(task.title); const [notes, setNotes] = useState(task.notes || ''); const [assigneeId, setAssigneeId] = useState(task.assigneeId || '');
  return <form className="task-editor" aria-label="Edit card" onSubmit={e => { e.preventDefault(); save({ title, notes, assigneeId: assigneeId || null }); close(); }}>
    <TextInput aria-label="Title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200}/>
    <TextArea aria-label="Notes" rows={4} value={notes} placeholder="Details, acceptance checks…" onChange={e => setNotes(e.target.value)} maxLength={4000}/>
    <NativeSelect aria-label="Assignee" value={assigneeId} onChange={e => setAssigneeId(e.target.value)}><option value="">Unassigned</option>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</NativeSelect>
    <div className="button-row"><Button size="sm" type="submit" disabled={!title.trim()}>Save</Button><Button size="sm" variant="ghost" onClick={close}>Cancel</Button></div>
  </form>;
}

/* ---------- History ---------- */

async function revert(params, { action, confirm, toast }) {
  let result = await action('revertHistory', params);
  if (result.needsConfirm) {
    if (!await confirm({ title: 'Revert anyway?', body: `${result.message} ${result.undone ? `${result.undone} change${result.undone === 1 ? ' was' : 's were'} already reverted.` : ''} The current text is kept as a recovery copy.`, confirmLabel: 'Revert anyway', danger: true })) return;
    result = await action('revertHistory', { ...params, force: true });
  }
  toast(result.undone ? `Reverted ${result.undone} change${result.undone === 1 ? '' : 's'}` : 'Nothing left to revert', { tone: 'success' });
}

export function HistoryView() {
  const { project, navigate, safely, action, toast } = useApp(); const confirm = useConfirm();
  const [who, setWho] = useState('all'); const [query, setQuery] = useState('');
  const [data, reload] = useWork(() => api.call('projectHistory', { projectId: project.id, limit: 1000 }), [project?.id]);
  const entries = useMemo(() => (data?.entries || []).filter(e => (who === 'all' || (who === 'deylan' ? !e.memberId : e.memberId === who)) && (!query || e.path.toLowerCase().includes(query.toLowerCase()))), [data, who, query]);
  if (!project) return null;
  const run = params => safely(revert({ projectId: project.id, ...params }, { action, confirm, toast }).then(reload));
  const member = who !== 'all' && who !== 'deylan' ? memberOf(project, who) : null;
  let lastDay = null;
  return <section className={dc('chat') + ' deylan-chat-view deylan-work-view'} aria-label="History">
    <Header icon="clock" title="history" topic="Every file change Deylan and your members made. Revert one, everything by a member, or go back to a point in time."/>
    <div className="history-filters">
      <NativeSelect aria-label="Changes by" value={who} onChange={e => setWho(e.target.value)}><option value="all">Everyone</option><option value="deylan">Deylan</option>{(project.members || []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</NativeSelect>
      <TextInput aria-label="Filter by file" placeholder="Filter by file" value={query} onChange={e => setQuery(e.target.value)}/>
      {member && <Button size="sm" variant="outline-danger" disabled={!entries.some(e => !e.undoneAt)} onClick={async () => { if (await confirm({ title: `Revert everything ${member.name} changed?`, body: `${entries.filter(e => !e.undoneAt).length} change(s), newest first. Later edits are checked before anything is overwritten.`, confirmLabel: 'Revert all', danger: true })) run({ memberId: member.id }); }}>Revert everything by {member.name}</Button>}
    </div>
    <div className="work-scroll" role="list" aria-label="Changes">
      {!data ? <p className="subtext">Loading…</p> : !entries.length ? <EmptyState icon="clock" title="No changes yet">File changes made in chats show up here, newest first.</EmptyState> : entries.map(e => {
        const header = day(e.at) !== lastDay ? (lastDay = day(e.at)) : null; const m = memberOf(project, e.memberId); const [kind, tone] = KIND[e.kind] || [e.kind, 'neutral'];
        return <div key={e.id} role="listitem">
          {header && <h3 className="history-day">{header}</h3>}
          <div className={'history-row' + (e.undoneAt ? ' undone' : '')}>
            {m ? <MemberAvatar member={m} size={28}/> : <span className="history-icon"><Icon name="spark" size={16}/></span>}
            <div className="history-main">
              <div><strong>{m?.name || e.actor || 'Deylan'}</strong> <Badge tone={tone}>{kind}</Badge> <span className="mono">{e.fromPath ? `${e.fromPath} → ${e.path}` : e.path}</span>{e.review && <Badge tone="subtle">Reviewed</Badge>}{e.undoneAt && <Badge tone="subtle">Reverted</Badge>}</div>
              <div className="subtext"><button type="button" className="link-button" onClick={() => navigate({ area: 'project', projectId: project.id, chatId: e.chatId })}>{e.chatTitle}</button> · {timestamp(e.at)}</div>
            </div>
            {!e.undoneAt && <div className="history-actions">
              <Button size="sm" variant="secondary" onClick={() => run({ ids: [e.id] })}>Revert</Button>
              <Button size="sm" variant="ghost" onClick={async () => { const count = (data.entries || []).filter(x => !x.undoneAt && x.at >= e.at).length; if (await confirm({ title: 'Go back to before this change?', body: `Reverts this and every later change in the project (${count}), newest first.`, confirmLabel: 'Go back', danger: true })) run({ since: e.at }); }}>Restore to before</Button>
            </div>}
          </div>
        </div>;
      })}
    </div>
  </section>;
}

/* ---------- Reviews ---------- */

export function ReviewGateSettings({ project }) {
  const { safely, action } = useApp(); const gate = project.reviewGate || { enabled: false, reviewers: [] };
  const set = next => safely(action('setReviewGate', { projectId: project.id, gate: { ...gate, ...next } }));
  return <div className={dc('settingsCard') + ' review-gate-settings'}>
    <div className="review-gate-row"><div><strong>Hold AI changes for review</strong><p className="subtext">Off: changes are written right away (and can be undone). On: file changes wait here until you apply them.</p></div><Switch label="Hold AI changes for review" checked={gate.enabled} onChange={enabled => set({ enabled })}/></div>
    {gate.enabled && (project.members || []).length > 0 && <fieldset className="reviewers"><legend>Reviewer members comment on each change set</legend>
      {(project.members || []).map(m => <label key={m.id} className="reviewer"><input type="checkbox" checked={gate.reviewers.includes(m.id)} onChange={e => set({ reviewers: e.target.checked ? [...gate.reviewers, m.id] : gate.reviewers.filter(id => id !== m.id) })}/><MemberAvatar member={m} size={20}/>{m.name}</label>)}
    </fieldset>}
  </div>;
}

export function ReviewsView() {
  const { project, navigate, safely, action, toast } = useApp(); const confirm = useConfirm();
  const [reviews, reload] = useWork(() => api.call('listReviews', { projectId: project.id }), [project?.id, project?.openReviews]);
  if (!project) return null;
  const open = (reviews || []).filter(r => r.status === 'open'); const closed = (reviews || []).filter(r => r.status !== 'open');
  const apply = async r => {
    let result = await action('applyReview', { projectId: project.id, id: r.id });
    if (result.needsConfirm) { if (!await confirm({ title: 'Apply anyway?', body: result.message, confirmLabel: 'Apply anyway', danger: true })) return; result = await action('applyReview', { projectId: project.id, id: r.id, force: true }); }
    toast(`Applied ${r.files.length} file${r.files.length === 1 ? '' : 's'}`, { tone: 'success' }); reload();
  };
  return <section className={dc('chat') + ' deylan-chat-view deylan-work-view'} aria-label="Reviews">
    <Header icon="shieldCheck" title="reviews" topic="See what the AI wants to change before it lands in your game."/>
    <div className="work-scroll">
      <ReviewGateSettings project={project}/>
      {!reviews ? <p className="subtext">Loading…</p> : !open.length && <EmptyState icon="shieldCheck" title="Nothing waiting">{project.reviewGate?.enabled ? 'When a chat changes files, the changes wait here.' : 'Turn on the review gate to see changes before they are written.'}</EmptyState>}
      {open.map(r => <article key={r.id} className={dc('settingsCard') + ' review-card'} aria-label={`Review ${r.title}`}>
        <header><Icon name="branch" size={18}/><strong>{r.title}</strong><Badge tone="warning">Waiting</Badge><span className="subtext">{r.files.length} file{r.files.length === 1 ? '' : 's'} · {timestamp(r.updatedAt)}</span>
          <button type="button" className="link-button" onClick={() => navigate({ area: 'project', projectId: project.id, chatId: r.chatId })}>Open chat</button></header>
        {r.files.map(f => <details key={f.path} className="review-file" open={r.files.length <= 3}>
          <summary><Badge tone={KIND[f.kind][1]}>{KIND[f.kind][0]}</Badge><span className="mono">{f.path}</span>{f.actor && <span className="subtext">by {f.actor}</span>}</summary>
          <pre className="diff" aria-label={`Changes to ${f.path}`}>{f.diff.map((line, i) => <span key={i} className={line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : ''}>{line}{'\n'}</span>)}</pre>
        </details>)}
        <Comments project={project} review={r} reload={reload}/>
        <div className="button-row">
          <Button icon="check" onClick={() => safely(apply(r))}>Apply changes</Button>
          <Button variant="outline-danger" onClick={async () => { if (await confirm({ title: 'Reject these changes?', body: 'Nothing is written. The chat is told they were rejected.', confirmLabel: 'Reject', danger: true })) safely(action('rejectReview', { projectId: project.id, id: r.id }).then(reload)); }}>Reject</Button>
          {project.reviewGate?.reviewers?.length > 0 && <Button variant="ghost" onClick={() => safely(action('askReviewers', { projectId: project.id, id: r.id }).then(reload))}>Ask reviewers again</Button>}
        </div>
      </article>)}
      {closed.length > 0 && <><h3 className="history-day">Earlier</h3>{closed.map(r => <div key={r.id} className="history-row"><Icon name="branch" size={16}/><div className="history-main"><div><strong>{r.title}</strong> <Badge tone={r.status === 'applied' ? 'success' : 'subtle'}>{r.status === 'applied' ? 'Applied' : 'Rejected'}</Badge></div><div className="subtext">{r.files.length} file(s) · {timestamp(r.closedAt)}</div></div></div>)}</>}
    </div>
  </section>;
}

function Comments({ project, review, reload }) {
  const { safely, action } = useApp(); const [text, setText] = useState('');
  return <div className="review-comments" aria-label="Comments">
    {review.comments.map(c => { const m = memberOf(project, c.memberId); return <div key={c.id} className={'review-comment' + (c.failed ? ' failed' : '')}>
      {m ? <MemberAvatar member={m} size={24}/> : <span className="history-icon"><Icon name="chat" size={14}/></span>}
      <div><strong>{c.name}</strong> <span className="subtext">{timestamp(c.at)}</span><Blocks blocks={parseBlocks(c.text)}/></div>
    </div>; })}
    <form className="task-add" onSubmit={e => { e.preventDefault(); if (text.trim()) safely(action('commentReview', { projectId: project.id, id: review.id, text }).then(() => { setText(''); reload(); })); }}>
      <TextInput aria-label="Comment" placeholder="Leave a note on these changes" value={text} onChange={e => setText(e.target.value)} maxLength={4000}/>
      <Button size="sm" type="submit" variant="secondary" disabled={!text.trim()}>Comment</Button>
    </form>
  </div>;
}
