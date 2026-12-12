import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { MedicinesPage } from '../src/medicines.jsx';

const medicine = { id: 'medicine-1', number: 1, version: 1, drug_name_and_dose: 'Paracetamol 500 mg', dose_unit: 'tablet', category: 'Analgesic', sub_category: 'Tablet', brands: ['Calpol'], route_of_administration: 'Oral', frequency: 'TID', frequency_description: '3 times/day', archived: false, created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-03T00:00:00Z' };
const admin = { user: { role: 'ADMIN' } };

function apiFor() {
  return {
    request: vi.fn().mockResolvedValue({ items: [medicine], total: 1, page: 1, page_size: 10 }),
    post: vi.fn().mockResolvedValue(medicine),
    patch: vi.fn().mockResolvedValue({ ...medicine, version: 2 }),
    delete: vi.fn().mockResolvedValue({ ...medicine, archived: true, version: 2 }),
    upload: vi.fn().mockImplementation(path => Promise.resolve(path.endsWith('/preview') ? { total_rows: 1, valid_rows: 1, errors: [], rows: [medicine] } : { count: 1, items: [medicine] })),
  };
}

it('creates a medicine definition with repeatable brands without adding stock', async () => {
  const api = apiFor(); render(<MedicinesPage api={api} session={admin} />);
  await userEvent.type(screen.getByLabelText('Medicine name and dose'), 'Paracetamol 500 mg');
  await userEvent.type(screen.getByLabelText('Category'), 'Analgesic');
  await userEvent.selectOptions(screen.getByLabelText('Dose unit'), 'tablet');
  await userEvent.click(screen.getByRole('button', { name: 'Add brand' }));
  await userEvent.type(screen.getByLabelText('Brand 1'), 'Calpol');
  await userEvent.type(screen.getByLabelText('Brand 2'), 'Dolo');
  await userEvent.selectOptions(screen.getByLabelText('Route of administration'), 'Oral');
  await userEvent.click(screen.getByRole('button', { name: 'Save medicine' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/medicines', expect.objectContaining({ drug_name_and_dose: 'Paracetamol 500 mg', brands: ['Calpol', 'Dolo'], dose_unit: 'tablet', route_of_administration: 'Oral' })));
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('units');
});

it('previews a workbook before enabling its confirmed import', async () => {
  const api = apiFor(); render(<MedicinesPage api={api} session={admin} />);
  await userEvent.click(screen.getByRole('button', { name: 'Bulk Upload' }));
  const file = new File(['catalogue'], 'catalogue.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await userEvent.upload(screen.getByLabelText('Catalogue workbook (.xlsx or .xls)'), file);
  await userEvent.click(screen.getByRole('button', { name: 'Preview workbook' }));
  await screen.findByText('ready to import', { exact: false });
  expect(api.upload).toHaveBeenCalledWith('/medicines/import/preview', file);
  await userEvent.click(screen.getByRole('button', { name: 'Confirm & import 1 medicine' }));
  await waitFor(() => expect(api.upload).toHaveBeenCalledWith('/medicines/import', file));
});

it('preserves Employee entry and bulk upload while restricting editing and deletion to Admin', async () => {
  const api = apiFor(); render(<MedicinesPage api={api} session={{ user: { role: 'EMPLOYEE' } }} />);
  expect(screen.getByRole('heading', { name: 'Medicine catalogue' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Medicine Entry' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Bulk Upload' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'All Medicines' }));
  expect(await screen.findByText('Paracetamol 500 mg')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete', exact: true })).not.toBeInTheDocument();
});

it('edits only catalogue input fields and retains the version without sending response metadata', async () => {
  const api = apiFor(); render(<MedicinesPage api={api} session={admin} />);
  await userEvent.click(screen.getByRole('button', { name: 'All Medicines' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Edit', exact: true }));
  await userEvent.clear(screen.getByLabelText('Category')); await userEvent.type(screen.getByLabelText('Category'), 'Updated category');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes', exact: true }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/medicines/medicine-1', {
    drug_name_and_dose: medicine.drug_name_and_dose, dose_unit: medicine.dose_unit, category: 'Updated category', sub_category: medicine.sub_category,
    brands: medicine.brands, route_of_administration: medicine.route_of_administration,
    frequency: medicine.frequency, frequency_description: medicine.frequency_description, version: 1,
  }));
});

