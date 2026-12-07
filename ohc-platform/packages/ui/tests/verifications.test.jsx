import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { StockVerification } from '../src/verifications.jsx';

const row = { id: 'a'.repeat(24), number: 7, batch_version: 2, item_name: 'Counted medicine', brand: 'Brand', expiry_date: '2028-01-31', current_units: 3, dispensed_units: 2, status: 'UNVERIFIED', verification: null };
const observation = { number: 1, batch_id: row.id, stock: { number: row.number, item_name: row.item_name, brand: row.brand, expiry_date: row.expiry_date }, expected_units: 3, physical_units: 3, difference: 0, status: 'VERIFIED', handler: { name: 'Verifier' }, verified_on: '2026-11-06T06:00:00Z' };
function server() {
  return { request: vi.fn().mockResolvedValue({ verification_date: '2026-11-06', items: [row], total: 1, counts: { UNVERIFIED: 1, VERIFIED: 0, DISPUTE: 0 } }), post: vi.fn().mockResolvedValue(observation) };
}
async function open(api) {
  render(<StockVerification api={api} active />);
  await userEvent.click(await screen.findByRole('button', { name: 'Verify batch 7' }));
  return screen.findByRole('dialog', { name: 'Verify Stock' });
}

it('verifies physical remaining units including zero using the displayed batch version and day', async () => {
  const api = server(); const dialog = await open(api);
  await userEvent.type(within(dialog).getByLabelText('Physical remaining units'), '0');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Verify', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/dispensing/verification/' + row.id, expect.objectContaining({ physical_units: 0, batch_version: 2, verification_date: '2026-11-06' })));
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('expected_units');
  expect(await screen.findByText('Stock verified successfully')).toBeVisible();
});

it('recovers a lost verification response without allowing a changed physical count', async () => {
  const api = server(); let reject;
  api.post.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const dialog = await open(api);
  await userEvent.type(within(dialog).getByLabelText('Physical remaining units'), '3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Verify', exact: true }));
  expect(within(dialog).getByRole('button', { name: 'Dismiss Verify Stock' })).toBeDisabled();
  const body = api.post.mock.calls[0][1];
  await act(async () => reject(new TypeError('Failed to fetch')));
  expect(within(dialog).getByLabelText('Physical remaining units')).toBeDisabled();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Resume verification' }));
  await userEvent.click(screen.getByRole('button', { name: 'Retry unchanged verification' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  expect(api.post.mock.calls[1][1]).toEqual(body);
});

it('retains the recorded expected/physical quantities and flags stock changes after verification', async () => {
  const api = server();
  api.request.mockResolvedValue({ verification_date: '2026-11-06', total: 1, counts: { UNVERIFIED: 0, VERIFIED: 1, DISPUTE: 0 }, items: [{ ...row, brand: 'Changed brand', expiry_date: '2029-01-31', current_units: 2, status: 'VERIFIED', verification: observation, changed_since_verification: true }] });
  render(<StockVerification api={api} active />);
  await screen.findByRole('table');
  await userEvent.click(screen.getByRole('button', { name: 'Verified (1)', exact: true }));
  expect(await screen.findByText('Changed since verification')).toBeVisible();
  expect(screen.getByText('Current stock: 2')).toBeVisible();
  expect(screen.getByText('Brand', { selector: 'td', exact: true })).toBeVisible();
  expect(screen.queryByText('Changed brand')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Verify batch 7' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /resolve|delete|export|edit/i })).not.toBeInTheDocument();
});

it('requires closing and reloading before recounting a stale batch', async () => {
  const api = server(); api.post.mockRejectedValueOnce(Object.assign(new Error('Stock changed after this list was loaded'), { status: 409 }));
  const dialog = await open(api);
  await userEvent.type(within(dialog).getByLabelText('Physical remaining units'), '3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Verify', exact: true }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Stock changed');
  api.request.mockResolvedValue({ verification_date: '2026-11-06', total: 1, counts: { UNVERIFIED: 1, VERIFIED: 0, DISPUTE: 0 }, items: [{ ...row, batch_version: 3, current_units: 2 }] });
  await userEvent.click(within(dialog).getByRole('button', { name: "Reload today's stock" }));
  await userEvent.click(await screen.findByRole('button', { name: 'Verify batch 7' }));
  expect(screen.getByLabelText('Physical remaining units')).toHaveValue(null);
});
