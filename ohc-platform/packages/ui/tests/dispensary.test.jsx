import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DispensaryPage } from '../src/dispensary.jsx';

const medicine = { id: 'a'.repeat(24), version: 1, number: 1, drug_name_and_dose: 'Medicine A', brands: ['Brand A'] };
const second = { ...medicine, id: 'b'.repeat(24), number: 2, drug_name_and_dose: 'Medicine B' };
const items = [medicine, second].map((item, index) => ({ id: item.id, number: index + 1, matched: true, item_name: item.drug_name_and_dose, medicine_id: item.id, medicine: item }));
function server() {
  return {
    request: vi.fn(async path => path.startsWith('/bu-list') ? { items, total: 2 } : { items: [], total: 0 }),
    post: vi.fn(async path => path.endsWith('/preview') ? { total_cost: '4.00' } : { id: 'saved', number: 1, total_cost: '4.00', currency: 'INR' }),
    upload: vi.fn(),
  };
}

it('retains worksheet across tabs, reorders by stable row identity and saves only populated rows', async () => {
  const api = server();
  render(<DispensaryPage api={api} session={{ user: { role: 'EMPLOYEE' } }} />); await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  await screen.findByLabelText('Units for Medicine A');
  await userEvent.type(screen.getByLabelText('Supplier'), 'Vendor');
  await userEvent.type(screen.getByLabelText('Units for Medicine A'), '2');
  await userEvent.type(screen.getByLabelText('GST % for Medicine A'), '0');
  await userEvent.type(screen.getByLabelText('Cost per unit for Medicine A'), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Move Medicine B to top' }));
  expect(within(screen.getByRole('table', { name: 'Procurement worksheet' })).getAllByRole('row')[1]).toHaveTextContent('Medicine B');
  await userEvent.click(screen.getByRole('button', { name: 'Inventory', exact: true }));
  await screen.findByText('No available stock');
  await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  expect(screen.getByLabelText('Supplier')).toHaveValue('Vendor');
  expect(screen.getByLabelText('Units for Medicine A')).toHaveValue(2);
  expect(screen.queryByRole('button', { name: 'Add Item', exact: true })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Save Procurement', exact: true }));
  await screen.findByText('Procurement 1 saved');
  const data = api.post.mock.calls.find(([path]) => path === '/procurements')[1];
  expect(data.items).toEqual([{ medicine_id: medicine.id, medicine_version: 1, units: 2, brand: '', gst_rate: '0', unit_cost: '2', expiry_date: null }]);
  expect(screen.getByLabelText('Units for Medicine A')).toHaveValue(null);
});

it('retains a request key after an uncertain save and requires confirmation to clear the worksheet', async () => {
  const api = server();
  api.post.mockRejectedValueOnce(new Error('Connection lost'));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<DispensaryPage api={api} session={{ user: { role: 'ADMIN' } }} />); await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  await screen.findByLabelText('Units for Medicine A');
  await userEvent.type(screen.getByLabelText('Supplier'), 'Vendor');
  await userEvent.type(screen.getByLabelText('Units for Medicine A'), '2');
  await userEvent.type(screen.getByLabelText('GST % for Medicine A'), '0');
  await userEvent.type(screen.getByLabelText('Cost per unit for Medicine A'), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Save Procurement', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
  const key = api.post.mock.calls[0][1].request_key;
  await userEvent.click(screen.getByRole('button', { name: 'Clear All', exact: true }));
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByLabelText('Supplier')).toHaveValue('Vendor');
  await userEvent.click(screen.getByRole('button', { name: 'Save Procurement', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/procurements', expect.objectContaining({ request_key: key })));
  confirm.mockRestore();
});

it('blocks a partly entered row instead of silently dropping its values on Save', async () => {
  const api = server(); render(<DispensaryPage api={api} session={{ user: { role: 'EMPLOYEE' } }} />); await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  await screen.findByLabelText('Units for Medicine A');
  await userEvent.type(screen.getByLabelText('Supplier'), 'Vendor');
  await userEvent.type(screen.getByLabelText('Units for Medicine A'), '2');
  await userEvent.type(screen.getByLabelText('GST % for Medicine A'), '0');
  await userEvent.type(screen.getByLabelText('Cost per unit for Medicine A'), '2');
  await userEvent.type(screen.getByLabelText('Brand for Medicine B'), 'Partly entered');
  await userEvent.click(screen.getByRole('button', { name: 'Save Procurement', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Medicine B');
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Brand for Medicine B')).toHaveValue('Partly entered');
});

it('rounds displayed money identically to server Decimal half-up rounding', async () => {
  const api = server(); render(<DispensaryPage api={api} session={{ user: { role: 'EMPLOYEE' } }} />); await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  await screen.findByLabelText('Units for Medicine A');
  await userEvent.type(screen.getByLabelText('Units for Medicine A'), '1');
  await userEvent.type(screen.getByLabelText('GST % for Medicine A'), '0');
  await userEvent.type(screen.getByLabelText('Cost per unit for Medicine A'), '0.015');
  expect(screen.getByLabelText('Amount for Medicine A')).toHaveValue(0.02);
});

it('preserves imported catalogue rows outside BU membership when catalogue details refresh', async () => {
  const api = server();
  const imported = { ...medicine, id: 'c'.repeat(24), drug_name_and_dose: 'Imported medicine' };
  const initialRequest = api.request;
  api.request = vi.fn(path => path === `/medicines/${imported.id}` ? Promise.resolve({ ...imported, version: 2 }) : initialRequest(path));
  api.patch = vi.fn().mockResolvedValue({ ...imported, version: 2 });
  api.upload.mockResolvedValue({ valid: 1, invalid: 0, items: [{ row: 2, name: imported.drug_name_and_dose, error: null, data: { medicine_id: imported.id, medicine_version: 1, brand: '', units: 4, gst_rate: '0', unit_cost: '1.0000', expiry_date: null } }] });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<DispensaryPage api={api} session={{ user: { role: 'ADMIN' } }} />); await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
  await screen.findByLabelText('Units for Medicine A');
  await userEvent.upload(screen.getByLabelText('Procurement workbook (.xlsx or .xls)'), new File(['sheet'], 'receipt.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  await userEvent.click(screen.getByRole('button', { name: 'Preview Excel import' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Use imported worksheet' }));
  expect(screen.getByLabelText('Units for Imported medicine')).toHaveValue(4);
  await userEvent.click(screen.getByRole('button', { name: 'Edit medicine' }));
  await userEvent.clear(screen.getByLabelText('Medicine name and dose'));
  await userEvent.type(screen.getByLabelText('Medicine name and dose'), imported.drug_name_and_dose);
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(await screen.findByLabelText('Units for Imported medicine')).toHaveValue(4);
  await userEvent.click(screen.getByRole('button', { name: 'Reload catalogue details' }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith(`/medicines/${imported.id}`));
  expect(await screen.findByLabelText('Units for Imported medicine')).toHaveValue(4);
  api.request.mockImplementation(path => path === `/medicines/${imported.id}` ? Promise.reject(Object.assign(new Error('Medicine not found'), { status: 404 })) : initialRequest(path));
  await userEvent.click(screen.getByRole('button', { name: 'Reload catalogue details' }));
  expect(await screen.findByText('Restore the medicine in Medicines, then reload catalogue details.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Link medicine', exact: true })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Units for Imported medicine')).toHaveValue(4);
  confirm.mockRestore();
});
