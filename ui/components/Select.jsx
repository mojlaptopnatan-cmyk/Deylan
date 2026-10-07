import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.jsx';
import { layerRoot } from '../theme/discord.js';

/**
 * Listbox select with keyboard navigation, grouped options and viewport-aware
 * placement. `compact` renders the trigger as an inline composer control.
 * Options: { value, label, description, group, disabled }.
 */
export function Select({ value, options, onChange, ariaLabel, caption, disabled = false, placement = 'below', compact = false, icon, className = '' }) {
  const [open, setOpen] = useState(false); const [active, setActive] = useState(0); const [position, setPosition] = useState({});
  const trigger = useRef(); const popup = useRef(); const id = useId();
  const selected = options.find(o => o.value === value);
  function close(focus = false) { setOpen(false); if (focus) trigger.current?.focus(); }
  function show() {
    if (disabled) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.min(window.innerWidth - 24, compact ? 300 : Math.max(240, rect.width));
    const above = placement === 'above' || window.innerHeight - rect.bottom < 240;
    const available = above ? rect.top - 16 : window.innerHeight - rect.bottom - 16;
    setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), width, maxHeight: Math.max(120, Math.min(400, available)), ...(above ? { bottom: window.innerHeight - rect.top + (compact ? 8 : 4) } : { top: rect.bottom + (compact ? 8 : 0) }) });
    setActive(Math.max(0, options.findIndex(o => o.value === value))); setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    popup.current?.focus({ preventScroll: true });
    const outside = e => { if (!popup.current?.contains(e.target) && !trigger.current?.contains(e.target)) close(); };
    // Close when scrolling moves the trigger away; a scroll that leaves it in place (for example one queued just before opening) keeps the list open.
    const anchor = trigger.current?.getBoundingClientRect();
    const scroll = e => { if (popup.current?.contains(e.target)) return; const now = trigger.current?.getBoundingClientRect(); if (!anchor || !now || Math.abs(now.top - anchor.top) > 2 || Math.abs(now.left - anchor.left) > 2) close(); };
    const resize = () => close();
    const escape = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape, true); window.addEventListener('resize', resize); document.addEventListener('scroll', scroll, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', resize); document.removeEventListener('scroll', scroll, true); };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  // Scroll only the option list: scrollIntoView would also scroll the page, which closes the list.
  useEffect(() => {
    if (!open) return; const option = document.getElementById(`${id}-${active}`); const list = option?.closest('.choice-options'); if (!list) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [active, open]);
  function choose(option) { if (!option || option.disabled) return; onChange(option.value); close(true); }
  return <>
    <button ref={trigger} type="button" className={'choice-trigger ' + (compact ? 'compact ' : '') + className} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled}
      onClick={() => open ? close() : show()} onKeyDown={e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); show(); } }}>
      {icon && <Icon name={icon} size={15}/>}<span>{selected?.label || value || 'Choose…'}</span><Icon name="chevron" size={compact ? 14 : 18}/>
    </button>
    {open && createPortal(<div ref={popup} id={id} className="choice-popup deylan-popover-select" data-deylan-region="popover" style={position} role="listbox" aria-label={ariaLabel + ' choices'} tabIndex={-1} aria-activedescendant={`${id}-${active}`} onKeyDown={e => {
      if (e.key === 'Tab') { close(true); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(options[active]); }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { e.preventDefault(); setActive(i => e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); }
    }}>
      {(caption ?? ariaLabel) && <div className="choice-caption">{caption ?? ariaLabel}</div>}
      <div className="choice-options">{options.map((option, i) => <Fragment key={option.value}>
        {option.group && option.group !== options[i - 1]?.group && <div className="choice-group">{option.group}</div>}
        <button id={`${id}-${i}`} type="button" role="option" aria-selected={option.value === value} aria-disabled={Boolean(option.disabled)} tabIndex={-1}
          className={'choice-option ' + (active === i ? 'highlighted ' : '') + (option.value === value ? 'selected' : '')} onMouseEnter={() => setActive(i)} onClick={() => choose(option)}>
          <span><span className="choice-name">{option.label}</span>{option.description && <small>{option.description}</small>}</span>{option.value === value && <Icon name="check" size={16}/>}
        </button>
      </Fragment>)}</div>
    </div>, layerRoot())}
  </>;
}
