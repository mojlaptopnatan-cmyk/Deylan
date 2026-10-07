import { Icon, Mark } from './Icon.jsx';
import { hue, initials } from '../lib/format.js';
import { dc } from '../theme/discord.js';

export function Badge({ tone = 'neutral', children, title }) {
  return <span className={'deylan-badge ' + tone} title={title}>{children}</span>;
}

export function Progress({ value, max = 100, tone, label }) {
  const percent = max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div className={'deylan-progress ' + (tone || '')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
    <span ref={el => { if (el) el.style.width = `${percent}%`; }}/>
  </div>;
}

export function Notice({ tone = 'info', icon, children, role }) {
  return <div className={'deylan-notice ' + tone} role={role}><Icon name={icon || (tone === 'danger' || tone === 'warning' ? 'warning' : tone === 'success' ? 'check' : 'info')} size={18}/><div>{children}</div></div>;
}

export function EmptyState({ icon = 'spark', title, children, action }) {
  return <div className="deylan-empty"><div className="glyph"><Icon name={icon} size={28}/></div>{title && <h3>{title}</h3>}{children && <p>{children}</p>}{action}</div>;
}

export function Presence({ status = 'idle', label }) {
  return <span className={'presence ' + status} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}/>;
}

/**
 * Circular avatar. `kind`: deylan (app mark), director, agent, user, project.
 * Generated avatars take a stable hue from `name`.
 */
export function Avatar({ kind = 'agent', name = '', size = 40, status, icon, className = '' }) {
  const style = el => { if (!el) return; if (size) el.style.setProperty('--size', `${size}px`); if (kind !== 'deylan') el.style.setProperty('--avatar-bg', kind === 'director' ? 'var(--brand-experiment)' : kind === 'user' ? 'var(--status-online)' : `hsl(${hue(name)} 45% 42%)`); };
  return <span ref={style} className={(className ? className + ' ' : '') + dc('avatar') + ' deylan-avatar ' + kind} aria-hidden="true">
    {kind === 'deylan' ? <Mark/> : icon ? <Icon name={icon} size={Math.round((size || 40) * 0.5)}/> : initials(name)}
    {status && <Presence status={status}/>}
  </span>;
}
