import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Button, IconButton } from './Button.jsx';

const ToastContext = createContext(null);
export const useToast = () => useContext(ToastContext);

/** Stacked notifications. `toast(text, { tone, action: { label, run }, sticky })`. */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]); const next = useRef(1);
  const dismiss = useCallback(id => setToasts(list => list.filter(t => t.id !== id)), []);
  const toast = useCallback((text, options = {}) => {
    if (!text) return;
    const id = next.current++;
    setToasts(list => [...list.filter(t => t.text !== text), { id, text: String(text), tone: options.tone || 'info', action: options.action, sticky: options.sticky }].slice(-3));
    return id;
  }, []);
  return <ToastContext.Provider value={{ toast, dismiss }}>
    {children}
    <div className="deylan-toasts" aria-live="polite">{toasts.map(t => <Toast key={t.id} toast={t} dismiss={() => dismiss(t.id)}/>)}</div>
  </ToastContext.Provider>;
}

function Toast({ toast, dismiss }) {
  useEffect(() => { if (toast.sticky) return; const timer = setTimeout(dismiss, toast.tone === 'danger' ? 10000 : 7000); return () => clearTimeout(timer); }, []);
  return <div className={'deylan-toast ' + toast.tone} data-deylan-region="toast" role={toast.tone === 'danger' ? 'alert' : 'status'}>
    <span>{toast.text}</span>
    {toast.action && <Button size="sm" variant="secondary" onClick={() => { toast.action.run(); dismiss(); }}>{toast.action.label}</Button>}
    <IconButton icon="close" size="sm" label="Dismiss notification" tooltip={false} onClick={dismiss}/>
  </div>;
}
