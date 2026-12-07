import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { Login, Navigation } from '../src/components.jsx';
import { ApiClient } from '../src/api.js';

describe('sign-in', () => {
  it('does not submit empty credentials and associates labels with inputs', async () => {
    const submit = vi.fn();
    render(<Login audience="organisation" onLogin={submit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Username')).toBeRequired();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
  });
  it('keeps server failures visible and lets the user try again', async () => {
    const submit = vi.fn().mockRejectedValue(new Error('Invalid username or password'));
    render(<Login audience="platform" onLogin={submit} />);
    await userEvent.type(screen.getByLabelText('Username'), 'owner');
    await userEvent.type(screen.getByLabelText('Password'), 'my-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});

it('shows user administration only to authorised organisation users', () => {
  render(<Navigation audience="organisation" permissions={['organisation:read']} current="home" />);
  expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Audit' })).not.toBeInTheDocument();
});

it('turns API validation errors into a usable message without showing submitted secrets', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({detail:'Please check the highlighted fields', errors:[{field:'password',message:'String should have at least 12 characters'}]}), {status:422}));
  const api = new ApiClient('organisation', fetcher);
  await expect(api.request('/users')).rejects.toThrow('password: String should have at least 12 characters');
});
