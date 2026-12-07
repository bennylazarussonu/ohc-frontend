import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { MalariaPage } from '../src/malaria.jsx';
import { MalariaCardContent } from '../src/malaria-card.jsx';
import { Navigation } from '../src/layouts.jsx';

const session = { user: { role: 'ADMIN' }, organisation: { name: 'Test Clinic' }, permissions: ['workers:manage'] };
const worker = { id: 'worker-1', number: 1, version: 1, name: 'SCREENING WORKER', employee_id: '000123', dob: '1990-01-01', id_status: 'Expired' };
const record = { id: 'test-1', number: 1, worker_id: worker.id, worker, date_of_test: '2020-01-01', tested_by: 'Diagnostic Lab', handler: { name: 'Test Admin', role: 'ADMIN' }, created_at: '2026-11-03T00:00:00+00:00', updated_at: '2026-11-03T00:00:00+00:00' };
const card = { record, tests: [record], preemployment_date: null };
function apiFor() {
  return { request: vi.fn().mockImplementation(path => Promise.resolve(path.startsWith('/workers/') ? worker : card)), post: vi.fn().mockImplementation((path) => Promise.resolve(path === '/workers/search' ? { items: [worker], total: 1 } : path === '/malaria/search' ? { items: [record], total: 1 } : record)) };
}
async function openForm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Test for Malaria 1' }));
  const dialog = await screen.findByRole('dialog', { name: 'Test for Malaria' });
  await waitFor(() => expect(within(dialog).getByLabelText('Tested By')).toBeEnabled());
  return dialog;
}
async function fill(dialog) {
  await userEvent.clear(within(dialog).getByLabelText('Date of Test'));
  await userEvent.type(within(dialog).getByLabelText('Date of Test'), '2020-01-01');
  await userEvent.selectOptions(within(dialog).getByLabelText('Tested By'), 'Diagnostic Lab');
}

it('keeps New/Tests Done, requires explicit provider, retains failed save inputs and retry identity', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let fail = true;
  api.post.mockImplementation((path, body) => path === '/malaria' && fail ? Promise.reject(new Error('Response lost')) : original(path, body));
  render(<MalariaPage api={api} session={session} />);
  expect(screen.getByRole('button', { name: 'New', exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add New Worker' })).not.toBeInTheDocument();
  const dialog = await openForm();
  expect(within(dialog).getByLabelText('Tested By')).toHaveValue('');
  await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Response lost');
  expect(within(dialog).getByLabelText('Tested By')).toHaveValue('Diagnostic Lab');
  fail = false;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  await screen.findByRole('dialog', { name: 'Malaria Card' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/malaria');
  expect(saves).toHaveLength(2); expect(saves[0][1]).toEqual(saves[1][1]);
  expect(saves[1][1]).toEqual(expect.objectContaining({ worker_id: 'worker-1', worker_version: 1, tested_by: 'Diagnostic Lab', date_of_test: '2020-01-01' }));
});

it('separates a successful save from card failure and retries only card retrieval', async () => {
  const api = apiFor(); const original = api.request.getMockImplementation(); let fail = true;
  api.request.mockImplementation(path => path.includes('/card') && fail ? Promise.reject(new Error('History unavailable')) : original(path));
  render(<MalariaPage api={api} session={session} />);
  const dialog = await openForm(); await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  const report = await screen.findByRole('dialog', { name: 'Malaria Card' });
  expect(await within(report).findByRole('alert')).toHaveTextContent('Screening saved');
  expect(within(report).getByRole('alert')).toHaveTextContent('History unavailable');
  expect(screen.queryByRole('button', { name: 'Save & Generate Report' })).not.toBeInTheDocument();
  fail = false;
  await userEvent.click(within(report).getByRole('button', { name: 'Retry card' }));
  await within(report).findByRole('region', { name: 'Malaria screening history page 1' });
  expect(api.post.mock.calls.filter(([path]) => path === '/malaria')).toHaveLength(1);
  await userEvent.click(within(report).getByRole('button', { name: 'Close' }));
  await userEvent.click(screen.getByRole('button', { name: 'Tests Done', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'View malaria card 1' }));
  await screen.findByRole('dialog', { name: 'Malaria Card' });
  expect(api.post.mock.calls.filter(([path]) => path === '/malaria')).toHaveLength(1);
});

it('reloads a stale worker without losing selected date/provider before retrying', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let stale = true;
  api.post.mockImplementation((path, body) => path === '/malaria' && stale ? Promise.reject(new Error('Worker changed')) : original(path, body));
  render(<MalariaPage api={api} session={session} />);
  const dialog = await openForm(); await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  await within(dialog).findByRole('alert');
  api.request.mockResolvedValue({ ...worker, version: 2 }); stale = false;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload worker details' }));
  await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save & Generate Report' })).toBeEnabled());
  expect(within(dialog).getByLabelText('Date of Test')).toHaveValue('2020-01-01');
  expect(within(dialog).getByLabelText('Tested By')).toHaveValue('Diagnostic Lab');
  // Restore the card response independently of the refreshed worker response.
  api.request.mockImplementation(path => Promise.resolve(path.includes('/card') ? card : { ...worker, version: 2 }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  await screen.findByRole('dialog', { name: 'Malaria Card' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/malaria');
  expect(saves[1][1].worker_version).toBe(2); expect(saves[1][1].request_key).toBe(saves[0][1].request_key);
});

it('prints every recorded screening beyond16 rows without inventing a result or an examination test', () => {
  render(<MalariaCardContent card={{ ...card, preemployment_date: '2019-12-01', tests: Array.from({ length: 18 }, (_, i) => ({ ...record, id: `test-${i}`, number: i + 1 })) }} organisation={session.organisation} />);
  const pages = screen.getAllByRole('region', { name: /Malaria screening history page/ });
  expect(pages).toHaveLength(2);
  expect(within(pages[0]).getAllByRole('row')).toHaveLength(17);
  expect(within(pages[1]).getAllByRole('row')).toHaveLength(3);
  expect(screen.getByText(/Pre-employment examination: 01\/12\/2019/)).toBeVisible();
  expect(screen.queryByText('Negative', { exact: true })).not.toBeInTheDocument();
  expect(screen.getAllByText('Diagnostic Lab', { exact: true })).toHaveLength(18);
});

it('keeps Malaria Test between FCACC and Pre-Employment for existing staff navigation', () => {
  render(<Navigation audience="organisation" permissions={[]} current="malaria" />);
  const links = screen.getAllByRole('link');
  const malaria = screen.getByRole('link', { name: 'Malaria Test' });
  expect(malaria).toHaveAttribute('href', '?view=malaria');
  expect(malaria).toHaveAttribute('aria-current', 'page');
  expect(links.indexOf(malaria)).toBe(links.indexOf(screen.getByRole('link', { name: 'FCACC' })) + 1);
  expect(links.indexOf(screen.getByRole('link', { name: 'Pre-Employment' }))).toBe(links.indexOf(malaria) + 1);
});

it('prevents dismissing a pending save so a reopened form cannot repeat an uncertain submission', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation();
  api.post.mockImplementation((path, body) => path === '/malaria' ? new Promise(() => {}) : original(path, body));
  render(<MalariaPage api={api} session={session} />);
  const dialog = await openForm(); await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  expect(within(dialog).getByRole('button', { name: 'Dismiss Test for Malaria' })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
});

it('reopens an uncertain save with its same key and entered screening instead of creating a second test', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let fail = true;
  api.post.mockImplementation((path, body) => path === '/malaria' && fail ? Promise.reject(new Error('Response lost')) : original(path, body));
  render(<MalariaPage api={api} session={session} />);
  let dialog = await openForm(); await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  await within(dialog).findByRole('alert');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  dialog = await openForm();
  expect(within(dialog).getByLabelText('Date of Test')).toHaveValue('2020-01-01');
  expect(within(dialog).getByLabelText('Tested By')).toHaveValue('Diagnostic Lab');
  fail = false;
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save & Generate Report' }));
  await screen.findByRole('dialog', { name: 'Malaria Card' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/malaria');
  expect(saves).toHaveLength(2); expect(saves[1][1]).toEqual(saves[0][1]);
});
