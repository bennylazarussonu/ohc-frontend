import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UsersPage } from '../src/pages.jsx';

const session = { user: { id: 'admin', role: 'ADMIN' }, permissions: ['users:manage'] };
const users = [
  { id: 'admin', username: 'clinicadmin', name: 'Clinic Admin', role: 'ADMIN', active: true },
  { id: 'employee', username: 'staff.one', name: 'staff.one', role: 'EMPLOYEE', active: true, must_change_password: false },
];
afterEach(() => vi.restoreAllMocks());
const apiFor = () => ({ request: vi.fn().mockResolvedValue({ items: users, total: 2 }), post: vi.fn().mockResolvedValue({ ...users[1], must_change_password: true }) });

it('keeps every account visible, uses familiar actions and creates only Employee staff', async () => {
  const api = apiFor();
  render(<UsersPage api={api} session={session} />);
  expect(await screen.findByText('clinicadmin')).toBeVisible();
  expect(screen.getByText('staff.one', { exact: true })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Add Staff', exact: true }));
  expect(screen.getByRole('dialog', { name: 'New Staff (Employee)' })).toBeVisible();
  expect(screen.queryByLabelText('Role')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Account active')).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'Staff.One');
  await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'Temporary-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Create Staff', exact: true }));
  expect(api.post).toHaveBeenCalledWith('/staff', { username: 'Staff.One', password: 'Temporary-password!' });
  expect(await screen.findByRole('region', { name: 'Temporary login details' })).toBeVisible();
  expect(screen.getByLabelText('Temporary password')).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss login details' }));
  expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument();
});

it('does not lose inputs or show credentials when creating staff fails', async () => {
  const api = apiFor();
  api.post.mockRejectedValue(new Error('Username already exists'));
  render(<UsersPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add Staff', exact: true }));
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'staff.one');
  await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'Temporary-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Create Staff', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Username already exists');
  expect(screen.getByLabelText('Username', { exact: true })).toHaveValue('staff.one');
  expect(screen.queryByRole('region', { name: 'Temporary login details' })).not.toBeInTheDocument();
});

it('resets the selected user with confirmation and keeps failures recoverable', async () => {
  const api = apiFor();
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  api.post.mockRejectedValueOnce(new Error('Reset unavailable')).mockResolvedValueOnce(null);
  render(<UsersPage api={api} session={session} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reset password for staff.one' }));
  await userEvent.type(screen.getByLabelText('New password'), 'Reset-password-now!');
  await userEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
  expect(api.post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reset unavailable');
  expect(screen.getByLabelText('New password')).toHaveValue('Reset-password-now!');
  await userEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/employee/reset-password', { password: 'Reset-password-now!' }));
  expect(await screen.findByRole('region', { name: 'Temporary login details' })).toBeVisible();
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
});

it('offers explicit credential copying and a manual fallback when clipboard access is denied', async () => {
  const user = userEvent.setup();
  const api = apiFor();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard denied'));
  render(<UsersPage api={api} session={session} />);
  await user.click(screen.getByRole('button', { name: 'Add Staff', exact: true }));
  await user.type(screen.getByLabelText('Username', { exact: true }), 'staff.one');
  await user.type(screen.getByLabelText('Password', { exact: true }), 'Temporary-password!');
  await user.click(screen.getByRole('button', { name: 'Create Staff', exact: true }));
  await user.click(await screen.findByRole('button', { name: 'Copy credentials' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Clipboard access is unavailable');
  await user.click(screen.getByRole('button', { name: 'Show temporary password' }));
  expect(screen.getByLabelText('Temporary password')).toHaveAttribute('type', 'text');
});

it('clears revealed credentials when starting another account operation', async () => {
  const api = apiFor();
  render(<UsersPage api={api} session={session} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add Staff', exact: true }));
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'staff.one');
  await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'Temporary-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Create Staff', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Show temporary password' }));
  expect(screen.getByLabelText('Temporary password')).toHaveAttribute('type', 'text');
  await userEvent.click(await screen.findByRole('button', { name: 'Reset password for staff.one' }));
  expect(screen.queryByRole('region', { name: 'Temporary login details' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('New password')).toHaveValue('');
});
