import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PharmacyVendors } from '../src/pharmacy-vendors.jsx';
import { NewIndentDialog } from '../src/pharmacy.jsx';

it('edits vendor status with its current version and retains the table flow', async () => {
  const vendor = { id: 'vendor', name: 'Demo Distributor', number: 'VEN-1', version: 3, active: true, receipt_count: 2 };
  const api = { request: vi.fn().mockResolvedValue({ items: [vendor], total: 1 }), patch: vi.fn().mockResolvedValue(vendor) };
  render(<PharmacyVendors api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit', exact: true }));
  await userEvent.selectOptions(screen.getByLabelText('Vendor status'), 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/pharmacy/vendors/vendor', expect.objectContaining({ name: vendor.name, version: 3, active: false })));
});

it('keeps supply identity and catalogue unit in a mixed indent payload', async () => {
  const api = { request: vi.fn(async path => path.includes('partners') ? { items: [{ id: 'partner', name: 'Pharmacy' }] } : { items: [{ id: 'device', kind: 'device', name: 'Demo device', brands: [], defaults: { unit: 'pieces', usual_quantity: 2 } }] }), post: vi.fn().mockResolvedValue({ id: 'indent' }) };
  render(<NewIndentDialog api={api} onClose={() => {}} onSaved={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add Demo device', exact: true }));
  expect(screen.getByLabelText('Unit for Demo device')).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Send for quotations', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pharmacy/indents', expect.objectContaining({ items: [{ supply_id: 'device', kind: 'device', quantity: 2, unit: 'pieces', brand: '' }] })));
});
