import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DataTable } from '@/components/ui/ohc';

const columns = [{ id: 'id', header: 'ID', cell: row => row.number }, { id: 'label', header: 'Name', cell: row => row.name }];
const rows = [{ id: 'one', number: 1, name: 'Fictional worker' }];
const base = { caption: 'Example records', columns, rows, rowKey: row => row.id };

it('renders caller data under accessible semantic headers without sample content', () => {
  render(<DataTable {...base} title="All records" />);
  const table = screen.getByRole('table', { name: 'Example records' });
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['ID', 'Name']);
  expect(within(table).getByRole('columnheader', { name: 'Name' })).toHaveAttribute('scope', 'col');
  expect(within(table).getAllByRole('row')).toHaveLength(2);
  expect(within(table).getByRole('cell', { name: 'Fictional worker' })).toBeVisible();
  expect(screen.queryByText(/MacBook|john@example/)).not.toBeInTheDocument();
});

it('does not display old rows while loading and distinguishes errors from an empty result', async () => {
  const retry = vi.fn();
  const { rerender } = render(<DataTable {...base} loading />);
  expect(screen.getByRole('status', { name: 'Loading' })).toBeVisible();
  expect(screen.queryByText('Fictional worker')).not.toBeInTheDocument();
  rerender(<DataTable {...base} error="Records unavailable" onRetry={retry} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Records unavailable');
  expect(screen.queryByText('Fictional worker')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
  rerender(<DataTable {...base} rows={[]} emptyTitle="No matching workers" emptyDescription="Try a different search." />);
  expect(screen.getByText('No matching workers')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('uses server paging controls without slicing or sorting the supplied page again', async () => {
  const onPage = vi.fn();
  render(<DataTable {...base} pagination={{ page: 2, pageSize: 10, total: 21, onPage }} />);
  expect(screen.getByText('11 to 20 of 21')).toBeVisible();
  expect(screen.getByText('Page 2 of 3')).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Fictional worker' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
  expect(onPage).toHaveBeenCalledWith(3);
});

it('retains the action button node and focus when unchanged rows rerender', async () => {
  const action = vi.fn();
  const actionColumns = [...columns, { id: 'action', header: 'Action', cell: row => <button onClick={() => action(row.id)}>View {row.number}</button> }];
  const { rerender } = render(<DataTable {...base} columns={actionColumns} />);
  const button = screen.getByRole('button', { name: 'View 1' });
  button.focus();
  rerender(<DataTable {...base} columns={actionColumns} title="Updated title" />);
  expect(screen.getByRole('button', { name: 'View 1' })).toBe(button);
  expect(button).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(action).toHaveBeenCalledWith('one');
});

it('keeps keyboard paging focused and blocks additional page changes during loading', async () => {
  const onPage = vi.fn();
  const pagination = { page: 1, pageSize: 10, total: 11, onPage };
  const { rerender } = render(<DataTable {...base} pagination={pagination} />);
  const next = screen.getByRole('button', { name: 'Next', exact: true });
  next.focus(); await userEvent.keyboard('{Enter}');
  expect(onPage).toHaveBeenCalledExactlyOnceWith(2);
  rerender(<DataTable {...base} loading pagination={{ ...pagination, page: 2 }} />);
  expect(screen.getByRole('button', { name: 'Next', exact: true })).toBe(next);
  expect(next).toHaveFocus(); expect(next).toHaveAttribute('aria-disabled', 'true');
  await userEvent.keyboard('{Enter}');
  expect(onPage).toHaveBeenCalledTimes(1);
  rerender(<DataTable {...base} pagination={{ ...pagination, page: 2 }} />);
  expect(next).toHaveFocus();
});
