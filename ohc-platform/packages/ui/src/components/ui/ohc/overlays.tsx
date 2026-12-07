import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Button } from './controls';

type OverlayProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  className?: string;
};

function useFocusReturn(open: boolean) {
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { if (previous.current?.isConnected) previous.current.focus(); };
  }, [open]);
}

export function Dialog({ open, onOpenChange, title, description, children, footer, busy = false, className }: OverlayProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useFocusReturn(open);
  useLayoutEffect(() => {
    if (!open) return;
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
    else dialog.setAttribute('open', '');
    const firstControl = dialog.querySelector<HTMLElement>('[data-autofocus]') || dialog.querySelector<HTMLElement>('input, select, textarea, button');
    const timer = window.setTimeout(() => { if (firstControl?.isConnected) firstControl.focus({ preventScroll: true }); }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);
  if (!open) return null;
  const close = () => { if (!busy) onOpenChange(false); };
  return <dialog ref={ref} className={clsx('ohc-dialog', className)} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
    <div className="ohc-dialog-header"><div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div><Button variant="icon" aria-label={`Dismiss ${typeof title === 'string' ? title : 'dialog'}`} disabled={busy} onClick={close}>×</Button></div>
    <div className="ohc-dialog-body">{children}</div>
    {footer && <footer className="ohc-dialog-footer">{footer}</footer>}
  </dialog>;
}

export function SidePanel({ open, onOpenChange, title, description, children, footer, busy = false, className }: OverlayProps) {
  useFocusReturn(open);
  if (!open) return null;
  const close = () => { if (!busy) onOpenChange(false); };
  return <aside className={clsx('ohc-side-panel', className)} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'} onKeyDown={event => { if (event.key === 'Escape') close(); }}><div className="ohc-dialog-header"><div><h2>{title}</h2>{description && <p>{description}</p>}</div><Button variant="icon" aria-label="Dismiss panel" disabled={busy} onClick={close}>×</Button></div><div className="ohc-dialog-body">{children}</div>{footer && <footer className="ohc-dialog-footer">{footer}</footer>}</aside>;
}

export function ConfirmAction({ confirmation, onCancel, onConfirm, confirmLabel = 'Confirm', busy = false }: { confirmation: ReactNode; onCancel: () => void; onConfirm: () => void; confirmLabel?: string; busy?: boolean }) {
  return <div className="ohc-confirm-action"><p>{confirmation}</p><div><Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button><Button busy={busy} onClick={onConfirm}>{confirmLabel}</Button></div></div>;
}
