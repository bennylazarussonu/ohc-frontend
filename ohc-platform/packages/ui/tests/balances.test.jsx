import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { BalanceSheet } from '../src/balances.jsx';

const row = { id: 'row', medicine_name: 'Balance medicine', opening_units: 8, procured_units: 5, dispensed_units: 3, other_units: -1, closing_units: 9, daily: { '2026-11-01': 2, '2026-11-02': 3 } };
const report = { mode: 'date', date_from: '2026-11-02', date_to: '2026-11-02', generated_at: '2026-11-06T06:00:00Z', dates: ['2026-11-02'], items: [row], total: 1, page: 1, page_size: 50, totals: { medicines: 1, ...row }, has_other_movements: true };
function server() { return { post: vi.fn(async (_path, data) => ({ ...report, ...data })), request: vi.fn().mockResolvedValue(new Blob(['xlsx'])) }; }

it('labels the consumed-adjustment subset within dispensing totals rather than implying patient supply', async () => {
  const api = server();
  api.post.mockResolvedValue({ ...report, totals: { ...report.totals, consumed_adjustment_units: 2 }, items: [{ ...row, consumed_adjustment_units: 2 }] });
  render(<BalanceSheet api={api} active />);
  const table = await screen.findByRole('table', { name: 'Central stock balance sheet' });
  expect(table).toHaveTextContent('Consumed adjustments (included)');
  expect(await screen.findByText(/These are not patient dispensing/)).toBeVisible();
});

it('generates Date balances and keeps the displayed period when draft dates are edited', async () => {
  const api = server(); render(<BalanceSheet api={api} active />);
  const table = await screen.findByRole('table', { name: 'Central stock balance sheet' });
  expect(table).toHaveTextContent('Balance medicine');
  expect(table).toHaveTextContent('Other movements');
  const first = api.post.mock.calls[0][1];
  await userEvent.clear(screen.getByLabelText('Balance date'));
  await userEvent.type(screen.getByLabelText('Balance date'), '2026-11-01');
  expect(api.post).toHaveBeenCalledTimes(1);
  URL.createObjectURL = vi.fn().mockReturnValue('blob:balance'); URL.revokeObjectURL = vi.fn();
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await userEvent.click(screen.getByRole('button', { name: 'Download Excel' }));
  await waitFor(() => expect(api.request).toHaveBeenCalled());
  expect(JSON.parse(api.request.mock.calls[0][1].body)).toEqual(first);
  clicked.mockRestore();
});

it('keeps Range Generate, medicine search, full totals and date-wise dispensing', async () => {
  const api = server(); render(<BalanceSheet api={api} active />);
  await screen.findByRole('table');
  await userEvent.click(screen.getByRole('button', { name: 'Range', exact: true }));
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Generate', exact: true }));
  await screen.findByRole('table');
  await userEvent.type(screen.getByLabelText('Search balance medicine'), 'Balance');
  await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/dispensing/balance-sheet', expect.objectContaining({ mode: 'range', search: 'Balance', page: 1 })));
  const table = await screen.findByRole('table');
  expect(within(table).getByText('Procured Units')).toBeVisible();
  expect(screen.getByText('Closing')).toBeVisible();
});

it('ignores an older request after mode changes and allows retrying report errors', async () => {
  let finish; const api = server(); api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<BalanceSheet api={api} active />);
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  await userEvent.click(screen.getByRole('button', { name: 'Range', exact: true }));
  await act(async () => finish(report));
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  api.post.mockRejectedValueOnce(new Error('Ledger unavailable'));
  await userEvent.click(screen.getByRole('button', { name: 'Generate', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ledger unavailable');
  await userEvent.click(screen.getByRole('button', { name: 'Generate', exact: true }));
  expect(await screen.findByRole('table')).toBeVisible();
});
