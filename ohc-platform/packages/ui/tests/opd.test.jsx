import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { OPDPage } from '../src/opd.jsx';
import { Navigation } from '../src/layouts.jsx';

const worker = { id: 'worker-1', number: 1, version: 1, name: 'OPD WORKER', employee_id: 'OPD-0001', weight: 68, id_status: 'Active', id_valid_until: '2026-12-01' };
const doctor = { id: 'doctor-1', number: 1, name: 'Dr OPD', qualification: 'MBBS', designation: 'Medical Officer', regn_no: 'REG-1', available: true };
const record = { id: 'opd-1', number: 1, version: 1, worker, worker_id: worker.id, treating_doctor: doctor, treating_doctor_id: doctor.id, status: 'Finished', clinical: { presenting_complaint: 'Headache', weight: 68, diagnosis: 'Tension headache', exam_findings_and_clinical_notes: '', temperature: null, heart_rate: null, blood_pressure: '', spo2: null, investigations_recommended: '', further_advice: '', referral_advice: '' }, prescriptions: [{ medicine_name: 'Paracetamol 500 mg', brand: '', route_of_administration: 'Oral', frequency: 'TID', days: 3 }], handler: { name: 'Test Admin', role: 'ADMIN' }, created_at: '2026-11-03T00:00:00+00:00', updated_at: '2026-11-03T00:00:00+00:00' };
const session = { user: { role: 'ADMIN', name: 'Test Admin' }, organisation: { name: 'Test Clinic' }, permissions: ['workers:manage'] };

function apiFor() {
  return {
    request: vi.fn().mockImplementation(path => Promise.resolve(path.startsWith('/workers/') ? worker : path.startsWith('/doctors') ? { items: [doctor], total: 1 } : path.startsWith('/opd/') ? record : record)),
    post: vi.fn().mockImplementation((path, _body) => Promise.resolve(path === '/workers/search' ? { items: [worker], total: 1 } : path === '/opd/search' ? { items: [record], total: 1 } : path === '/opd/consultation/search' ? { items: [], total: 0 } : record)),
    patch: vi.fn().mockResolvedValue({ ...record, version: 2 }),
  };
}

afterEach(() => vi.restoreAllMocks());

it('preserves stable prescription line IDs when correcting an encounter', async () => {
  const api = apiFor(); const oldRequest = api.request.getMockImplementation();
  const line = { ...record.prescriptions[0], id: 'a'.repeat(24) };
  api.request.mockImplementation(path => path === '/opd/opd-1' ? Promise.resolve({ ...record, prescriptions: [line] }) : oldRequest(path));
  render(<OPDPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'Reports', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Edit OPD 1' }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit OPD' });
  await within(dialog).findByLabelText('Medicine 1');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save OPD', exact: true }));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  expect(api.patch.mock.calls[0][1].prescriptions[0].id).toBe(line.id);
});

it('preserves OPD entry, report and consultation tabs, then saves one encounter with its prescription', async () => {
  const api = apiFor(); render(<OPDPage api={api} session={session} />);
  expect(screen.getByRole('button', { name: 'New OPD', exact: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'For Consultation', exact: true })).toBeVisible();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'OPD-0001');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  await waitFor(() => expect(screen.getByLabelText('Treating Doctor')).toHaveValue('doctor-1'));
  await userEvent.type(screen.getByLabelText('Presenting Complaint'), 'Headache');
  await userEvent.clear(screen.getByLabelText('Weight (kg)')); await userEvent.type(screen.getByLabelText('Weight (kg)'), '68');
  await userEvent.click(screen.getByRole('button', { name: 'Add Medicine' }));
  await userEvent.type(screen.getByLabelText('Medicine 1'), 'Paracetamol 500 mg');
  await userEvent.selectOptions(screen.getByLabelText('Route 1'), 'Oral');
  await userEvent.selectOptions(screen.getByLabelText('Frequency 1'), 'TID');
  await userEvent.type(screen.getByLabelText('Days 1'), '3');
  await userEvent.click(screen.getByRole('button', { name: 'Save OPD', exact: true }));
  const report = await screen.findByRole('dialog', { name: 'OPD Report' });
  expect(within(report).getByText('Paracetamol 500 mg', { exact: true })).toBeVisible();
  const saved = api.post.mock.calls.find(([path]) => path === '/opd')[1];
  expect(saved).toEqual(expect.objectContaining({ worker_id: worker.id, worker_version: 1, treating_doctor_id: doctor.id, status: 'Finished' }));
  expect(saved.prescriptions).toEqual([expect.objectContaining({ medicine_name: 'Paracetamol 500 mg', frequency: 'TID', days: 3 })]);
});

it('keeps entered OPD details and request identity after an uncertain save', async () => {
  const api = apiFor(); let fail = true; const original = api.post.getMockImplementation();
  api.post.mockImplementation((path, body) => path === '/opd' && fail ? Promise.reject(new Error('Response lost')) : original(path, body));
  render(<OPDPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'OPD-0001');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  await userEvent.type(screen.getByLabelText('Presenting Complaint'), 'Headache'); await userEvent.clear(screen.getByLabelText('Weight (kg)')); await userEvent.type(screen.getByLabelText('Weight (kg)'), '68');
  await userEvent.click(screen.getByRole('button', { name: 'Save OPD', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Response lost');
  expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Headache');
  fail = false; await userEvent.click(screen.getByRole('button', { name: 'Save OPD', exact: true }));
  await screen.findByRole('dialog', { name: 'OPD Report' });
  const saves = api.post.mock.calls.filter(([path]) => path === '/opd');
  expect(saves).toHaveLength(2); expect(saves[0][1]).toEqual(saves[1][1]);
});

it('reuses the newest matching complaint prescription through an explicit suggestion', async () => {
  const api = apiFor(); const original = api.post.getMockImplementation();
  api.post.mockImplementation((path, body) => path === '/opd/suggestions' ? Promise.resolve(['Historical headache']) : path === '/opd/prescription-template' ? Promise.resolve(record.prescriptions) : original(path, body));
  render(<OPDPage api={api} session={session} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'OPD-0001');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  await userEvent.type(screen.getByLabelText('Presenting Complaint'), 'Hist');
  await userEvent.click(await screen.findByRole('button', { name: 'Historical headache', exact: true }));
  await waitFor(() => expect(screen.getByLabelText('Presenting Complaint')).toHaveValue('Historical headache'));
  expect(screen.getByLabelText('Medicine 1')).toHaveValue('Paracetamol 500 mg');
  expect(api.post).toHaveBeenCalledWith('/opd/prescription-template', { field: 'complaint', query: 'Historical headache' });
});

it('keeps both original employee save choices: direct finish or doctor consultation', async () => {
  const api = apiFor(); render(<OPDPage api={api} session={{ ...session, user: { ...session.user, role: 'EMPLOYEE' } }} />);
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search worker' }), 'OPD-0001');
  await userEvent.click(await screen.findByRole('button', { name: 'Select worker 1' }));
  expect(screen.getByRole('button', { name: 'Save OPD', exact: true })).toBeVisible();
  expect(screen.getByRole('button', { name: "Save OPD & Set for Doctor's Consultation", exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'For Consultation', exact: true })).not.toBeInTheDocument();
});

it('keeps Medicines, OPD, Dispensary, FAB and Doctors ordered in the original clinical sidebar', () => {
  render(<Navigation audience="organisation" permissions={['users:manage']} current="opd" />);
  const links = screen.getAllByRole('link'); const opd = screen.getByRole('link', { name: 'OPD & Prescription' });
  expect(opd).toHaveAttribute('href', '?view=opd');
  expect(links.indexOf(opd)).toBe(links.indexOf(screen.getByRole('link', { name: 'ID Renewal' })) + 1);
  const medicines = screen.getByRole('link', { name: 'Medicines' });
  expect(links.indexOf(medicines)).toBe(links.indexOf(screen.getByRole('link', { name: 'Workers' })) + 1);
  const dispensary = screen.getByRole('link', { name: 'Dispensary' });
  expect(links.indexOf(dispensary)).toBe(links.indexOf(opd) + 1);
  const fab = screen.getByRole('link', { name: 'FAB' });
  expect(links.indexOf(fab)).toBe(links.indexOf(dispensary) + 1);
  expect(links.indexOf(screen.getByRole('link', { name: 'Doctors' }))).toBe(links.indexOf(fab) + 1);
});
