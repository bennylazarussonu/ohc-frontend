import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Navigation, WorkspaceHeader } from '../src/layouts.jsx';
import { PlatformApp } from '../src/index.jsx';
import { CommercialStock } from '../src/pharmacy-operations.jsx';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });
const permissions = ['procurement:manage', 'users:manage', 'audit:read'];
const organisation = { id: 'pharmacy', name: 'Demo Pharmacy', modules: ['pharmacy'], pharmacy_mode: 'commercial' };
const user = { id: 'admin', name: 'Demo Admin', username: 'demo', role: 'ADMIN', must_change_password: false };

it('shows direct pharmacy destinations while keeping clinical links out of standalone navigation', () => {
  render(<Navigation audience="organisation" modules={organisation.modules} pharmacyMode="commercial" permissions={permissions} current="pharmacy-stock" />);
  expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['Overview', 'OHC requests', 'Orders & invoices', 'Stock', 'Purchases', 'Vendors', 'Connected OHCs', 'Settings']);
  expect(screen.getByRole('link', { name: 'Stock', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('link', { name: 'Workers', exact: true })).not.toBeInTheDocument();
});

it('keeps the existing OHC navigation even when Pharmacy is enabled', () => {
  render(<Navigation audience="organisation" modules={['ohc', 'pharmacy']} pharmacyMode="internal" permissions={permissions} current="workers" />);
  expect(screen.getByRole('link', { name: 'Workers', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: 'Notifications', exact: true })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Pharmacy', exact: true })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Purchases', exact: true })).not.toBeInTheDocument();
});

it('keeps the standalone header to the page, business name, notifications and account menu', () => {
  render(<WorkspaceHeader audience="organisation" session={{ user, organisation }} view="pharmacy-stock" notificationCount={2} />);
  expect(screen.getByText('Stock')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Notifications, 2 unread' })).toHaveAttribute('href', '?view=notifications');
  expect(screen.queryByText('1 modules')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Workspace' })).not.toBeInTheDocument();
});

function server({ internal = false, mustChange = false } = {}) {
  vi.stubGlobal('fetch', vi.fn(async url => {
    let value = {};
    if (url.endsWith('/auth/me')) value = { user: { ...user, must_change_password: mustChange }, organisation: internal ? { ...organisation, modules: ['ohc', 'pharmacy'], pharmacy_mode: 'internal' } : organisation, permissions };
    else if (url.endsWith('/notifications/count')) value = { count: 0 };
    else if (url.endsWith('/pharmacy/overview')) value = { requests_needing_quote: 3, orders_needing_invoice: 2, awaiting_ohc_receipt: 1, expiring_batches: 0, expired_batches: 0, catalogue_items: 8, active_vendors: 3 };
    else if (url.includes('/notifications') || url.includes('/pharmacy/partners')) value = { items: [], total: 0 };
    return new Response(JSON.stringify(value), { status: 200 });
  }));
}

it('lands a standalone pharmacy on live Overview and navigates with reloadable links', async () => {
  server(); render(<PlatformApp audience="organisation" />);
  expect(await screen.findByRole('heading', { name: 'Overview', exact: true }, { timeout: 5000 })).toBeVisible();
  expect(await screen.findByText('OHC requests need a quotation')).toBeVisible();
  expect(screen.queryByRole('navigation', { name: 'Pharmacy sections' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('link', { name: 'Connected OHCs', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Connected OHCs', exact: true })).toBeVisible();
  expect(location.search).toBe('?view=pharmacy-customers');
  expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Connected OHCs' })).toHaveAttribute('aria-current', 'page');
});

it('keeps OHC landing on Notifications', async () => {
  server({ internal: true }); render(<PlatformApp audience="organisation" />);
  expect(await screen.findByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
});

it('requires first-password change before showing standalone Overview', async () => {
  server({ mustChange: true }); render(<PlatformApp audience="organisation" />);
  expect(await screen.findByRole('heading', { name: 'My profile', exact: true })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Overview', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Orders & invoices', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Appearance', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Settings navigation' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Current password')).toBeVisible();
  expect(location.search).toBe('?view=profile');
  await userEvent.type(screen.getByLabelText('New password', { exact: true }), 'My-new-password!');
  window.history.pushState({}, '', '?view=pharmacy-orders');
  window.dispatchEvent(new PopStateEvent('popstate'));
  await screen.findByRole('link', { name: 'Set password', exact: true });
  expect(screen.getByLabelText('New password', { exact: true })).toHaveValue('My-new-password!');
});

it('uses the OHC Stock page and receipt dialog while keeping quantities first', async () => {
  const api = { request: vi.fn(async path => path.startsWith('/pharmacy/products') ? { items: [{ id: 'product', name: 'Example device' }] } : { items: [{ id: 'batch', product: { name: 'Example device', kind: 'device', unit: 'pieces' }, quantity: 20, remaining: 10, expired: true, expiry_date: '2020-01-01', unit_cost: '1', mrp: null, pack_size: 1 }], total: 1 }) };
  render(<CommercialStock api={api} />);
  expect(screen.getByRole('main')).toHaveClass('ohc-app-page');
  expect(screen.getByRole('heading', { level: 1, name: 'Stock' })).toBeVisible();
  expect(screen.getByText('Stock batches').closest('.ohc-data-table')).toBeTruthy();
  expect(screen.getByLabelText('Find item or batch').closest('.ohc-filter-bar')).toHaveClass('ohc-filter-bar-compact');
  expect(await screen.findByRole('cell', { name: /0 pieces.*Received 20 pieces.*On hand: 10 pieces/ })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Receive stock', exact: true }));
  expect(screen.getByRole('dialog', { name: 'New purchase' })).toHaveClass('ohc-dialog');
});

it('groups received items under one purchase invoice in history', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [{ id: 'purchase', number: 'PUR-1', vendor_snapshot: { name: 'Demo vendor' }, invoice_number: 'INV-1', invoice_date: '2026-11-12', items: [{}, {}, {}], total: '385.00' }], total: 1 }) };
  render(<CommercialStock api={api} purchases />);
  expect(await screen.findByRole('cell', { name: /INV-1/ })).toBeVisible();
  expect(screen.getByRole('cell', { name: '3', exact: true })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Purchases', exact: true })).toBeVisible();
});
