import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DoctorsPage } from '../src/doctors.jsx';
import { Navigation } from '../src/layouts.jsx';

const doctor = { id: 'doctor-one', number: 1, name: 'Dr. Anil Patel', qualification: 'MBBS', designation: 'Medical Officer', regn_no: 'GMC 123', available: true };
const apiFor = () => ({ request: vi.fn().mockResolvedValue({ items: [doctor], total: 1 }), post: vi.fn().mockResolvedValue({ doctor, credentials: { username: 'anil', password: 'Random-temporary-password!' } }) });
const admin = { permissions: ['users:manage'] };

async function fillDoctor() {
  await userEvent.click(screen.getByRole('button', { name: 'Add Doctor', exact: true }));
  expect(screen.getByRole('dialog', { name: 'Add new doctor' })).toBeVisible();
  await userEvent.type(screen.getByLabelText('Doctor Name'), doctor.name);
  await userEvent.type(screen.getByLabelText('Qualification'), doctor.qualification);
  await userEvent.type(screen.getByLabelText('Designation'), doctor.designation);
  await userEvent.type(screen.getByLabelText('Registration No'), doctor.regn_no);
}

it('preserves four fields, Add Doctor then doctor table, with safe generated credentials', async () => {
  const api = apiFor();
  render(<DoctorsPage api={api} session={admin} />);
  expect(await screen.findByRole('cell', { name: doctor.name, exact: true })).toBeVisible();
  expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /delete|edit/i })).not.toBeInTheDocument();
  await fillDoctor();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add new doctor' })).getByRole('button', { name: 'Add Doctor', exact: true }));
  expect(api.post).toHaveBeenCalledWith('/doctors', { name: doctor.name, qualification: doctor.qualification, designation: doctor.designation, regn_no: doctor.regn_no });
  expect(await screen.findByLabelText('Login username')).toHaveValue('anil');
  expect(screen.getByLabelText('Temporary password')).toHaveAttribute('type', 'password');
  expect(screen.queryByLabelText('Doctor Name')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss login details' }));
  expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument();
});

it('retains doctor inputs on error and exposes no credentials from a failed request', async () => {
  const api = apiFor(); api.post.mockRejectedValue(new Error('Doctor with this registration already exists'));
  render(<DoctorsPage api={api} session={admin} />);
  await fillDoctor();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add new doctor' })).getByRole('button', { name: 'Add Doctor', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('registration already exists');
  expect(screen.getByLabelText('Registration No')).toHaveValue('GMC 123');
  expect(screen.queryByRole('region', { name: 'Temporary login details' })).not.toBeInTheDocument();
});

it('lets staff read doctors without creation controls and retries failed list loading', async () => {
  const api = apiFor(); api.request.mockRejectedValueOnce(new Error('List unavailable')).mockResolvedValue({ items: [doctor], total: 1 });
  render(<DoctorsPage api={api} session={{ permissions: [] }} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('List unavailable');
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('cell', { name: doctor.name, exact: true })).toBeVisible();
  expect(screen.queryByLabelText('Doctor Name')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add Doctor', exact: true })).not.toBeInTheDocument();
});

it('clears the previous credential handoff when another doctor submission begins', async () => {
  const api = apiFor();
  render(<DoctorsPage api={api} session={admin} />);
  await fillDoctor();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add new doctor' })).getByRole('button', { name: 'Add Doctor', exact: true }));
  await screen.findByLabelText('Login username');
  api.post.mockRejectedValueOnce(new Error('Try again'));
  await fillDoctor();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add new doctor' })).getByRole('button', { name: 'Add Doctor', exact: true }));
  await waitFor(() => expect(screen.queryByLabelText('Login username')).not.toBeInTheDocument());
});

it('places Doctors immediately before Staff and preserves the original Admin-only navigation', () => {
  const { rerender } = render(<Navigation audience="organisation" permissions={['users:manage']} />);
  const labels = screen.getAllByRole('link').map(link => link.getAttribute('aria-label'));
  expect(labels.indexOf('Doctors')).toBe(labels.indexOf('Staff') - 1);
  rerender(<Navigation audience="organisation" permissions={[]} />);
  expect(screen.queryByRole('link', { name: 'Doctors', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Staff', exact: true })).not.toBeInTheDocument();
});

it('keeps a newly added doctor visible when their name sorts beyond the current page', async () => {
  const api = apiFor();
  api.request.mockResolvedValue({ items: [{ ...doctor, id: 'older', name: 'Dr. A First' }], total: 25 });
  api.post.mockResolvedValue({ doctor: { ...doctor, name: 'Dr. Z Last' }, credentials: { username: 'last', password: 'Random-temporary-password!' } });
  render(<DoctorsPage api={api} session={admin} />);
  await fillDoctor();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add new doctor' })).getByRole('button', { name: 'Add Doctor', exact: true }));
  expect(await screen.findByText('Dr. Z Last', { exact: true })).toBeVisible();
  expect(screen.getByLabelText('Login username')).toHaveValue('last');
  expect(screen.getByText('Just added')).toBeVisible();
});
