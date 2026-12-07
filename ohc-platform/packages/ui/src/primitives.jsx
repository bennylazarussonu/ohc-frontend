import { useId } from 'react';
import { usePermission } from './access-context.jsx';

export function Button({ variant = 'primary', className = '', type = 'button', busy, children, permission = '', ...props }) {
  const allowed = usePermission(permission);
  if (!allowed) return null;
  return <button type={type} className={`button button-${variant} ${className}`} aria-busy={busy || undefined} {...props}>{children}</button>;
}

export function Field({ label, hint, children, multiline = false, ...props }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return <div className="field"><label htmlFor={id}>{label}</label>{children
    ? <select id={id} aria-describedby={hintId} {...props}>{children}</select>
    : multiline ? <textarea id={id} aria-describedby={hintId} data-autofocus={props.autoFocus || undefined} {...props} /> : <input id={id} aria-describedby={hintId} data-autofocus={props.autoFocus || undefined} {...props} />}{hint && <small id={hintId}>{hint}</small>}</div>;
}

export function Notice({ children, success = false }) {
  if (!children) return null;
  return <div className={`notice ${success ? 'notice-success' : ''}`} role={success ? 'status' : 'alert'}>{children}</div>;
}

export function Avatar({ name, size = 'medium', tone = 'blue' }) {
  const initials = name?.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('') || '?';
  return <span className={`avatar avatar-${size} avatar-${tone}`} aria-hidden="true">{initials}</span>;
}

export function StatusBadge({ tone = 'neutral', children }) {
  return <span className={`status status-${tone}`}>{children}</span>;
}

export function PageTitle({ title, description, action }) {
  return <div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</div>;
}

export function SurfacePanel({ title, icon: Icon, action, children, className = '' }) {
  return <section className={`surface-panel ${className}`}>
    {(title || action) && <div className="panel-heading"><div>{Icon && <Icon size={21} aria-hidden="true" />}{title && <h2>{title}</h2>}</div>{action}</div>}
    {children}
  </section>;
}

