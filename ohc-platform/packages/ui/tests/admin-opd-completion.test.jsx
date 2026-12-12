import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OPDPage } from '../src/opd.jsx';

const worker = { id: '1'.repeat(24), number: 1, version: 1, name: 'DUMMY WORKER', weight: 65 };
const doctor = { id: '2'.repeat(24), name: 'DUMMY DOCTOR', available: true, qualification: 'MBBS', regn_no: 'DUMMY-REG' };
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
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save OPD', exact: true })).toBeEnabled());
  expect(screen.getByLabelText('Treating doctor')).toHaveValue(doctor.id);
  await userEvent.click(screen.getByRole('button', { name: 'Save OPD', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ status: 'Finished', treating_doctor_id: doctor.id })));
});

it('requires a Doctor choice when several are available, while allowing intentional queuing', async () => {
  const api = apiFor([doctor, { ...doctor, id: '4'.repeat(24), name: 'SECOND DOCTOR' }]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  await screen.findByLabelText('Treating doctor');
  expect(screen.getByRole('button', { name: 'Save OPD', exact: true })).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Treating doctor'), doctor.id);
  expect(screen.getByRole('button', { name: 'Save OPD', exact: true })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Save for Doctor consultation', exact: true }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/opd', expect.objectContaining({ status: 'For Consultation' })));
  expect(api.post.mock.calls.find(([path]) => path === '/opd')[1]).not.toHaveProperty('treating_doctor_id');
});

it('explains unavailable Doctors instead of silently turning an Admin consultation into a waiting visit', async () => {
  const api = apiFor([]);
  render(<OPDPage api={api} session={session} initialWorkerId={worker.id} />);
  await enterClinicalDetails();
  expect(await screen.findByText(/No available treating doctors/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save OPD', exact: true })).toBeDisabled();
  expect(api.post.mock.calls.filter(([path]) => path === '/opd')).toHaveLength(0);
});
