import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkerFields } from '../src/worker-fields.jsx';
import { ContractorTypeahead } from '../src/worker-contractor-picker.jsx';
import { AccessProvider } from '../src/access-context.jsx';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

it.each([{ registration: true }, { compact: true }, { candidateRegistration: true, candidate: true }, {}])('limits Aadhaar in every shared worker form: %j', async props => {
  render(<form><WorkerFields {...props} worker={{}} /></form>);
  const field = screen.getByLabelText('Aadhaar No');
  expect(field).toHaveAttribute('maxlength', '12');
  await userEvent.type(field, '123456789012999');
  expect(field).toHaveValue('123456789012');
  expect(field.checkValidity()).toBe(true);
  await userEvent.clear(field);
  await userEvent.type(field, '123xyz');
  expect(field).toHaveValue('123');
  expect(field.checkValidity()).toBe(false);
  field.setSelectionRange(0, field.value.length);
  fireEvent.paste(field, { clipboardData: { getData: () => '0123 4567-8901' } });
  expect(field).toHaveValue('012345678901');
  expect(field.checkValidity()).toBe(true);
  await userEvent.clear(field);
  expect(field.checkValidity()).toBe(true);
});

it('keeps saved identity and custom designation values when opening Edit', () => {
  render(<form><WorkerFields compact worker={{ aadhar_no: '012345678901', designation: 'CUSTOM SAVED ROLE' }} /></form>);
  expect(screen.getByLabelText('Aadhaar No')).toHaveValue('012345678901');
  expect(screen.getByRole('combobox', { name: 'Designation / occupation' })).toHaveValue('CUSTOM SAVED ROLE');
  expect(screen.getByRole('combobox', { name: 'Agency name' })).toHaveAttribute('placeholder', 'Choose or enter an agency');
  expect(screen.getByLabelText('Aadhaar No')).toHaveAttribute('inputmode', 'numeric');
});

it('searches saved designations, supports keyboard selection and accepts a new occupation', async () => {
  const api = { request: vi.fn(async () => ({ items: ['MANAGER', 'SITE MANAGER'], total: 2, page: 1 })) };
  render(<form><ContractorTypeahead api={api} resource="designations" label="Designation / occupation" itemLabel="designation" pluralLabel="designations" name="designation" allowCustom required maxLength={120} /></form>);
  const input = screen.getByRole('combobox');
  await userEvent.type(input, 'man');
  await waitFor(() => expect(api.request).toHaveBeenLastCalledWith('/workers/designations?search=man&page=1&page_size=50', expect.anything()));
  await screen.findByRole('option', { name: 'MANAGER', exact: true });
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(input).toHaveValue('MANAGER');
  expect(new FormData(input.form).get('designation')).toBe('MANAGER');
  await userEvent.clear(input); await userEvent.type(input, 'New site role');
  await userEvent.keyboard('{Escape}');
  expect(new FormData(input.form).get('designation')).toBe('New site role');
  expect(input.checkValidity()).toBe(true);
  await userEvent.clear(input);
  expect(input.checkValidity()).toBe(false);
});

it('does not keep suggestions from the previous organisation while a new tenant request loads', async () => {
  const a = { request: vi.fn(async () => ({ items: ['TENANT A ROLE'], total: 1, page: 1 })) };
  let finish;
  const b = { request: vi.fn(() => new Promise(resolve => { finish = resolve; })) };
  const view = (id, api) => <AccessProvider session={{ organisation: { id }, user: { id: 'user' } }} api={api}><ContractorTypeahead resource="designations" label="Designation" itemLabel="designation" pluralLabel="designations" allowCustom /></AccessProvider>;
  const { rerender } = render(view('a', a));
  await userEvent.click(screen.getByRole('combobox'));
  expect(await screen.findByRole('option', { name: 'TENANT A ROLE' })).toBeVisible();
  rerender(view('b', b));
  expect(screen.queryByRole('option', { name: 'TENANT A ROLE' })).not.toBeInTheDocument();
  await waitFor(() => expect(b.request).toHaveBeenCalled());
  finish({ items: ['TENANT B ROLE'], total: 1, page: 1 });
  expect(await screen.findByRole('option', { name: 'TENANT B ROLE' })).toBeVisible();
});
