import { Button, dateTime } from './components.jsx';

export function IndentResponseTracker({ indent }) {
  if (indent.status === 'draft') return <p className="indent-response-tracker" role="status">Draft — only your OHC can see this. Send it when ready.</p>;
  if (indent.status === 'cancelled') return <p className="indent-response-tracker" role="status">This indent has been withdrawn. No more quotations can be submitted.</p>;
  const received = indent.suppliers.filter(supplier => indent.quotes.some(quote => quote.supplier_id === supplier.id));
  const pending = indent.suppliers.filter(supplier => !received.includes(supplier));
  return <section className="indent-response-tracker" aria-label="Quotation responses"><strong>{received.length} of {indent.suppliers.length} quotations received</strong><span>Revision {indent.request_revision || 1}{indent.sent_at ? ` · sent ${dateTime(indent.sent_at)}` : ''}</span>{pending.length > 0 && indent.status === 'sent' && <p>Waiting for {pending.map(supplier => supplier.name).join(', ')}.</p>}</section>;
}

export function IndentRevisionHistory({ indent, onViewQuote }) {
  if (!indent.history?.length) return null;
  return <details className="indent-revision-history"><summary>Previous revisions ({indent.history.length})</summary><p className="section-note">For reference only. Previous quotations cannot be selected for the current revision.</p>{indent.history.map(revision => <section key={revision.request_revision}><h3>Revision {revision.request_revision}</h3><p className="section-note">Sent {dateTime(revision.sent_at)} · {revision.sent_by?.name || 'Former user'}</p><ul>{revision.items.map(item => <li key={item.id}>{item.name}: <strong>{item.quantity} {item.unit}</strong></li>)}</ul>{revision.notes && <p>{revision.notes}</p>}{revision.quotes.map(quote => <div className="indent-history-offer" key={quote.id}><span>{quote.supplier_name} · previous quotation</span><Button variant="secondary" onClick={() => onViewQuote(quote, revision)}>View previous quotation</Button></div>)}</section>)}</details>;
}
