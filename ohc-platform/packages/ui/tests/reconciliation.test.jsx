import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { StockReconciliation } from '../src/reconciliation.jsx';
import { DispensingPage } from '../src/dispensing.jsx';

const rows = [1, 2].map(number => ({ id: String(number).repeat(24), number, version: 3, units: 10, item_name: `Count medicine ${number}`, brand: 'Brand', vendor: 'Supplier', expiry_date: '2028-01-31', per_unit_cost: '1.25' }));
function server() {
  return { request: vi.fn().mockResolvedValue({ items: rows, total: 2 }), post: vi.fn(async (_path, body) => ({ number: 7, from_date: body.from_date, to_date: body.to_date, items: body.items.map(item => ({ ...item, reduction: 10 - item.remaining_units })) })) };
}

it('keeps blank counts unchanged and submits explicit zero and Lost against real batch versions', async () => {
  const api = server(); const saved = vi.fn();
  render(<StockReconciliation api={api} active onSaved={saved} />);
  await userEvent.type(await screen.findByLabelText('Physical balance for batch 2'), '0');
  await userEvent.selectOptions(screen.getByLabelText('Classification for batch 2'), 'Lost');
  await userEvent.click(screen.getByRole('button', { name: 'Save Reconciliation', exact: true }));
  await screen.findByText('Stock adjustment 7 saved successfully');
  expect(api.post.mock.calls[0][1].items).toEqual([{ batch_id: rows[1].id, batch_version: 3, remaining_units: 0, classification: 'Lost' }]);
  expect(saved).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Saved reconciliation totals')).toHaveTextContent('10 units');
});

it('freezes an uncertain save and retries exactly the same request instead of deducting again', async () => {
  const api = server(); const normal = api.post; let first = true;
  api.post = vi.fn((...args) => { if (first) { first = false; return Promise.reject(new TypeError('Failed to fetch')); } return normal(...args); });
  render(<StockReconciliation api={api} active />);
  await userEvent.type(await screen.findByLabelText('Physical balance for batch 1'), '7');
  await userEvent.click(screen.getByRole('button', { name: 'Save Reconciliation', exact: true }));
  await screen.findByRole('button', { name: 'Retry unchanged reconciliation' });
  expect(screen.getByLabelText('Physical balance for batch 1')).toBeDisabled();
  expect(screen.getByLabelText('Adjustment to date')).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Retry unchanged reconciliation' }));
  await screen.findByText('Stock adjustment 7 saved successfully');
  expect(api.post.mock.calls[1][1]).toEqual(api.post.mock.calls[0][1]);
});

it('retains failed inputs and original versions after leaving and reopening the section', async () => {
  const api = server(); api.post.mockRejectedValue(Object.assign(new Error('Stock changed. Reload and recount.'), { status: 409 }));
  const { rerender } = render(<StockReconciliation api={api} active />);
  await userEvent.type(await screen.findByLabelText('Physical balance for batch 1'), '7');
  await userEvent.click(screen.getByRole('button', { name: 'Save Reconciliation', exact: true }));
  await screen.findByText('Stock changed. Reload and recount.');
  expect(screen.getByLabelText('Physical balance for batch 1')).toHaveValue(7);
  api.request.mockResolvedValue({ items: [{ ...rows[0], version: 4, units: 8 }], total: 1 });
  rerender(<StockReconciliation api={api} active={false} />);
  rerender(<StockReconciliation api={api} active />);
  await screen.findByLabelText('Physical balance for batch 1');
  await userEvent.click(screen.getByRole('button', { name: 'Save Reconciliation', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  expect(api.post.mock.calls[1][1].items[0].batch_version).toBe(3);
  await userEvent.click(screen.getByRole('button', { name: 'Reload stock and clear counts' }));
  expect(await screen.findByLabelText('Physical balance for batch 1')).toHaveValue(null);
});

it('does not silently discard an above-balance physical count', async () => {
  const api = server(); render(<StockReconciliation api={api} active />);
  await userEvent.type(await screen.findByLabelText('Physical balance for batch 1'), '11');
  await userEvent.click(screen.getByRole('button', { name: 'Save Reconciliation', exact: true }));
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Physical balance for batch 1')).toHaveValue(11);
  expect(screen.getByLabelText('Physical balance for batch 1').validity.rangeOverflow).toBe(true);
});

it('preserves the original tab position and renders Adjustment history without a patient', async () => {
  const record = { id: 'saved', number: 9, kind: 'ADJUSTMENT', worker: null, dispensing_date: '2026-11-04', created_at: '2026-11-06T08:00:00Z', adjustment_period: { from_date: '2026-11-01', to_date: '2026-11-04' }, handler: { name: 'Count employee', username: 'counter' }, items: [{ ...rows[0], units: 3, batch_number: 1 }] };
  const api = { request: vi.fn().mockResolvedValue({ items: rows, total: 2 }), post: vi.fn().mockResolvedValue({ items: [record], total: 1 }) };
  render(<DispensingPage api={api} active />);
  const navigation = screen.getByRole('group', { name: 'Dispensing sections' });
  expect(within(navigation).getAllByRole('button').map(button => button.textContent)).toEqual(['Dispense', 'Fill Prescription', 'History', 'Verify Stock', 'Balance Sheet', 'Stock Reconciliation']);
  await userEvent.click(within(navigation).getByRole('button', { name: 'Stock Reconciliation', exact: true }));
  expect(await screen.findByLabelText('Physical balance for batch 1')).toBeVisible();
  await userEvent.click(within(navigation).getByRole('button', { name: 'History', exact: true }));
  const table = await screen.findByRole('table', { name: 'Dispense history' });
  expect(table).toHaveTextContent('Stock adjustment · No patient');
  expect(table).toHaveTextContent('Consumed period-end adjustment');
  expect(table).toHaveTextContent('Count employee');
});
