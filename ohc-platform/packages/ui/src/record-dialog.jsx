import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { Button } from './primitives.jsx';

export function RecordDialog({ title, description, headerActions, footer, className = '', trapFocus = false, onClose, busy = false, wide = false, children }) {
  const ref = useRef(null);
  const previous = useRef(document.activeElement);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const previousElement = previous.current;
    const dialog = ref.current;
    // A native modal remains in the top layer even when its retained workspace is hidden.
    // Suspend the modal, not its form, until that workspace is visible again.
    const syncVisibility = () => {
      if (dialog.closest('[hidden]')) { if (dialog.open && dialog.close) dialog.close(); else dialog.removeAttribute('open'); }
      else if (!dialog.open) {
        if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
        dialog.querySelector('[data-autofocus]')?.focus({ preventScroll: true });
      }
    };
    const observer = new MutationObserver(syncVisibility);
    for (let ancestor = dialog.parentElement; ancestor; ancestor = ancestor.parentElement) observer.observe(ancestor, { attributes: true, attributeFilter: ['hidden'] });
    syncVisibility();
    return () => {
      observer.disconnect();
      if (dialog.open && dialog.close) dialog.close();
      if (previousElement?.isConnected) previousElement.focus();
    };
  }, []);
  return <dialog ref={ref} className={`record-dialog${wide ? ' record-dialog-wide' : ''} ${className}`} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onKeyDown={event => {
    if (!trapFocus || event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), a[href], input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(element => !element.closest('[inert]') && !element.matches(':disabled') && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
    const first = controls[0]; const last = controls.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }}>
    <div className="section-heading record-dialog-heading"><div><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId} className="record-dialog-description">{description}</p>}</div>{headerActions}<Button variant="icon" aria-label={`Dismiss ${title}`} disabled={busy} onClick={onClose}><X size={20} /></Button></div>{children}{footer && <footer className="form-dialog-footer">{footer}</footer>}
  </dialog>;
}
