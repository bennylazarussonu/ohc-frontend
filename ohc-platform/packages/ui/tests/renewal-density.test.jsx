import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { RenewalExaminationFields } from '../src/renewal-examination-fields.jsx';
import { RenewalsPage } from '../src/renewals.jsx';
import { RecordDialog } from '../src/record-dialog.jsx';
import { wordingDefaults } from '../src/wording-library.js';

const worker = { id: '1'.repeat(24), number: 1, version: 2, name: 'DUMMY WORKER', last_id_renewal_date: '2020-01-01', id_status: 'Expired', id_valid_until: '2020-04-01' };
const findings = { general_condition: 'Saved patient condition', pulse: 72, systolic: 120, diastolic: 80, spo2: 98, height: 170, weight: 70, blood: null, remarks: 'Saved remarks', vertigo_test_passed: 'Not Done', vision: null };
const session = { user: { id: 'admin', role: 'ADMIN', name: 'DUMMY ADMIN' }, organisation: { id: 'a', name: 'DUMMY OHC' }, permissions: ['workers:update'], access: { configured: true, permissions: ['workers:read', 'workers:update', 'renewals:create', 'renewals:read', 'renewals:reports'] } };
function apiFor(allowed = true) {
  const history = { worker, latest: null, today: '2026-12-13', eligibility: { allowed, reason: allowed ? '' : 'Renewal is not available yet.' }, classroom_prefill: { findings, vision: null },
    certification_prefill: { doctor_profile_key: 'dummy-profile', doctor: { name: 'DUMMY DOCTOR', qualification: 'MBBS', designation: 'Medical Officer', regn_no: 'DUMMY-REG' }, statement: 'DUMMY reviewed certification' } };
  const record = { id: '2'.repeat(24), number: null, version: 1, worker, worker_id: worker.id, findings,
    date_of_renewal: '2026-12-13', valid_until: '2027-03-13', previous_renewal_date: worker.last_id_renewal_date, previous_renewal_source: 'system', handler: session.user };
  return { request: vi.fn(async path => path.includes('/latest') ? history : { version: 0, image_data_url: null }),
    post: vi.fn(async (path, payload) => path === '/id-renewals/preview' ? { report: { ...record, findings: payload.findings }, payload: { ...payload, confirmation_date: '2026-12-13' } } : { ...record, number: 1 }), patch: vi.fn() };
}

it('keeps draft wording in the side panel until explicitly applied', async () => {
  const changed = vi.fn(), assessed = vi.fn();
  render(<RenewalExaminationFields findings={findings} onDraftChange={changed} onAssessmentChange={assessed} />);
  expect(screen.queryByRole('button', { name: 'Use standard wording' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'General condition wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Use standard wording' }));
  expect(screen.getByLabelText('General condition')).toHaveValue(findings.general_condition);
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  expect(within(drawer).getByLabelText('General condition wording preview')).toHaveValue(wordingDefaults['examination.general']);
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  expect(screen.getByLabelText('General condition')).toHaveValue(wordingDefaults['examination.general']);
  expect(screen.getByLabelText('Remarks')).toHaveValue(findings.remarks);
  expect(changed).toHaveBeenCalledOnce();
});

it('defers only after applying Unfit wording and preserves manual remarks when returning to Fit', async () => {
  const assessed = vi.fn();
  render(<RenewalExaminationFields findings={findings} onAssessmentChange={assessed} />);
  await userEvent.selectOptions(screen.getByLabelText('Renewal assessment'), 'Unfit');
  await userEvent.click(screen.getByRole('button', { name: 'Remarks wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'Remarks wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Unfit wording' }));
  expect(assessed).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Remarks')).toHaveValue(findings.remarks);
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  expect(assessed).toHaveBeenLastCalledWith('Unfit');
  expect(screen.getByLabelText('Renewal assessment')).toHaveValue('Unfit');
  expect(screen.getByLabelText('Remarks').value).toContain(findings.remarks);
  await userEvent.selectOptions(screen.getByLabelText('Renewal assessment'), 'Fit');
  expect(screen.getByLabelText('Remarks')).toHaveValue(findings.remarks);
});

it('closing a wording panel does not close the containing renewal editor', async () => {
  const close = vi.fn();
  render(<RecordDialog title="Edit ID Renewal" onClose={close}><RenewalExaminationFields findings={findings} /></RecordDialog>);
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'General condition wording' });
  expect(within(drawer).queryByRole('button', { name: 'Unfit wording' })).not.toBeInTheDocument();
  fireEvent(drawer, new Event('cancel', { bubbles: true, cancelable: true }));
  await waitFor(() => expect(drawer).not.toBeVisible());
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText('General condition')).toHaveValue(findings.general_condition);
});

it('puts one Review renewal action in the patient header and posts a preview without saving', async () => {
  const api = apiFor();
  render(<RenewalsPage api={api} session={session} initialWorkerId={worker.id} />);
  const review = await screen.findByRole('button', { name: 'Review renewal', exact: true });
  expect(review.closest('.clinical-worker-summary')).not.toBeNull();
  expect(review.form).toHaveClass('clinical-renewal-form');
  expect(screen.getAllByRole('button', { name: 'Review renewal', exact: true })).toHaveLength(1);
  await userEvent.click(review);
  await screen.findByRole('dialog', { name: 'ID Renewal Preview' });
  expect(api.post).toHaveBeenCalledWith('/id-renewals/preview', expect.objectContaining({ worker_id: worker.id, worker_version: 2, findings: expect.objectContaining({ general_condition: findings.general_condition, remarks: findings.remarks }) }));
  expect(api.post.mock.calls.filter(([path]) => path === '/id-renewals')).toHaveLength(0);
});

it('keeps ineligible and Unfit renewals blocked without changing validity', async () => {
  const blocked = apiFor(false);
  const view = render(<RenewalsPage api={blocked} session={session} initialWorkerId={worker.id} />);
  expect(await screen.findByRole('button', { name: 'Review renewal', exact: true })).toBeDisabled();
  view.unmount();
  const api = apiFor();
  render(<RenewalsPage api={api} session={session} initialWorkerId={worker.id} />);
  await screen.findByLabelText('Renewal assessment');
  await userEvent.selectOptions(screen.getByLabelText('Renewal assessment'), 'Unfit');
  await userEvent.click(screen.getByRole('button', { name: 'Remarks wording shortcuts' }));
  const drawer = screen.getByRole('dialog', { name: 'Remarks wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Unfit wording' }));
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  expect(screen.getByRole('button', { name: 'Review renewal', exact: true })).toBeDisabled();
  expect(api.post).not.toHaveBeenCalled();
  expect(worker.id_valid_until).toBe('2020-04-01');
});

it('requires renewed Doctor approval after applying changed wording but not just browsing it', async () => {
  const api = apiFor();
  render(<RenewalsPage api={api} session={{ ...session, user: { ...session.user, role: 'DOCTOR' } }} initialWorkerId={worker.id} />);
  const approved = await screen.findByRole('checkbox', { name: /I have personally examined/ });
  await userEvent.click(approved);
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  let drawer = screen.getByRole('dialog', { name: 'General condition wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  expect(approved).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'General condition wording shortcuts' }));
  drawer = screen.getByRole('dialog', { name: 'General condition wording' });
  await userEvent.click(within(drawer).getByRole('button', { name: 'Use standard wording' }));
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording' }));
  expect(approved).not.toBeChecked();
  expect(api.post).not.toHaveBeenCalled();
});
