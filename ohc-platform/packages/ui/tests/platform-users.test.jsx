import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OrganisationUsers } from '../src/platform-users.jsx';
import { OrganisationCreateDialog } from '../src/organisation-create.jsx';
import { CredentialHandoff } from '../src/credential-handoff.jsx';
import { Navigation } from '../src/layouts.jsx';

const org = { id: 'clinic', name: 'Selected Clinic', active: true, organisation_login_url: 'https://clinic.example.test' };
const employee = { id: 'employee', username: 'testemployee', name: 'Test Employee', role: 'EMPLOYEE', active: true, must_change_password: true };
function api() {
  return { request: vi.fn().mockResolvedValue({ items: [employee], total: 1 }), post: vi.fn().mockResolvedValue(employee), patch: vi.fn().mockResolvedValue(employee) };
}

it('creates a scoped account and hands off the organisation login address', async () => {
  const client = api();
  render(<OrganisationUsers org={org} api={client} />);
  await screen.findByText('testemployee');
  await userEvent.click(screen.getByRole('button', { name: 'Add user', exact: true }));
  expect(screen.getByRole('dialog', { name: 'Add user — Selected Clinic' })).toHaveAccessibleDescription('Create a login for this organisation.');
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'Test Employee');
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'testemployee');
  await userEvent.type(screen.getByLabelText('Temporary password', { exact: true }), 'Example-password-123!');
  await userEvent.click(screen.getByRole('button', { name: 'Create user', exact: true }));
  await waitFor(() => expect(client.post).toHaveBeenCalledWith('/organisations/clinic/users', { name: 'Test Employee', username: 'testemployee', password: 'Example-password-123!', role: 'EMPLOYEE' }));
  expect(await screen.findByRole('region', { name: 'Temporary login details' })).toHaveTextContent('https://clinic.example.test');
});

it('confirms role/status changes in the selected organisation', async () => {
  const client = api();
  render(<OrganisationUsers org={org} api={client} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Manage testemployee', exact: true }));
  await userEvent.selectOptions(screen.getByLabelText('Role', { exact: true }), 'ADMIN');
  await userEvent.selectOptions(screen.getByLabelText('Account status'), 'inactive');
  expect(client.patch).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Save account', exact: true }));
  await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/organisations/clinic/users/employee', { role: 'ADMIN', active: false }));
});

it('uses the dedicated linked Doctor creation endpoint', async () => {
  const client = api();
  client.post.mockResolvedValue({ credentials: { username: 'doctor', password: 'Generated-password-123!' } });
  render(<OrganisationUsers org={org} api={client} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add user', exact: true }));
  await userEvent.selectOptions(screen.getByLabelText('Role'), 'DOCTOR');
  await userEvent.type(screen.getByLabelText('Name', { exact: true }), 'Doctor Test');
  await userEvent.type(screen.getByLabelText('Registration number'), 'DEMO-REG-123');
  expect(screen.queryByLabelText('Username', { exact: true })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Create Doctor', exact: true }));
  await waitFor(() => expect(client.post).toHaveBeenCalledWith('/organisations/clinic/doctors', { name: 'Doctor Test', qualification: '', designation: '', regn_no: 'DEMO-REG-123' }));
});

it('offers a reset without exposing a stored password and supports cancel', async () => {
  const client = api();
  render(<OrganisationUsers org={org} api={client} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reset password for testemployee' }));
  await userEvent.type(screen.getByLabelText('New temporary password'), 'New-password-123!');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(client.post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Reset password for testemployee' }));
  await userEvent.type(screen.getByLabelText('New temporary password'), 'New-password-123!');
  await userEvent.click(screen.getByRole('button', { name: 'Reset password', exact: true }));
  await waitFor(() => expect(client.post).toHaveBeenCalledWith('/organisations/clinic/users/employee/reset-password', { password: 'New-password-123!' }));
});

it('hides only clinical navigation when OHC is disabled', () => {
  render(<Navigation audience="organisation" modules={[]} permissions={['users:manage', 'audit:read']} />);
  expect(screen.queryByRole('link', { name: 'Workers', exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'OPD & Prescription', exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Staff', exact: true })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Notifications', exact: true })).toBeInTheDocument();
});

it('credential handoff uses its explicit organisation address instead of the Superadmin host', () => {
  render(<CredentialHandoff username="person" password="Temporary-password-123!" loginUrl={org.organisation_login_url} onDismiss={() => {}} />);
  expect(screen.getByText(org.organisation_login_url, { exact: true })).toBeInTheDocument();
});

it('organisation onboarding retains credentials only in the one-time handoff', async () => {
  const client = api();
  client.post.mockResolvedValue({ ...org, slug: 'selected-clinic' });
  render(<OrganisationCreateDialog api={client} onClose={() => {}} />);
  for (const [label, value] of [['Organisation name', org.name], ['Administrator name', 'Clinic Admin'], ['Administrator username', 'clinicadmin'], ['Administrator password', 'Temporary-password-123!']]) {
    await userEvent.type(screen.getByLabelText(label, { exact: true }), value);
  }
  await userEvent.click(screen.getByRole('button', { name: 'Create organisation', exact: true }));
  const panel = await screen.findByRole('region', { name: 'Temporary login details' });
  expect(panel).toHaveTextContent(org.organisation_login_url);
  expect(screen.getByLabelText('Login username')).toHaveValue('clinicadmin');
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss login details' }));
  expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument();
});
