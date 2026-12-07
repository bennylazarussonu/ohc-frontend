import { render, screen } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { OrganisationManagePage, OrganisationsPage } from '../src/pages.jsx';

afterEach(() => window.history.replaceState({}, '', '/'));
const organisation = { id: 'clinic', name: 'Example Healthcare', slug: 'example-healthcare', active: true, modules: ['ohc', 'laboratory'], user_count: 5, active_user_count: 3, created_at: '2026-11-01T08:00:00Z' };

it('shows real account counts, module badges and direct Users/Manage links', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [organisation], total: 1 }) };
  render(<OrganisationsPage api={api} />);
  expect(await screen.findByText('Example Healthcare', { exact: true })).toBeVisible();
  expect(screen.getByText('example-healthcare', { exact: true })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Users for Example Healthcare', exact: true })).toHaveAttribute('href', '?view=organisation&id=clinic&section=users');
  expect(screen.getByText('5 users', { exact: true })).toBeVisible();
  expect(screen.getByText('3 accounts enabled', { exact: true })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Manage Example Healthcare', exact: true })).toHaveAttribute('href', '?view=organisation&id=clinic');
  expect(screen.getByRole('combobox', { name: 'Status', exact: true })).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Module', exact: true })).toBeVisible();
});

it('requests combined filters from the API and retains them in the search form', async () => {
  window.history.replaceState({}, '', '/?view=organisations&search=example&page=2&status=suspended&module=pharmacy');
  const api = { request: vi.fn().mockResolvedValue({ items: [], total: 0 }) };
  render(<OrganisationsPage api={api} />);
  await screen.findByText('No matching organisations', { exact: true });
  const query = new URLSearchParams(api.request.mock.calls[0][0].split('?')[1]);
  expect(query.get('status')).toBe('suspended');
  expect(query.get('module')).toBe('pharmacy');
  expect(query.get('search')).toBe('example');
  expect(screen.getByRole('combobox', { name: 'Status', exact: true })).toHaveValue('suspended');
  expect(screen.getByRole('combobox', { name: 'Module', exact: true })).toHaveValue('pharmacy');
  expect(screen.getByRole('link', { name: 'Clear filters', exact: true })).toHaveAttribute('href', '?view=organisations');
});

it('shows a retry state without inventing account counts after an API error', async () => {
  render(<OrganisationsPage api={{ request: vi.fn().mockRejectedValue(new Error('Directory unavailable')) }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Directory unavailable');
  expect(screen.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  expect(screen.queryByText(/accounts enabled/)).not.toBeInTheDocument();
});

it('returns to the same directory filters/page after managing an organisation', async () => {
  const back = '?view=organisations&search=example&status=suspended&module=pharmacy&page=2';
  window.history.replaceState({}, '', `/?view=organisation&id=clinic&return_to=${encodeURIComponent(back)}`);
  render(<OrganisationManagePage api={{ request: vi.fn().mockResolvedValue(organisation) }} />);
  await screen.findByRole('heading', { name: 'Example Healthcare', exact: true });
  const query = new URLSearchParams(screen.getByRole('link', { name: 'Back to organisations', exact: true }).getAttribute('href'));
  expect(query.get('search')).toBe('example');
  expect(query.get('page')).toBe('2');
  expect(query.get('status')).toBe('suspended');
  const users = new URLSearchParams(screen.getByRole('link', { name: 'Users', exact: true }).getAttribute('href'));
  expect(users.get('return_to')).toBe(back);
});

it('never follows an external return destination from an organisation link', async () => {
  window.history.replaceState({}, '', '/?view=organisation&id=clinic&return_to=https%3A%2F%2Fexample.test%2F');
  render(<OrganisationManagePage api={{ request: vi.fn().mockResolvedValue(organisation) }} />);
  await screen.findByRole('heading', { name: 'Example Healthcare', exact: true });
  expect(screen.getByRole('link', { name: 'Back to organisations', exact: true })).toHaveAttribute('href', '?view=organisations');
});

it('preserves pagination from the default Superadmin landing route without an explicit view', async () => {
  window.history.replaceState({}, '', '/?page=2');
  render(<OrganisationsPage api={{ request: vi.fn().mockResolvedValue({ items: [organisation], total: 21 }) }} />);
  const link = await screen.findByRole('link', { name: 'Manage Example Healthcare', exact: true });
  const context = new URLSearchParams(link.getAttribute('href')).get('return_to');
  expect(new URLSearchParams(context).get('page')).toBe('2');
  expect(new URLSearchParams(context).get('view')).toBe('organisations');
});
