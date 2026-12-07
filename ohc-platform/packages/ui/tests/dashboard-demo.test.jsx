import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { createDashboardDemo } from '../src/dashboard-demo.js';
import { DashboardPage } from '../src/dashboard.jsx';

const range = { date_from: '2026-10-07', date_to: '2026-11-06' };

it('keeps the reference totals and all three chronological daily curves consistent', () => {
  const demo = createDashboardDemo('2026-11-06');
  const report = demo.report(range);
  expect(report.preemployment).toMatchObject({ total: 252, ongoing: 0, fit: 249, unfit: 3 });
  expect(report.renewals).toBe(226); expect(report.opd.finished).toBe(121);
  expect(report.workers).toMatchObject({ active: 1988, expired: 2456 });
  for (const [kind, total] of [['preemployment', 252], ['idrenewal', 226], ['opd', 121]]) {
    const points = report.trends[kind];
    expect(points).toHaveLength(31);
    expect(points.map(point => point.date)).toEqual(points.map(point => point.date).sort());
    expect(points.reduce((sum, point) => sum + point.count, 0)).toBe(total);
    expect(points.every(point => Number.isInteger(point.count) && point.count >= 0)).toBe(true);
  }
  expect(Math.max(...report.trends.preemployment.map(point => point.count))).toBe(39);
  expect(Math.max(...report.trends.idrenewal.map(point => point.count))).toBe(16);
  expect(Math.max(...report.trends.opd.map(point => point.count))).toBe(24);
});

it('filters the same dataset for summaries, daily points and paginated synthetic drill-down', () => {
  const demo = createDashboardDemo('2026-11-06');
  const full = demo.report(range);
  for (const kind of ['preemployment', 'idrenewal', 'opd']) {
    const point = full.trends[kind].find(point => point.count > 20) || full.trends[kind][0];
    const records = demo.records({ kind, date: point.date, page: 1, page_size: 20, expected_count: point.count });
    expect(records.total).toBe(point.count); expect(records.changed_since_chart).toBe(false);
    expect(records.items.length).toBe(Math.min(20, point.count));
    expect(records.items.every(row => row.name.startsWith('Demo worker') && row.date === point.date)).toBe(true);
    expect(JSON.stringify(records)).not.toMatch(/aadhar|phone_no|diagnosis/);
    const single = demo.report({ date_from: point.date, date_to: point.date });
    expect(single.trends[kind]).toEqual([point]);
    if (kind === 'preemployment') expect(single.preemployment.total).toBe(point.count);
    if (kind === 'idrenewal') expect(single.renewals).toBe(point.count);
    if (kind === 'opd') expect(single.opd.total).toBe(point.count);
  }
  expect(demo.report({ date_from: '2026-01-01', date_to: '2026-01-02' }).trends.opd.every(point => point.count === 0)).toBe(true);
});

it('shows labelled demo data with functioning point records without calling the clinical API', async () => {
  const api = { post: vi.fn() };
  render(<DashboardPage api={api} initialDemo />);
  expect(await screen.findByText(/Demo data — preview only/)).toBeVisible();
  const renewal = await screen.findByRole('heading', { name: 'ID Renewals Done' });
  expect(renewal.closest('section')).toHaveTextContent('226');
  expect(screen.getByRole('heading', { name: 'OPDs Done' }).closest('section')).toHaveTextContent('121');
  const point = screen.getByRole('button', { name: /Pre-Employment: .*, 39 records/ });
  await userEvent.click(point);
  const dialog = screen.getByRole('dialog');
  await waitFor(() => expect(within(dialog).getByRole('table', { name: 'Dashboard records' })).toHaveTextContent('Demo worker'));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Next', exact: true }));
  expect(await within(dialog).findByText('21 to 39 of 39')).toBeVisible();
  expect(api.post).not.toHaveBeenCalled();
});

it('does not keep demo figures visible or silently fall back when live data fails', async () => {
  const api = { post: vi.fn().mockRejectedValue(new Error('Live dashboard unavailable')) };
  render(<DashboardPage api={api} initialDemo />);
  await screen.findByRole('heading', { name: 'ID Renewals Done' });
  await userEvent.click(screen.getByRole('button', { name: 'Live data', exact: true }));
  expect(screen.queryByRole('heading', { name: 'ID Renewals Done' })).not.toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent('Live dashboard unavailable');
  expect(screen.queryByText(/Demo data — preview only/)).not.toBeInTheDocument();
});
