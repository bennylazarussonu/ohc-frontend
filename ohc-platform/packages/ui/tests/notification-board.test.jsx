import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { NotificationsPage } from '../src/notifications.jsx';

const notice = { id: 'notice1', title: 'Clinic hours', message: 'Open at eight.', status: 'active', published_at: '2026-11-03T08:00:00Z', expires_at: '2090-11-04T08:00:00Z' };
afterEach(() => vi.restoreAllMocks());

it('shows active announcements to staff without administration controls', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [notice], total: 1 }) };
  render(<NotificationsPage api={api} session={{ user: { role: 'DOCTOR' } }} onChanged={vi.fn()} />);
  expect(await screen.findByRole('heading', { name: 'Clinic hours' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add new' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
});

it('shows full message, publisher, category, priority and labelled dates in an announcement card', async () => {
  const data = { ...notice, message: 'First line.\nSecond line stays visible.', category: 'safety', priority: 'urgent', publisher: { id: 'admin', name: 'Clinic Administrator' } };
  const api = { request: vi.fn().mockResolvedValue({ items: [data], total: 1 }) };
  render(<NotificationsPage api={api} session={{ user: { role: 'EMPLOYEE' } }} onChanged={vi.fn()} />);
  expect(await screen.findByRole('article', { name: 'Clinic hours' })).toBeVisible();
  expect(screen.getByText(/First line.*Second line stays visible\./)).toBeVisible();
  expect(screen.getByText('Safety', { exact: true })).toBeVisible();
  expect(screen.getByText('Urgent', { exact: true })).toBeVisible();
  expect(screen.getByText('Clinic Administrator', { exact: true })).toBeVisible();
  expect(screen.getByText('Published', { exact: true })).toBeVisible();
  expect(screen.getByText('Expires', { exact: true })).toBeVisible();
});

it('submits category and priority from the existing publication form', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [], total: 0 }), post: vi.fn().mockResolvedValue(notice) };
  render(<NotificationsPage api={api} session={{ user: { role: 'ADMIN' } }} onChanged={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add new' }));
  await userEvent.type(screen.getByLabelText('Title'), 'Safety update');
  await userEvent.type(screen.getByLabelText('Message'), 'Use the designated walkway.');
  await userEvent.selectOptions(screen.getByLabelText('Category'), 'safety');
  await userEvent.selectOptions(screen.getByLabelText('Priority'), 'urgent');
  await userEvent.click(screen.getByRole('button', { name: 'Publish', exact: true }));
  expect(api.post).toHaveBeenCalledWith('/notifications', expect.objectContaining({ category: 'safety', priority: 'urgent' }));
});

it('uses honest legacy defaults without inventing a publisher', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [notice], total: 1 }) };
  render(<NotificationsPage api={api} session={{ user: { role: 'EMPLOYEE' } }} onChanged={vi.fn()} />);
  expect(await screen.findByText('General', { exact: true })).toBeVisible();
  expect(screen.getByText('Normal', { exact: true })).toBeVisible();
  expect(screen.getByText('Publisher unavailable', { exact: true })).toBeVisible();
});

it('preserves the existing exact expiry when only announcement metadata is edited', async () => {
  const original = { ...notice, category: 'safety', priority: 'urgent', expires_at: '2090-11-04T08:00:45.123Z' };
  const api = { request: vi.fn().mockResolvedValue({ items: [original], total: 1 }), patch: vi.fn().mockResolvedValue(original) };
  render(<NotificationsPage api={api} session={{ user: { role: 'ADMIN' } }} onChanged={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Clinic hours', exact: true }));
  expect(screen.getByLabelText('Category')).toHaveValue('safety');
  expect(screen.getByLabelText('Priority')).toHaveValue('urgent');
  await userEvent.selectOptions(screen.getByLabelText('Priority'), 'important');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes', exact: true }));
  expect(api.patch).toHaveBeenCalledWith('/notifications/notice1', expect.objectContaining({ expires_at: original.expires_at, priority: 'important' }));
});

it('retains a failed publication form, then publishes and refreshes the board and count', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [], total: 0 }), post: vi.fn().mockRejectedValueOnce(new Error('Database unavailable')).mockResolvedValueOnce(notice) };
  const changed = vi.fn();
  render(<NotificationsPage api={api} session={{ user: { role: 'ADMIN' } }} onChanged={changed} />);
  await userEvent.click(screen.getByRole('button', { name: 'Add new' }));
  await userEvent.type(screen.getByLabelText('Title'), 'Clinic hours');
  await userEvent.type(screen.getByLabelText('Message'), 'Open at eight.');
  await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Database unavailable');
  expect(screen.getByLabelText('Title')).toHaveValue('Clinic hours');
  expect(changed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
  expect(await screen.findByText('Notification published.')).toBeVisible();
  expect(changed).toHaveBeenCalledOnce();
});

it('lets an admin edit, unpublish and delete with confirmation and retains server errors', async () => {
  const api = { request: vi.fn().mockResolvedValue({ items: [notice], total: 1 }), patch: vi.fn().mockResolvedValue(notice), delete: vi.fn().mockRejectedValue(new Error('Cannot delete now')) };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<NotificationsPage api={api} session={{ user: { role: 'ADMIN' } }} onChanged={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Clinic hours' }));
  await userEvent.clear(screen.getByLabelText('Title'));
  await userEvent.type(screen.getByLabelText('Title'), 'New hours');
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(api.patch).toHaveBeenCalledWith('/notifications/notice1', expect.objectContaining({ title: 'New hours' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Unpublish Clinic hours' }));
  expect(api.patch).toHaveBeenCalledWith('/notifications/notice1', { status: 'inactive' });
  await userEvent.click(await screen.findByRole('button', { name: 'Delete Clinic hours' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot delete now');
});
