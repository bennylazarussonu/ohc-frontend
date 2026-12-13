import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DoctorSelfProfile } from '../src/doctor-self-profile.jsx';

it('saves credentials to the existing login without provisioning a user or password', async () => {
  const own = { id: '1'.repeat(24), user_id: 'admin', version: 1, name: 'Dr Test Admin', qualification: 'MBBS', designation: 'Medical Officer', regn_no: 'DUMMY-ADMIN' };
  const api = { request: vi.fn(async (_path, options) => {
    if (!options) throw Object.assign(new Error('Linked doctor record not found'), { status: 404 });
    return own;
  }) };
  const onSaved = vi.fn();
  render(<DoctorSelfProfile api={api} user={{ id: 'admin', name: own.name }} onSaved={onSaved} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add my clinical profile' }));
  const form = screen.getByRole('dialog', { name: 'My clinical profile' });
  expect(within(form).getByLabelText('Clinical name')).toHaveValue(own.name);
  await userEvent.type(within(form).getByLabelText('Qualification'), own.qualification);
  await userEvent.type(within(form).getByLabelText('Designation'), own.designation);
  await userEvent.type(within(form).getByLabelText('Registration No'), own.regn_no);
  await userEvent.click(within(form).getByRole('button', { name: 'Save clinical profile' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  const [path, options] = api.request.mock.calls.find(([, options]) => options);
  expect(path).toBe('/doctors/me'); expect(options.method).toBe('PUT');
  expect(JSON.parse(options.body)).toEqual({ version: 0, name: own.name, qualification: own.qualification, designation: own.designation, regn_no: own.regn_no });
  expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
});

it('keeps entered credentials on failure and does not treat a network failure as a missing profile', async () => {
  const api = { request: vi.fn().mockRejectedValue(new Error('Network unavailable')) };
  render(<DoctorSelfProfile api={api} user={{ id: 'admin', name: 'Dr Test' }} onSaved={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable');
  expect(screen.queryByRole('button', { name: 'Add my clinical profile' })).not.toBeInTheDocument();
});
