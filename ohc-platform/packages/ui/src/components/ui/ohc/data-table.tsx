import { useId, type CSSProperties, type Key, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { Button } from './controls';
import { EmptyState, ErrorState, LoadingState } from './feedback';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../table';

export type DataTableColumn<Row> = {
  id: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  className?: string;
};

export type PaginationProps = {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  loading?: boolean;
  error?: boolean;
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
  pagination?: Omit<PaginationProps, 'loading' | 'error'>;
};

export function TableToolbar({ className, ...props }: React.ComponentPropsWithoutRef<'div'>) {
  return <div className={clsx('data-table-toolbar', className)} {...props} />;
}

export function CellMeta({ className, ...props }: React.ComponentPropsWithoutRef<'small'>) {
  return <small className={clsx('cell-subtitle', className)} {...props} />;
}

export function RowActions({ className, ...props }: React.ComponentPropsWithoutRef<'div'>) {
  return <div className={clsx('worker-row-actions', className)} {...props} />;
}

export function Pagination({ page, pageSize, total, onPage, loading = false, error = false }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const previousDisabled = loading || error || page <= 1;
  const nextDisabled = loading || error || page >= totalPages;
  return <footer className="data-table-pagination"><span className="data-table-page">Page {page} of {totalPages}</span><div className="pagination"><span>{loading ? 'Loading page…' : error ? 'Page unavailable' : `${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total}`}</span><div>
    <Button variant="secondary" busy={loading} aria-disabled={previousDisabled || undefined} onClick={() => { if (!previousDisabled) onPage(page - 1); }}>Previous</Button>
    <Button variant="secondary" busy={loading} aria-disabled={nextDisabled || undefined} onClick={() => { if (!nextDisabled) onPage(page + 1); }}>Next</Button>
  </div></div></footer>;
}

/** Caller-controlled data and pagination: no local slicing, filtering or invented records. */
export function DataTable<Row>({ caption, title, columns, rows, rowKey, toolbar, meta, loading = false, error = '', onRetry, emptyTitle = 'No records found', emptyDescription = '', tableClassName, replayAnimation = 0, pagination }: DataTableProps<Row>) {
  const titleId = useId();
  const ready = !loading && !error;
  const span = Math.max(1, columns.length);
  return <section className="data-table-panel ohc-data-table" aria-label={title ? undefined : caption} aria-labelledby={title ? titleId : undefined} aria-busy={loading || undefined}>
    {(title || meta) && <header className="data-table-heading">{title && <h2 id={titleId}>{title}</h2>}{meta && <span className="data-table-meta">{meta}</span>}</header>}
    {toolbar && <TableToolbar>{toolbar}</TableToolbar>}
    <Table className={tableClassName} scrollLabel={`${caption} scrollable records`}>
      <TableCaption className="sr-only">{caption}</TableCaption>
      <TableHeader><TableRow>{columns.map(column => <TableHead key={column.id} className={column.className}>{column.header}</TableHead>)}</TableRow></TableHeader>
      <TableBody key={replayAnimation} className={clsx(ready && 'data-table-animated')}>
        {loading ? <TableRow><TableCell colSpan={span} className="data-table-state"><LoadingState /></TableCell></TableRow>
          : error ? <TableRow><TableCell colSpan={span} className="data-table-state"><ErrorState message={error} onRetry={onRetry} /></TableCell></TableRow>
            : rows.length ? rows.map((row, index) => <TableRow key={rowKey(row)} style={{ '--data-table-row-order': Math.min(index, 6) } as CSSProperties}>{columns.map(column => <TableCell key={column.id} data-label={typeof column.header === 'string' ? column.header : undefined} className={column.className}>{column.cell(row)}</TableCell>)}</TableRow>)
              : <TableRow><TableCell colSpan={span} className="data-table-state"><EmptyState title={emptyTitle} description={emptyDescription} /></TableCell></TableRow>}
      </TableBody>
    </Table>
    <p className="data-table-scroll-hint">Scroll horizontally to see all columns.</p>
    {pagination && pagination.total > 0 && <Pagination {...pagination} loading={loading} error={!!error} />}
  </section>;
}

export default DataTable;
