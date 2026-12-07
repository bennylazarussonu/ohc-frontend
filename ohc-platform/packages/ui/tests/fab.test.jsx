import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FABPage } from '../src/fab.jsx';
import { FABHistoryPanel } from '../src/fab-history.jsx';

const zone = { id: 'a'.repeat(24), number: 1, version: 2, zone_name: 'Factory north', location: 'Gate one' };
const master = { id: 'b'.repeat(24), version: 1, drug_name_and_dose: 'FAB test medicine' };
const item = { template_id: 'c'.repeat(24), medicine_id: master.id, medicine_name: master.drug_name_and_dose, required_quantity: 5, current_quantity: 2, available_quantity: 2, expired_quantity: 0, central_available: 10, status: 'SHORT', batches: [{ id: 'd'.repeat(24), number: 1, version: 1, source_type: 'OPENING', brand: 'Opening', quantity: 2, per_unit_cost: '1.0000', expiry_date: '2028-01-31' }] };
const visit = { id: 'e'.repeat(24), number: 1, status: 'OPEN' };

it('opens activity for a specific visit and keeps the same filter for Excel', async () => {
  const api = { post: vi.fn(async (_path, payload) => payload.kind === 'visits' ? {
    items: [{ ...visit, started_at: '2026-11-06', started_by: { name: 'Employee' } }], total: 1, zone_name: zone.zone_name,
  } : { items: [], total: 0, zone_name: zone.zone_name }), request: vi.fn().mockRejectedValue(new Error('Export test')) };
  render(<FABHistoryPanel api={api} zoneId={zone.id} onBusyChange={() => {}} />);
  await userEvent.selectOptions(screen.getByLabelText('FAB history type'), 'visits');
  await userEvent.click(await screen.findByRole('button', { name: 'View visit 1' }));
  await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ kind: 'all', visit_id: visit.id })));
  await userEvent.click(await screen.findByRole('button', { name: 'Download History Excel' }));
  expect(JSON.parse(api.request.mock.calls[0][1].body)).toEqual(expect.objectContaining({ visit_id: visit.id }));
  await userEvent.click(screen.getByRole('button', { name: 'Back to visits' }));
  await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ kind: 'visits', visit_id: null })));
});
function server(open = true) {
  return { request: vi.fn(async path => path.includes('/suggestions') ? [master] : path.includes('/inventory') ? { zone, visit: open ? visit : null, inventory: [item] } : { items: [zone], total: 1 }),
    post: vi.fn().mockResolvedValue({ zone_version: 3, results: [{ template_id: item.template_id, consumed_quantity: 2, allocated_quantity: 3, final_quantity: 3, status: 'SUCCESS' }], skipped_medicines: 0 }) };
}
async function enter(api) {
  render(<FABPage api={api} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Select zone 1' }));
  await screen.findByRole('table', { name: 'FAB inventory', exact: true });
}

it('keeps zone selection and read-only batch inspection available without an open visit', async () => {
  const api = server(false); await enter(api);
  expect(screen.getByLabelText('Physical stock for FAB test medicine')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Save Inventory Changes' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'FAB test medicine', exact: true }));
  expect(await screen.findByRole('table', { name: 'FAB inventory batches' })).toHaveTextContent('Opening');
  await userEvent.click(screen.getByRole('button', { name: 'Open Visit', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/visits\/open$/), expect.objectContaining({ zone_version: 2 })));
});

it('configures required medicines and optional opening stock using catalogue identity', async () => {
  const api = server(); await enter(api);
  await userEvent.click(screen.getByRole('button', { name: 'Add to List', exact: true }));
  await userEvent.type(screen.getByLabelText('Search template medicine'), 'FAB');
  const form = screen.getByRole('form', { name: 'Configure FAB Template' });
  await userEvent.click(await within(form).findByRole('button', { name: 'FAB test medicine', exact: true }));
  await userEvent.type(within(form).getByLabelText('Required Quantity'), '5');
  await userEvent.type(within(form).getByLabelText('Opening Quantity (optional)'), '2');
  await userEvent.click(within(form).getByRole('button', { name: 'Save Template' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/templates$/), expect.objectContaining({ medicine_id: master.id, medicine_version: 1, required_quantity: 5, opening_quantity: 2, zone_version: 2 })));
});

it('sends physical zero and allocation quantities and recovers an unchanged uncertain save', async () => {
  const api = server(); api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await enter(api);
  await userEvent.type(screen.getByLabelText('Physical stock for FAB test medicine'), '0');
  await userEvent.type(screen.getByLabelText('Allocation for FAB test medicine'), '3');
  await userEvent.click(screen.getByRole('button', { name: 'Save Inventory Changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch');
  expect(screen.getByLabelText('Physical stock for FAB test medicine')).toBeDisabled();
  const body = api.post.mock.calls[0][1];
  expect(body.items).toEqual([{ template_id: item.template_id, physical_quantity: 0, allocation_quantity: 3 }]);
  expect(body.visit_id).toBe(visit.id);
  await userEvent.click(screen.getByRole('button', { name: 'Retry unchanged FAB save' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  expect(api.post.mock.calls[1][1]).toEqual(body);
  expect(await screen.findByText('FAB inventory changes saved successfully.')).toBeVisible();
});

it('retains skipped reconciliation counts for correction and keeps accepted counts usable', async () => {
  const api = server(); await enter(api);
  api.post.mockResolvedValueOnce({ zone_version: 3, skipped_medicines: 1, results: [{ template_id: item.template_id, status: 'SKIPPED_PHYSICAL_GREATER_THAN_SYSTEM' }] });
  await userEvent.click(screen.getByRole('button', { name: 'Reconcile Stock', exact: true }));
  const dialog = screen.getByRole('dialog', { name: 'Reconcile Stock' });
  await userEvent.type(within(dialog).getByLabelText('Physical count for FAB test medicine'), '3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Reconciliation' }));
  expect(await screen.findByText(/count\(s\).*skipped/)).toBeVisible();
  const refreshed = await screen.findByRole('dialog', { name: 'Reconcile Stock' });
  expect(within(refreshed).getByLabelText('Physical count for FAB test medicine')).toHaveValue(3);
});

it('allows an explicit batch correction with its current version and required reason', async () => {
  const api = server(); await enter(api);
  await userEvent.click(screen.getByRole('button', { name: 'FAB test medicine', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Adjust batch 1', exact: true }));
  const dialog = screen.getByRole('dialog', { name: 'Adjust Batch' });
  await userEvent.clear(within(dialog).getByLabelText('Corrected batch quantity'));
  await userEvent.type(within(dialog).getByLabelText('Corrected batch quantity'), '4');
  await userEvent.type(within(dialog).getByLabelText('Reason'), 'Count corrected');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save FAB Operation' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/batches\/d{24}\/adjustment$/), expect.objectContaining({ batch_version: 1, new_quantity: 4, reason: 'Count corrected', zone_version: 2, visit_id: visit.id })));
});

it('allocates an explicitly selected compatible real central batch', async () => {
  const api = server(); const original = api.request;
  const stock = { id: 'f'.repeat(24), number: 9, version: 4, item_name: master.drug_name_and_dose, available_units: 7, units: 7, brand: 'Central brand', vendor: 'Supplier', per_unit_cost: '1.25', expiry_date: '2028-01-31' };
  api.request = vi.fn(path => path.includes('/central-stock') ? Promise.resolve({ items: [stock], total: 1 }) : original(path));
  await enter(api);
  await userEvent.click(screen.getByRole('button', { name: 'FAB test medicine', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Allocate Medicine', exact: true }));
  const dialog = screen.getByRole('dialog', { name: 'Allocate Medicine' });
  await userEvent.click(await within(dialog).findByRole('button', { name: 'Add batch 9' }));
  await userEvent.type(within(dialog).getByLabelText('Quantity'), '3');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save FAB Operation' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/allocate$/), expect.objectContaining({ batch_id: stock.id, batch_version: 4, quantity: 3, template_id: item.template_id })));
});

it('exposes the previous template-edit and consumption flows alongside current inventory', async () => {
  const api = server(); await enter(api);
  await userEvent.click(screen.getByRole('button', { name: 'FAB test medicine', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Edit Required Quantity', exact: true }));
  let dialog = screen.getByRole('dialog', { name: 'Edit Required Quantity' });
  await userEvent.clear(within(dialog).getByLabelText('Required Quantity'));
  await userEvent.type(within(dialog).getByLabelText('Required Quantity'), '8');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save FAB Operation' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/templates\/c{24}\/update$/), expect.objectContaining({ required_quantity: 8 })));
  await userEvent.click(await screen.findByRole('button', { name: 'Record Consumption', exact: true }));
  dialog = screen.getByRole('dialog', { name: 'Record Consumption' });
  await userEvent.type(within(dialog).getByLabelText('Quantity'), '1');
  await userEvent.type(within(dialog).getByLabelText('Reason'), 'Used during shift');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save FAB Operation' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/consume$/), expect.objectContaining({ quantity: 1, reason: 'Used during shift' })));
});

it('can allocate a catalogue medicine whose full name exceeds the stock-search input limit', async () => {
  const api = server(); const original = api.request; const name = 'A'.repeat(300);
  const stock = { id: 'f'.repeat(24), number: 12, version: 1, item_name: name, units: 5, available_units: 5, per_unit_cost: '1.00', brand: '', vendor: 'Supplier', expiry_date: null };
  api.request = vi.fn(path => {
    if (path.includes('/central-stock')) {
      if (new URL(path, 'http://localhost').searchParams.get('search').length > 250) return Promise.reject(new Error('Search exceeds the API limit'));
      return Promise.resolve({ items: [stock], total: 1 });
    }
    if (path.includes('/inventory')) return Promise.resolve({ zone, visit, inventory: [{ ...item, medicine_name: name }] });
    return original(path);
  });
  await enter(api);
  await userEvent.click(screen.getByRole('button', { name, exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Allocate Medicine', exact: true }));
  expect(await within(screen.getByRole('dialog', { name: 'Allocate Medicine' })).findByRole('button', { name: 'Add batch 12' })).toBeEnabled();
});

it('does not rebase an older reconciliation count after another FAB action changes the zone', async () => {
  const api = server(); await enter(api);
  await userEvent.click(screen.getByRole('button', { name: 'Reconcile Stock', exact: true }));
  let dialog = screen.getByRole('dialog', { name: 'Reconcile Stock' });
  await userEvent.type(within(dialog).getByLabelText('Physical count for FAB test medicine'), '1');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Dismiss Reconcile Stock' }));
  await userEvent.click(screen.getByRole('button', { name: 'FAB test medicine', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Edit Required Quantity', exact: true }));
  dialog = screen.getByRole('dialog', { name: 'Edit Required Quantity' });
  api.request.mockResolvedValue({ zone: { ...zone, version: 3 }, visit, inventory: [item] });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save FAB Operation' }));
  await screen.findByText('FAB operation saved successfully.');
  await userEvent.click(await screen.findByRole('button', { name: 'Reconcile Stock', exact: true }));
  dialog = screen.getByRole('dialog', { name: 'Reconcile Stock' });
  expect(within(dialog).getByLabelText('Physical count for FAB test medicine')).toHaveValue(1);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Reconciliation' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/reconcile$/), expect.objectContaining({ zone_version: 2 })));
});
