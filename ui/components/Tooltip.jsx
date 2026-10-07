import { useEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { useFloating } from './floating.js';
import { dc, layerRoot } from '../theme/discord.js';

const SIDES = { top: 'tooltipTop', bottom: 'tooltipBottom', left: 'tooltipLeft', right: 'tooltipRight' };

/** Hover/focus tooltip rendered in Discord's layer container; the anchor stays in normal flow. */
export function Tooltip({ text, detail, side = 'top', children, delay = 250, disabled = false, className = '' }) {
  const [open, setOpen] = useState(false); const anchor = useRef(); const tip = useRef(); const timer = useRef(); const id = useId();
  const style = useFloating(open, anchor, tip, { side, align: 'center', key: text });
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = () => { if (disabled || !text) return; clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), delay); };
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  return <span ref={anchor} className={(className ? className + ' ' : '') + 'deylan-tooltip-anchor'} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onPointerDown={hide} aria-describedby={open ? id : undefined}>
    {children}
    {open && createPortal(<div ref={tip} id={id} role="tooltip" className={dc('tooltip', SIDES[side] || 'tooltipTop') + ' deylan-tooltip'} style={style}><div className={dc('tooltipContent')}>{text}{detail && <small>{detail}</small>}</div></div>, layerRoot())}
  </span>;
}
