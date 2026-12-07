import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Navigation } from '../src/layouts.jsx';
import { PlatformApp } from '../src/index.jsx';
import { ApiClient } from '../src/api.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });
const moduleNames = { ohc: 'OHC', laboratory: 'Laboratory', pharmacy: 'Pharmacy', industry: 'Industry' };

it.each(Array.from({ length: 16 }, (_, mask) => [mask]))('shows exactly the enabled module links for combination %s', mask => {
  const selected = Object.keys(moduleNames).filter((_, index) => mask & (1 << index));
  render(<Navigation audience="organisation" modules={selected} permissions={['users:manage', 'audit:read']} />);
  for (const [module, label] of Object.entries(moduleNames)) {
    const link = screen.queryByRole('link', { name: label, exact: true });
    if (selected.includes(module)) expect(link).toHaveAttribute('href', `?view=${module}`);
    else expect(link).not.toBeInTheDocument();
  }
  expect(screen.getByRole('link', { name: 'Notifications', exact: true })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Staff', exact: true })).toBeVisible();
});

function server(selected) {
  let enabled = selected;
  const session = () => ({ user: { id: 'member', username: 'employee', name: 'Demo Employee', role: 'EMPLOYEE', must_change_password: false }, organisation: { id: 'clinic', name: 'Demo Clinic', slug: 'demo', modules: enabled }, permissions: ['organisation:read'] });
  const fetcher = vi.fn(async url => {
    let body;
    if (url.endsWith('/auth/me')) body = session();
    else if (url.endsWith('/notifications/count')) body = { count: 0 };
    else if (url.includes('/notifications')) body = { items: [], total: 0 };
    else if (url.includes('/workspaces/')) {
      const module = url.split('/').at(-1);
      body = { module, name: moduleNames[module], description: `${moduleNames[module]} workspace`, organisation_id: 'clinic', organisation_name: 'Demo Clinic', features: [{ id: 'workflow', title: 'Workflow catalogue', description: 'To be built step by step.', status: 'planned', view: null }] };
    } else body = {};
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, setModules: value => { enabled = value; } };
}

it('opens Pharmacy without OHC and clearly labels unfinished workflows', async () => {
  server(['pharmacy', 'laboratory']);
  render(<PlatformApp audience="organisation" />);
  await userEvent.click(await screen.findByRole('link', { name: 'Pharmacy', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Pharmacy', exact: true })).toBeVisible();
  expect(screen.getByText('Workflow catalogue')).toBeVisible();
  expect(screen.getByText('Planned', { exact: true })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Workers', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Staff', exact: true })).not.toBeInTheDocument();
});

it('blocks a disabled module direct URL without requesting its workspace', async () => {
  const { fetcher } = server(['laboratory']);
  window.history.replaceState({}, '', '/?view=pharmacy');
  render(<PlatformApp audience="organisation" />);
  expect(await screen.findByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
  expect(screen.getByText('Pharmacy is not enabled for your organisation. Contact your administrator.')).toBeVisible();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/workspaces/pharmacy'))).toBe(false);
});

it('removes an already open workspace when Superadmin disables its module', async () => {
  const fake = server(['pharmacy', 'laboratory']);
  window.history.replaceState({}, '', '/?view=pharmacy');
  render(<PlatformApp audience="organisation" />);
  await screen.findByRole('heading', { name: 'Pharmacy', exact: true });
  fake.setModules(['laboratory']);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(await screen.findByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Pharmacy', exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Laboratory', exact: true })).toBeVisible();
});

it('requests fresh entitlements on a module-denied response but ignores an old session denial', async () => {
  let resolve;
  const api = new ApiClient('organisation', () => new Promise(done => { resolve = done; }));
  const refresh = vi.fn();
  const unsubscribe = api.subscribeAccessChanged(refresh);
  const pending = api.request('/workspaces/pharmacy');
  resolve(new Response(JSON.stringify({ detail: 'Pharmacy is not enabled' }), { status: 403, headers: { 'X-OHC-Module-Disabled': 'pharmacy' } }));
  await expect(pending).rejects.toThrow('Pharmacy is not enabled');
  expect(refresh).toHaveBeenCalledTimes(1);
  const stale = api.request('/workspaces/pharmacy');
  api.invalidateSessionRequests();
  resolve(new Response('{}', { status: 403, headers: { 'X-OHC-Module-Disabled': 'pharmacy' } }));
  await expect(stale).rejects.toThrow();
  expect(refresh).toHaveBeenCalledTimes(1);
  unsubscribe();
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
});

it('rechecks access when a workspace API reports that its module was disabled', async () => {
  const fake = server(['pharmacy']);
  const original = fake.fetcher.getMockImplementation();
  fake.fetcher.mockImplementation(url => {
    if (url.endsWith('/workspaces/pharmacy')) {
      fake.setModules(['laboratory']);
      return Promise.resolve(new Response(JSON.stringify({ detail: 'Pharmacy is not enabled for your organisation. Contact your administrator.' }), { status: 403, headers: { 'X-OHC-Module-Disabled': 'pharmacy' } }));
    }
    return original(url);
  });
  window.history.replaceState({}, '', '/?view=pharmacy');
  render(<PlatformApp audience="organisation" />);
  expect(await screen.findByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Pharmacy', exact: true })).not.toBeInTheDocument();
});

it('refreshes an open visible workspace periodically without requiring a focus change', async () => {
  const intervals = vi.spyOn(window, 'setInterval');
  const fake = server(['pharmacy']);
  window.history.replaceState({}, '', '/?view=pharmacy');
  render(<PlatformApp audience="organisation" />);
  await screen.findByRole('heading', { name: 'Pharmacy', exact: true });
  fake.setModules(['laboratory']);
  const refresh = intervals.mock.calls.find(([, delay]) => delay === 30000)[0];
  await act(async () => { refresh(); });
  expect(await screen.findByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
});

it('ignores an older entitlement refresh after a newer one has removed a module', async () => {
  const fake = server(['pharmacy']);
  const original = fake.fetcher.getMockImplementation();
  let calls = 0;
  let resolveOld;
  const delayed = new Promise(resolve => { resolveOld = resolve; });
  const oldSnapshot = await original('/api/v1/organisation/auth/me');
  fake.fetcher.mockImplementation(url => url.endsWith('/auth/me') && ++calls === 2 ? delayed : original(url));
  window.history.replaceState({}, '', '/?view=pharmacy');
  render(<PlatformApp audience="organisation" />);
  await screen.findByRole('heading', { name: 'Pharmacy', exact: true });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  fake.setModules(['laboratory']);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await screen.findByRole('heading', { name: 'Access restricted', exact: true });
  await act(async () => { resolveOld(oldSnapshot); });
  expect(screen.getByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Pharmacy', exact: true })).not.toBeInTheDocument();
});

it('clears cached clinical records before showing a different authenticated organisation', async () => {
  let tenant = 'A';
  let resolveNext;
  const nextWorkers = new Promise(resolve => { resolveNext = resolve; });
  const json = body => new Response(JSON.stringify(body), { status: 200 });
  const fetcher = vi.fn(async url => {
    if (url.endsWith('/auth/me')) return json({ user: { id: `user-${tenant}`, name: `User ${tenant}`, role: 'DOCTOR', must_change_password: false }, organisation: { id: tenant, name: `Tenant ${tenant} Clinic`, modules: ['ohc'] }, permissions: ['organisation:read', 'workers:read'] });
    if (url.includes('/workers?')) return tenant === 'A' ? json({ items: [{ id: 'worker-a', number: 1, name: 'TENANT A WORKER' }], total: 1 }) : nextWorkers;
    if (url.endsWith('/notifications/count')) return json({ count: 0 });
    return json({});
  });
  vi.stubGlobal('fetch', fetcher);
  window.history.replaceState({}, '', '/?view=workers');
  render(<PlatformApp audience="organisation" />);
  await screen.findByText('TENANT A WORKER', { exact: true });
  tenant = 'B';
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await screen.findAllByText('Tenant B Clinic', { exact: true });
  expect(screen.queryByText('TENANT A WORKER', { exact: true })).not.toBeInTheDocument();
  await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.includes('/workers?'))).toHaveLength(2));
  await act(async () => { resolveNext(json({ items: [{ id: 'worker-b', number: 1, name: 'TENANT B WORKER' }], total: 1 })); });
  expect(await screen.findByText('TENANT B WORKER', { exact: true })).toBeVisible();
});
