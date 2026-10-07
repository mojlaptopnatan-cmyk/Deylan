import { forwardRef } from 'react';
import { Icon } from './Icon.jsx';
import { Tooltip } from './Tooltip.jsx';

export const ScrollArea = forwardRef(function ScrollArea({ variant = 'thin', className = '', children, ...props }, ref) {
  return <div ref={ref} className={`deylan-scroll ${variant} ${className}`} {...props}>{children}</div>;
});

/** Discord server-bar style rail button with pill indicator and tooltip. */
export function RailItem({ label, detail, selected, unread, badge, badgeTone, icon, children, className = '', onClick, onContextMenu, region }) {
  return <div className={'deylan-rail-item ' + (selected ? 'selected ' : '') + (unread ? 'unread' : '')} data-deylan-rail={region}>
    <span className="pill" aria-hidden="true"/>
    <Tooltip text={label} detail={detail} side="right" delay={0}>
      <button type="button" aria-label={label} aria-current={selected ? 'page' : undefined} className={'deylan-rail-button ' + className} onClick={onClick} onContextMenu={onContextMenu}>
        {icon ? <Icon name={icon} size={24}/> : children}
        {badge !== undefined && badge !== null && <span className={'rail-badge ' + (badgeTone || '')}>{badge}</span>}
      </button>
    </Tooltip>
  </div>;
}

/** Channel-list style row. */
export function SidebarItem({ icon, label, detail, selected, unread, trailing, actions, onClick, onContextMenu, compact, ariaLabel, title }) {
  return <div className={'deylan-sidebar-item ' + (selected ? 'selected ' : '') + (unread ? 'unread ' : '') + (compact ? 'compact' : '')} role="presentation" onContextMenu={onContextMenu}>
    <button type="button" className="item-hit" aria-label={ariaLabel} aria-current={selected ? 'page' : undefined} onClick={onClick} title={title}>
      {icon && (typeof icon === 'string' ? <Icon name={icon} size={18}/> : icon)}
      <span className="item-label"><span>{label}</span>{detail && <small>{detail}</small>}</span>
    </button>
    {trailing && <span className="trailing">{trailing}</span>}
    {actions && <span className="item-actions">{actions}</span>}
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
