import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { NewIndentDialog, CompareDialog } from '../src/pharmacy.jsx';

const suppliers = [{ id: 'a', name: 'Pharmacy A' }, { id: 'b', name: 'Pharmacy B' }];
const item = { id: 'line', medicine_id: 'medicine', name: 'Demo medicine', quantity: 100, unit: 'tablets', brand: '' };

it('carries catalogue identity and approved suppliers into one send action', async () => {
  const onSaved = vi.fn();
  const api = { request: vi.fn(async path => path.includes('partners') ? { items: suppliers } : { items: [{ id: 'medicine', name: item.name, brands: [] }] }), post: vi.fn().mockResolvedValue({ id: 'indent' }) };
  render(<NewIndentDialog api={api} onClose={() => {}} onSaved={onSaved} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add Demo medicine', exact: true }));
  await userEvent.clear(screen.getByLabelText('Quantity for Demo medicine'));
  await userEvent.type(screen.getByLabelText('Quantity for Demo medicine'), '100');
  await userEvent.click(screen.getByRole('button', { name: 'Send for quotations', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pharmacy/indents', expect.objectContaining({ supplier_ids: ['a', 'b'], items: [expect.objectContaining({ medicine_id: 'medicine', quantity: 100 })] })));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

it('prefills split allocations and confirms all supplier orders with one action', async () => {
  const indent = { id: 'indent', code: 'IND-00001', version: 3, items: [item], suppliers, quotes: suppliers.map((supplier, index) => ({ supplier_id: supplier.id, supplier_name: supplier.name, version: 1, delivery_days: 2, valid_until: '2099-01-01', delivery_charge: '10', lines: [{ item_id: 'line', quantity: index ? 100 : 60, unit_price: index ? '2' : '1.25', tax_percent: '5' }] })), suggested_allocations: suppliers.map((supplier, index) => ({ item_id: 'line', supplier_id: supplier.id, quantity: index ? 40 : 60, quote_version: 1 })) };
  const api = { post: vi.fn(async path => path.endsWith('/preview') ? { issues: [], remaining: [], total: '182.75', orders: [] } : { ...indent, status: 'ordered', orders: [] }) };
  const onSaved = vi.fn();
  render(<CompareDialog api={api} indent={indent} onClose={() => {}} onSaved={onSaved} />);
  expect(screen.getByLabelText('Demo medicine quantity from Pharmacy A')).toHaveValue(60);
  expect(screen.getByLabelText('Demo medicine quantity from Pharmacy B')).toHaveValue(40);
  expect(screen.getByText('100 / 100 allocated', { exact: true })).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm supplier orders', exact: true })).toBeEnabled());
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/confirm'))).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Confirm supplier orders', exact: true }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(api.post.mock.calls.filter(([path]) => path.endsWith('/confirm'))).toHaveLength(1);
});

it('uses medicine purchasing defaults without staff re-entering quantity and unit', async () => {
  const api = { request: vi.fn(async path => path.includes('partners') ? { items: suppliers } : { items: [{ id: 'medicine', name: item.name, brands: [], defaults: { unit: 'tablets', usual_quantity: 120, pack_size: 10 } }] }), post: vi.fn().mockResolvedValue({ id: 'indent' }) };
  render(<NewIndentDialog api={api} onClose={() => {}} onSaved={() => {}} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add Demo medicine', exact: true }));
  expect(screen.getByLabelText('Quantity for Demo medicine')).toHaveValue(120);
  expect(screen.getByLabelText('Unit for Demo medicine')).toHaveValue('tablets');
  await userEvent.click(screen.getByRole('button', { name: 'Send for quotations', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/pharmacy/indents', expect.objectContaining({ items: [expect.objectContaining({ quantity: 120, unit: 'tablets' })] })));
});
