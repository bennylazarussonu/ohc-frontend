import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PurchaseDialog } from '../src/pharmacy-purchases.jsx';

const device = { id: 'device', name: 'Demo device', kind: 'device', expiry_tracking: 'not_applicable', unit: 'pieces' };
const snapshot = { vendor_snapshot: { name: 'Demo Distributor' }, invoice_number: 'EXT-1', invoice_date: '2026-11-12', total: '200.00', preview_token: 'preview', items: [{ product: device, quantity: 2, unit_cost: '100', line_total: '200.00', mrp: null, pack_size: 1, manufacturer_batch: '', expiry_date: null }] };
const catalogue = path => Promise.resolve({ items: path.includes('/vendors') ? [{ id: 'vendor', name: 'Demo Distributor', number: 'VEN-1' }] : [device] });

it('requires vendor and invoice before adding items, then reviews before receiving once', async () => {
  const api = { request: vi.fn(catalogue), post: vi.fn(async path => path.endsWith('/preview') ? snapshot : { ...snapshot, id: 'purchase', number: 'PUR-1' }) };
  const saved = vi.fn(); render(<PurchaseDialog api={api} onClose={() => {}} onSaved={saved} />);
  expect(screen.getByLabelText('Find item')).toBeDisabled();
  await screen.findByRole('option', { name: /Demo Distributor/ });
  await userEvent.selectOptions(screen.getByLabelText('Vendor', { exact: true }), 'vendor');
  await userEvent.type(screen.getByLabelText('Find vendor'), 'does not match');
  expect(screen.getByLabelText('Vendor', { exact: true })).toHaveValue('vendor');
  await userEvent.type(screen.getByLabelText('Invoice number'), 'EXT-1');
  await userEvent.click(await screen.findByRole('button', { name: 'Add Demo device', exact: true }));
  expect(screen.getByLabelText('Expiry for Demo device, row 1')).not.toBeRequired();
  expect(screen.getByLabelText('Pack MRP for Demo device, row 1')).not.toBeRequired();
  await userEvent.clear(screen.getByLabelText('Quantity for Demo device, row 1'));
  await userEvent.type(screen.getByLabelText('Quantity for Demo device, row 1'), '2');
  await userEvent.type(screen.getByLabelText('Unit cost including tax for Demo device, row 1'), '100');
  await userEvent.click(screen.getByRole('button', { name: 'Review purchase', exact: true }));
  expect(await screen.findByRole('dialog', { name: 'Review purchase' })).toBeVisible();
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith('/pharmacy/purchases/preview', expect.objectContaining({ vendor_id: 'vendor', invoice_number: 'EXT-1', items: [expect.objectContaining({ product_id: 'device', quantity: 2, expiry_date: null, mrp: null })] }));
  await userEvent.click(screen.getByRole('button', { name: 'Edit purchase', exact: true }));
  expect(screen.getByLabelText('Invoice number')).toHaveValue('EXT-1');
  expect(screen.getByLabelText('Quantity for Demo device, row 1')).toHaveValue(2);
  await userEvent.click(screen.getByRole('button', { name: 'Review purchase', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Receive stock', exact: true }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(api.post.mock.calls.filter(([path]) => path === '/pharmacy/purchases')).toHaveLength(1);
});

it('keeps invoice and item entries when a duplicate invoice is rejected', async () => {
  const error = Object.assign(new Error('This vendor invoice was already received as PUR-1.'), { status: 409 });
  const api = { request: vi.fn(catalogue), post: vi.fn().mockRejectedValue(error) };
  render(<PurchaseDialog api={api} initialProduct={device} onClose={() => {}} onSaved={() => {}} />);
  await screen.findByRole('option', { name: /Demo Distributor/ });
  await userEvent.selectOptions(screen.getByLabelText('Vendor', { exact: true }), 'vendor');
  await userEvent.type(screen.getByLabelText('Invoice number'), 'EXT-1');
  await userEvent.type(screen.getByLabelText('Unit cost including tax for Demo device, row 1'), '100');
  await userEvent.click(screen.getByRole('button', { name: 'Review purchase', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('already received');
  expect(screen.getByLabelText('Invoice number')).toHaveValue('EXT-1');
  expect(screen.getByLabelText('Unit cost including tax for Demo device, row 1')).toHaveValue(100);
  expect(api.post).toHaveBeenCalledTimes(1);
});
