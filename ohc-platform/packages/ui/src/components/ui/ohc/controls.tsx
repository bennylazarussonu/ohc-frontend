import { useId, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Eye, EyeOff } from 'lucide-react';

type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'icon';

export type ButtonProps = ComponentPropsWithoutRef<'button'> & {
  variant?: ButtonVariant;
  busy?: boolean;
};

export function Button({ variant = 'primary', busy = false, className, children, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={clsx('button', `button-${variant}`, className)} aria-busy={busy || undefined} disabled={busy || props.disabled} {...props}>{children}</button>;
}

export type IconButtonProps = Omit<ButtonProps, 'variant' | 'children'> & { label: string; children: ReactNode };

export function IconButton({ label, children, ...props }: IconButtonProps) {
  return <Button variant="icon" aria-label={label} {...props}>{children}</Button>;
}

type FieldFrameProps = { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: (id: string, describedBy?: string) => ReactNode };

function FieldFrame({ label, hint, error, children }: FieldFrameProps) {
  const id = useId();
  const describedBy = hint || error ? `${id}-description` : undefined;
  return <div className="field ohc-field"><label htmlFor={id}>{label}</label>{children(id, describedBy)}{(hint || error) && <small id={describedBy} className={error ? 'ohc-field-error' : undefined}>{error || hint}</small>}</div>;
}

export type TextFieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'id'> & { label: ReactNode; hint?: ReactNode; error?: ReactNode };

export function TextField({ label, hint, error, ...props }: TextFieldProps) {
  return <FieldFrame label={label} hint={hint} error={error}>{(id, describedBy) => <input id={id} aria-describedby={describedBy} aria-invalid={error ? true : undefined} {...props} />}</FieldFrame>;
}

export function PasswordField({ label, hint, error, ...props }: Omit<TextFieldProps, 'type'>) {
  const [visible, setVisible] = useState(false);
  const labelText = typeof label === 'string' ? label.toLowerCase() : 'password';
  return <FieldFrame label={label} hint={hint} error={error}>{(id, describedBy) => <div className="ohc-password-field">
    <input id={id} type={visible ? 'text' : 'password'} aria-describedby={describedBy} aria-invalid={error ? true : undefined} {...props} />
    <button type="button" aria-label={`${visible ? 'Hide' : 'Show'} ${labelText}`} aria-pressed={visible} disabled={props.disabled} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button>
  </div>}</FieldFrame>;
}

export type SelectFieldProps = Omit<ComponentPropsWithoutRef<'select'>, 'id'> & { label: ReactNode; hint?: ReactNode; error?: ReactNode };

export function SelectField({ label, hint, error, children, ...props }: SelectFieldProps) {
  return <FieldFrame label={label} hint={hint} error={error}>{(id, describedBy) => <select id={id} aria-describedby={describedBy} aria-invalid={error ? true : undefined} {...props}>{children}</select>}</FieldFrame>;
}

export type CheckboxProps = Omit<ComponentPropsWithoutRef<'input'>, 'id' | 'type'> & { label: ReactNode; hint?: ReactNode };

export function Checkbox({ label, hint, ...props }: CheckboxProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return <div className="ohc-checkbox"><input id={id} type="checkbox" aria-describedby={hintId} {...props} /><label htmlFor={id}>{label}</label>{hint && <small id={hintId}>{hint}</small>}</div>;
}

export function StatusBadge({ tone = 'neutral', className, children, ...props }: ComponentPropsWithoutRef<'span'> & { tone?: 'neutral' | 'success' | 'warning' | 'error' | 'info' }) {
  return <span className={clsx('status', `status-${tone}`, className)} {...props}>{children}</span>;
}
