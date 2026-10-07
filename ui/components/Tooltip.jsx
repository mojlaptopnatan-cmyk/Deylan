import { useEffect, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import { useFloating } from './floating.js';

/** Hover/focus tooltip rendered in a portal; the anchor stays in normal flow. */
export function Tooltip({ text, detail, side = 'top', children, delay = 250, disabled = false }) {
  const [open, setOpen] = useState(false); const anchor = useRef(); const tip = useRef(); const timer = useRef(); const id = useId();
  const style = useFloating(open, anchor, tip, { side, align: 'center', key: text });
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = () => { if (disabled || !text) return; clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), delay); };
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  return <span ref={anchor} className="deylan-tooltip-anchor" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onPointerDown={hide} aria-describedby={open ? id : undefined}>
    {children}
    {open && createPortal(<div ref={tip} id={id} role="tooltip" className="deylan-tooltip" style={style}>{text}{detail && <small>{detail}</small>}</div>, document.body)}
  </span>;
}
