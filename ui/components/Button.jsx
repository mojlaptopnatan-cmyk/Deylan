import { Icon } from './Icon.jsx';
import { Tooltip } from './Tooltip.jsx';
import { dc } from '../theme/discord.js';

const LOOKS = { primary: 'buttonPrimary', secondary: 'buttonSecondary', danger: 'buttonDanger', 'outline-danger': 'buttonOutlineDanger', success: 'buttonPrimary', ghost: 'buttonGhost', link: 'buttonLink' };

export function Button({ variant = 'primary', size, full, busy, icon, children, className = '', type = 'button', ...props }) {
  const discord = dc('button', LOOKS[variant] || 'buttonPrimary', size === 'sm' ? 'buttonSmall' : 'buttonMedium', full ? 'buttonFullWidth' : 'buttonGrow');
  return <button type={type} className={[discord, 'deylan-button', variant, size && `size-${size}`, full && 'full', className].filter(Boolean).join(' ')} {...props} disabled={props.disabled || busy}>
    {busy ? <span className="spinner" aria-hidden="true"/> : icon && <Icon name={icon} size={16}/>}{children}
  </button>;
}

/** Icon-only button. `label` is both the accessible name and the tooltip. */
export function IconButton({ icon, label, tooltip = true, side = 'top', size, iconSize, className = '', active, danger, ...props }) {
  const button = <button type="button" aria-label={label} className={['deylan-icon-button', size && `size-${size}`, active && 'active', danger && 'danger', className].filter(Boolean).join(' ')} {...props}>
    <Icon name={icon} size={iconSize || (size === 'sm' ? 16 : 20)}/>
  </button>;
  return tooltip ? <Tooltip text={typeof tooltip === 'string' ? tooltip : label} side={side}>{button}</Tooltip> : button;
}
