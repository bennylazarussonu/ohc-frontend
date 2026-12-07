import { useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { printStyle } from './preemployment-print.jsx';
import { itroshPrintStyle } from './itrosh-print.js';
import { useLetterhead } from './organisation-letterhead.jsx';

export function ClinicalPrintDialog({ api, organisation, title, children, onClose, className = '', styles = '' }) {
  const header = useLetterhead(api, organisation?.id || organisation?.slug || organisation?.name || '');
  const frame = useRef(null);
  const [ready, setReady] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const content = typeof children === 'function' ? children(header.value) : children;
  const html = '<!doctype html>' + renderToStaticMarkup(<html><head><meta charSet="utf-8" /><title>{title}</title><style>{printStyle + styles + itroshPrintStyle}</style></head><body>{content}</body></html>);
  const actions = <div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Back to report</Button><Button disabled={busy || ready !== html || header.loading} busy={busy} onClick={async () => {
      if (busy) return;
      setBusy(true); setError('');
      try { const win = frame.current.contentWindow; await win.document.fonts.ready; await Promise.all(Array.from(win.document.images, img => img.decode())); win.focus(); win.print(); }
      catch { setError('Unable to print. Reopen the preview and try again.'); } finally { setBusy(false); }
    }}>Print / Save as PDF</Button></div>;
  const preview = header.loading ? <p role="status">Loading organisation letterhead…</p> : <iframe key={`${organisation?.id || organisation?.name || ''}:${header.value?.version ?? 'none'}`} ref={frame} className="certificate-preview" title={title} srcDoc={html} onLoad={() => setReady(html)} />;
  const notices = <><Notice>{error}</Notice><Notice>{header.error ? `${header.error} The organisation name will be used.` : ''}</Notice>{header.error && <Button variant="secondary" onClick={header.reload}>Reload letterhead</Button>}</>;
  return <RecordDialog title={title} className={className} busy={busy} onClose={onClose} footer={className ? actions : undefined}>
    {className ? <div className="opd-report-scroll">{notices}{preview}</div> : <>{notices}{actions}{preview}</>}
  </RecordDialog>;
}
