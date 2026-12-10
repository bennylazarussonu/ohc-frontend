import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DispensingPage } from '../src/dispensing.jsx';

const record = { id: 'a'.repeat(24), number: 7, kind: 'OPD_PRESCRIPTION', worker: { name: 'DEMO Return Worker' }, items: [{ item_name: 'Test medicine', brand: 'Brand', batch_number: 3, units: 6, returned_units: 1, net_units: 5, per_unit_cost: '1.25' }], handler: { name: 'Staff', username: 'staff' }, created_at: '2026-11-16T10:00:00Z' };
const preview = { dispense_id: record.id, number: 7, worker: record.worker, rows: [{ allocation_index: 0, medicine_name: 'Test medicine', brand: 'Brand', batch_number: 3, expiry_date: '2028-11-30', dispensed_units: 6, returned_units: 1, net_units: 5, returnable_units: 5, eligible: true, batch_version: 4 }], returns: [], return_count: 0 };
function server(shown = preview) {
  return { request: vi.fn().mockResolvedValue(shown), post: vi.fn(async path => path.endsWith('/history/search') ? { items: [record], total: 1 } : path.endsWith('/prescriptions/search') ? { items: [], total: 0 } : { id: 'returned', number: 2 }) };
}
async function open(api) {
  render(<DispensingPage api={api} canReturn />);
  await userEvent.click(screen.getByRole('button', { name: 'History', exact: true }));
  expect(await screen.findByText('Returned 1 · Net kept 5')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Return unused · Entry 7' }));
  const dialog = await screen.findByRole('dialog', { name: 'Return unused medicines' });
  await within(dialog).findByLabelText('Return quantity for allocation 1'); return dialog;
}
async function enter(dialog, units = '2') {
  await userEvent.type(within(dialog).getByLabelText('Return quantity for allocation 1'), units);
  await userEvent.type(within(dialog).getByLabelText('Return reason'), 'Unused medicines accepted after checking');
  await userEvent.click(within(dialog).getByRole('checkbox'));
}

it('returns only against an original allocation and keeps the original dispense values visible', async () => {
  const api = server(), dialog = await open(api);
  expect(within(dialog).getByLabelText('Return quantity for allocation 1')).toHaveAttribute('max', '5');
  expect(within(dialog).getByText(/do not reopen supplied quantities/)).toBeVisible();
  await enter(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  await screen.findByText('Return 2 saved. Stock restored to the original batch.');
  const calls = api.post.mock.calls.filter(([path]) => path.endsWith('/returns'));
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toEqual({ request_key: expect.any(String), reason: 'Unused medicines accepted after checking', stock_checked: true, items: [{ allocation_index: 0, units: 2, batch_version: 4 }] });
  expect(calls[0][1]).not.toHaveProperty('batch_id');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('blocks excessive input and requires a reason and checked stock', async () => {
  const api = server(), dialog = await open(api);
  await enter(dialog, '6');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  expect(api.post.mock.calls.some(([path]) => path.endsWith('/returns'))).toBe(false);
  await userEvent.clear(within(dialog).getByLabelText('Return quantity for allocation 1'));
  await userEvent.type(within(dialog).getByLabelText('Return quantity for allocation 1'), '1');
  await userEvent.click(within(dialog).getByRole('checkbox'));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  expect(api.post.mock.calls.some(([path]) => path.endsWith('/returns'))).toBe(false);
});

it('freezes an unknown save outcome and recovers the exact return after closing and resuming', async () => {
  const api = server(), original = api.post; let reject;
  api.post = vi.fn((path, body) => path.endsWith('/returns') ? new Promise((_resolve, fail) => { reject = fail; }) : original(path, body));
  const dialog = await open(api); await enter(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  expect(screen.getByRole('button', { name: 'History', exact: true })).toBeDisabled();
  const request = api.post.mock.calls.find(([path]) => path.endsWith('/returns'))[1];
  await act(async () => reject(new TypeError('Connection lost')));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Connection lost');
  expect(within(dialog).getByLabelText('Return quantity for allocation 1')).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Resume last return' }));
  api.post.mockImplementation(async path => path.endsWith('/returns') ? { number: 2 } : { items: [record], total: 1 });
  await userEvent.click(screen.getByRole('button', { name: 'Retry unchanged return' }));
  await waitFor(() => expect(api.post.mock.calls.filter(([path]) => path.endsWith('/returns'))).toHaveLength(2));
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/returns'))[1][1]).toEqual(request);
});

it('reloads current batch versions after a known conflict while retaining entered quantities', async () => {
  const api = server(), original = api.post; let fail = true;
  api.post = vi.fn((path, body) => { if (path.endsWith('/returns') && fail) { fail = false; throw Object.assign(new Error('Batch changed'), { status: 409 }); } return original(path, body); });
  const dialog = await open(api); await enter(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  await within(dialog).findByText('Batch changed');
  api.request.mockResolvedValue({ ...preview, rows: [{ ...preview.rows[0], batch_version: 5, returned_units: 2, returnable_units: 4 }] });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload return details' }));
  await waitFor(() => expect(within(dialog).getByLabelText('Return quantity for allocation 1')).toHaveAttribute('max', '4'));
  expect(within(dialog).getByLabelText('Return quantity for allocation 1')).toHaveValue(2);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save return' }));
  await waitFor(() => expect(api.post.mock.calls.filter(([path]) => path.endsWith('/returns'))).toHaveLength(2));
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/returns'))[1][1].items[0].batch_version).toBe(5);
});

it('does not offer return actions to read-only users', async () => {
  const api = server(); render(<DispensingPage api={api} canReturn={false} />);
  await userEvent.click(screen.getByRole('button', { name: 'History', exact: true }));
  await screen.findByText('Returned 1 · Net kept 5');
  expect(screen.queryByRole('button', { name: /Return unused/ })).not.toBeInTheDocument();
});
