import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AuditPage } from '../src/pages.jsx';
import { ApiClient } from '../src/api.js';

it('shows recorded request and system metadata in a readable dialog and supports legacy events', async () => {
  const row = { id: 'event', action: 'auth.login', timestamp: '2026-11-08T10:00:00Z', outcome: 'success', actor_id: 'actor', actor_name: 'Review Owner', actor_username: 'review.owner', actor_role: 'SUPERADMIN', request_id: 'request-123', metadata: {}, request: { client_ip: '203.0.113.12', method: 'POST', path: '/api/v1/platform/auth/login', user_agent: 'Recorded browser', browser: { name: 'Chrome', version: '130' }, operating_system: { name: 'Windows', version: '10' }, client: { timezone: 'Asia/Calcutta', screen_width: 1920, screen_height: 1080, architecture: 'x86', hardware_concurrency: 8 } }, http: { status_code: 200, duration_ms: 8.5 } };
  render(<AuditPage audience="platform" api={{ request: vi.fn().mockResolvedValue({ items: [row, { ...row, id: 'legacy', request: undefined, actor_name: null }], total: 2 }) }} />);
  await userEvent.click((await screen.findAllByRole('button', { name: 'View details', exact: true }))[0]);
  const dialog = screen.getByRole('dialog', { name: 'Activity details', exact: true });
  for (const value of ['203.0.113.12', 'Chrome 130', 'Windows 10', 'Asia/Calcutta', '1920 × 1080', 'Review Owner']) expect(within(dialog).getByText(value, { exact: true })).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await userEvent.click(screen.getAllByRole('button', { name: 'View details', exact: true })[1]);
  expect(screen.getByText('System details were not recorded for this event.')).toBeVisible();
});

it('sends browser context on API calls and uploads without collecting account or storage values', async () => {
  const fetcher = vi.fn(async url => new Response(JSON.stringify(url.endsWith('/auth/csrf') ? { csrf_token: 'csrf' } : { ok: true })));
  const api = new ApiClient('platform', fetcher);
  await api.post('/auth/login', { username: 'owner', password: 'secret-password' });
  const header = fetcher.mock.calls.at(-1)[1].headers['X-OHC-Client-Context'];
  const context = JSON.parse(decodeURIComponent(header));
  expect(context.timezone).toBeTruthy();
  expect(context.viewport_width).toBeGreaterThan(0);
  expect(header).not.toContain('secret-password');
  await api.upload('/upload', new File(['sample'], 'sample.xlsx'));
  expect(fetcher.mock.calls.at(-1)[1].headers['X-OHC-Client-Context']).toBeTruthy();
});
