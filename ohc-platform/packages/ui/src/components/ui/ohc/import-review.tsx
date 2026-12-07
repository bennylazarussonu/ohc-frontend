import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from './controls';
import { DataTable, Pagination, type DataTableColumn } from './data-table';
import { EmptyState } from './feedback';

type ReviewStatus = 'ready' | 'duplicate' | 'error';
type Counts = { total: number; ready: number; duplicate: number; error: number };
const subscribe = (callback: () => void) => {
  const media = window.matchMedia?.('(max-width: 640px)');
  media?.addEventListener('change', callback);
  return () => media?.removeEventListener('change', callback);
};
const compactSnapshot = () => window.matchMedia?.('(max-width: 640px)').matches || false;

/** Bounded, caller-validated import results; parsing and confirmation stay with the domain. */
export function ImportReview<Row extends { row: number; status: ReviewStatus }>({ rows, counts, columns, renderMobileRow }: {
  rows: Row[]; counts: Counts; columns: DataTableColumn<Row>[]; renderMobileRow: (row: Row) => ReactNode;
}) {
  const [filter, setFilter] = useState<ReviewStatus | 'all'>('all'), [page, setPage] = useState(1);
  const compact = useSyncExternalStore(subscribe, compactSnapshot, () => false);
  const matching = rows.filter(row => filter === 'all' || row.status === filter);
  const visible = matching.slice((page - 1) * 10, page * 10);
  const controls = <div className="ohc-import-filters" role="group" aria-label="Review results">{([
    ['all', 'All rows', counts.total], ['ready', 'New workers', counts.ready], ['duplicate', 'Duplicates', counts.duplicate], ['error', 'Errors', counts.error],
  ] as const).map(([id, label, count]) => <Button key={id} variant={filter === id ? 'soft' : 'ghost'} aria-pressed={filter === id} onClick={() => { setFilter(id); setPage(1); }}>{label} ({count})</Button>)}</div>;
  if (compact) return <section className="ohc-import-mobile" aria-label="Workbook review"><h2>Workbook review</h2>{controls}
    {visible.length ? <div role="list" className="ohc-import-mobile-rows">{visible.map(row => <article role="listitem" key={row.row}>{renderMobileRow(row)}</article>)}</div> : <EmptyState title="No rows in this category" />}
    {matching.length > 0 && <Pagination page={page} pageSize={10} total={matching.length} onPage={setPage} />}
  </section>;
  return <DataTable title="Workbook review" caption="Worker upload review" rows={visible} columns={columns} rowKey={row => row.row} toolbar={controls} meta="Every row in the file is checked" emptyTitle="No rows in this category" tableClassName="worker-import-table" pagination={{ page, pageSize: 10, total: matching.length, onPage: setPage }} />;
}
