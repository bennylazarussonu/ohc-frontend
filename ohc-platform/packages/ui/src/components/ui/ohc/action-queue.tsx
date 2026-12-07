import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from './feedback';
import { StatusBadge } from './controls';

type QueueItem = { key: string; reference: string; title: string; detail: string; owner: string; age?: string; status: string; tone?: 'neutral' | 'warning'; action: string; href?: string | null };
export function ActionQueue({ title, icon, items, total, state, message, onRetry, allHref, dense = false }: { title: string; icon?: ReactNode; items: QueueItem[]; total: number | null; state: 'loading' | 'ready' | 'stale' | 'error'; message?: string; onRetry?: () => void; allHref?: string; dense?: boolean }) {
  return <section className={`ohc-action-queue${dense ? ' action-queue-dense' : ''}`} aria-label={title} aria-busy={state === 'loading'}>
    <header><div>{icon}<h2>{title}</h2></div>{total !== null && <span className="action-queue-count">{total} open</span>}</header>
    {state === 'loading' ? <LoadingState label={`Loading ${title}`} /> : state === 'error' ? <ErrorState message={message || 'This queue is unavailable.'} onRetry={onRetry} /> : !items.length ? <EmptyState title="Nothing waiting here" description="Items will appear when they need attention." /> : <ul>{items.map(item => <li key={item.key}>
      <div className="action-queue-identity"><strong>{item.reference}</strong><StatusBadge tone={item.tone || 'neutral'}>{item.status}</StatusBadge></div>
      <div className="action-queue-body"><h3>{item.title}</h3><p>{item.detail}</p></div>
      <div className="action-queue-footer"><small>{item.owner}{item.age ? ` · ${item.age}` : ''}</small>{item.href && <a className="button button-secondary" aria-label={`${item.action} ${item.reference}`} href={item.href}>{item.action}<ArrowRight size={14} aria-hidden="true" /></a>}</div>
    </li>)}</ul>}
    {allHref && total !== null && total > items.length && <footer><span>Showing {items.length} of {total}</span><a href={allHref} aria-label={`View all ${title}`}>View all<ArrowRight size={15} aria-hidden="true" /></a></footer>}
  </section>;
}
