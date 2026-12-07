import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type TextFieldProps = ComponentPropsWithRef<'input'> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  leadingIcon?: LucideIcon;
  endAdornment?: ReactNode;
  wrapperClassName?: string;
};

export function TextField({ label, hint, error, id, className, wrapperClassName, leadingIcon: Icon,
  endAdornment, 'aria-describedby': externalDescription, 'aria-invalid': invalid, ...props }: TextFieldProps) {
  const generatedId = useId(); const inputId = id || generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const description = [externalDescription, hintId, errorId].filter(Boolean).join(' ') || undefined;
  return <div className={cn('field', 'text-field', wrapperClassName)}>
    <label htmlFor={inputId}>{label}</label>
    <div className={cn('text-field-control', error && 'text-field-invalid')}>
      {Icon && <Icon className="text-field-icon" size={19} strokeWidth={1.7} aria-hidden="true" />}
      <input {...props} id={inputId} className={className} aria-describedby={description} aria-invalid={error ? true : invalid} />
      {endAdornment && <div className="text-field-adornment">{endAdornment}</div>}
    </div>
    {hint && <small id={hintId}>{hint}</small>}
    {error && <small id={errorId} className="text-field-error">{error}</small>}
  </div>;
}
