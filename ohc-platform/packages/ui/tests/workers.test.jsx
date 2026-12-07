import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkersPage } from '../src/workers.jsx';
import { Navigation } from '../src/layouts.jsx';

const worker = { id: 'worker-one', number: 1, version: 1, name: 'TEST WORKER', employee_id: 'EMP1', fathers_name: 'FATHER', aadhar_no: '012345678901', dob: '1990-02-03', gender: 'MALE', phone_no: '9000000001', designation: 'TECHNICIAN', contractor_name: 'CONTRACTOR', date_of_joining: '2020-01-01', residence: 'Test residence', identification_marks: ['Test mark'], blood: { group: 'O', rh_factor: 'POSITIVE' }, weight: 65, last_id_renewal_date: null, id_valid_until: null, id_status: 'Not recorded', duplicate_aadhaar: false };
const admin = { permissions: ['workers:manage'] };
function apiFor() {
  return { request: vi.fn().mockImplementation(path => Promise.resolve(path.startsWith('/workers?') ? { items: [worker], total: 11, page: 1, page_size: 10 } : worker)), post: vi.fn().mockResolvedValue({ items: [worker], total: 1, page: 1, page_size: 10 }), patch: vi.fn().mockResolvedValue({ ...worker, version: 2 }), delete: vi.fn().mockResolvedValue(null) };
}
afterEach(() => vi.restoreAllMocks());

it('uses the reusable register with the supplied worker header order and current record values', async () => {
  render(<WorkersPage api={apiFor()} session={admin} />);
  await screen.findByText('TEST WORKER', { exact: true });
  const table = screen.getByRole('table', { name: 'All workers' });
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['ID', 'Name', 'Emp. ID', 'Fathers Name', 'Aadhaar', 'Gender', 'DoB', 'Weight', 'Phn. No.', 'Action']);
  expect(screen.getByRole('heading', { name: 'All workers', exact: true })).toBeVisible();
  expect(screen.getByText('Page 1 of 2')).toBeVisible();
  expect(table).toHaveTextContent('012345678901');
  expect(table).toHaveTextContent('03/02/1990');
});

it('preserves Workers before Doctors, live positional search and10-row pages with no create/import buttons', async () => {
  render(<Navigation audience="organisation" permissions={['users:manage', 'workers:manage']} />);
  const labels = screen.getAllByRole('link').map(link => link.getAttribute('aria-label'));
  expect(labels.indexOf('Workers')).toBeLessThan(labels.indexOf('Pre-Employment'));
  expect(labels.indexOf('Pre-Employment')).toBeLessThan(labels.indexOf('Doctors'));
  const api = apiFor(); render(<WorkersPage api={api} session={admin} />);
  expect(await screen.findByText('TEST WORKER', { exact: true })).toBeVisible();
  expect(screen.getByText('1 to 10 of 11')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Add New|Excel|Import/ })).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search workers' }), ',EMP1,,,');
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/workers/search', { search: ',EMP1,,,', page: 1, page_size: 10 }));
  expect(location.search).not.toContain('EMP1');
});

it('loads all demographics in a view dialog and lets an Admin edit without dropping optional data', async () => {
  const api = apiFor(); render(<WorkersPage api={api} session={admin} />);
  await userEvent.click(await screen.findByRole('button', { name: 'View worker 1' }));
  const view = await screen.findByRole('dialog', { name: 'Worker details' });
  expect(within(view).getByText('Test residence')).toBeVisible();
  expect(within(view).getByText('Test mark')).toBeVisible();
  expect(within(view).getByText('O+')).toBeVisible();
  await userEvent.click(within(view).getByRole('button', { name: 'Close' }));
  await userEvent.click(screen.getByRole('button', { name: 'Edit worker 1' }));
  const edit = await screen.findByRole('dialog', { name: 'Edit Worker' });
  const weight = within(edit).getByLabelText('Weight (kg)');
  await userEvent.clear(weight); await userEvent.type(weight, '70');
  await userEvent.click(within(edit).getByRole('button', { name: 'Save Details' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/workers/worker-one', expect.objectContaining({ version: 1, weight: 70, residence: 'Test residence', identification_marks: ['Test mark'], blood: worker.blood })));
  expect(await screen.findByText('Worker updated successfully.')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit worker 1' })).toHaveFocus());
});

it('retains edits on save conflicts and only shows view controls to read-only staff', async () => {
  const api = apiFor(); api.patch.mockRejectedValue(new Error('Changed by someone else. Reopen the record.'));
  const { unmount } = render(<WorkersPage api={api} session={admin} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit worker 1' }));
  const edit = await screen.findByRole('dialog', { name: 'Edit Worker' });
  await userEvent.clear(within(edit).getByLabelText('Name'));
  await userEvent.type(within(edit).getByLabelText('Name'), 'CHANGED NAME');
  await userEvent.click(within(edit).getByRole('button', { name: 'Save Details' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Changed by someone else');
  expect(within(edit).getByLabelText('Name')).toHaveValue('CHANGED NAME');
  unmount(); render(<WorkersPage api={api} session={{ permissions: ['workers:read'] }} />);
  expect(await screen.findByRole('button', { name: 'View worker 1' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit worker 1' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete worker 1' })).not.toBeInTheDocument();
});

it('confirms removal, cancels without a request and sends an optimistic version after confirmation', async () => {
  const api = apiFor(); vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<WorkersPage api={api} session={admin} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Delete worker 1' }));
  expect(api.delete).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Delete worker 1' }));
  expect(api.delete).toHaveBeenCalledWith('/workers/worker-one?version=1');
  expect(await screen.findByText('Worker removed from the register. Clinical history is retained.')).toBeVisible();
});

it('shows duplicate Aadhaar warnings and supports retrying failed register loading', async () => {
  const api = apiFor(); api.request.mockRejectedValueOnce(new Error('Register unavailable')).mockResolvedValue({ items: [{ ...worker, duplicate_aadhaar: true }], total: 1 });
  render(<WorkersPage api={api} session={admin} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Register unavailable');
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Duplicate Aadhaar')).toBeVisible();
});

it('returns to a valid page when the final record on the last page is removed', async () => {
  const api = apiFor(); let removed = false;
  api.request.mockImplementation(path => Promise.resolve({
    items: path.includes('page=2') ? removed ? [] : [{ ...worker, id: 'last', number: 11 }] : [worker],
    total: removed ? 10 : 11,
  }));
  api.delete.mockImplementation(() => { removed = true; return Promise.resolve(null); });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<WorkersPage api={api} session={admin} />);
  await screen.findByText('TEST WORKER', { exact: true });
  await userEvent.click(screen.getByRole('button', { name: 'Next', exact: true }));
  await userEvent.click(await screen.findByRole('button', { name: 'Delete worker 11', exact: true }));
  expect(await screen.findByText('1 to 10 of 10')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'View worker 1', exact: true })).toBeVisible();
});

it('refreshes a stale delete target and requires a new confirmation for the current version', async () => {
  const api = apiFor(); const conflict = Object.assign(new Error('Worker changed. Review the current record.'), { status: 409 });
  api.request.mockResolvedValueOnce({ items: [worker], total: 1 }).mockResolvedValue({ items: [{ ...worker, version: 2 }], total: 1 });
  api.delete.mockRejectedValueOnce(conflict).mockResolvedValue(null);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<WorkersPage api={api} session={admin} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Delete worker 1', exact: true }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Worker changed');
  await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
  await userEvent.click(await screen.findByRole('button', { name: 'Delete worker 1', exact: true }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(api.delete).toHaveBeenLastCalledWith('/workers/worker-one?version=2');
});
