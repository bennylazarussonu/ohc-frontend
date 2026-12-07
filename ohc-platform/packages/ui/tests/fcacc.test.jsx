import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { FCACCPage } from '../src/fcacc.jsx';
import { FCACCReportContent } from '../src/fcacc-report.jsx';

const session = { user: { id: 'admin', role: 'ADMIN', name: 'Test Admin' }, organisation: { name: 'Test Clinic' }, permissions: ['workers:manage'] };
const worker = { id: 'worker-1', number: 1, version: 1, name: 'FCACC WORKER', employee_id: '000123', id_status: 'Expired', id_valid_until: '2020-04-01' };
const findings = { general_examination: 'Explicit findings', pulse: 72, systolic: 120, diastolic: 80, spo2: 98, height: 170, weight: 70, vertigo_test_passed: 'Failed', vision: null };
const record = { id: 'fcacc-1', number: 1, version: 1, worker, worker_id: worker.id, findings, date_of_medical_examination: '2026-11-03', date_of_issuance: '2020-01-01', competency_assessment_by: 'Test Assessor', clearance_statement: 'Recorded statement', handler: { name: 'Test Admin', role: 'ADMIN' } };
function apiFor() {
  return { request: vi.fn().mockImplementation(path => Promise.resolve(path.startsWith('/workers/') ? worker : record)), post: vi.fn().mockImplementation((path, body) => Promise.resolve(path === '/workers/search' ? { items: [worker], total: 1 } : path === '/fcacc/search' ? { items: [record], total: 1 } : path === '/fcacc/preview' ? { report: { ...record, ...body, number: null, worker: body.new_worker || worker }, payload: { ...body, confirmation_date: '2026-11-03' } } : record)), patch: vi.fn().mockResolvedValue({ ...record, version: 2 }) };
}
async function fill() {
  await userEvent.type(screen.getByLabelText('Competency Assessment By'), 'Test Assessor');
  await userEvent.type(screen.getByLabelText('Date of Issuance'), '2020-01-01');
  await userEvent.type(screen.getByLabelText('General Examination'), 'Explicit findings');
  for (const [label, value] of [['Pulse (beats/min)', '72'], ['Systolic BP (mmHg)', '120'], ['Diastolic BP (mmHg)', '80'], ['SpO₂ (%)', '98'], ['Height (cm)', '170'], ['Weight (kg)', '70']]) await userEvent.type(screen.getByLabelText(label), value);
  await userEvent.click(screen.getByRole('radio', { name: 'Failed', exact: true }));
  await userEvent.type(screen.getByLabelText('Certificate / clearance statement'), 'Recorded statement');
}
afterEach(() => vi.restoreAllMocks());

it('preserves FCACCs/list tabs, explicit results and unsaved preview, and retries the same confirmation', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let attempts = 0;
  api.post.mockImplementation((path, body) => path === '/fcacc' && attempts++ === 0 ? Promise.reject(new Error('Save unavailable')) : original(path, body));
  render(<FCACCPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add New Worker' }));
  expect(screen.getByRole('radio', { name: 'Passed', exact: true })).not.toBeChecked();
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'NEW WORKER');
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'List of FCACCs', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'FCACCs', exact: true }));
  expect(screen.getByLabelText('General Examination')).toHaveValue('Explicit findings');
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  let preview = await screen.findByRole('dialog', { name: 'FCACC Preview' });
  expect(within(preview).getByText('Preview — Not saved')).toBeVisible();
  expect(within(preview).getByText('Failed', { exact: true })).toBeVisible();
  expect(api.post.mock.calls.filter(([path]) => path === '/fcacc')).toHaveLength(0);
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  expect(await within(preview).findByRole('alert')).toHaveTextContent('Save unavailable');
  await userEvent.click(within(preview).getByRole('button', { name: 'Back to form' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  preview = await screen.findByRole('dialog', { name: 'FCACC Preview' });
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  await screen.findByRole('dialog', { name: 'FCACC Certificate' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/fcacc');
  expect(saves).toHaveLength(2); expect(saves[0][1]).toEqual(saves[1][1]);
  expect(saves[0][1].findings.vertigo_test_passed).toBe('Failed');
  expect(saves[0][1].clearance_statement).toBe('Recorded statement');
});

it('preserves correction inputs after conflicts and sends only mutable fields with the record version', async () => {
  const api = apiFor(); api.patch.mockRejectedValue(new Error('FCACC changed. Reopen it.'));
  render(<FCACCPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'List of FCACCs', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Edit FCACC 1' }));
  const edit = await screen.findByRole('dialog', { name: 'Edit FCACC' });
  await waitFor(() => expect(within(edit).getByLabelText('Certificate / clearance statement')).toHaveValue('Recorded statement'));
  await userEvent.clear(within(edit).getByLabelText('Certificate / clearance statement')); await userEvent.type(within(edit).getByLabelText('Certificate / clearance statement'), 'Corrected statement');
  await userEvent.click(within(edit).getByRole('radio', { name: 'Not Done', exact: true }));
  await userEvent.click(within(edit).getByRole('button', { name: 'Save Changes' }));
  expect(await within(edit).findByRole('alert')).toHaveTextContent('FCACC changed');
  expect(within(edit).getByLabelText('Certificate / clearance statement')).toHaveValue('Corrected statement');
  expect(api.patch).toHaveBeenCalledWith('/fcacc/fcacc-1', expect.objectContaining({ version: 1, clearance_statement: 'Corrected statement', findings: expect.objectContaining({ vertigo_test_passed: 'Not Done' }) }));
  expect(api.patch.mock.calls[0][1]).not.toHaveProperty('worker_id');
});

it('prints the exact Not Done outcome and stored wording without inventing fitness or physician identity', () => {
  render(<FCACCReportContent record={{ ...record, findings: { ...findings, vertigo_test_passed: 'Not Done' } }} organisation={session.organisation} />);
  expect(screen.getAllByText('Not Done', { exact: true }).length).toBeGreaterThan(0);
  expect(screen.getByText('Recorded statement', { exact: true })).toBeVisible();
  expect(screen.queryByText('FIT FOR DUTY')).not.toBeInTheDocument();
});

it('recovers a changed-worker confirmation by reloading identity while retaining current findings', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let changed = true;
  api.post.mockImplementation((path, body) => path === '/fcacc' && changed ? Promise.reject(new Error('Worker changed. Reload details.')) : original(path, body));
  render(<FCACCPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), '000123');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  await waitFor(() => expect(screen.getByLabelText('General Examination')).toBeEnabled());
  await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  let preview = await screen.findByRole('dialog', { name: 'FCACC Preview' });
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  expect(await within(preview).findByRole('alert')).toHaveTextContent('Worker changed');
  await userEvent.click(within(preview).getByRole('button', { name: 'Back to form' }));
  api.request.mockResolvedValue({ ...worker, version: 2 }); changed = false;
  await userEvent.click(screen.getByRole('button', { name: 'Reload worker details' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save FCACC', exact: true })).toBeEnabled());
  expect(screen.getByLabelText('General Examination')).toHaveValue('Explicit findings');
  expect(screen.getByLabelText('Certificate / clearance statement')).toHaveValue('Recorded statement');
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  preview = await screen.findByRole('dialog', { name: 'FCACC Preview' });
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  await screen.findByRole('dialog', { name: 'FCACC Certificate' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/fcacc');
  expect(saves[0][1].worker_version).toBe(1); expect(saves[1][1].worker_version).toBe(2);
  expect(saves[0][1].request_key).toBe(saves[1][1].request_key);
});

it('opens the saved certificate when re-preview discovers a previously committed uncertain save', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation(); let committed = false;
  api.post.mockImplementation((path, body) => {
    if (path === '/fcacc') { committed = true; return Promise.reject(new Error('Response lost')); }
    if (path === '/fcacc/preview' && committed) return Promise.resolve({ report: record, already_saved: true, payload: null });
    return original(path, body);
  });
  render(<FCACCPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add New Worker' }));
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'NEW WORKER'); await fill();
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  const preview = await screen.findByRole('dialog', { name: 'FCACC Preview' });
  await userEvent.click(within(preview).getByRole('button', { name: 'Confirm & Save' }));
  expect(await within(preview).findByRole('alert')).toHaveTextContent('Response lost');
  await userEvent.click(within(preview).getByRole('button', { name: 'Back to form' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save FCACC', exact: true }));
  const saved = await screen.findByRole('dialog', { name: 'FCACC Certificate' });
  expect(within(saved).queryByRole('button', { name: 'Confirm & Save' })).not.toBeInTheDocument();
  expect(api.post.mock.calls.filter(([path]) => path === '/fcacc')).toHaveLength(1);
});
