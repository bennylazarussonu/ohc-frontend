import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PrescriptionEditor, editorRows, prescriptionPayload } from '../src/opd-prescription-editor.jsx';
import { doseUnitChange, suggestedRouteForUnit } from '../src/prescription-directions.js';

const medicine = { id: '1'.repeat(24), drug_name_and_dose: 'DUMMY ROUTE TEST', brands: [],
  route_of_administration: '', dose_unit: '', available_units: 0,
  preference: { version: 0, favourite: false, directions: null } };

function renderEditor(initial, master = medicine) {
  const api = { request: vi.fn(async path => path.includes('?') ? [master] : master), patch: vi.fn(), post: vi.fn() };
  function Editor() {
    const [rows, setRows] = useState(() => editorRows(initial));
    return <><PrescriptionEditor api={api} rows={rows} onChange={setRows} /><output aria-label="Prescription payload">{JSON.stringify(prescriptionPayload(rows))}</output></>;
  }
  render(<Editor />); return api;
}

it.each([['tablet', 'Oral'], ['capsule', 'Oral'], ['sachet', 'Oral'], ['puff', 'Inhalation'], ['application', 'Topical']])(
  'suggests %s route as %s, while keeping the route editable', async (unit, route) => {
    const api = renderEditor([{ medicine_name: 'DUMMY ONLY' }]);
    await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), unit);
    expect(screen.getByLabelText('Route 1')).toHaveValue(route);
    expect(screen.getByText('Route (auto)')).toBeVisible();
    expect(screen.getByLabelText('Route 1')).toBeEnabled();
    const payload = JSON.parse(screen.getByLabelText('Prescription payload').textContent)[0];
    expect(payload.route_of_administration).toBe(route);
    expect(payload).not.toHaveProperty('_route_source');
    expect(api.post).not.toHaveBeenCalled(); expect(api.patch).not.toHaveBeenCalled();
  },
);

it.each(['mL', 'mg', 'g', 'drop', 'unit', '', 'unknown', '__proto__'])('does not guess a route from ambiguous unit %s', unit => {
  expect(suggestedRouteForUnit(unit)).toBe('');
  expect(doseUnitChange({ route_of_administration: '' }, unit).route_of_administration).toBe('');
});

it('updates its own suggestion and clears it when a unit no longer identifies a common route', async () => {
  renderEditor([{ medicine_name: 'DUMMY ONLY' }]);
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'tablet');
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'puff');
  expect(screen.getByLabelText('Route 1')).toHaveValue('Inhalation');
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'mL');
  expect(screen.getByLabelText('Route 1')).toHaveValue('');
  expect(screen.queryByText('Route (auto)')).not.toBeInTheDocument();
});

it('preserves a route deliberately chosen by the clinician', async () => {
  renderEditor([{ medicine_name: 'DUMMY ONLY' }]);
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'tablet');
  await userEvent.selectOptions(screen.getByLabelText('Route 1'), 'Mouthwall');
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'capsule');
  expect(screen.getByLabelText('Route 1')).toHaveValue('Mouthwall');
  expect(screen.queryByText('Route (auto)')).not.toBeInTheDocument();
});

it('retains saved routes and does not change old prescriptions on loading or unit selection', async () => {
  renderEditor([{ medicine_id: medicine.id, medicine_name: medicine.drug_name_and_dose, dose: 1,
    dose_unit: 'capsule', route_of_administration: 'Inhalation', frequency: 'OD', days: 2 }]);
  await waitFor(() => expect(screen.getByLabelText('Route 1')).toHaveValue('Inhalation'));
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'tablet');
  expect(screen.getByLabelText('Route 1')).toHaveValue('Inhalation');
});

it('prefers a medicine-specific route over unit defaults for new selections', async () => {
  renderEditor([], { ...medicine, route_of_administration: 'Nasal' });
  await userEvent.type(screen.getByLabelText('Search medicine or brand'), 'DUMMY');
  await userEvent.click(await screen.findByText(medicine.drug_name_and_dose, { exact: true }));
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'puff');
  expect(screen.getByLabelText('Route 1')).toHaveValue('Nasal');
});

it('fills a route for a master unit only when that medicine has no saved route', async () => {
  renderEditor([], { ...medicine, dose_unit: 'puff' });
  await userEvent.type(screen.getByLabelText('Search medicine or brand'), 'DUMMY');
  await userEvent.click(await screen.findByText(medicine.drug_name_and_dose, { exact: true }));
  expect(screen.getByLabelText('Route 1')).toHaveValue('Inhalation');
  expect(screen.getByText('Route (auto)')).toBeVisible();
});

it('keeps explicitly reviewed saved directions when another unit is selected', async () => {
  const master = { ...medicine, preference: { version: 1, favourite: true, directions: {
    dose: 1, dose_unit: 'application', route_of_administration: 'Mouthwall', frequency: 'OD', days: 2, quantity: 1, instructions: 'DUMMY ONLY',
  } } };
  renderEditor([{ medicine_id: medicine.id, medicine_name: medicine.drug_name_and_dose }], master);
  await userEvent.click(await screen.findByRole('button', { name: 'Use saved directions for medicine 1' }));
  const dialog = screen.getByRole('dialog', { name: 'Review saved directions' });
  await userEvent.click(within(dialog).getByRole('checkbox'));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Use these directions', exact: true }));
  await userEvent.selectOptions(screen.getByLabelText('Dose unit 1'), 'tablet');
  expect(screen.getByLabelText('Route 1')).toHaveValue('Mouthwall');
});
