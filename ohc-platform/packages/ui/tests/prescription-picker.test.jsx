import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PrescriptionEditor, editorRows } from '../src/opd-prescription-editor.jsx';

const medicines = [1, 2].map(number => ({
  id: String(number).repeat(24), drug_name_and_dose: `TAB.DUMMY_MEDICINE_${number}`,
  brands: [], available_units: 20, preference: { version: 1, favourite: true },
}));

it('keeps picker results stable until a favourite is clicked, then adds it once', async () => {
  const api = { request: vi.fn(async path => medicines.find(m => path.endsWith('/' + m.id)) || medicines) };
  function Editor() {
    const [rows, setRows] = useState(() => editorRows([{
      medicine_id: medicines[0].id, medicine_name: medicines[0].drug_name_and_dose,
      dose: 1, dose_unit: 'tablet', route_of_administration: 'Oral', frequency: 'BID', days: 2,
    }]));
    return <PrescriptionEditor api={api} rows={rows} onChange={setRows} canDispense />;
  }
  render(<Editor />);
  await userEvent.click(screen.getByRole('button', { name: 'Add medicine', exact: true }));
  const results = await screen.findByRole('region', { name: 'Search medicine or brand results' });
  await waitFor(() => expect(results).not.toHaveTextContent('Finding medicines'));
  const favourite = await screen.findByRole('button', { name: medicines[1].drug_name_and_dose, exact: true });
  // Collapsing the in-flow results here moves the favourite before pointer-up.
  fireEvent.pointerDown(favourite);
  expect(results).toBeVisible();
  fireEvent.click(favourite);
  expect(await screen.findByRole('button', { name: 'Remove medicine 2', exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove medicine 3', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Search medicine or brand results' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Dose 1', { exact: true })).toHaveValue(1);
});
