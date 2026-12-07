import type { ComponentPropsWithRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button as BaseButton } from '../../primitives.jsx';

export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'primary' | 'secondary' | 'soft' | 'ghost' | 'icon';
  busy?: boolean;
  permission?: string;
  fullWidth?: boolean;
  leadingIcon?: LucideIcon;
  trailingIcon?: LucideIcon;
};

export function Button({ variant = 'primary', className, type = 'button', busy, fullWidth,
  leadingIcon: LeadingIcon, trailingIcon: TrailingIcon, children, ...props }: ButtonProps) {
  return <BaseButton type={type} variant={variant} className={cn(fullWidth && 'w-full', className)} busy={busy} {...props}>
    {LeadingIcon && <LeadingIcon size={18} aria-hidden="true" />}{children}{TrailingIcon && <TrailingIcon size={18} aria-hidden="true" />}
  </BaseButton>;
}
