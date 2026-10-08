import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, Badge } from '../components/Display.jsx';
import { Button, IconButton } from '../components/Button.jsx';
import { ScrollArea } from '../components/Navigation.jsx';
import { Icon } from '../components/Icon.jsx';
import { useFloating } from '../components/floating.js';
import { useApp } from '../AppContext.js';
import { EFFORT_LABELS } from '../../core/models.mjs';
import { agentPresence } from '../lib/format.js';
import { dc, layerRoot } from '../theme/discord.js';
import { MemberAvatar } from './MemberAvatar.jsx';
import { openTeamDialog } from './TeamDialogs.jsx';

const ACCESS = { write: 'can edit', read: 'read only', none: 'no access' };

/** Right-hand member list (Discord `membersWrap`): the project's team, then this chat's run. */
export function MemberList({ chat, forced }) {
  const { state, project, running, navigate } = useApp();
  const [open, setOpen] = useState(null);
  const members = project?.members || [];
  const run = chat?.orchestration;
  const active = new Map((state.activeMembers || []).filter(a => a.projectId === project?.id).map(a => [a.memberId, a]));
  // A member busy in this chat's Dev Mode run shows that task's status.
  const runNode = id => run?.agents.find(a => a.memberId === id && !['Complete', 'Failed'].includes(a.status) && run.status !== 'Complete');
  const group = (label, count) => <h3 className={dc('membersGroup') + ' sidebar-category'}><span>{label} — {count}</span></h3>;
  const row = ({ key, avatar, name, color, detail, onClick, label }) => {
    const Tag = onClick ? 'button' : 'div';
    return <Tag key={key} type={onClick ? 'button' : undefined} aria-label={label} className={dc('member') + ' deylan-member'} onClick={onClick}>
      <span className={dc('memberLayout') + ' member-layout'}>
        <span className={dc('memberAvatar') + ' member-avatar'}>{avatar}</span>
        <span className={dc('memberContent') + ' member-text'}>
          <strong className={dc('memberNameAndDecorators')}><span className={dc('memberName')}><em className={dc('memberUsername')} style={color ? { color } : undefined}>{name}</em></span></strong>
          {detail && <small className={dc('memberSubText')}><span className={dc('memberActivity')}>{detail}</span></small>}
        </span>
      </span>
    </Tag>;
  };
  const memberRow = m => {
    const node = runNode(m.id); const doing = active.get(m.id);
    const status = node ? agentPresence(node.status) : doing ? 'working' : 'online';
    const detail = node ? `${node.status} · ${node.task}` : doing ? `Working on: ${doing.text}` : m.role;
    return row({ key: m.id, label: `${m.name}, ${m.role}`, avatar: <MemberAvatar member={m} size={32} status={status}/>, name: m.name, color: m.color, detail, onClick: e => setOpen({ member: m, anchor: e.currentTarget.getBoundingClientRect() }) });
  };
  const working = members.filter(m => runNode(m.id) || active.has(m.id));
  const roles = [...new Set(members.filter(m => !working.includes(m)).map(m => m.role))];
  const extras = run ? run.agents.filter(a => !a.memberId) : [];
  return <div className={dc('membersContainer') + ' deylan-member-list ' + (forced ? 'forced' : '')} data-deylan-region="member-list">
    <aside className={dc('membersWrap') + ' deylan-members-wrap'} aria-label="Members">
      <ScrollArea discord="members" className="deylan-members">
        {project && members.length > 0 && <>
          {working.length > 0 && <>{group('Working', working.length)}{working.map(memberRow)}</>}
          {roles.map(role => { const list = members.filter(m => m.role === role && !working.includes(m)); return <div key={role}>{group(role, list.length)}{list.map(memberRow)}</div>; })}
        </>}
        {extras.length > 0 && <>{group('This run', extras.length)}{extras.map(node => row({ key: node.id, avatar: <Avatar kind={node.id === 'director' ? 'director' : 'agent'} name={node.role} size={32} icon={node.id === 'director' ? 'crown' : undefined} status={agentPresence(node.status)}/>, name: node.role, detail: `${node.status} · ${node.model}`, onClick: () => navigate({ area: 'agents', chatId: chat.id }) }))}</>}
        {group('Assistant', 1)}
        {row({ key: 'deylan', avatar: <Avatar kind="deylan" name="Deylan" size={32} status={running && !working.length ? 'working' : 'online'}/>, name: 'Deylan', detail: `${chat?.model === 'AUTO' || !chat ? 'Auto' : chat.model.split(':').slice(1).join(':')}${chat?.effort && chat.effort !== 'default' ? ` · ${EFFORT_LABELS[chat.effort] || chat.effort}` : ''}` })}
        {project ? <div className="member-list-add">
          {!members.length && <p className="sidebar-hint">Build a team: give AI members names, roles and personalities, then talk to them with @Name or to everyone with @everyone.</p>}
          <Button size="sm" variant={members.length ? 'ghost' : 'primary'} icon="plus" onClick={() => openTeamDialog({ kind: 'add' })}>Add members</Button>
        </div> : <p className="sidebar-hint">Open a project to build a team of AI members for it.</p>}
        {state.running.some(id => id !== chat?.id) && <>{group('Working elsewhere', state.running.filter(id => id !== chat?.id).length)}
          {state.chats.filter(c => state.running.includes(c.id) && c.id !== chat?.id).map(c => row({ key: c.id, avatar: <Avatar kind="deylan" name={c.title} size={32} status="working"/>, name: c.title, detail: 'Running' }))}</>}
      </ScrollArea>
    </aside>
    {open && <MemberPopout member={members.find(m => m.id === open.member.id) || open.member} anchor={open.anchor} close={() => setOpen(null)}/>}
  </div>;
}

/** Discord's profile popout: banner, avatar, about, skills and actions. */
export function MemberPopout({ member, anchor, close }) {
  const { state, project, action, safely, navigate, setDraft, composer } = useApp();
  const ref = useRef(); const style = useFloating(true, anchor, ref, { side: 'left', align: 'start', offset: 12, key: member.id });
  // Removing asks in a layer on top of the profile, so the card stays in view and nothing hides behind it.
  const [confirming, setConfirming] = useState(false); const [removing, setRemoving] = useState(false);
  const confirmingRef = useRef(false); confirmingRef.current = confirming;
  useEffect(() => {
    const away = e => { if (!ref.current?.contains(e.target)) close(); };
    const escape = e => { if (e.key !== 'Escape') return; e.preventDefault(); if (confirmingRef.current) setConfirming(false); else close(); };
    document.addEventListener('pointerdown', away); window.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', escape); };
  }, []);
  useEffect(() => { if (confirming) ref.current?.querySelector('.popout-confirm [data-autofocus]')?.focus(); }, [confirming]);
  const skills = member.skills.map(id => state.skillLibrary.find(s => s.id === id)).filter(Boolean);
  const message = () => safely(action('memberChat', { projectId: project.id, memberId: member.id }).then(chat => { navigate({ chatId: chat.id }); close(); setTimeout(() => composer.current?.focus(), 0); }));
  const mention = () => { setDraft(d => `${d.trim() ? d.replace(/\s*$/, ' ') : ''}@${member.name} `); close(); setTimeout(() => composer.current?.focus(), 0); };
  const remove = () => { setRemoving(true); safely(action('removeMember', { projectId: project.id, id: member.id }, `${member.name} left the team`).then(close, () => setRemoving(false))); };
  const running = state.chats.filter(c => c.memberId === member.id && state.running.includes(c.id)).length;
  const linked = member.agentId && (state.agents || []).some(a => a.id === member.agentId);
  return createPortal(<section ref={ref} className="deylan-member-popout" style={{ ...style, '--banner': member.color }} role="dialog" aria-label={`${member.name}'s profile`}>
    <div className="banner"/>
    <div className="popout-avatar"><MemberAvatar member={member} size={80}/></div>
    <div className="popout-body">
      <h2>{member.name}</h2>
      <span className="role-pill"><i style={{ background: member.color }}/>{member.role}</span>
      {linked && <span className="from-library"><Icon name="users" size={12}/>From your agents · edits apply in every project</span>}
      {member.about && <div className="popout-section"><h3>Who they are</h3><p>{member.about}</p></div>}
      {skills.length > 0 && <div className="popout-section"><h3>Skills</h3><div className="chips">{skills.map(s => <button key={s.id} type="button" onClick={() => openTeamDialog({ kind: 'skill', id: s.id })}>{s.name}{s.locked && <Badge tone="accent">Pro · inactive</Badge>}</button>)}</div></div>}
      <div className="popout-section"><h3>Permissions</h3><p>Files {ACCESS[member.access.files]} · Studio {ACCESS[member.access.roblox]} · Blender {ACCESS[member.access.blender]}{member.access.commands ? ' · commands' : ''}{member.access.images ? ' · images' : ''}{member.access.web ? ' · web' : ''}{member.access.desktop ? ' · desktop' : ''}</p></div>
      <div className="popout-section"><h3>Model</h3><p>{member.model === 'AUTO' ? 'Auto' : member.model.split(':').slice(1).join(':')}</p></div>
      <div className="popout-actions">
        <Button size="sm" icon="chat" onClick={message}>Message</Button>
        <Button size="sm" variant="secondary" onClick={mention}>@Mention</Button>
        {!linked && <IconButton icon="download" size="sm" label={`Save ${member.name} to my agents`} onClick={() => safely(action('saveMemberAsAgent', { projectId: project.id, memberId: member.id }, `${member.name} saved to your agents`))}/>}
        <IconButton icon="edit" size="sm" label={`Edit ${member.name}`} onClick={() => { close(); openTeamDialog({ kind: 'edit', member }); }}/>
        <IconButton icon="trash" size="sm" danger label={`Remove ${member.name}`} onClick={() => setConfirming(true)}/>
      </div>
    </div>
    {confirming && <div className="popout-confirm" role="alertdialog" aria-modal="true" aria-label={`Remove ${member.name}?`}>
      <div className={dc('modal') + ' popout-confirm-card'}>
        <MemberAvatar member={member} size={48}/>
        <h3>Remove {member.name}?</h3>
        <p>{member.name} leaves the {project?.name ? `${project.name} ` : ''}team. Their chats, history and task cards stay; cards assigned to them become unassigned.</p>
        {running > 0 && <p className="warning">{member.name} is working right now. The current task finishes first.</p>}
        <div className="button-row">
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={removing}>Cancel</Button>
          <Button size="sm" variant="danger" data-autofocus busy={removing} onClick={remove}>Remove {member.name}</Button>
        </div>
      </div>
    </div>}
  </section>, layerRoot());
}
