import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton } from './Button.jsx';
import { dc, layerRoot } from '../theme/discord.js';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps keyboard focus inside `ref` and restores it on unmount. */
export function useFocusTrap(ref, active = true) {
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement;
    const node = ref.current;
    (node.querySelector('[autofocus], [data-autofocus]') || node.querySelector(FOCUSABLE) || node).focus?.();
    const trap = event => {
      if (event.key !== 'Tab') return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1).focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus(); }
    };
    node.addEventListener('keydown', trap);
    return () => { node.removeEventListener('keydown', trap); previous?.focus?.(); };
  }, [active]);
}

/** Discord-style modal: header, scrollable body, tinted footer. */
export function Modal({ title, onClose, children, footer, size, centered, label, icon, dismissible = true, className = '' }) {
  const ref = useRef();
  useFocusTrap(ref);
  useEffect(() => {
    if (!dismissible) return;
    const escape = event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose?.(); } };
    window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
  }, [onClose, dismissible]);
  return createPortal(<div className={dc('backdrop') + ' deylan-backdrop'} onPointerDown={e => { if (dismissible && e.target === e.currentTarget) onClose?.(); }}>
    <section ref={ref} className={dc('modal', size === 'lg' ? 'modalMedium' : 'modalSmall') + ' deylan-modal ' + (size ? `size-${size} ` : '') + className} data-deylan-region="modal" role="dialog" aria-modal="true" aria-label={label || title} tabIndex={-1}>
      <header className={dc('modalHeader') + ' deylan-modal-header ' + (centered ? 'centered' : '')}>{icon}<h2>{title}</h2>{dismissible && <IconButton className={dc('modalClose') + ' modal-close'} icon="close" label="Close dialog" tooltip={false} onClick={onClose}/>}</header>
      <div className={dc('modalContent') + ' deylan-modal-body'}>{children}</div>
      {footer && <footer className={dc('modalFooter') + ' deylan-modal-footer'}>{footer}</footer>}
    </section>
  </div>, layerRoot());
}

const ConfirmContext = createContext(null);
export const useConfirm = () => useContext(ConfirmContext);

/** `confirm({ title, body, confirmLabel, danger })` resolves to true or false. */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const confirm = useCallback(options => new Promise(resolve => setRequest({ ...options, resolve })), []);
  const finish = value => { request?.resolve(value); setRequest(null); };
  return <ConfirmContext.Provider value={confirm}>
    {children}
    {request && <Modal title={request.title} onClose={() => finish(false)} footer={<><Button variant="ghost" onClick={() => finish(false)}>Cancel</Button><Button variant={request.danger ? 'danger' : 'primary'} data-autofocus onClick={() => finish(true)}>{request.confirmLabel || 'Confirm'}</Button></>}>
      <p>{request.body}</p>
    </Modal>}
  </ConfirmContext.Provider>;
}
