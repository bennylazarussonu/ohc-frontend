import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OPDPage } from '../src/opd.jsx';

const worker = { id: '1'.repeat(24), number: 1, version: 1, name: 'DUMMY WORKER', weight: 65 };
const doctor = { user_id: 'admin', id: '2'.repeat(24), name: 'DUMMY DOCTOR', available: true, qualification: 'MBBS', regn_no: 'DUMMY-REG' };
const session = { user: { id: 'admin', role: 'ADMIN', name: 'Dummy Admin' }, organisation: { id: 'a', name: 'DUMMY OHC', modules: ['ohc'] }, permissions: ['workers:read'], access: { configured: true, permissions: ['workers:read', 'opd:create', 'opd:read', 'opd:reports', 'opd:complete', 'opd:consult', 'opd:update'] } };
function apiFor(doctors = [doctor]) {
  return {
    request: vi.fn(async path => {
      if (path === `/workers/${worker.id}`) return worker;
      if (path.startsWith('/doctors?')) return { items: doctors, total: doctors.length };
      if (path.includes('/prescribing/medicines')) return [];
      if (path.includes('letterhead')) return { version: 0, image_data_url: null };
      return { items: [], total: 0, sources: [], values: {}, classroom_prefill: null };
    }),
    post: vi.fn(async (path, body) => path === '/opd' ? { id: '3'.repeat(24), number: 1, version: 1, worker_id: worker.id, worker, clinical: body, prescriptions: [], status: body.status, treating_doctor_id: body.treating_doctor_id, treating_doctor: doctor, handler: session.user, encounter_date: '2026-12-12' } : { items: [], total: 0 }),
  };
}
async function enterClinicalDetails() {
  await userEvent.type(await screen.findByLabelText('Presenting Complaint'), 'Dummy consultation');
  const weight = screen.getByLabelText('Weight (kg)');
  await userEvent.clear(weight); await userEvent.type(weight, '65');
}

it('allows an Administrator to save a completed OPD using the available treating Doctor', async () => {
  const api = apiFor();
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeEnabled());
  expect(screen.getByLabelText('Treating doctor')).toHaveValue(doctor.id);
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ status: 'Finished', treating_doctor_id: doctor.id })));
});

it('uses one Save action and requires a Doctor choice when several are available', async () => {
  const api = apiFor([{ ...doctor, user_id: 'other-one' }, { ...doctor, user_id: 'other-two', id: '4'.repeat(24), name: 'SECOND DOCTOR' }]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  await screen.findByLabelText('Treating doctor');
  expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Treating doctor'), doctor.id);
  expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Save for Doctor consultation', exact: true })).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Save', exact: true })).toHaveLength(1);
  const save = screen.getByRole('button', { name: 'Save', exact: true });
  expect(save.closest('.clinical-worker-summary')).not.toBeNull();
  expect(save.form).toHaveClass('opd-consultation-form');
  await userEvent.click(save);
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ status: 'Finished', treating_doctor_id: doctor.id })));
  expect(api.post.mock.calls.find(([path]) => path === '/opd')[1].treating_doctor_id).toBe(doctor.id);
});

it('explains unavailable Doctors instead of silently turning an Admin consultation into a waiting visit', async () => {
  const api = apiFor([]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  expect(await screen.findByText(/No available treating doctors/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(api.post.mock.calls.filter(([path]) => path === '/opd')).toHaveLength(0);
});

it('keeps an authorised registration-only account on the consultation queue with one Save', async () => {
  const api = apiFor();
  const permissions = ['workers:read', 'opd:create', 'opd:read'];
  const clerk = { ...session, user: { ...session.user, role: 'EMPLOYEE' }, permissions, access: { configured: true, permissions } };
  render(<OPDPage api={api} session={clerk} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  expect(screen.getAllByRole('button', { name: 'Save', exact: true })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ status: 'For Consultation' })));
  expect(api.post.mock.calls.find(([path]) => path === '/opd')[1]).not.toHaveProperty('treating_doctor_id');
});

it('selects the logged-in clinical profile by user ID rather than doctor name or ordering', async () => {
  const own = { ...doctor, id: '7'.repeat(24), name: 'MY CLINICAL NAME' };
  const api = apiFor([{ ...doctor, user_id: 'unrelated' }, own]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  await waitFor(() => expect(screen.getByLabelText('Treating doctor')).toHaveValue(own.id));
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ treating_doctor_id: own.id })));
});

it('does not silently attribute the visit to the only available unrelated doctor', async () => {
  const api = apiFor([{ ...doctor, user_id: 'someone-else' }]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  expect(screen.getByLabelText('Treating doctor')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(screen.getByRole('link', { name: /save your own clinical profile/ })).toHaveAttribute('href', '?view=doctors');
});

it('keeps shortcut drafts outside the form and applies reviewed wording without adding medicines', async () => {
  const api = apiFor();
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  await userEvent.click(screen.getByRole('button', { name: 'Complaint wording shortcuts', exact: true }));
  const drawer = screen.getByRole('dialog', { name: 'Complaint wording', exact: true });
  await userEvent.clear(within(drawer).getByLabelText('Complaint wording preview'));
  await userEvent.type(within(drawer).getByLabelText('Complaint wording preview'), 'Reviewed complaint');
  expect(within(drawer).queryByLabelText('Diagnosis wording preview')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Dummy consultation');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close', exact: true }));
  await waitFor(() => expect(drawer).not.toBeVisible());
  await userEvent.click(screen.getByRole('button', { name: 'Complaint wording shortcuts', exact: true }));
  expect(within(drawer).getByLabelText('Complaint wording preview')).toHaveValue('Reviewed complaint');
  await userEvent.click(within(drawer).getByRole('button', { name: 'Apply wording', exact: true }));
  expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Reviewed complaint');
  expect(screen.getByLabelText('Diagnosis')).toHaveValue('');
  await userEvent.click(screen.getByRole('button', { name: 'Diagnosis wording shortcuts' }));
  const diagnosisDrawer = screen.getByRole('dialog', { name: 'Diagnosis wording', exact: true });
  expect(within(diagnosisDrawer).queryByLabelText('Complaint wording preview')).not.toBeInTheDocument();
  await userEvent.type(within(diagnosisDrawer).getByLabelText('Diagnosis wording preview'), 'Reviewed assessment');
  await userEvent.click(within(diagnosisDrawer).getByRole('button', { name: 'Apply wording', exact: true }));
  expect(screen.getByLabelText('Diagnosis')).toHaveValue('Reviewed assessment');
  expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Reviewed complaint');
  expect(document.querySelector('.opd-consultation-form .ohc-consultation-quick-section')).toBeNull();
  expect(api.post.mock.calls.filter(([path]) => path === '/opd')).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({
    presenting_complaint: 'Reviewed complaint', diagnosis: 'Reviewed assessment', prescriptions: [],
  })));
}, 15000);

it('picks up newly saved credentials in a retained OPD without losing clinical notes', async () => {
  const doctors = [{ ...doctor, user_id: 'another-user' }];
  const api = apiFor(doctors);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  expect(screen.getByLabelText('Treating doctor')).toHaveValue('');
  doctors.push({ ...doctor, id: '8'.repeat(24), user_id: session.user.id });
  fireEvent(window, new CustomEvent('ohc:doctor-profile-changed', { detail: { userId: session.user.id } }));
  await waitFor(() => expect(screen.getByLabelText('Treating doctor')).toHaveValue('8'.repeat(24)));
  expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Dummy consultation');
  expect(screen.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});
