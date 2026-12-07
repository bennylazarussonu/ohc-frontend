import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Login } from '../src/components.jsx';
import { TextField } from '../src/components/ui/text-field';
import { Button } from '../src/components/ui/button';

it('associates reusable text-field label, hint and validation error and forwards native input props', () => {
  render(<TextField label="Employee code" name="employee_code" hint="Provided by your employer" error="Check your code" required maxLength={64} />);
  const field = screen.getByRole('textbox', { name: 'Employee code' });
  expect(field).toBeRequired(); expect(field).toHaveAttribute('maxlength', '64');
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field).toHaveAccessibleDescription('Provided by your employer Check your code');
});

it('keeps a reusable button non-submitting by default and exposes busy state', () => {
  render(<Button busy disabled>Saving</Button>);
  expect(screen.getByRole('button', { name: 'Saving' })).toHaveAttribute('type', 'button');
  expect(screen.getByRole('button', { name: 'Saving' })).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByRole('button', { name: 'Saving' })).toBeDisabled();
});

it('reveals the existing password without submitting or changing it, then signs in with Enter', async () => {
  const login = vi.fn().mockResolvedValue(undefined);
  render(<Login audience="organisation" onLogin={login} />);
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'review.admin');
  const password = screen.getByLabelText('Password', { exact: true });
  await userEvent.type(password, 'Exact-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(password).toHaveAttribute('type', 'text'); expect(password).toHaveValue('Exact-password!');
  expect(login).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(password).toHaveAttribute('type', 'password');
  await userEvent.click(password); await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(login).toHaveBeenCalledExactlyOnceWith('review.admin', 'Exact-password!'));
});

it('blocks repeated submissions while signing in and preserves credentials after an error', async () => {
  let reject;
  const login = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; })).mockResolvedValue(undefined);
  render(<Login audience="organisation" onLogin={login} initialMessage="You have logged out." />);
  expect(screen.getByRole('status')).toHaveTextContent('You have logged out.');
  await userEvent.type(screen.getByLabelText('Username', { exact: true }), 'admin');
  await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'Wrong-password!');
  await userEvent.dblClick(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(login).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Signing in/ })).toBeDisabled();
  expect(screen.getByLabelText('Username', { exact: true })).toBeDisabled();
  await act(async () => reject(new Error('Invalid username or password')));
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password');
  expect(screen.getByLabelText('Username', { exact: true })).toHaveValue('admin');
  expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('Wrong-password!');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
  expect(login).toHaveBeenCalledTimes(2);
});

it.each(['organisation', 'platform'])('keeps %s account context and only the implemented account flow', audience => {
  render(<Login audience={audience} onLogin={vi.fn()} />);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(audience === 'platform' ? 'Platform sign in' : 'Sign in');
  expect(screen.getByLabelText('Username', { exact: true })).toHaveAttribute('autocomplete', 'username');
  expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Google/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Sign up|Forgot password/ })).not.toBeInTheDocument();
});
