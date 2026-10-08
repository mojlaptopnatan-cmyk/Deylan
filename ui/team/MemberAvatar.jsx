import { Presence } from '../components/Display.jsx';
import { dc } from '../theme/discord.js';

const initials = name => String(name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

/** A member's avatar: their colour with their emoji (or initials), like a Discord profile picture. */
export function MemberAvatar({ member, size = 32, status, className = '' }) {
  const style = el => { if (!el) return; el.style.setProperty('--size', `${size}px`); el.style.setProperty('--avatar-bg', member?.color || '#5865f2'); };
  return <span ref={style} className={(className ? className + ' ' : '') + dc('avatar') + ' deylan-avatar member'} aria-hidden="true">
    <span className="member-glyph" style={{ fontSize: Math.round(size * (member?.icon ? 0.52 : 0.4)) }}>{member?.icon || initials(member?.name)}</span>
    {status && <Presence status={status}/>}
  </span>;
}
