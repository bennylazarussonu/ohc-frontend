import { useEffect, useRef, useState } from 'react';
import { RecordDialog } from '../../record-dialog.jsx';

// Shared administration form shell, adapted from Origin UI's 21st.dev dialog pattern.
export function FormDialog({ children, onClose, beforeClose, footer, busy = false, finished = false, className = '', ...props }) {
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!closing && !finished) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => closeRef.current(), reduced ? 0 : 150);
    return () => window.clearTimeout(timer);
  }, [closing, finished]);
  const close = () => {
    if (busy || closing || finished) return;
    if (beforeClose && !beforeClose()) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) onClose();
    else setClosing(true);
  };
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  return <RecordDialog {...props} trapFocus busy={busy || closing || finished} onClose={close} footer={<fieldset className="form-dialog-actions" disabled={closing || finished}>{typeof footer === 'function' ? footer(close) : footer}</fieldset>} className={`form-dialog${closing || finished ? ' form-dialog-closing' : ''}${className ? ` ${className}` : ''}`}><div className="form-dialog-body" inert={closing || finished || undefined}>{children}</div></RecordDialog>;
}
