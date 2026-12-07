import { Button } from './primitives.jsx';
export { Brand, Navigation, Shell, roleLabel } from './layouts.jsx';
export { Avatar, Button, Field, Notice, PageTitle, StatusBadge, SurfacePanel } from './primitives.jsx';
export { ThemeProvider, ThemeSelector, ThemeToggle } from './theme.jsx';

export { default as Login } from './components/ui/login-form';
export { TextField } from './components/ui/text-field';

export function Loading() {
  return <div className="loading-region" role="status" aria-label="Loading"><span className="skeleton skeleton-heading" />{[1, 2, 3].map(i => <span key={i} className="skeleton" />)}<span className="sr-only">Loading…</span></div>;
}

export function Empty({ title, description, action }) {
  return <div className="empty-state"><h2>{title}</h2><p>{description}</p>{action}</div>;
}

export function TableScroll({ children }) {
  return <div><div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable records">{children}</div><p className="table-hint">Scroll horizontally to see all columns.</p></div>;
}

export function Pagination({ page, total, pageSize = 20, onPage }) {
  if (!total) return null;
  return <div className="pagination"><span>{(page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total}</span><div><Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button variant="secondary" disabled={page * pageSize >= total} onClick={() => onPage(page + 1)}>Next</Button></div></div>;
}

export const moduleNames = { ohc: 'OHC', laboratory: 'Laboratory', pharmacy: 'Pharmacy', industry: 'Industry' };
export function dateTime(value) { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
