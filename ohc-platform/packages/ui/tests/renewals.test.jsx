import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { RenewalsPage } from '../src/renewals.jsx';
import { RenewalReportContent } from '../src/renewal-report.jsx';

const session = { user: { id: 'admin', role: 'ADMIN', name: 'Test Admin' }, organisation: { name: 'Test Clinic' }, permissions: ['workers:manage'] };
const worker = { id: 'worker-one', number: 1, version: 2, name: 'TEST WORKER', last_id_renewal_date: '2020-01-01', id_status: 'Expired', id_valid_until: '2020-04-01' };
const findings = { general_condition: 'Test current observation', pulse: 72, systolic: 120, diastolic: 80, spo2: 98, height: 170, weight: 70, blood: null, remarks: '', vertigo_test_passed: 'Not Done', vision: null };
const record = { id: 'renewal-one', number: 1, version: 1, worker_id: worker.id, worker, findings, date_of_renewal: '2026-11-03', previous_renewal_date: '2020-01-01', previous_renewal_source: 'system', valid_until: '2027-02-03', handler: { name: 'Test Admin', role: 'ADMIN' }, worker_current_version: 2 };
function apiFor() {
  return {
    request: vi.fn().mockImplementation(path => Promise.resolve(path.includes('/workers/') ? { worker, latest: null, eligibility: { allowed: true } } : record)),
    post: vi.fn().mockImplementation((path, body) => Promise.resolve(path === '/workers/search' ? { items: [worker], total: 1 } : path === '/id-renewals/preview' ? { report: { ...record, number: null, worker: body.new_worker || worker, findings: body.findings }, payload: { ...body, confirmation_date: '2026-11-03' } } : path === '/id-renewals/search' ? { items: [record], total: 1 } : record)),
    patch: vi.fn().mockResolvedValue({ ...record, version: 2 }),
  };
}
async function fillFindings() {
  await userEvent.type(screen.getByLabelText('General condition'), 'Test current observation');
  for (const [label, value] of [['Pulse (beats/min)', '72'], ['Systolic BP (mmHg)', '120'], ['Diastolic BP (mmHg)', '80'], ['SpO₂ (%)', '98'], ['Height (cm)', '170'], ['Weight (kg)', '70']]) await userEvent.type(screen.getByLabelText(label), value);
  await userEvent.selectOptions(screen.getByLabelText('Vertigo test'), 'Not Done');
}
afterEach(() => vi.restoreAllMocks());

it('keeps the familiar two tabs, previews a new worker without saving, and retries the same confirmation safely', async () => {
  const api = apiFor(); let attempts = 0;
  const post = api.post.getMockImplementation();
  api.post.mockImplementation((path, body) => path === '/id-renewals' && attempts++ === 0 ? Promise.reject(new Error('Temporary save failure')) : post(path, body));
  render(<RenewalsPage api={api} session={session} />);
  expect(screen.getByRole('button', { name: 'List of Renewed IDs' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Add New Worker' }));
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'NEW WORKER');
  expect(screen.getByLabelText('Vertigo test')).toHaveValue('');
  await fillFindings();
  await userEvent.click(screen.getByRole('button', { name: 'Renew ID', exact: true }));
  let preview = await screen.findByRole('dialog', { name: 'ID Renewal Preview' });
  expect(within(preview).getByText('ID Renewal Preview — Not saved')).toBeVisible();
  expect(api.post.mock.calls.filter(([path]) => path === '/id-renewals')).toHaveLength(0);
  const request = api.post.mock.calls.find(([path]) => path === '/id-renewals/preview')[1];
  expect(request.new_worker.name).toBe('NEW WORKER');
  expect(request.findings.vision).toBeNull();
  expect(request.previous_renewal_date).toBeNull();
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  expect(await within(preview).findByRole('alert')).toHaveTextContent('Temporary save failure');
  await userEvent.click(within(preview).getByRole('button', { name: 'Back to form' }));
  await userEvent.click(screen.getByRole('button', { name: 'Renew ID', exact: true }));
  preview = await screen.findByRole('dialog', { name: 'ID Renewal Preview' });
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  await screen.findByRole('dialog', { name: 'ID Renewal Report' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/id-renewals');
  expect(saves).toHaveLength(2); expect(saves[0][1]).toEqual(saves[1][1]);
  expect(await screen.findByText('ID renewed successfully.')).toBeVisible();
});

it('blocks early active IDs, does not reuse previous examination results and exposes a history load error', async () => {
  const api = apiFor();
  api.request.mockResolvedValue({ worker: { ...worker, id_status: 'Active' }, latest: record, eligibility: { allowed: false, reason: 'Renewal allowed from next week.' } });
  const { unmount } = render(<RenewalsPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'TEST');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('next week');
  expect(screen.getByRole('button', { name: 'Renew ID', exact: true })).toBeDisabled();
  expect(screen.getByLabelText('General condition')).toHaveValue('');
  expect(screen.getByLabelText('Pulse (beats/min)')).toHaveValue(null);
  expect(screen.getByLabelText('Vertigo test')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Vision: Not Done' })).toBeDisabled();
  unmount(); api.request.mockRejectedValue(new Error('History unavailable'));
  render(<RenewalsPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'TEST');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable');
  expect(screen.getByRole('button', { name: 'Retry worker history' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Renew ID', exact: true })).not.toBeInTheDocument();
});

it('retains corrections on conflicts and submits both record and worker versions', async () => {
  const api = apiFor(); api.patch.mockRejectedValue(new Error('The linked worker changed. Reopen this renewal.'));
  render(<RenewalsPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'List of Renewed IDs' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Edit renewal 1' }));
  const edit = await screen.findByRole('dialog', { name: 'Edit ID Renewal' });
  await waitFor(() => expect(within(edit).getByLabelText('Weight (kg)')).toHaveValue(70));
  await userEvent.clear(within(edit).getByLabelText('Weight (kg)')); await userEvent.type(within(edit).getByLabelText('Weight (kg)'), '75');
  await userEvent.click(within(edit).getByRole('button', { name: 'Save Changes' }));
  expect(await within(edit).findByRole('alert')).toHaveTextContent('worker changed');
  expect(within(edit).getByLabelText('Weight (kg)')).toHaveValue(75);
  expect(api.patch).toHaveBeenCalledWith('/id-renewals/renewal-one', expect.objectContaining({ version: 1, worker_version: 2, findings: expect.objectContaining({ weight: 75 }) }));
  expect(within(edit).queryByLabelText('Renewal date')).not.toBeInTheDocument();
});

it('retains entered findings if a worker-history refresh fails and blocks confirmation until refreshed', async () => {
  const api = apiFor();
  render(<RenewalsPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'TEST');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  await waitFor(() => expect(screen.getByLabelText('General condition')).toBeEnabled());
  await userEvent.type(screen.getByLabelText('General condition'), 'Unsaved observation');
  api.request.mockRejectedValueOnce(new Error('History unavailable'));
  await userEvent.click(screen.getByRole('button', { name: 'Reload worker details' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your entered findings are retained');
  expect(screen.getByLabelText('General condition')).toHaveValue('Unsaved observation');
  expect(screen.getByRole('button', { name: 'Renew ID', exact: true })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Reload worker details' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Renew ID', exact: true })).toBeEnabled());
  expect(screen.getByLabelText('General condition')).toHaveValue('Unsaved observation');
});

it('shows identity warnings and corrected measurement review flags on the report', () => {
  render(<RenewalReportContent organisation={session.organisation} record={{ ...record, worker: { ...worker, duplicate_aadhaar: true }, findings: { ...findings, pulse: 110 }, review_flags: ['Pulse exceeds the renewal limit (104 beats/min)'] }} />);
  expect(screen.getByText(/Corrected findings require review:/)).toBeVisible();
  expect(screen.getByText(/Duplicate Aadhaar\. Another worker has this number/)).toBeVisible();
});
