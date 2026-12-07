import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformApp } from '../src/index.jsx';
import { ProfilePage } from '../src/pages.jsx';
import { ThemeProvider } from '../src/theme.jsx';

const session = {
  user: { id: 'user', name: 'Clinic Doctor', username: 'doctor', role: 'DOCTOR', must_change_password: false },
  organisation: { name: 'Clinic', modules: ['ohc'], slug: 'clinic' },
  permissions: ['organisation:read'],
};
const response = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status });

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

function server(overrides = {}) {
  const fetcher = vi.fn(async url => {
    const path = url.replace('/api/v1/organisation', '');
    if (overrides[path]) return overrides[path]();
    if (path === '/auth/me' || path === '/auth/login') return response(session);
    if (path === '/auth/csrf') return response({ csrf_token: 'csrf' });
    if (path === '/auth/logout') return response(null, 204);
    if (path === '/notifications/count') return response({ count: 0 });
    if (path.startsWith('/notifications')) return response({ items: [], total: 0 });
    return response({ detail: 'Unknown endpoint' }, 404);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

describe('familiar organisation login flow', () => {
  it('blocks a direct clinical destination without requesting records when OHC is disabled', async () => {
    window.history.replaceState({}, '', '/?view=workers');
    const fetcher = server({ '/auth/me': () => response({ ...session, organisation: { ...session.organisation, modules: [] } }) });
    render(<PlatformApp audience="organisation" />);
    expect(await screen.findByRole('heading', { name: 'Access restricted', exact: true })).toBeVisible();
    expect(screen.getByText('OHC is not enabled for your organisation. Contact your administrator.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Workers', exact: true })).not.toBeInTheDocument();
    expect(fetcher.mock.calls.some(([url]) => url.includes('/workers'))).toBe(false);
  });
  it('refreshes an active clinical sidebar destination rather than retaining its stale hidden lists', async () => {
    const fetcher = server({ '/opd/search': () => response({ items: [], total: 0 }), '/opd/consultation/search': () => response({ items: [], total: 0 }) });
    render(<PlatformApp audience="organisation" />);
    await screen.findByRole('heading', { name: 'Notifications', exact: true });
    await userEvent.click(screen.getByRole('link', { name: 'OPD & Prescription', exact: true }));
    await userEvent.click(screen.getByRole('button', { name: 'For Consultation', exact: true }));
    await screen.findByRole('heading', { name: 'No OPDs awaiting consultation' });
    const initial = fetcher.mock.calls.filter(([url]) => url.endsWith('/opd/search')).length;
    await userEvent.click(screen.getByRole('link', { name: 'OPD & Prescription', exact: true }));
    expect(screen.getByRole('button', { name: 'New OPD', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/opd/search')).length).toBeGreaterThan(initial));
  });
  it('keeps the Procurement worksheet mounted across sidebar navigation and browser Back', async () => {
    server({ '/bu-list?page=1&page_size=100': () => response({ items: [], total: 0 }) });
    render(<PlatformApp audience="organisation" />);
    await screen.findByRole('heading', { name: 'Notifications', exact: true });
    await userEvent.click(screen.getByRole('link', { name: 'Dispensary', exact: true }));
    await userEvent.click(screen.getByRole('button', { name: 'Procurement', exact: true }));
    await screen.findByLabelText('Supplier');
    await userEvent.type(screen.getByLabelText('Supplier'), 'Unsaved supplier');
    await userEvent.click(screen.getByRole('link', { name: 'Profile', exact: true }));
    await screen.findByRole('heading', { name: 'My profile' });
    expect(screen.getByLabelText('Supplier')).not.toBeVisible();
    await userEvent.click(screen.getByRole('link', { name: 'Dispensary', exact: true }));
    expect(screen.getByLabelText('Supplier')).toHaveValue('Unsaved supplier');
    expect(location.search).toBe('?view=dispensary');
  });
  it.each([200, 401])('ignores a previous user’s delayed session check with status %s', async status => {
    let resolveCheck;
    const pending = new Promise(resolve => { resolveCheck = resolve; });
    let calls = 0;
    const nextSession = { ...session, user: { ...session.user, id: 'next-user', name: 'Clinic Employee', username: 'employee', role: 'EMPLOYEE' } };
    server({
      '/auth/me': () => ++calls === 1 ? response(session) : pending,
      '/auth/login': () => response(nextSession),
    });
    render(<PlatformApp audience="organisation" />);
    await screen.findByRole('heading', { name: 'Notifications', exact: true });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await userEvent.click(screen.getByRole('button', { name: 'Logout', exact: true }));
    await screen.findByRole('heading', { name: 'Sign in', exact: true });
    await userEvent.type(screen.getByLabelText('Username'), 'employee');
    await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'another-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
    expect(await screen.findByText('Clinic Employee')).toBeVisible();
    await act(async () => { resolveCheck(response(status === 200 ? session : { detail: 'Please sign in again' }, status)); });
    expect(screen.getByText('Clinic Employee')).toBeVisible();
    expect(screen.queryByText('Clinic Doctor')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in', exact: true })).not.toBeInTheDocument();
  });

  it('restores a session to Notifications with Profile and a visible Logout action', async () => {
    server();
    render(<PlatformApp audience="organisation" />);
    expect(await screen.findByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Profile', exact: true })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Logout', exact: true })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Staff', exact: true })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Logout', exact: true }));
    expect(await screen.findByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  });

  it('fresh login lands on Notifications rather than a previous user administration URL', async () => {
    window.history.replaceState({}, '', '/?view=users');
    server({ '/auth/me': () => response({ detail: 'Please sign in again' }, 401) });
    render(<PlatformApp audience="organisation" />);
    await screen.findByRole('heading', { name: 'Sign in', exact: true });
    await userEvent.type(screen.getByLabelText('Username'), 'doctor');
    await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'a-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
    expect(await screen.findByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
    expect(location.search).toBe('');
  });

  it('keeps the selected Profile on reload and shows username and role', async () => {
    window.history.replaceState({}, '', '/?view=profile');
    server();
    render(<PlatformApp audience="organisation" />);
    expect(await screen.findByRole('heading', { name: 'My profile' })).toBeVisible();
    expect(screen.getByText('doctor', { exact: true })).toBeVisible();
    expect(screen.getAllByText('Doctor').length).toBeGreaterThan(0);
  });

  it('returns to login with an explanation when an authenticated request loses its session', async () => {
    server({ '/notifications?page=1': () => response({ detail: 'Please sign in again' }, 401) });
    render(<PlatformApp audience="organisation" />);
    expect(await screen.findByText('Your session has ended. Please sign in again.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  });

  it('does not claim logout when the server cannot revoke the session', async () => {
    server({ '/auth/logout': () => response({ detail: 'Please try again.' }, 503) });
    render(<PlatformApp audience="organisation" />);
    await screen.findByRole('heading', { name: 'Notifications', exact: true });
    await userEvent.click(screen.getByRole('button', { name: 'Logout', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again.');
    expect(screen.queryByRole('heading', { name: 'Sign in', exact: true })).not.toBeInTheDocument();
  });
});

it('keeps password errors visible and only signs out after a successful change', async () => {
  const api = { post: vi.fn().mockRejectedValueOnce(new Error('Current password is incorrect')).mockResolvedValueOnce(null) };
  const changed = vi.fn();
  render(<ThemeProvider><ProfilePage session={session} api={api} onChanged={changed} onLogout={vi.fn()} /></ThemeProvider>);
  await userEvent.click(screen.getByRole('button', { name: 'Change password', exact: true }));
  await userEvent.type(screen.getByLabelText('Current password'), 'incorrect');
  await userEvent.type(screen.getByLabelText('New password', { exact: true }), 'Updated-password!');
  await userEvent.type(screen.getByLabelText('Confirm new password'), 'Updated-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect');
  expect(changed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Update password' }));
  expect(changed).toHaveBeenCalledOnce();
});
