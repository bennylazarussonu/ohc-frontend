import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ExpiryAlerts } from '../src/expiry-alerts.jsx';
import { Navigation } from '../src/layouts.jsx';

const batch = { id: 'batch', number: 4, item_name: 'Expiry medicine', brand: 'Brand', quantity: 3, expiry_date: '2026-11-07', zone: { name: 'North box', location: 'Gate' } };
const warnings = { items: [batch], total: 1, date_from: '2026-11-06', date_to: '2026-12-06', unknown_expiry: 1, overdue_total: 1 };

it('keeps the original alert headings and shows actual zone/batch/quantity/date details', async () => {
  const api = { request: vi.fn().mockResolvedValue(warnings) };
  render(<ExpiryAlerts api={api} />);
  expect(await screen.findByRole('table', { name: 'Central expiry warnings' })).toHaveTextContent('Expiry medicine');
  const zone = await screen.findByRole('table', { name: 'Zone expiry warnings' });
  expect(zone).toHaveTextContent('North box'); expect(zone).toHaveTextContent('07/11/2026');
  expect(screen.getByRole('heading', { name: 'Central Stock Expiring Within 30 Days' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Zone Medicines Expiring Within 30 Days' })).toBeVisible();
  expect(screen.getAllByText(/already expired and awaits? recorded cleanup/)).toHaveLength(2);
  expect(screen.getAllByText(/no recorded expiry date/)).toHaveLength(2);
});

it('shows an explicit error per source, retries, and never masks it as an empty list', async () => {
  const api = { request: vi.fn().mockRejectedValue(new Error('Warnings unavailable')) };
  render(<ExpiryAlerts api={api} />);
  await screen.findAllByText('Warnings unavailable');
  expect(screen.queryByText('No central stock nearing expiry')).not.toBeInTheDocument();
  api.request.mockResolvedValue({ ...warnings, items: [], total: 0, overdue_total: 0, unknown_expiry: 0 });
  await userEvent.click(screen.getByRole('button', { name: 'Retry central expiry alerts' }));
  expect(await screen.findByText('No central stock nearing expiry')).toBeVisible();
});

it('opens recorded removal history and applies the selected location filter', async () => {
  const log = { ...batch, source: 'zone', stock: batch, effective_date: '2026-11-08', recorded_at: '2026-11-08T02:00:00Z', handler: { name: 'Scheduled expiry' }, reason: 'SCHEDULED_EXPIRY' };
  const api = { request: vi.fn(async path => path.includes('/history') ? { items: [log], total: 1 } : warnings) };
  render(<ExpiryAlerts api={api} />);
  await userEvent.click(screen.getByRole('button', { name: 'Removal history', exact: true }));
  const table = await screen.findByRole('table', { name: 'Expiry removal history' });
  expect(table).toHaveTextContent('North box'); expect(table).toHaveTextContent('Scheduled expiry cleanup');
  await userEvent.selectOptions(screen.getByLabelText('Expiry history source'), 'zone');
  await waitFor(() => expect(api.request).toHaveBeenCalledWith(expect.stringContaining('/history?source=zone')));
  await userEvent.click(screen.getByRole('button', { name: 'Refresh expiry alerts' }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith(expect.stringContaining('revision=1')));
});

it('places Expiry Alerts between Notifications and Dashboard for staff navigation', () => {
  render(<Navigation audience="organisation" permissions={[]} current="alerts" onNavigate={() => {}} />);
  const links = within(screen.getByRole('navigation')).getAllByRole('link');
  expect(links.slice(0, 4).map(link => link.textContent)).toEqual(['Profile', 'Notifications', 'Expiry Alerts', 'Dashboard']);
  expect(screen.getByRole('link', { name: 'Expiry Alerts' })).toHaveAttribute('aria-current', 'page');
});

it('recovers the first page when scheduled cleanup removes the previously selected page', async () => {
  const api = { request: vi.fn(async path => new URL(path, 'http://localhost').searchParams.get('page') === '2' ? { ...warnings, items: [], total: 1 } : { ...warnings, total: 21 }) };
  render(<ExpiryAlerts api={api} />);
  const central = (await screen.findByRole('heading', { name: 'Central Stock Expiring Within 30 Days' })).closest('section');
  await within(central).findByRole('table');
  await userEvent.click(within(central).getByRole('button', { name: 'Next', exact: true }));
  await userEvent.click(await within(central).findByRole('button', { name: 'Show first central expiry page' }));
  expect(await within(central).findByRole('table')).toHaveTextContent('Expiry medicine');
});
