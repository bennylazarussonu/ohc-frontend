import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PharmacyOrders, PurchasingMaster } from '../src/pharmacy-operations.jsx';

it('shows purchasing defaults and saves the version to the existing medicine', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [{ id: 'med', name: 'Demo medicine', defaults: { version: 2, unit: 'tablets', usual_quantity: 100, pack_size: 10 } }] }), patch: vi.fn().mockResolvedValue({ id: 'defaults' }) };
  render(<PurchasingMaster api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit defaults', exact: true }));
  expect(screen.getByLabelText('Quantity unit')).toHaveValue('tablets');
  await userEvent.clear(screen.getByLabelText('Usual order quantity'));
  await userEvent.type(screen.getByLabelText('Usual order quantity'), '200');
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/pharmacy/catalogue/med/defaults', { version: 2, unit: 'tablets', usual_quantity: 200, pack_size: 10 }));
});

it('blocks invoice issuance when the preview requires IRN integration', async () => {
  const party = { legal_name: 'Test Pharmacy', address: 'Test address', gstin: 'TEST', state_code: '24' };
  const api = { request: vi.fn().mockResolvedValue({ items: [{ id: 'order', code: 'PO-1', buyer_name: 'Test OHC', lines: [], delivery_charge: '0', total: '21' }], total: 1 }), post: vi.fn().mockResolvedValue({ issues: ['IRN integration is deferred'], seller: party, buyer: party, lines: [], freight: { tax_percent: '0' } }) };
  render(<PharmacyOrders api={api} internal={false} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Prepare invoice', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Prepare from stock', exact: true }));
  expect(await screen.findByText('IRN integration is deferred')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Issue invoice', exact: true })).toBeDisabled();
  expect(api.post).toHaveBeenCalledTimes(1);
});
