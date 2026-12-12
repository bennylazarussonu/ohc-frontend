import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PrescriptionEditor, editorRows } from '../src/opd-prescription-editor.jsx';

const medicines = [1, 2].map(number => ({
  id: String(number).repeat(24), drug_name_and_dose: `TAB.DUMMY_MEDICINE_${number}`,
  dose_unit: number === 1 ? 'puff' : '', route_of_administration: 'Inhalation',
  brands: [], available_units: 20, preference: { version: 1, favourite: true },
}));

function renderEditor(initial = []) {
  const api = { request: vi.fn(async path => medicines.find(m => path.endsWith('/' + m.id)) || medicines) };
  function Editor() {
    const [rows, setRows] = useState(() => editorRows(initial));
    return <PrescriptionEditor api={api} rows={rows} onChange={setRows} canDispense />;
  }
  render(<Editor />);
  return api;
}

it('starts with no medicine suggestions or medicine-list requests, including on empty focus', async () => {
  const api = renderEditor();
  await userEvent.click(screen.getByLabelText('Search medicine or brand'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
  expect(api.request).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Search medicine or brand results' })).not.toBeInTheDocument();
  expect(screen.queryByText(medicines[0].drug_name_and_dose)).not.toBeInTheDocument();
});

it('loads favourites only after the corner icon is activated and can return to empty search', async () => {
  const api = renderEditor();
  const star = screen.getByRole('button', { name: 'Show favourites', exact: true });
  expect(star).toHaveTextContent('');
  expect(star).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(star);
  const results = await screen.findByRole('region', { name: 'Search medicine or brand results' });
  expect(await within(results).findByText(medicines[0].drug_name_and_dose)).toBeVisible();
  expect(api.request).toHaveBeenCalledWith(expect.stringContaining('favourites_only=true'));
  await userEvent.click(screen.getByRole('button', { name: 'Show all medicines', exact: true }));
  expect(screen.queryByRole('region', { name: 'Search medicine or brand results' })).not.toBeInTheDocument();
});

it.each([[0, 'puff'], [1, '']])('uses the master unit for medicine %s without guessing from its name', async (index, unit) => {
  renderEditor();
  await userEvent.type(screen.getByLabelText('Search medicine or brand'), 'DUMMY');
  const results = await screen.findByRole('region', { name: 'Search medicine or brand results' });
  await userEvent.click(await within(results).findByText(medicines[index].drug_name_and_dose));
  expect(screen.getByLabelText('Dose unit 1', { exact: true })).toHaveValue(unit);
});

it('retains the saved prescription unit even when the current medicine master differs', async () => {
  const api = renderEditor([{ medicine_id: medicines[0].id, medicine_name: medicines[0].drug_name_and_dose, dose: 1, dose_unit: 'mg', days: 2 }]);
  await waitFor(() => expect(api.request).toHaveBeenCalledWith(expect.stringContaining('/medicines/' + medicines[0].id)));
  expect(screen.getByLabelText('Dose unit 1', { exact: true })).toHaveValue('mg');
});

it('keeps picker results stable until an outside action is clicked, preserving the existing row', async () => {
  renderEditor([{ medicine_id: medicines[0].id, medicine_name: medicines[0].drug_name_and_dose, dose: 1, dose_unit: 'tablet', days: 2 }]);
  await userEvent.click(screen.getByRole('button', { name: 'Add medicine', exact: true }));
  await userEvent.type(screen.getByLabelText('Search medicine or brand'), 'DUMMY');
  const results = await screen.findByRole('region', { name: 'Search medicine or brand results' });
  await waitFor(() => expect(results).not.toHaveTextContent('Finding medicines'));
  const unlisted = screen.getByRole('button', { name: 'Add unlisted medicine', exact: true });
  fireEvent.pointerDown(unlisted);
  expect(results).toBeVisible();
  fireEvent.click(unlisted);
  expect(await screen.findByRole('button', { name: 'Remove medicine 2', exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove medicine 3', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Search medicine or brand results' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Dose 1', { exact: true })).toHaveValue(1);
});
