import { forwardRef } from 'react';
import { Icon } from './Icon.jsx';
import { Tooltip } from './Tooltip.jsx';
import { dc } from '../theme/discord.js';

/** Scroll container with Discord's scroller classes. `discord`: class key(s) of the region's own scroller. */
export const ScrollArea = forwardRef(function ScrollArea({ variant = 'thin', className = '', discord, children, ...props }, ref) {
  const own = discord ? dc(...[].concat(discord)) + ' ' : '';
  return <div ref={ref} className={`${own}${dc(variant, 'scrollerBase')} deylan-scroll ${variant} ${className}`} {...props}>{children}</div>;
});

/**
 * Server-list item (Discord `listItem`): pill, blob container and the round
 * button. `circle` items are tools (Discord's circle icon buttons).
 */
export function RailItem({ label, detail, selected, unread, badge, badgeTone, icon, children, className = '', onClick, onContextMenu, region, circle }) {
  const button = circle ? dc('circleIconButton', selected && 'circleSelected') : dc('guildIcon', selected && 'guildSelected');
  return <div className={dc('listItem') + ' deylan-rail-item ' + (selected ? 'selected ' : '') + (unread ? 'unread' : '')} data-deylan-rail={region}>
    <div className={dc('pill') + ' pill'} aria-hidden="true"><span className={dc('pillItem')}/></div>
    <Tooltip text={label} detail={detail} side="right" delay={0} className={dc('blobContainer', selected && 'blobSelected')}>
      <button type="button" aria-label={label} aria-current={selected ? 'page' : undefined} className={button + ' deylan-rail-button ' + className} onClick={onClick} onContextMenu={onContextMenu}>
        {icon ? <Icon name={icon} size={24} className={circle ? dc('circleIcon') : undefined}/> : <span className={dc('childWrapper') + ' rail-child'}>{children}</span>}
        {badge !== undefined && badge !== null && <span className={dc('numberBadge') + ' rail-badge ' + (badgeTone || '')}>{badge}</span>}
      </button>
    </Tooltip>
  </div>;
}

/**
 * Channel-list row (Discord `containerDefault` › `wrapper` › `link`). `dm` rows
 * also carry Discord's direct-message classes, as on Discord's home screen.
 */
export function SidebarItem({ icon, label, detail, selected, unread, trailing, actions, onClick, onContextMenu, compact, ariaLabel, title, dm }) {
  return <div className={dc('channel', selected && 'channelSelected', dm && 'dmChannel')} role="presentation" onContextMenu={onContextMenu}>
    <div className={dc('channelWrapper', selected && 'channelModeSelected', unread && 'channelUnread', dm && 'dmInteractive', dm && selected && 'dmSelected') + ' deylan-sidebar-item ' + (selected ? 'selected ' : '') + (unread ? 'unread ' : '') + (compact ? 'compact' : '')}>
      <button type="button" className={dc('channelLink') + ' item-hit'} aria-label={ariaLabel} aria-current={selected ? 'page' : undefined} onClick={onClick} title={title}>
        {icon && <span className={dc('channelIconContainer') + ' item-icon'}>{typeof icon === 'string' ? <Icon name={icon} size={18} className={dc('channelIcon')}/> : icon}</span>}
        <span className={dc('channelName') + ' item-label'}><span>{label}</span>{detail && <small>{detail}</small>}</span>
      </button>
      {trailing && <span className={dc('channelChildren') + ' trailing'}>{trailing}</span>}
      {actions && <span className="item-actions">{actions}</span>}
    </div>
  </div>;
}

export function SettingsRow({ title, description, children, stacked, htmlFor }) {
  return <div className={'deylan-settings-row ' + (stacked ? 'stacked' : '')}>
    <div className="row-text">{htmlFor ? <label className="row-title" htmlFor={htmlFor}>{title}</label> : <div className="row-title">{title}</div>}{description && <div className="row-description">{description}</div>}</div>
    {children && <div className="row-control">{children}</div>}
  </div>;
}

/** Inline control that belongs to the composer toolbar. */
export function ComposerControl({ icon, children, pressed, tone, className = '', static: isStatic, ...props }) {
  const Tag = isStatic ? 'span' : 'button';
  return <Tag type={isStatic ? undefined : 'button'} aria-pressed={pressed === undefined ? undefined : Boolean(pressed)} className={'deylan-composer-control ' + (tone || '') + (isStatic ? ' static ' : ' ') + className} {...props}>
    {icon && <Icon name={icon} size={15}/>}{children}
  </Tag>;
}
