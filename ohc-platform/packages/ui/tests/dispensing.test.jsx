import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DispensingPage } from '../src/dispensing.jsx';

const person = { id: 'a'.repeat(24), number: 7, version: 1, name: 'REGISTER WORKER', employee_id: 'EMP-7', id_status: 'Not recorded' };
const batch = { id: 'b'.repeat(24), number: 3, version: 1, medicine_id: 'c'.repeat(24), item_name: 'Test medicine', brand: 'Test brand', vendor: 'Supplier', units: 5, available_units: 5, per_unit_cost: '1.2500', expiry_date: '2028-01-31' };
const saved = { id: 'saved', number: 1, kind: 'REGULAR', worker: person, items: [{ ...batch, batch_id: batch.id, batch_number: 3, units: 2, amount: '2.50' }], handler: { name: 'Clinic Staff', username: 'staff', role: 'EMPLOYEE' }, total_cost: '2.50', dispensing_date: '2026-11-05', created_at: '2026-11-05T12:00:00Z' };
function server() {
  return { request: vi.fn(async path => path.startsWith('/dispensing/stock/') ? { ...batch, version: 2, units: 3, available_units: 3 } : { items: [batch], total: 1 }),
    post: vi.fn(async path => path === '/workers/search' ? { items: [person], total: 1 } : path.endsWith('/history/search') ? { items: [saved], total: 1 } : saved) };
}
async function enter() {
  await userEvent.type(screen.getByLabelText('Search worker', { exact: true }), 'REGISTER');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 7' }));
  await userEvent.type(screen.getByLabelText('Search medicine stock'), 'Test');
  await userEvent.click(await screen.findByRole('button', { name: 'Add batch 3' }));
  await userEvent.clear(screen.getByLabelText('Units for batch 3'));
  await userEvent.type(screen.getByLabelText('Units for batch 3'), '2');
}

it('uses an existing worker and a real batch, then clears the draft after successful dispensing', async () => {
  const api = server(); const changed = vi.fn(); render(<DispensingPage api={api} onStockChanged={changed} />);
  expect(screen.queryByRole('button', { name: 'Add New Worker' })).not.toBeInTheDocument();
  expect(screen.queryByText(/before adding a new worker/)).not.toBeInTheDocument();
  await enter();
  await userEvent.click(screen.getByRole('button', { name: 'Dispense Medicine' }));
  await screen.findByText('Dispensing 1 saved');
  const data = api.post.mock.calls.find(([path]) => path === '/dispensing')[1];
  expect(data).toEqual({ request_key: expect.any(String), worker_id: person.id, worker_version: 1, items: [{ batch_id: batch.id, batch_version: 1, units: 2 }] });
  expect(changed).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('Units for batch 3')).not.toBeInTheDocument();
});

it('retains draft and retry identity on failure and locks controls during a pending save', async () => {
  const api = server(); let finish;
  const original = api.post;
  api.post = vi.fn((path, data) => path === '/dispensing' ? new Promise((resolve, reject) => { finish = { resolve, reject }; }) : original(path, data));
  render(<DispensingPage api={api} />); await enter();
  await userEvent.click(screen.getByRole('button', { name: 'Dispense Medicine' }));
  expect(screen.getByRole('button', { name: 'History', exact: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Remove batch 3' })).toBeDisabled();
  const key = api.post.mock.calls.find(([path]) => path === '/dispensing')[1].request_key;
  await act(async () => finish.reject(new Error('Connection lost')));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
  expect(screen.getByLabelText('Units for batch 3')).toHaveValue(2);
  await userEvent.click(screen.getByRole('button', { name: 'Dispense Medicine' }));
  expect(api.post.mock.calls.filter(([path]) => path === '/dispensing')[1][1].request_key).toBe(key);
  await act(async () => finish.resolve(saved));
});

it('recovers from stale stock without dropping requested quantities or its retry identity', async () => {
  const api = server(); const original = api.post; let first = true;
  api.post = vi.fn((path, data) => { if (path === '/dispensing' && first) { first = false; return Promise.reject(Object.assign(new Error('Batch changed. Refresh stock.'), { status: 409 })); } return original(path, data); });
  render(<DispensingPage api={api} />); await enter();
  await userEvent.click(screen.getByRole('button', { name: 'Dispense Medicine' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Batch changed');
  const key = api.post.mock.calls.find(([path]) => path === '/dispensing')[1].request_key;
  await userEvent.click(screen.getByRole('button', { name: 'Refresh selected stock' }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith('/dispensing/stock/' + batch.id));
  expect(screen.getByLabelText('Units for batch 3')).toHaveValue(2);
  await userEvent.click(screen.getByRole('button', { name: 'Dispense Medicine' }));
  await screen.findByText('Dispensing 1 saved');
  const retry = api.post.mock.calls.filter(([path]) => path === '/dispensing')[1][1];
  expect(retry.items[0].batch_version).toBe(2);
  expect(retry.request_key).toBe(key);
});

it('prevents adding the same batch twice and permits removal and reselection', async () => {
  const api = server(); render(<DispensingPage api={api} />); await enter();
  await userEvent.type(screen.getByLabelText('Search medicine stock'), 'Test');
  expect(await screen.findByRole('button', { name: 'Add batch 3' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Remove batch 3' }));
  expect(screen.queryByLabelText('Units for batch 3')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Add batch 3' }));
  expect(screen.getByLabelText('Units for batch 3')).toHaveValue(1);
});

it('shows immutable history with original date controls and no edit, delete or export flow', async () => {
  const api = server(); render(<DispensingPage api={api} />);
  await userEvent.click(screen.getByRole('button', { name: 'History', exact: true }));
  const table = await screen.findByRole('table', { name: 'Dispense history' });
  expect(within(table).getByText('REGISTER WORKER')).toBeVisible();
  expect(within(table).getByText('Regular')).toBeVisible();
  await userEvent.type(screen.getByLabelText('Search dispensing history'), 'staff');
  await userEvent.click(screen.getByRole('button', { name: 'Clear Dates' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/dispensing/history/search', expect.objectContaining({ search: 'staff', date_from: null, date_to: null })));
  await userEvent.click(screen.getByRole('button', { name: 'Reset', exact: true }));
  expect(screen.getByLabelText('Search dispensing history')).toHaveValue('');
  expect(screen.getByLabelText('History from date').value).not.toBe('');
  expect(screen.queryByRole('button', { name: /edit|delete|export/i })).not.toBeInTheDocument();
});
