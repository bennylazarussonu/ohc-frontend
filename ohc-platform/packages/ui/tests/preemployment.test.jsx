import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { PreEmploymentPage } from '../src/preemployment.jsx';
import { MedicalReportDialog, medicalFields } from '../src/preemployment-report.jsx';

const candidate = { name: 'TEST CANDIDATE', age: 30, designation: 'WELDER', identification_marks: ['Test mark'] };
const record = { id: 'candidate-1', number: 1, version: 3, candidate, status: 'On-Going', vitals_status: 'Done', vision_status: 'Done', vitals: { height: 170, weight: 70 }, vision: null, date_of_examination: '2026-11-03' };
const admin = { user: { id: 'admin', role: 'ADMIN' } };
function apiFor(row = record) {
  return { request: vi.fn().mockImplementation(path => Promise.resolve(path.startsWith('/doctors') ? { items: [{ id: 'doctor-1', user_id: 'doctor-user', name: 'Examiner', regn_no: 'REG1' }] } : row)), post: vi.fn().mockImplementation(path => Promise.resolve(path === '/preemployment/search' ? { items: [row], total: 1 } : row)) };
}
afterEach(() => vi.restoreAllMocks());

it('preserves the four sections and age-only entry without generating a date or clinical values', async () => {
  const api = apiFor(); render(<PreEmploymentPage api={api} session={admin} />);
  for (const name of ['Candidate Data Entry', 'Examination Parameters', 'Reports', 'Blood Group']) expect(screen.getByRole('button', { name, exact: true })).toBeVisible();
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'Candidate');
  await userEvent.type(screen.getByLabelText('Designation / occupation'), 'Welder');
  await userEvent.type(screen.getByLabelText('Identification marks'), 'Test mark');
  await userEvent.type(screen.getByLabelText('Age (if date of birth is unknown)'), '30');
  // Candidate draft survives switching to another section and back.
  await userEvent.click(screen.getByRole('button', { name: 'Examination Parameters', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Candidate Data Entry', exact: true }));
  expect(screen.getByLabelText('Name', { exact: true })).toHaveValue('Candidate');
  await userEvent.click(screen.getByRole('button', { name: 'Save & Start Examination' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/preemployment', expect.objectContaining({ age: 30, dob: null, name: 'Candidate' })));
  const payload = api.post.mock.calls.find(([path]) => path === '/preemployment')[1];
  expect(payload).not.toHaveProperty('weight'); expect(payload).not.toHaveProperty('blood');
  expect(await screen.findByRole('status')).toHaveTextContent('On-Going');
});

it('retains entered station data when a concurrent update rejects saving', async () => {
  const row = { ...record, version: 1, vitals_status: 'Not Done', vision_status: 'Not Done', vitals: null };
  const api = apiFor(row);
  api.post.mockImplementation(path => path.endsWith('/vitals') ? Promise.reject(new Error('This examination changed. Reopen it.')) : Promise.resolve({ items: [row], total: 1 }));
  render(<PreEmploymentPage api={api} session={admin} />);
  await userEvent.click(screen.getByRole('button', { name: 'Examination Parameters', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Vitals: Not Done' }));
  const dialog = await screen.findByRole('dialog', { name: 'Vitals', exact: true });
  await waitFor(() => expect(within(dialog).getByLabelText('Height (cm)')).toBeVisible());
  for (const [label, value] of [['Temperature (°F)', '98.6'], ['Height (cm)', '170'], ['Weight (kg)', '70'], ['Pulse (beats/min)', '72'], ['Systolic BP (mmHg)', '120'], ['Diastolic BP (mmHg)', '80'], ['Respiratory rate (/min)', '16'], ['SpO₂ (%)', '98']]) await userEvent.type(within(dialog).getByLabelText(label), value);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save Vitals' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('changed');
  expect(within(dialog).getByLabelText('Height (cm)')).toHaveValue(170);
  expect(api.post).toHaveBeenCalledWith('/preemployment/candidate-1/vitals', expect.objectContaining({ version: 1, chest_inspiration: null, weight: 70 }));
});

it('allows Admin/Doctor to declare reviewed findings and keeps Employee reports read only', async () => {
  const api = apiFor(); const saved = vi.fn(); vi.spyOn(window, 'confirm').mockReturnValue(true);
  const { unmount } = render(<MedicalReportDialog api={api} target={{ id: record.id }} session={admin} onClose={() => {}} onSaved={saved} />);
  const dialog = await screen.findByRole('dialog', { name: 'Medical report' });
  await waitFor(() => expect(within(dialog).getByLabelText('Presentation')).toBeEnabled());
  for (const [key, label] of medicalFields) if (!['observations', 'reason_for_certificate_refusal'].includes(key)) await userEvent.type(within(dialog).getByLabelText(label), 'Reviewed finding');
  await userEvent.selectOptions(within(dialog).getByLabelText('Medical examiner'), 'doctor-1');
  await userEvent.selectOptions(within(dialog).getByLabelText('Fitness declaration'), 'Fit');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Declare fitness' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith('Examination declared Fit.'));
  expect(api.post).toHaveBeenCalledWith('/preemployment/candidate-1/finalize', expect.objectContaining({ candidate: expect.objectContaining({ age: 30, dob: null }), examiner_id: 'doctor-1', fitness: 'Fit', version: 3 }));
  unmount(); render(<MedicalReportDialog api={api} target={{ id: record.id }} session={{ user: { role: 'EMPLOYEE' } }} onClose={() => {}} onSaved={saved} />);
  await waitFor(() => expect(screen.getByLabelText('Presentation')).toBeDisabled());
  expect(screen.queryByRole('button', { name: 'Declare fitness' })).not.toBeInTheDocument();
});
