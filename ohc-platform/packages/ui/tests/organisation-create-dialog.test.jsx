import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { OrganisationsPage } from '../src/organisation-directory.jsx';

afterEach(() => window.history.replaceState({}, '', '/'));
const org = { id: 'example', name: 'Example Healthcare', slug: 'example', modules: ['ohc'], active: true, user_count: 1, active_user_count: 1, created_at: '2026-11-08T08:00:00Z', organisation_login_url: 'https://ohc.example.test' };
const client = () => ({ request: vi.fn().mockResolvedValue({ items: [org], total: 1 }), post: vi.fn().mockResolvedValue(org) });

async function open(api) {
  render(<OrganisationsPage api={api} />);
  await screen.findByText(org.name, { exact: true });
  await userEvent.click(screen.getByRole('button', { name: 'Create organisation', exact: true }));
  return screen.getByRole('dialog', { name: 'Create organisation' });
}
async function fill(dialog) {
  for (const [label, value] of [['Organisation name', org.name], ['Administrator name', 'Example Admin'], ['Administrator username', 'example.admin'], ['Administrator password', 'Temporary-password-123!']]) {
    await userEvent.type(within(dialog).getByLabelText(label, { exact: true }), value);
  }
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'OHC', exact: true }));
}

it('opens over the existing directory, preserves filters and restores focus on cancel', async () => {
  window.history.replaceState({}, '', '/?view=organisations&search=Example&module=ohc&page=2');
  const api = client();
  const dialog = await open(api);
  expect(dialog).toHaveAccessibleDescription('Create a workspace and its first administrator.');
  expect(within(dialog).queryByLabelText('Organisation identifier', { exact: true })).not.toBeInTheDocument();
  expect(within(dialog).getByText('An organisation identifier is assigned automatically.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Organisation directory', exact: true })).toBeInTheDocument();
  expect(location.search).toContain('page=2');
  expect(within(dialog).getByLabelText('Administrator password')).toHaveAttribute('minlength', '12');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByRole('button', { name: 'Create organisation', exact: true })).toHaveFocus();
  expect(api.post).not.toHaveBeenCalled();
});

it('retains fields after an error and creates once before presenting one-time credentials', async () => {
  const api = client();
  api.post.mockRejectedValueOnce(new Error('Identifier already exists'));
  const dialog = await open(api);
  await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation', exact: true }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Identifier already exists');
  expect(within(dialog).getByLabelText('Administrator username')).toHaveValue('example.admin');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation', exact: true }));
  await screen.findByRole('dialog', { name: 'Organisation created' });
  expect(api.post).toHaveBeenLastCalledWith('/organisations', { name: org.name, modules: ['ohc'], admin_name: 'Example Admin', admin_username: 'example.admin', admin_password: 'Temporary-password-123!' });
  expect(screen.getByRole('region', { name: 'Temporary login details' })).toHaveTextContent(org.organisation_login_url);
  expect(screen.getByLabelText('Temporary password')).toHaveAttribute('type', 'password');
  await userEvent.click(screen.getByRole('button', { name: 'Dismiss login details' }));
  expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Done', exact: true }));
  await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
});

it('prevents dismissing or resubmitting while creation is in progress', async () => {
  const api = client();
  let complete;
  api.post.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  const dialog = await open(api);
  await fill(dialog);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create organisation', exact: true }));
  expect(within(dialog).getByRole('button', { name: 'Creating…', exact: true })).toBeDisabled();
  expect(within(dialog).getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  expect(dialog).toBeInTheDocument();
  fireEvent.submit(dialog.querySelector('form'));
  expect(api.post).toHaveBeenCalledTimes(1);
  complete(org);
  expect(await screen.findByRole('dialog', { name: 'Organisation created' })).toBeInTheDocument();
});
