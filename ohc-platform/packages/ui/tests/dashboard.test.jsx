import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DashboardPage } from '../src/dashboard.jsx';

const day = '2026-02-02';
const data = { date_from: day, date_to: day, preemployment: { total: 3, ongoing: 1, ready: 1, fit: 1, unfit: 0, cancelled: 1 }, renewals: 1,
  opd: { total: 2, finished: 1, for_consultation: 1 }, workers: { active: 8, expired: 2, not_recorded: 1, as_of: day },
  trends: { preemployment: [{ date: day, count: 3 }], idrenewal: [{ date: day, count: 1 }], opd: [{ date: day, count: 2 }] } };

it('keeps clinical cards and opens paginated readonly records from a keyboard-operable trend point', async () => {
  const api = { post: vi.fn(async path => path.endsWith('/report') ? data : { total: 21, items: [{ id: 'one', number: 7, name: 'Frozen name', employee_id: 'E1', date: day, status: 'Finished' }], changed_since_chart: true }) };
  render(<DashboardPage api={api} />);
  expect(await screen.findByRole('heading', { name: 'Workers', exact: true })).toBeVisible();
  expect(screen.getByText('On-Going')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'OPDs Done' }).closest('section')).toHaveTextContent('1');
  const point = screen.getByRole('button', { name: 'OPD: 02/02/2026, 2 records' });
  point.focus(); await userEvent.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Frozen name')).toBeVisible();
  expect(within(dialog).getByText(/Records changed since this chart/)).toBeVisible();
  expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/dashboard/records', expect.objectContaining({ kind: 'opd', date: day, page: 2, expected_count: 2 })));
  await userEvent.click(within(dialog).getByRole('button', { name: /Dismiss OPD/ }));
  expect(point).toHaveFocus();
});

it('shows fetch errors and retries rather than displaying invented zero counts', async () => {
  const api = { post: vi.fn().mockRejectedValueOnce(new Error('Dashboard unavailable')).mockResolvedValue(data) };
  render(<DashboardPage api={api} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Dashboard unavailable');
  expect(screen.queryByRole('heading', { name: 'Pre-Employment' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Retry dashboard' }));
  expect(await screen.findByRole('heading', { name: 'Pre-Employment' })).toBeVisible();
});

it('validates date controls and does not relabel old results while another date query is pending', async () => {
  const api = { post: vi.fn().mockResolvedValue(data) };
  render(<DashboardPage api={api} />);
  await screen.findByRole('heading', { name: 'Pre-Employment' });
  await userEvent.clear(screen.getByLabelText('From'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose both dates');
  expect(screen.queryByRole('button', { name: /OPD: 02/ })).not.toBeInTheDocument();
});

it('ignores a late result from a previous date range', async () => {
  let finishOld;
  const old = new Promise(resolve => { finishOld = resolve; });
  const api = { post: vi.fn().mockReturnValueOnce(old).mockResolvedValue({ ...data, renewals: 7 }) };
  render(<DashboardPage api={api} />);
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  await userEvent.clear(screen.getByLabelText('From'));
  await userEvent.type(screen.getByLabelText('From'), '2026-01-01');
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  const card = await screen.findByRole('heading', { name: 'ID Renewals Done' });
  expect(card.closest('section')).toHaveTextContent('7');
  await act(async () => finishOld({ ...data, renewals: 999 }));
  expect(card.closest('section')).toHaveTextContent('7');
  expect(card.closest('section')).not.toHaveTextContent('999');
});
