import { forwardRef, useId } from 'react';

export function Switch({ checked, onChange, label, disabled, id }) {
  return <button id={id} type="button" role="switch" aria-checked={Boolean(checked)} aria-label={label} disabled={disabled} className="deylan-switch" onClick={() => onChange(!checked)}/>;
}

/** Range slider with a filled track and a live value readout. */
export function Slider({ value, min, max, step = 1, onChange, label, format = v => v, disabled }) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return <div className="deylan-slider">
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled}
      ref={el => el?.style.setProperty('--fill', fill)} onChange={e => onChange(Number(e.target.value))}/>
    <output aria-hidden="true">{format(value)}</output>
  </div>;
}

export function Field({ label, description, error, children, className = '' }) {
  const id = useId();
  return <div className={'deylan-field ' + className}>
    {label && <label className="label" htmlFor={id}>{label}</label>}
    {description && <div className="description">{description}</div>}
    {typeof children === 'function' ? children(id) : children}
    {error && <div className="error" role="alert">{error}</div>}
  </div>;
}

export const TextInput = forwardRef(function TextInput({ className = '', ...props }, ref) {
  return <input ref={ref} className={'deylan-input ' + className} {...props}/>;
});
export const TextArea = forwardRef(function TextArea({ className = '', ...props }, ref) {
  return <textarea ref={ref} className={'deylan-textarea ' + className} {...props}/>;
});
export function NativeSelect({ className = '', children, ...props }) {
  return <select className={'deylan-select-native ' + className} {...props}>{children}</select>;
}

export function Tabs({ value, onChange, items, label, variant = 'underline' }) {
  return <div role="tablist" aria-label={label} className={'deylan-tabs ' + (variant === 'pills' ? 'pills' : '')}>
    {items.map(item => <button key={item.value} type="button" role="tab" aria-selected={item.value === value} className="deylan-tab" onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>;
}
