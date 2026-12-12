import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PrescriptionQueue, PrescriptionQuickFill } from '../src/prescription-fills.jsx';

const order = { id: 'a'.repeat(24), number: 3, version: 1, worker: { name: 'PRESCRIPTION WORKER', number: 7, employee_id: 'EMP-7' }, complaint: 'Headache', encounter_date: '2026-11-06', status: 'PENDING' };
const row = { id: 'b'.repeat(24), medicine_id: 'c'.repeat(24), medicine_name: 'Ordered medicine', frequency: 'BID', days: 3, target_units: 6, supplied_units: 0, outstanding_units: 6, manual_target: false, stock_options: [{ id: 'option', brand: 'Brand', per_unit_cost: '1.2500', expiry_date: '2028-01-31', available_units: 7, batches: [{ batch_id: 'd'.repeat(24), batch_version: 1 }, { batch_id: 'e'.repeat(24), batch_version: 1 }] }] };
const shown = { ...order, worker_available: true, worker_version: 1, rows: [row] };
function server(preview = shown) {
  return { request: vi.fn().mockResolvedValue(preview), post: vi.fn(async path => path.endsWith('/search') ? { items: [order], total: 1 } : { id: 'saved', number: 1, kind: 'OPD_PRESCRIPTION', worker: order.worker, total_cost: '5.00' }) };
}
async function open(api, props = {}) {
  render(<PrescriptionQueue api={api} active {...props} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Fill Prescription 3' }));
  return screen.findByRole('dialog', { name: 'Fill Prescription' });
}

it('uses the full compatible batch set and explicit partial quantity without closing other outstanding lines', async () => {
  const api = server(); const saved = vi.fn();
  const dialog = await open(api, { onSaved: saved });
  expect(await within(dialog).findByText('Ordered medicine')).toBeVisible();
  expect(within(dialog).getByLabelText('Units to dispense for medicine 1')).toHaveValue(6);
  await userEvent.clear(within(dialog).getByLabelText('Units to dispense for medicine 1'));
  await userEvent.type(within(dialog).getByLabelText('Units to dispense for medicine 1'), '4');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const data = api.post.mock.calls.find(([path]) => path.endsWith('/fill'))[1];
  expect(data.items).toEqual([{ prescription_id: row.id, units: 4, batches: row.stock_options[0].batches }]);
  expect(data).not.toHaveProperty('worker_id');
  expect(data.worker_version).toBe(1);
});

it('shows the expiry split and sends both batches in one save, retaining partial outstanding quantities', async () => {
  const option = { ...row.stock_options[0], per_unit_cost: null, batch_details: [
    { batch_id: 'd'.repeat(24), number: 1, manufacturer_batch: 'EARLY-LOT', available_units: 2, expiry_date: '2028-01-31', per_unit_cost: '1.25' },
    { batch_id: 'e'.repeat(24), number: 2, manufacturer_batch: 'NEXT-LOT', available_units: 5, expiry_date: '2029-01-31', per_unit_cost: '2.00' },
  ] };
  const api = server({ ...shown, rows: [{ ...row, stock_options: [option] }] });
  const saved = vi.fn(); const dialog = await open(api, { onSaved: saved });
  const allocation = await within(dialog).findByLabelText('Batch allocation for medicine 1');
  expect(allocation).toHaveTextContent('EARLY-LOT');
  expect(allocation).toHaveTextContent('2 units · ₹1.25/unit');
  expect(allocation).toHaveTextContent('NEXT-LOT');
  expect(allocation).toHaveTextContent('4 units · ₹2.00/unit');
  expect(within(dialog).getByText('After supply: 0 outstanding')).toBeVisible();
  const units = within(dialog).getByLabelText('Units to dispense for medicine 1');
  expect(units).toHaveAttribute('max', '6');
  await userEvent.clear(units); await userEvent.type(units, '3');
  expect(await within(dialog).findByLabelText('Batch allocation for medicine 1')).toHaveTextContent('1 units · ₹2.00/unit');
  expect(within(dialog).getByText('After supply: 3 outstanding')).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const fills = api.post.mock.calls.filter(([path]) => path.endsWith('/fill'));
  expect(fills).toHaveLength(1);
  expect(fills[0][1].items).toEqual([{ prescription_id: row.id, units: 3, batches: option.batches }]);
});

it('records a manual intended total before stock is available without issuing a fill', async () => {
  const manual = { ...row, frequency: 'As directed', days: null, target_units: null, outstanding_units: null, manual_target: true, stock_options: [] };
  const api = server({ ...shown, rows: [manual] });
  const dialog = await open(api);
  const total = await within(dialog).findByLabelText('Total intended quantity for medicine 1');
  expect(total).toBeEnabled();
  await userEvent.type(total, '4');
  api.request.mockResolvedValue({ ...shown, version: 2, rows: [{ ...manual, target_units: 4, outstanding_units: 4 }] });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save intended total for medicine 1' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/target$/), expect.objectContaining({ target_units: 4, prescription_id: row.id, worker_version: 1 })));
  expect(api.post.mock.calls.some(([path]) => path.endsWith('/fill'))).toBe(false);
  expect(await within(dialog).findByText('Intended total saved.')).toBeVisible();
});

it('recovers a lost intended-total response using the same request after reopening', async () => {
  const manual = { ...row, frequency: 'As directed', days: null, target_units: null, outstanding_units: null, manual_target: true, stock_options: [] };
  const api = server({ ...shown, rows: [manual] }); const original = api.post;
  let calls = 0;
  api.post = vi.fn((path, data) => {
    if (path.endsWith('/target') && calls++ === 0) return Promise.reject(new TypeError('Failed to fetch'));
    return original(path, data);
  });
  const dialog = await open(api);
  await userEvent.type(await within(dialog).findByLabelText('Total intended quantity for medicine 1'), '4');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save intended total for medicine 1' }));
  await within(dialog).findByRole('alert');
  const body = api.post.mock.calls.find(([path]) => path.endsWith('/target'))[1];
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Resume last fill' }));
  api.request.mockResolvedValue({ ...shown, version: 2, rows: [{ ...manual, target_units: 4, outstanding_units: 4 }] });
  await userEvent.click(screen.getByRole('button', { name: 'Confirm dispensing save' }));
  await waitFor(() => expect(api.post.mock.calls.filter(([path]) => path.endsWith('/target'))).toHaveLength(2));
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/target'))[1][1]).toEqual(body);
});

it('requires a total intended quantity for manual frequencies and retains unknown lines', async () => {
  const manual = { ...row, frequency: 'As directed', days: null, target_units: null, outstanding_units: null, manual_target: true };
  const api = server({ ...shown, rows: [manual] });
  const dialog = await open(api);
  const target = await within(dialog).findByLabelText('Total intended quantity for medicine 1');
  expect(target).toHaveValue(null);
  await userEvent.type(target, '8');
  await userEvent.type(within(dialog).getByLabelText('Units to dispense for medicine 1'), '3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/fill$/), expect.objectContaining({ items: [expect.objectContaining({ target_units: 8, units: 3 })] })));
});

it('freezes an uncertain save and retries the exact request after close and resume', async () => {
  const api = server(); const original = api.post; let finish;
  api.post = vi.fn((path, data) => path.endsWith('/fill') ? new Promise((resolve, reject) => { finish = { resolve, reject }; }) : original(path, data));
  const dialog = await open(api);
  await within(dialog).findByText('Ordered medicine');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  expect(within(dialog).getByRole('button', { name: 'Dismiss Fill Prescription' })).toBeDisabled();
  const data = api.post.mock.calls.find(([path]) => path.endsWith('/fill'))[1];
  await act(async () => finish.reject(new TypeError('Failed to fetch')));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Failed to fetch');
  expect(within(dialog).getByLabelText('Units to dispense for medicine 1')).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Resume last fill' }));
  const resumed = await screen.findByRole('dialog', { name: 'Fill Prescription' });
  await userEvent.click(within(resumed).getByRole('button', { name: 'Confirm dispensing save' }));
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/fill'))[1][1]).toEqual(data);
  await act(async () => finish.resolve({ id: 'saved', number: 1, worker: order.worker }));
});

it('reloads a rejected stale preview while retaining quantities on the same clinical line', async () => {
  const api = server(); const original = api.post; let fail = true;
  api.post = vi.fn((path, data) => { if (path.endsWith('/fill') && fail) { fail = false; return Promise.reject(Object.assign(new Error('Prescription changed'), { status: 409 })); } return original(path, data); });
  const dialog = await open(api);
  await within(dialog).findByText('Ordered medicine');
  await userEvent.clear(within(dialog).getByLabelText('Units to dispense for medicine 1'));
  await userEvent.type(within(dialog).getByLabelText('Units to dispense for medicine 1'), '2');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Prescription changed');
  api.request.mockResolvedValue({ ...shown, version: 2, rows: [{ ...row, supplied_units: 1, outstanding_units: 5 }] });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload prescription and stock' }));
  await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
  expect(within(dialog).getByLabelText('Units to dispense for medicine 1')).toHaveValue(2);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/fill$/), expect.objectContaining({ opd_version: 2 })));
});

it('shows unavailable/unlinked lines and keeps patient filters in POST bodies', async () => {
  const api = server({ ...shown, rows: [{ ...row, stock_options: [], issue: 'CATALOGUE_LINK_REQUIRED' }] });
  render(<PrescriptionQueue api={api} active />);
  await userEvent.type(screen.getByLabelText('Search prescription worker'), 'PATIENT');
  await userEvent.type(screen.getByLabelText('Search prescription complaint'), 'head');
  await userEvent.click(screen.getByRole('button', { name: 'Clear Dates' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/dispensing/prescriptions/search', expect.objectContaining({ search: 'PATIENT', complaint: 'head', date_from: null, date_to: null })));
  await userEvent.click(await screen.findByRole('button', { name: 'Fill Prescription 3' }));
  const dialog = await screen.findByRole('dialog', { name: 'Fill Prescription' });
  expect(await within(dialog).findByText(/Ask the Doctor to select/)).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Dispense', exact: true })).toBeDisabled();
});


it('carries the exact requested line quantity into quick fill without selecting another line of the same medicine', async () => {
  const second = { ...row, id: 'f'.repeat(24) };
  const api = server({ ...shown, rows: [row, second] });
  render(<PrescriptionQuickFill api={api} record={order} requestedQuantities={[{ prescription_id: row.id, medicine_id: row.medicine_id, units: 2 }]} onClose={() => {}} onSaved={() => {}} />);
  const dialog = await screen.findByRole('dialog', { name: 'Fill Prescription' });
  expect(await within(dialog).findByLabelText('Units to dispense for medicine 1')).toHaveValue(2);
  expect(within(dialog).getByLabelText('Units to dispense for medicine 2')).toHaveValue(null);
  api.request.mockResolvedValue({ ...shown, status: 'PARTIAL', rows: [{ ...row, supplied_units: 2, outstanding_units: 4 }, second] });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dispense', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/fill$/), expect.objectContaining({ items: [{ prescription_id: row.id, units: 2, batches: row.stock_options[0].batches }] })));
  expect(await within(dialog).findByRole('status', { name: 'Supply saved' })).toHaveTextContent('Supply saved');
  expect(await within(dialog).findByText('The remaining quantities below are still pending.')).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Continue supply', exact: true }));
  expect(within(dialog).getByLabelText('Units to dispense for medicine 1')).toHaveValue(null);
});

it('blocks a stale requested quantity above the current stock even on direct form submission', async () => {
  const api = server({ ...shown, rows: [{ ...row, stock_options: [{ ...row.stock_options[0], available_units: 1 }] }] });
  render(<PrescriptionQuickFill api={api} record={order} requestedQuantities={[{ prescription_id: row.id, medicine_id: row.medicine_id, units: 3 }]} onClose={() => {}} onSaved={() => {}} />);
  const dialog = await screen.findByRole('dialog', { name: 'Fill Prescription' });
  const units = await within(dialog).findByLabelText('Units to dispense for medicine 1');
  expect(units).toHaveValue(3);
  expect(units).toHaveAttribute('max', '1');
  fireEvent.submit(units.closest('form'));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('remaining');
  expect(api.post.mock.calls.some(([path]) => path.endsWith('/fill'))).toBe(false);
});
