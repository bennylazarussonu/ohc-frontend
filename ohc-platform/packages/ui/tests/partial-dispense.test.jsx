import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PrescriptionEditor, editorRows } from '../src/opd-prescription-editor.jsx';

const medicine = { id: 'a'.repeat(24), drug_name_and_dose: 'TAB.DUMMY', available_units: 20, brands: ['Limited'], stock_brands: [{ brand: 'Limited', available_units: 5 }], preference: { version: 0, favourite: false } };
function open({ total = 25, supplied = 0, stock = 20 } = {}) {
  const api = { request: vi.fn(async () => ({ ...medicine, available_units: stock })) };
  function Editor() {
    const [rows, setRows] = useState(() => editorRows([{ id: 'b'.repeat(24), medicine_id: medicine.id, medicine_name: medicine.drug_name_and_dose, dose: total / 5, dose_unit: 'tablet', frequency: 'OD', days: 5, route_of_administration: 'Oral' }]));
    return <form><PrescriptionEditor api={api} rows={rows} onChange={setRows} canDispense suppliedById={{ ['b'.repeat(24)]: supplied }} /></form>;
  }
  render(<Editor />);
}

it('asks for an explicit partial quantity, caps it by stock and leaves the rest pending', async () => {
  open();
  await screen.findByText(/^20 in stock/);
  const choice = screen.getByLabelText('Dispense now from OHC stock');
  expect(screen.queryByLabelText('Give now for medicine 1')).not.toBeInTheDocument();
  await userEvent.click(choice);
  const units = screen.getByLabelText('Give now for medicine 1');
  expect(units).toBeRequired();
  expect(units).toHaveValue(null);
  expect(units).toHaveAttribute('max', '20');
  await userEvent.type(units, '10');
  expect(screen.getByText('Max 20 · 15 pending')).toBeVisible();
  for (const value of ['21', '0', '-1', '1.5']) {
    await userEvent.clear(units); await userEvent.type(units, value);
    expect(units.checkValidity()).toBe(false);
  }
  await userEvent.click(choice);
  expect(screen.queryByLabelText('Give now for medicine 1')).not.toBeInTheDocument();
});

it.each([[5, 0, 5], [25, 7, 18]])('respects a total of %s and already supplied %s', async (total, supplied, maximum) => {
  open({ total, supplied });
  await screen.findByText(/^20 in stock/);
  await userEvent.click(screen.getByLabelText('Dispense now from OHC stock'));
  expect(screen.getByLabelText('Give now for medicine 1')).toHaveAttribute('max', String(maximum));
});

it('revalidates an entered quantity when the selected brand or prescription changes', async () => {
  open(); await screen.findByText(/^20 in stock/);
  await userEvent.click(screen.getByLabelText('Dispense now from OHC stock'));
  const units = screen.getByLabelText('Give now for medicine 1');
  await userEvent.type(units, '10');
  await userEvent.type(screen.getByLabelText('Brand 1'), 'Limited');
  expect(units).toHaveAttribute('max', '5');
  expect(units).toHaveValue(10);
  expect(units.checkValidity()).toBe(false);
  await userEvent.clear(screen.getByLabelText('Dose 1')); await userEvent.type(screen.getByLabelText('Dose 1'), '0.2');
  expect(units).toHaveAttribute('max', '1');
});

it('cannot request dispensing when no usable stock is available', async () => {
  open({ stock: 0 }); await screen.findByText('Out of stock');
  expect(screen.getByLabelText('Dispense now from OHC stock')).toBeDisabled();
});
