import { useId, type CSSProperties, type Key, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Button, Notice } from '../../primitives.jsx';
import { Loading } from '../../components.jsx';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from './table';

export type DataTableColumn<Row> = {
  id: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  className?: string;
};
export type DataTableProps<Row> = {
  caption: string;
  title?: string;
  columns: readonly DataTableColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  toolbar?: ReactNode;
  meta?: ReactNode;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  tableClassName?: string;
  replayAnimation?: Key;
  pagination?: { page: number; pageSize: number; total: number; onPage: (page: number) => void };
};

/** Caller-controlled data and pagination: no local slicing, filtering or invented records. */
export function DataTable<Row>({ caption, title, columns, rows, rowKey, toolbar, meta, loading = false,
  error = '', onRetry, emptyTitle = 'No records found', emptyDescription = '', tableClassName,
  replayAnimation = 0, pagination }: DataTableProps<Row>) {
  const titleId = useId();
  const ready = !loading && !error;
  const span = Math.max(1, columns.length);
  return <section className="data-table-panel" aria-label={title ? undefined : caption} aria-labelledby={title ? titleId : undefined} aria-busy={loading || undefined}>
    {(title || meta) && <header className="data-table-heading">{title && <h2 id={titleId}>{title}</h2>}{meta && <span className="data-table-meta">{meta}</span>}</header>}
    {toolbar && <div className="data-table-toolbar">{toolbar}</div>}
    <Table className={tableClassName} scrollLabel={`${caption} scrollable records`}>
      <TableCaption className="sr-only">{caption}</TableCaption>
      <TableHeader><TableRow>{columns.map(column => <TableHead key={column.id} className={column.className}>{column.header}</TableHead>)}</TableRow></TableHeader>
      <TableBody key={replayAnimation} className={clsx(ready && 'data-table-animated')}>
        {loading ? <TableRow><TableCell colSpan={span} className="data-table-state"><Loading /></TableCell></TableRow>
          : error ? <TableRow><TableCell colSpan={span} className="data-table-state"><Notice>{error}</Notice>{onRetry && <Button variant="secondary" busy={false} onClick={onRetry}>Try again</Button>}</TableCell></TableRow>
            : rows.length ? rows.map((row, index) => <TableRow key={rowKey(row)} style={{ '--data-table-row-order': Math.min(index, 6) } as CSSProperties}>{columns.map(column => <TableCell key={column.id} className={column.className}>{column.cell(row)}</TableCell>)}</TableRow>)
              : <TableRow><TableCell colSpan={span} className="data-table-state"><div className="empty-state"><h3>{emptyTitle}</h3>{emptyDescription && <p>{emptyDescription}</p>}</div></TableCell></TableRow>}
      </TableBody>
    </Table>
    <p className="data-table-scroll-hint">Scroll horizontally to see all columns.</p>
    {pagination && pagination.total > 0 && <footer className="data-table-pagination"><span className="data-table-page">Page {pagination.page} of {Math.max(1, Math.ceil(pagination.total / pagination.pageSize))}</span><div className="pagination"><span>{loading ? 'Loading page…' : error ? 'Page unavailable' : `${(pagination.page - 1) * pagination.pageSize + 1} to ${Math.min(pagination.page * pagination.pageSize, pagination.total)} of ${pagination.total}`}</span><div>
      <Button variant="secondary" busy={loading} aria-disabled={loading || !!error || pagination.page <= 1} onClick={() => { if (!loading && !error && pagination.page > 1) pagination.onPage(pagination.page - 1); }}>Previous</Button>
      <Button variant="secondary" busy={loading} aria-disabled={loading || !!error || pagination.page * pagination.pageSize >= pagination.total} onClick={() => { if (!loading && !error && pagination.page * pagination.pageSize < pagination.total) pagination.onPage(pagination.page + 1); }}>Next</Button>
    </div></div></footer>}
  </section>;
}

export default DataTable;
